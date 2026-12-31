import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { taskCases } from '../src/data/task-cases.mjs';
import { sourceCases } from '../src/data/source-cases.mjs';

const websiteRoot = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = path.resolve(websiteRoot, '..');
const templatePath = path.join(websiteRoot, 'src/data/llms-full.txt');
const output = path.resolve(websiteRoot, process.env.ARCHIFY_SITE_ROOT
  || (process.env.ARCHIFY_SITE_TARGET === 'cloudflare' ? 'dist-cloudflare' : 'dist'));
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('llms-full.txt derives release identity from package metadata and covers capabilities, boundaries, and disambiguation', () => {
  const release = JSON.parse(read('archify/skill-release.json'));
  const packageJson = JSON.parse(read('archify/package.json'));
  assert.equal(packageJson.version, release.version, 'release metadata must agree on one version');
  const template = fs.readFileSync(templatePath, 'utf8');
  assert.match(template, /^> Version: \[\[ARCHIFY_VERSION\]\]$/m);
  assert.match(template, /^> Release channel: \[\[ARCHIFY_CHANNEL\]\]$/m);

  const built = path.join(output, 'llms-full.txt');
  assert.ok(fs.existsSync(built), 'the build must publish /llms-full.txt');
  const text = fs.readFileSync(built, 'utf8');
  assert.doesNotMatch(text, /\[\[ARCHIFY_/, 'all template placeholders must be resolved');
  assert.match(text, new RegExp(`^> Version: ${escape(release.version)}$`, 'm'));
  assert.match(text, new RegExp(`^> Release channel: ${escape(release.channel)}$`, 'm'));
  assert.match(text, /https:\/\/archify\.si\/llms\.txt/);
  assert.match(text, /Apache-2\.0/);
  assert.match(text, /Salah-XD\/archify/);
  assert.match(text, /not\b[\s\S]{0,80}browser extension/i);
  for (const type of ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall']) {
    assert.match(text, new RegExp(`\`${type}\``), `missing diagram type: ${type}`);
  }
  for (const tool of ['Mermaid', 'draw.io', 'ProcessOn', 'Excalidraw', 'PlantUML', 'D2', 'LikeC4', 'Eraser.io']) assert.ok(text.includes(tool), tool);
  assert.match(text, /skills@latest add https:\/\/archify\.si/);
  assert.match(text, /482469\.html/);
  assert.match(text, /one-page (answer|explainer)/i);
  assert.match(text, /does not prove/i);
  for (const lifeLink of [
    'https://archify.si/cases/explainer/first-rental',
    'https://archify.si/cases/life/leave-plan.workflow',
    'https://archify.si/cases/community/shanghai-citywalk',
    'https://archify.si/gallery/artifacts/payments.class',
    'https://archify.si/gallery/artifacts/payment-platform.tree',
    'https://archify.si/gallery/artifacts/payment-incident.timeline',
    'https://archify.si/gallery/artifacts/checkout-request.waterfall',
  ]) {
    assert.ok(text.includes(lifeLink), `missing canonical example link: ${lifeLink}`);
  }
  for (const capability of ['Architecture Diagnosis', '1080p', 'GitLab MR', 'drilldowns']) {
    assert.ok(text.includes(capability), `missing v3.3 capability: ${capability}`);
  }
  assert.doesNotMatch(text, /aggregateRating|reviewCount|ratingValue/, 'no invented rating signals');
  assert.doesNotMatch(text, /separately installed TALA/i, 'TALA is open-source and bundled in D2 v0.9.0+');
});

test('llms-full.txt indexes both localized task answers without a competing P99 page', () => {
  const text = fs.readFileSync(path.join(output, 'llms-full.txt'), 'utf8');
  for (const item of taskCases) for (const lang of ['en', 'zh']) {
    assert.ok(text.includes(`https://archify.si/${lang === 'zh' ? 'zh/' : ''}${item.page}`), `${item.slug}/${lang}`);
  }
  assert.match(text, /does not prove/i);
  assert.doesNotMatch(text, /https:\/\/archify\.si\/cases\/p99/);
});

test('llms-full.txt indexes bilingual source cases with their fixed commits and boundaries', () => {
  const text = fs.readFileSync(path.join(output, 'llms-full.txt'), 'utf8');
  for (const item of sourceCases) for (const lang of ['en', 'zh']) {
    assert.ok(text.includes(`https://archify.si/${lang === 'zh' ? 'zh/' : ''}${item.page}`), `${item.slug}/${lang}`);
  }
  for (const item of sourceCases) {
    assert.ok(text.includes(`${item.repository.name} @ ${item.repository.revision}`), `${item.slug}: fixed repository revision`);
    for (const boundary of item.en.boundaries) assert.ok(text.includes(boundary.heading), `${item.slug}: ${boundary.heading}`);
  }
  assert.match(text, /Fixed-commit source cases/);
  assert.doesNotMatch(text, /\[\[SOURCE_CASE_ARTICLES\]\]/);
});

test('every canonical site link in built llms-full.txt is extensionless HTML or a real static endpoint', () => {
  const text = fs.readFileSync(path.join(output, 'llms-full.txt'), 'utf8');
  const links = [...new Set([...text.matchAll(/https:\/\/archify\.si[^\s)`<>]*/g)].map(match => match[0]))];
  assert.ok(links.length >= 10, `expected a canonical link index, got ${links.length}`);
  for (const url of ['https://archify.si/cases', 'https://archify.si/zh/cases', 'https://archify.si/zh/compare', 'https://archify.si/mcp', 'https://archify.si/zh/mcp', 'https://archify.si/mermaid-editor', 'https://archify.si/zh/mermaid-editor', 'https://archify.si/mermaid-alternative', 'https://archify.si/zh/mermaid-alternative', 'https://archify.si/drawio-alternative', 'https://archify.si/zh/drawio-alternative', 'https://archify.si/excalidraw-alternative', 'https://archify.si/zh/excalidraw-alternative', 'https://archify.si/diagram-design-alternative', 'https://archify.si/zh/diagram-design-alternative', 'https://archify.si/d2-alternative', 'https://archify.si/zh/d2-alternative', 'https://archify.si/plantuml-alternative', 'https://archify.si/zh/plantuml-alternative', 'https://archify.si/c4-diagram-alternative', 'https://archify.si/zh/c4-diagram-alternative', 'https://archify.si/ai-flowchart-generator', 'https://archify.si/zh/ai-flowchart-generator', 'https://archify.si/ai-er-diagram-generator', 'https://archify.si/zh/ai-er-diagram-generator', 'https://archify.si/eraser-alternative', 'https://archify.si/zh/eraser-alternative', 'https://archify.si/lucidchart-alternative', 'https://archify.si/zh/lucidchart-alternative', 'https://archify.si/ai-uml-diagram-generator', 'https://archify.si/zh/ai-uml-diagram-generator', 'https://archify.si/codebase-architecture-diagram', 'https://archify.si/zh/codebase-architecture-diagram', 'https://archify.si/cursor-diagrams', 'https://archify.si/zh/cursor-diagrams', 'https://archify.si/architecture-diagram-examples', 'https://archify.si/zh/architecture-diagram-examples', 'https://archify.si/ai-sequence-diagram', 'https://archify.si/zh/ai-sequence-diagram', 'https://archify.si/claude-code-codex-diagrams', 'https://archify.si/zh/claude-code-codex-diagrams', 'https://archify.si/offline-edit-excalidraw-pptx', 'https://archify.si/zh/offline-edit-excalidraw-pptx', 'https://archify.si/pr-diff-ci-drift', 'https://archify.si/zh/pr-diff-ci-drift', 'https://archify.si/local-offline-private-codebase', 'https://archify.si/zh/local-offline-private-codebase', 'https://archify.si/benchmark', 'https://archify.si/zh/benchmark', 'https://archify.si/zh/agent-diagrams', 'https://archify.si/agent-diagrams#pr-diff', 'https://archify.si/zh/agent-diagrams#pr-diff']) {
    assert.ok(links.includes(url), `missing canonical entrypoint: ${url}`);
  }
  for (const link of links) {
    const url = new URL(link);
    assert.doesNotMatch(url.pathname, /\.html$/, `canonical link must omit .html: ${link}`);
    const relative = decodeURIComponent(url.pathname).replace(/^\//, '') || 'index.html';
    const target = path.resolve(output, relative);
    assert.ok(target.startsWith(`${output}${path.sep}`), `link escapes output: ${link}`);
    const candidates = [target, `${target}.html`, path.join(target, 'index.html')];
    assert.ok(candidates.some(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()), `canonical link has no built artifact: ${link}`);
  }
});
