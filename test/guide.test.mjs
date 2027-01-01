import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { draftGuide, formatDraftGuide } from '../archify/bin/cli/draft-guide.mjs';
import { skillRoot } from '../archify/bin/cli/runtime.mjs';
import { book, describe } from '../archify/bin/investigation/evidence-book.mjs';
import {
  SCENARIO_RECIPES,
  detectGuideLanguage,
  listScenarioRecipes,
  publicGuideData,
  recommendScenario,
} from '../archify/recipes/scenarios.mjs';

test('draft instructions, checklists and evidence books surface type-specific choices in the first 600 characters', () => {
  const cues = {
    architecture: [/"mode":\s*"grid"/, /`row`.*`col`/i, /A → B.*poll.*B → A.*status/i],
    workflow: [/mainPath/, /`lane`.*`col`/i, /exception.*step/i, /send.*delivery/i],
    sequence: [/28[–-]30.*labels/i, /notes.*phase/i, /preserve supplied times/i],
    dataflow: [/omit.*`row`/i, /contributor.*join.*input/i, /bypass.*crossing/i],
    lifecycle: [/transition guards/i, /terminal outcome/i, /same attempt/i, /new attempt/i, /never invent retries/i],
    class: [/omit.*`row`.*`col`/i, /parameters.*return types/i, /wrapping/i],
    tree: [/breadth/i, /height/i, /"down"/i],
    timeline: [/single[- ]event|singleton/i, /distinct timestamps/i, /compressed axis/i],
    waterfall: [/end-to-end/i, /nested work|bottleneck/i, /gap|uncovered/i, /preserve measured spans/i],
  };
  for (const [type, patterns] of Object.entries(cues)) {
    const guide = draftGuide(skillRoot, type);
    const { instructions, checklist } = guide;
    const session = { type, revision: 'a'.repeat(40), evidence: [], coverage: [], coverageGaps: [] };
    const { markdown } = book(session, { evidence: [] });
    for (const [field, text] of Object.entries({ instructions, checklist, markdown, plain: formatDraftGuide(guide) })) {
      for (const pattern of patterns) assert.match(text.slice(0, 600), pattern, `${type} ${field} needs ${pattern}`);
    }
  }
});

const nativeTypes = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall'];

test('draft preserves investigation steps but skips unavailable delivery commands', () => {
  const draft = { session: 's.json', evidenceFile: 'EVIDENCE.md', clauses: [], unresolved: [] };
  const tree = {
    type: 'tree', revision: 'a'.repeat(40), repository: null,
    extraction: 'tree', coverage: [], evidence: [], coverageGaps: [],
  };
  const next = 'draft --session s.json --expand src --offset 42';
  const page = describe(tree, { ...draft, added: ['E2'], summary: { next } });
  assert.ok(page.includes(next));
  assert.doesNotMatch(book(tree, { evidence: [] }).markdown, /Use full native JSON and finalize/);
  const graph = describe({ type: 'workflow', root: '/repo', repository: null }, draft);
  assert.match(graph, /guide --draft workflow/);
  for (const help of [graph, page]) {
    assert.match(help, /origin.*draft again/i);
    assert.doesNotMatch(help, /build --session|finalize /);
  }
});

test('only expandable drafts offer to batch unresolved ranges', () => {
  const repository = { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) };
  const result = {
    session: 's.json', evidenceFile: 'EVIDENCE.md', clauses: [],
    unresolved: [{ reason: 'omitted function lines', expand: 'audit.ts:1-68' }],
  };
  for (const type of ['workflow', 'timeline', 'waterfall']) {
    const text = describe({ type, repository, root: '/repo' }, result);
    assert.ok(text.includes(' finalize ' + type + ' '));
    assert.match(text, /audit\.ts:1-68/);
    assert.equal(text.includes('--expand @unresolved'), type === 'workflow', type);
  }
});

test('draft schemas resolve every local and transitive common $ref from the guide alone', () => {
  const readSchema = name => JSON.parse(readFileSync(path.join(skillRoot, `schemas/${name}.schema.json`), 'utf8'));
  const common = readSchema('common');
  for (const type of nativeTypes) {
    const { schema, definitions, example } = draftGuide(skillRoot, type);
    assert.deepEqual(schema, readSchema(type), type);
    for (const [name, definition] of Object.entries(definitions)) {
      assert.deepEqual(definition, common.$defs[name], `${type}: ${name}`);
    }
    // Compile each mode in isolation so another guide can't supply missing definitions.
    const ajv = new Ajv2020({ strict: true });
    ajv.addSchema({ $id: common.$id, $defs: definitions });
    const validate = ajv.compile(schema);
    assert.ok(validate(example), `${type}: ${JSON.stringify(validate.errors)}`);
    if (type === 'architecture') {
      assert.deepEqual(example.layout, { mode: 'grid' });
      assert.ok(example.components.every(c => Number.isInteger(c.row) && Number.isInteger(c.col)));
    } else if (type === 'workflow') {
      assert.equal(example.schema_version, 2);
      assert.equal(example.layout, undefined);
      assert.ok(example.nodes.every(n => n.lane && Number.isInteger(n.col) && n.col >= 0 && n.col <= 5));
      assert.ok(example.mainPath.every(id => example.nodes.some(n => n.id === id && n.type !== 'security')));
    }
  }
});

test('full text and JSON drafts include each shared authoring section exactly once', () => {
  const defaults = readFileSync(path.join(skillRoot, 'references/authoring-defaults.md'), 'utf8').replaceAll('\r\n', '\n');
  const sections = defaults.split(/(?=^## )/m);
  const shared = ['Composition and meaning', 'Evidence and schema', 'Presentation and modes'].map(title => {
    const heading = `## ${title}`;
    const section = sections.find(part => part.startsWith(heading + '\n'));
    assert.ok(section, `Missing ${heading} in the authoring defaults`);
    return { heading, body: section.slice(heading.length).trim() };
  });
  for (const type of nativeTypes) {
    const guide = draftGuide(skillRoot, type);
    const text = formatDraftGuide(guide, { full: true });
    assert.ok(text.includes(JSON.stringify(guide.schema)));
    assert.ok(text.includes(JSON.stringify(guide.definitions)));
    const json = [guide.instructions, guide.checklist].join('\n\n');
    for (const [format, output] of Object.entries({ text, json })) {
      for (const { heading, body } of shared) {
        assert.equal(output.split(heading).length - 1, 1, `${type} ${format}: ${heading}`);
        assert.equal(output.split(body).length - 1, 1, `${type} ${format}: ${heading} body`);
      }
    }
  }
});

test('compact drafts keep the opening, semantic fields, complete example and full lookup within budget', () => {
  const fields = {
    architecture: [/^layout: \{mode: "grid"/m, /row: integer.*col: integer\[0\.\.11\]/, /kind: region\|security-group.*wraps/, /connections.*from: id.*to: id/],
    workflow: [/^schema_version: 2$/m, /mainPath/, /lane: id.*col: integer\[0\.\.5\]/, /role.*main\|branch\|async\|return\|error/, /normal\|exception/],
    sequence: [/y: number\[160\.\./, /variant.*dashed\|return/, /payloadValue.*object.*array.*string/],
    dataflow: [/stages.*2\.\.5/, /stage: integer/, /flows.*classification/],
    lifecycle: [/mainPath/, /start\|active\|waiting.*failure/, /transitions.*from: id.*to: id/],
    erd: [/attributes.*pk\|fk\|uk.*references/, /fromCardinality: one\|many.*toCardinality/],
    class: [/kind: class\|abstract\|interface/, /method.*parameters.*returns/, /visibility.*public.*private/],
    tree: [/direction.*down\|right/, /nodes.*parent/],
    timeline: [/evidence: observed\|illustrative/, /events.*at: string.*title: string/],
    waterfall: [/evidence: measured\|illustrative/, /spans.*start: number.*end.*duration/],
  };
  for (const type of nativeTypes) {
    const guide = draftGuide(skillRoot, type);
    const fullSchema = structuredClone(guide.schema);
    const text = formatDraftGuide(guide);
    assert.deepEqual(guide.schema, fullSchema, 'the quick index must preserve the full schema');
    const bytes = Buffer.byteLength(text);
    const fullBytes = Buffer.byteLength(formatDraftGuide(guide, { full: true }));
    assert.ok(bytes <= 12_000 && bytes <= fullBytes * 0.5, `${type}: ${bytes} of ${fullBytes} bytes`);
    assert.equal(text.slice(0, 600), guide.instructions.slice(0, 600), type);
    assert.match(text, /card alone cannot qualify an otherwise unconditional arrow/i);
    assert.match(text, /never delete meaningful edge labels for spacing/i);
    assert.match(text, /1440px.*7\.5px.*6px floor/);
    assert.doesNotMatch(text, /--full|^## (Composition and meaning|Evidence and schema|Presentation and modes)|^### (Deployment ownership|README diagrams)/m);
    for (const value of [guide.examplePath, JSON.stringify(guide.example), JSON.stringify(guide.textBudgets),
      `guide --draft ${type} --json`, 'references/authoring-defaults.md', guide.schemaPath, 'schemas/common.schema.json']) {
      assert.ok(text.includes(value), `${type}: missing ${value.slice(0, 60)}`);
    }
    // The example may contain pins and cannot supply fields missing from the index.
    const index = text.split('Core fields')[1].split('Shape example (')[0];
    assert.doesNotMatch(index, /\b(?:pos|size|via|labelAt|viewBox|width|height|legend|href|change|semanticChecks)\??:/);
    for (const key of guide.schema.required) assert.match(index, new RegExp(`^${key}:`, 'm'), type);
    for (const pattern of [/locale.*quality_profile/, /standard\|showcase/, /repository.*url.*revision/,
      /sourceReferences.*1\.\.3.*path.*line.*end_line/, /cards.*dot: cyan.*rose.*title.*items/, ...fields[type]]) {
      assert.match(index, pattern, type);
    }
    if (type === 'architecture' || type === 'workflow') {
      assert.match(index, /componentType.*frontend\|backend\|database.*external/);
      assert.match(index, /variant.*default\|emphasis\|security\|dashed/);
      assert.match(index, /\bicon\?: nodeIcon\b/);
      // Only the complete schema needs to describe legacy placement.
      for (const output of [text, guide.instructions, guide.checklist]) {
        assert.doesNotMatch(output, /\bmode["`]?:\s*"auto"|grid\|auto|omit `row`\/`col`/i);
      }
    }
    if (type === 'architecture') {
      assert.match(index, /\btone\?: nodeTone\b/);
      assert.match(guide.checklist, /compact `build` selects `"grid"` when every component has integer `row`\/`col`/);
    }
    if (type === 'workflow') {
      assert.doesNotMatch(index, /\bnodeIds\??:|\blayout\??:/);
      assert.match(index, /phases.*fromCol: integer.*toCol: integer/);
      assert.match(index, /edges.*condition\?: string/);
      // MCP minimal returns only the first two paragraphs of checklist.
      const mcpMinimalOpening = guide.checklist.split(/\r?\n\r?\n/).slice(0, 2).join('\n\n');
      assert.match(mcpMinimalOpening, /normal validation\/auth checks.*`backend`.*reserving `type: "security"` strictly for rejections and failures in `EX`/i);
    }
  }
});

test('guide: exposes unique recipes across the supported guide diagram types', () => {
  assert.equal(new Set(SCENARIO_RECIPES.map((recipe) => recipe.id)).size, SCENARIO_RECIPES.length);
  for (const type of nativeTypes) {
    assert.ok(SCENARIO_RECIPES.some((recipe) => recipe.type === type), type);
  }
});

test('guide: every recipe has complete English and Chinese decision copy', () => {
  for (const recipe of SCENARIO_RECIPES) {
    assert.match(recipe.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(recipe.signals.length > 0, recipe.id);
    assert.ok(['classic', 'signal-flow', 'blueprint', 'editorial'].includes(recipe.presentation.preset), recipe.id);
    for (const lang of ['en', 'zh']) {
      const copy = recipe[lang];
      assert.ok(copy.title.trim(), `${recipe.id}.${lang}.title`);
      for (const field of ['question', 'summary', 'useWhen', 'avoidWhen', 'prompt']) {
        assert.ok(copy[field].trim(), `${recipe.id}.${lang}.${field}`);
      }
      assert.ok(copy.include.length > 0 && copy.include.every((entry) => entry.trim()), `${recipe.id}.${lang}.include`);
    }
  }
});

test('guide: language detection and localization are deterministic', () => {
  assert.equal(detectGuideLanguage('show an API request'), 'en');
  assert.equal(detectGuideLanguage('展示 API 请求'), 'zh');
  for (const lang of ['en', 'zh']) {
    const localized = listScenarioRecipes(lang);
    assert.equal(localized.length, SCENARIO_RECIPES.length);
    for (const recipe of SCENARIO_RECIPES) {
      assert.equal(localized.find((entry) => entry.id === recipe.id)?.title, recipe[lang].title);
    }
  }
});

test('guide: representative scenarios map to specialized recipes', () => {
  const cases = [
    ['Show an API request with Redis cache miss', 'api-request'],
    ['Show CI/CD build deploy rollback', 'delivery-workflow'],
    ['展示 Kafka topic 消费者组和死信队列', 'event-stream'],
    ['梳理 ETL 数仓 PII 数据血缘', 'data-lineage'],
    ['deployment lifecycle approval rollback state', 'deployment-lifecycle'],
    ['agent tool call approval gate MCP', 'agent-tool-call'],
    ['Show a system overview via an architecture diagram', 'system-overview'],
    ['Draw deployment topology with named boundary crossings', 'deployment-ownership'],
    ['Explain an API request via a webhook callback', 'async-roundtrip'],
  ];

  for (const [query, expected] of cases) {
    assert.equal(recommendScenario(query).recommendation.id, expected, query);
  }
});

test('guide: repair questions select actionable repair guidance in both languages', () => {
  const queries = [
    'viewport overflow', 'why does it still overflow', 'scrollHeight', 'scrollWidth',
    'overlap', 'label overlap', 'edge through node', 'crossing', 'via',
    'how do via waypoints work', 'layout repair', 'which fix order', 'repair order',
    'architecture label overlap', 'workflow layout repair', 'sequence viewport overflow',
    'dataflow edge through node', 'lifecycle layout repair',
    '视口溢出', '为什么还是溢出', '滚动高度', '滚动宽度', '节点重叠', '标签重叠',
    '连线穿过节点', '连线交叉', '途经点', '布局修复', '修复顺序', '架构图标签重叠',
  ];
  for (const query of queries) {
    const result = recommendScenario(query);
    assert.equal(result.recommendation.id, 'layout-repair', query);
    assert.notEqual(result.confidence, 'low', query);
    assert.ok(result.matchedSignals.length > 0, query);
  }
});

test('guide: repair recipe supports exact selection and explicit language overrides', () => {
  for (const lang of ['en', 'zh']) {
    const exact = recommendScenario('layout-repair', { lang });
    assert.equal(exact.recommendation.id, 'layout-repair');
    assert.equal(exact.confidence, 'high');
    assert.equal(exact.lang, lang);
    assert.equal(recommendScenario('viewport overflow', { lang }).recommendation.prompt, exact.recommendation.prompt);
    assert.equal(recommendScenario('视口溢出', { lang }).recommendation.prompt, exact.recommendation.prompt);
  }
});

test('guide: layout-repair recipe matches the finalize delivery contract', () => {
  const recipe = SCENARIO_RECIPES.find((candidate) => candidate.id === 'layout-repair');
  assert.ok(recipe, 'expected layout-repair recipe');
  for (const lang of ['en', 'zh']) {
    const copy = recipe[lang];
    const joined = `${copy.include.join('\n')}\n${copy.prompt}`;
    assert.doesNotMatch(joined, /validate after (every|each) edit/i, `${lang}: must not tell authors to validate after every edit`);
    assert.doesNotMatch(joined, /每次修改后(?:运行\s*)?validate/i, `${lang}: must not tell authors to validate after every edit`);
    assert.match(joined, /finalize/, `${lang}: must require rerunning finalize`);
    assert.match(joined, /via/, `${lang}: must preserve via contract`);
    assert.match(joined, /1440×900/, `${lang}: must preserve viewport budget`);
    assert.match(joined, /diagnostics\[\]/, `${lang}: must preserve diagnostics guidance`);
    assert.match(joined, /--candidate-sha256/, `${lang}: must note omitting stale --candidate-sha256 after edits`);
    if (lang === 'en') {
      assert.match(copy.prompt, /omitting any earlier --candidate-sha256/i, 'en: must explicitly require omitting earlier --candidate-sha256');
      assert.doesNotMatch(copy.prompt, /\b(?:keep|reuse|retain|pass)\b[^.;]*--candidate-sha256/i, 'en: must not instruct keeping or reusing --candidate-sha256');
    } else {
      assert.match(copy.prompt, /去掉先前绑定的\s*--candidate-sha256/, 'zh: must explicitly require omitting earlier --candidate-sha256');
      assert.doesNotMatch(copy.prompt, /(?:保留|沿用|继续使用|复用)[^。；]*--candidate-sha256/, 'zh: must not instruct keeping or reusing --candidate-sha256');
    }
    assert.match(joined, /two focused repairs|两次定向修复/, `${lang}: must preserve repair limit`);
    assert.match(joined, /validate/, `${lang}: should still explain standalone validate is for focused diagnosis only`);
  }
});

test('guide: exact ids win and unknown questions fall back honestly', () => {
  const exact = recommendScenario('incident-runbook');
  assert.equal(exact.recommendation.id, 'incident-runbook');
  assert.equal(exact.confidence, 'high');

  const unknown = recommendScenario('make it delightful');
  assert.equal(unknown.recommendation.id, 'system-overview');
  assert.equal(unknown.confidence, 'low');
  assert.deepEqual(unknown.matchedSignals, []);
});

test('guide: public data includes both languages and weighted signals', () => {
  const data = publicGuideData();
  for (const recipe of data) {
    assert.ok(recipe.en.title);
    assert.ok(recipe.zh.title);
    assert.ok(recipe.proof, `${recipe.id}: verified proof is required`);
    assert.ok(recipe.signals.every(([signal, weight]) => typeof signal === 'string' && weight > 0));
  }
});

test('guide: promoted signals do not match unrelated class, interface or span substrings', () => {
  for (const [query, unwanted] of [
    ['Show the image classification workflow', 'payment-modules'],
    ['Design a user interface', 'payment-modules'],
    ['Translate the onboarding process to Spanish', 'checkout-timings'],
  ]) {
    assert.notEqual(recommendScenario(query).recommendation.id, unwanted, query);
  }
  assert.equal(recommendScenario('Draw a class diagram').recommendation.id, 'payment-modules');
  assert.equal(recommendScenario('Show waterfall latency breakdown').recommendation.id, 'checkout-timings');
});
