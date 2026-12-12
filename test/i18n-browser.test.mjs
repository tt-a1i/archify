import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { skillRoot, cli, localeDocument, FR_PARTIAL_TRANSLATIONS } from './helpers/i18n-fixture.mjs';
import { chromePath, localeFixture, assertLocalizedViewer } from './helpers/i18n-browser.mjs';

const { tmp, deliverKoreanFixture, deliverJapaneseFixture, cliJson } = localeFixture;

test('visual-check binds the delivered Korean fixture to viewport and theme receipts', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to collect artifact-bound visual-check evidence for the Korean fixture.',
}, () => {
  const { artifact, delivery } = deliverKoreanFixture();
  const visual = spawnSync(process.execPath, [cli, 'visual-check', artifact, '--json'], {
    cwd: skillRoot,
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_CHROME: chromePath },
  });
  assert.ok([0, 1].includes(visual.status), visual.stderr || visual.stdout);
  const receipt = JSON.parse(visual.stdout);
  assert.equal(receipt.command, 'visual-check');
  assert.equal(receipt.visualReview, 'pending');
  assert.equal(receipt.chrome.status, 'available');
  assert.equal(receipt.readability.status, 'pass');
  assert.equal(receipt.viewerChrome.status, 'pass');
  assert.equal(receipt.captures.status, 'pass');
  assert.equal(receipt.artifact.sha256, delivery.artifact.sha256);
  assert.equal(receipt.artifact.bytes, delivery.artifact.bytes);
  assert.equal(
    receipt.containment.viewports.every((viewport) => viewport.overflowX === false),
    true,
    'Korean fixture introduced horizontal overflow',
  );
});

test('visual-check binds the delivered Japanese fixture to viewport and theme receipts', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to collect artifact-bound visual-check evidence for the Japanese fixture.',
}, () => {
  const { artifact, delivery } = deliverJapaneseFixture();
  const visual = spawnSync(process.execPath, [cli, 'visual-check', artifact, '--json'], {
    cwd: skillRoot,
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_CHROME: chromePath },
  });
  assert.ok([0, 1].includes(visual.status), visual.stderr || visual.stdout);
  const receipt = JSON.parse(visual.stdout);
  assert.equal(receipt.command, 'visual-check');
  assert.equal(receipt.visualReview, 'pending');
  assert.equal(receipt.chrome.status, 'available');
  assert.equal(receipt.readability.status, 'pass');
  assert.equal(receipt.viewerChrome.status, 'pass');
  assert.equal(receipt.captures.status, 'pass');
  assert.equal(receipt.artifact.sha256, delivery.artifact.sha256);
  assert.equal(receipt.artifact.bytes, delivery.artifact.bytes);
  assert.equal(
    receipt.containment.viewports.every((viewport) => viewport.overflowX === false),
    true,
    'Japanese fixture introduced horizontal overflow',
  );
});

test('a passing finalize keeps locale warnings in its receipt', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run finalize with its browser gate.',
}, () => {
  const input = path.join(tmp, 'finalize-fr.json');
  fs.writeFileSync(input, JSON.stringify(localeDocument('architecture', { locale: 'fr', translations: FR_PARTIAL_TRANSLATIONS })));
  const summary = cliJson(['finalize', 'architecture', input, path.join(tmp, 'finalize-fr.html'), '--quality', 'showcase', '--json']);
  assert.equal(summary.ok, true);
  assert.equal(summary.status, 'pass');
  assert.deepEqual(summary.diagnostics.map((entry) => entry.code), ['i18n/translation-coverage']);
  const full = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
  assert.deepEqual(full.diagnostics.map((entry) => entry.code), ['i18n/translation-coverage']);
});

const BROWSER_LOCALES = {
  'zh-CN': {
    title: (type) => `浏览器本地化-${type}`,
    toolbarLabel: '图表视图控制',
    finder: { hidden: false, title: '查找节点', searchLabel: '搜索图表节点' },
    route: { hidden: false, title: '点击路径的起点', label: '清除已追踪路径' },
    exportLabel: '导出图表',
    exportMenuLabel: '导出',
    exportMenuText: /复制图表/,
    presetBadges: {
      'signal-flow': { header: '信号流', plate: 'none' },
      blueprint: { header: '蓝图 / 修订 01', plate: '' },
      editorial: { header: '编辑风格 / 现场笔记', plate: 'ARCHIFY / 图版 04' },
    },
    shareCardFailure: '无法为分享卡片创建二维画布上下文',
  },
  es: {
    title: (type) => `Localización del navegador-${type}`,
    toolbarLabel: 'Controles de vista del diagrama',
    finder: { hidden: false, title: 'Buscar un nodo', searchLabel: 'Buscar nodos del diagrama' },
    route: { hidden: false, title: 'Haz clic donde empieza la ruta', label: 'Borrar la ruta trazada' },
    exportLabel: 'Exportar diagrama',
    exportMenuLabel: 'Exportar',
    exportMenuText: /Copiar diagrama/,
    presetBadges: {
      'signal-flow': { header: 'FLUJO DE SEÑAL', plate: 'none' },
      blueprint: { header: 'PLANO / REV 01', plate: '' },
      editorial: { header: 'EDITORIAL / NOTA DE CAMPO', plate: 'ARCHIFY / LÁMINA 04' },
    },
    shareCardFailure: 'Contexto de lienzo 2D no disponible para Tarjeta para compartir',
  },
  ko: {
    title: (type) => `브라우저 로케일-${type}`,
    toolbarLabel: '다이어그램 보기 제어',
    finder: { hidden: false, title: '노드 찾기', searchLabel: '다이어그램 노드 검색' },
    route: { hidden: false, title: '시작 노드 선택', label: '추적된 경로 지우기' },
    exportLabel: '다이어그램 내보내기',
    exportMenuLabel: '내보내기',
    exportMenuText: /다이어그램 복사/,
    presetBadges: {
      'signal-flow': { header: '시그널 플로우', plate: 'none' },
      blueprint: { header: '블루프린트 / 개정 01', plate: '' },
      editorial: { header: '에디토리얼 / 현장 노트', plate: 'ARCHIFY / 도판 04' },
    },
    shareCardFailure: '공유 카드에 2D 캔버스 컨텍스트를 만들 수 없습니다',
  },
};

test('real Chrome keeps zh-CN Finder, Route, Export, and accessibility UI localized in all five modes', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('zh-CN', BROWSER_LOCALES['zh-CN']);
});

test('real Chrome keeps es Finder, Route, Export, and accessibility UI localized in all five modes', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('es', BROWSER_LOCALES.es);
});

test('real Chrome keeps ko Finder, Route, Export, and accessibility UI localized in all five modes', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser localization regression.',
}, async () => {
  await assertLocalizedViewer('ko', BROWSER_LOCALES.ko);
});
