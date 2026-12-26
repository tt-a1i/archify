import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { test } from 'node:test';
import { analysisLocale, createTranslator, messagesFor } from '../overlay/i18n.mjs';
import { buildOverview } from '../overlay/overview.mjs';
import { architectureHandoff } from '../overlay/architecture-handoff.mjs';

test('overlay locale objects have unique keys before JavaScript overwrites them', () => {
  for (const relative of ['../overlay/i18n.mjs', '../overlay/i18n-zh-tw.mjs']) {
    const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
    const file = ts.createSourceFile(relative, source, ts.ScriptTarget.Latest);
    const duplicates = [];
    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        const keys = new Set();
        for (const property of node.properties) {
          const name = property.name;
          if (!name) continue;
          const key = ts.isComputedPropertyName(name) ? name.expression : name;
          if (!ts.isStringLiteralLike(key) && !ts.isNumericLiteral(key) && !(key === name && ts.isIdentifier(key))) continue;
          if (keys.has(key.text)) duplicates.push(key.text);
          keys.add(key.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    assert.deepEqual(duplicates, [], relative);
  }
  const cn = messagesFor('zh-CN');
  const tw = messagesFor('zh-TW');
  assert.deepEqual(Object.keys(tw).sort(), Object.keys(cn).sort());
  const placeholders = text => [...String(text).matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(m => m[1]).sort();
  for (const key of Object.keys(cn)) {
    assert.deepEqual(placeholders(tw[key]), placeholders(key), key);
  }
});

test('analysis UI locale is explicit, falls back to English and preserves literal substitutions', () => {
  for (const input of [undefined, 'en', 'fr', 'zh', '__proto__']) {
    assert.equal(analysisLocale(input), 'en');
    assert.equal(createTranslator(messagesFor(input))('Code Analysis'), 'Code Analysis');
  }
  for (const tag of ['zh-TW', 'zh-Hant', 'zh-HK', 'zh-MO', 'zh-Hant-TW']) {
    assert.equal(analysisLocale(tag), 'zh-TW', tag);
  }
  const tr = createTranslator(messagesFor('zh-CN'));
  assert.equal(tr('Code Analysis'), '架构诊断');
  assert.equal(tr('{count} error-level diagnostics still present', { count: 3 }), '仍有 3 项错误级发现');
  assert.equal(tr('Unknown {name}', { name: '$&<source>' }), 'Unknown $&<source>');
  const tw = createTranslator(messagesFor('zh-TW'));
  assert.equal(tw('Code Analysis'), '架構診斷');
  assert.equal(tw('unit:file'), ' 個檔案');
  assert.equal(tw('unit:function'), ' 個函式');
  assert.equal(tw('{count} error-level diagnostics still present', { count: 3 }), '仍有 3 項錯誤級發現');
  assert.equal(tw('Architecture drift'), '架構漂移');
});

test('Chinese workbench copy distinguishes unchecked, accepted and clean cycle coverage', () => {
  const tr = createTranslator(messagesFor('zh-CN'));
  const states = {
    'not checked': '未检查',
    'no open cycle findings': '无待处理的循环依赖发现。',
    'No recorded cycle; runtime behavior is unverified.': '未记录到循环依赖；运行时行为尚未验证。',
    'no file cycles; module cycles not checked': '未记录到文件导入环；未检查模块循环依赖。',
    'no module cycles; file cycles not checked': '未记录到模块循环依赖；未检查文件导入环。',
    'no open file-cycle findings; module cycles not checked': '无待处理的文件导入环发现；未检查模块循环依赖。',
    'no open module-cycle findings; file cycles not checked': '无待处理的模块循环依赖发现；未检查文件导入环。',
  };
  for (const [value, expected] of Object.entries(states)) assert.equal(tr(value), expected);
  assert.equal(tr('{count} recorded cycles; file cycles not checked.', { count: 2 }), '记录到 2 组循环依赖；未检查文件导入环。');
  assert.equal(tr('{count} recorded cycles; no open file-cycle findings.', { count: 2 }), '记录到 2 组循环依赖；无待处理的文件导入环发现。');
  const tw = createTranslator(messagesFor('zh-TW'));
  assert.equal(tw('no open cycle findings'), '無待處理的循環相依發現。');
  assert.equal(tw('{count} recorded cycles; file cycles not checked.', { count: 2 }), '記錄到 2 組循環相依；未檢查檔案匯入環。');
});

test('architecture handoff retains the shared reading order and coverage limits without declaring runtime impact', () => {
  const repository = { language: 'ts', snapshotId: 'a'.repeat(64) };
  const module = (id, loc, fanIn) => ({ id, path: id, files: 2, loc, fanIn, fanOut: 1, entry: [] });
  const graph = { repository, modules: [module('small', 10, 2), module('large', 90, 0)], edges: [],
    excluded: { roles: ['test'], files: 4 }, unresolved: { unknown: 2, opaque: 1 } };
  const overview = buildOverview({ graph, facts: { files: [], parse_errors: [{ path: 'bad.ts' }] }, unmapped: graph.modules,
    run: { rules: ['coupling/cycle'], otherLanguages: [{ adapter: 'py', files: 3 }] } });
  assert.deepEqual(overview.investigation.architecture.hotspots.map(m => m.id), ['large', 'small']);
  const en = architectureHandoff({ overview, repository, locale: 'en' });
  assert.match(en, /Excluded by role: 4/);
  assert.match(en, /Parse failures: 1/);
  assert.match(en, /Unresolved dependency records: 3/);
  assert.match(en, /Other languages not analyzed: py: 3/);
  assert.ok(en.indexOf('- large') < en.indexOf('- small'));
  assert.match(en, /does not determine runtime dispatch/);
  assert.match(en, /verify current source before editing/i);
  const zh = architectureHandoff({ overview, repository, locale: 'zh-CN' });
  assert.match(zh, /整仓架构诊断简报/);
  assert.match(zh, /解析失败：1/);
  assert.match(zh, /运行时分派/);
  assert.match(zh, new RegExp(repository.snapshotId));
  const tw = architectureHandoff({ overview, repository, locale: 'zh-TW' });
  assert.match(tw, /全儲存庫架構診斷簡報/);
  assert.match(tw, /解析失敗：1/);
  assert.match(tw, /執行期分派/);
  assert.match(tw, new RegExp(repository.snapshotId));
});
