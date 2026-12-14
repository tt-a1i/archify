import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const checker = path.join(skillRoot, 'scripts/check-render-output.mjs');
const cli = path.join(skillRoot, 'bin/archify.mjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-svg-path-checker-'));
const deadlineMs = process.platform === 'win32' ? 10000 : 3000;
let sequence = 0;
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

// 公共 CLI 会再启动 checker；超时必须结束我们自己的整棵进程树。
function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      encoding: 'utf8', windowsHide: true, timeout: 5000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && child.exitCode === null) {
      throw new Error(`taskkill failed: ${result.stderr || result.stdout}`);
    }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
}

async function check(t, body, { publicCli = false, rootAttrs = '', profile = 'showcase', env = {} } = {}) {
  const file = path.join(scratch, `${sequence++}.html`);
  fs.writeFileSync(file, `<!doctype html><html><body><svg viewBox="0 0 400 250" data-quality-profile="${profile}" ${rootAttrs}>${body}</svg></body></html>`);
  const args = publicCli ? [cli, 'check', file, '--json'] : [checker, file];
  return execute(t, args, body, deadlineMs, env);
}

async function execute(t, args, description, timeoutMs = deadlineMs, env = {}) {
  const child = spawn(process.execPath, args, {
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1', ...env },
  });
  let stdout = '', stderr = '', timedOut = false, exited = false, spawnError, cleanupError;
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.once('error', error => { spawnError = error; });
  const closed = new Promise(resolve => child.once('close', (code, signal) => {
    exited = true;
    resolve({ code, signal });
  }));
  const timer = setTimeout(() => {
    timedOut = true;
    try { killTree(child); } catch (error) { cleanupError = error; }
  }, timeoutMs);
  t.after(async () => {
    clearTimeout(timer);
    if (!exited) killTree(child);
    await closed;
  });
  const result = await closed;
  clearTimeout(timer);
  assert.ifError(spawnError);
  assert.ifError(cleanupError);
  assert.equal(timedOut, false, `路径检查在 ${timeoutMs}ms 内未退出，已终止进程树：${description}`);
  assert.equal(result.signal, null, stderr);
  assert.ok(stdout.trim(), `路径检查必须返回 JSON 回执：${stderr}`);
  return { ...result, receipt: JSON.parse(stdout), stderr };
}

function arrow(d, { id = 'route', from = 'a', to = 'b', extra = '' } = {}) {
  return `<path id="${id}" data-edge-id="${id}" data-edge-from="${from}" data-edge-to="${to}" d="${d}" class="a-default" marker-end="url(#arrowhead)" ${extra}/>`;
}

const normalChecks = ['single_svg', 'finite_svg', 'orthogonal_arrows', 'label_route_clearance',
  'relationship_crossings', 'relationship_corridors', 'container_border_runs', 'route_rhythm', 'legend_clearance'];

test('in-process checks keep path analyses and diagnostics local to each document', () => {
  const svg = (d) => `<svg viewBox="0 0 400 250" data-quality-profile="showcase">${arrow(d)}</svg>`;
  const valid = svg('M 20 40 H 200');
  const invalid = svg('M 20 40 C 60 40 160 40 200 40');
  const first = checkRenderOutputHtml(valid);
  assertPass({ code: 0, receipt: first });
  assert.equal(first.file, '<memory>');

  const rejected = checkRenderOutputHtml(invalid, { file: 'invalid.html' });
  assertPathError({ code: 1, receipt: rejected }, 'artifact/svg-path-unsupported');
  assert.equal(rejected.file, 'invalid.html');
  assert.deepEqual(checkRenderOutputHtml(valid), first);
  assert.equal(first.diagnostics, undefined);
});

function assertPass(result) {
  assert.equal(result.code, 0, JSON.stringify(result.receipt));
  assert.equal(result.receipt.ok, true);
  assert.deepEqual(result.receipt.checks.map(item => item.name), normalChecks, '正常产物仍保留原有九项检查');
}

test('artifact receipts hash the original bytes from files and stdin', () => {
  const html = '<svg viewBox="0 0 400 250"><title>Café 書 🐋';
  const suffix = '</title></svg>';
  const bytes = Buffer.concat([Buffer.from(html), Buffer.of(0xff), Buffer.from(suffix)]);
  const file = path.join(scratch, 'malformed-utf8.html');
  fs.writeFileSync(file, bytes);
  const expected = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  for (const input of [file, '--stdin']) {
    const result = spawnSync(process.execPath, [checker, input], { input: bytes, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assertPass({ code: result.status, receipt });
    assert.deepEqual(receipt.artifact, expected);
  }

  const decoded = bytes.toString('utf8');
  const normalized = Buffer.from(decoded);
  assert.deepEqual(checkRenderOutputHtml(decoded).artifact, {
    sha256: createHash('sha256').update(normalized).digest('hex'), bytes: normalized.length,
  });
});

function assertPathError(result, code, { role = 'relationship', pathIndex = 1, id = 'route' } = {}) {
  assert.equal(result.code, 1, JSON.stringify(result.receipt));
  assert.equal(result.receipt.ok, false);
  assert.equal(result.receipt.checks.find(item => item.name === 'svg_path_data')?.ok, false);
  const diagnostic = result.receipt.diagnostics?.find(item => item.code === code);
  assert.ok(diagnostic, JSON.stringify(result.receipt));
  assert.equal(diagnostic.subject.role, role);
  assert.equal(diagnostic.subject.pathIndex, pathIndex);
  assert.equal(diagnostic.subject.id, id);
  assert.ok(Number.isInteger(diagnostic.evidence.tokenOffset) && diagnostic.evidence.tokenOffset >= 0);
  assert.ok(diagnostic.evidence.reason);
  assert.ok(diagnostic.supportedFixes.length > 0);
}

for (const d of [
  'M 20', 'M 20 20 Q 30 30 40', 'M 20 20 L 100', 'M 20 20 L 100 M 200 20',
  'M 20 NaN', 'M 20 20 L 1e999 30', 'M 20 20 X 100 20', 'M 20 20 Z 7', 'M20 20L40,,20',
]) {
  test(`缺失、未知或非有限路径数据以诊断结束：${d}`, async t => {
    assertPathError(await check(t, arrow(d)), 'artifact/svg-path-malformed');
  });
}
for (const d of ['M20 20A40 40 0 0 1 100 100', 'M20 20C40 20 60 20 100 20']) {
  test(`合法但未支持的指令不能被当作其他指令继续读取：${d}`, async t => {
    assertPathError(await check(t, arrow(d)), 'artifact/svg-path-unsupported');
  });
}

test('公共 check CLI 有界返回路径诊断，不遗留其 checker 子进程', async t => {
  const result = await check(t, arrow('M20 20Q40 40 80'), { publicCli: true });
  assertPathError(result, 'artifact/svg-path-malformed');
});

test('路径诊断定位实际 path 元素并保留可修复的命令信息', async t => {
  const decoration = '<path d="M0 0C1 1 2 2 3 3"/>';
  const result = await check(t, decoration + arrow('M20 20A40 40 0 0 1 100 100'));
  assertPathError(result, 'artifact/svg-path-unsupported', { pathIndex: 2 });
  assert.equal(result.receipt.diagnostics.find(item => item.code === 'artifact/svg-path-unsupported').evidence.command, 'A');
  assert.equal(result.receipt.diagnostics.find(item => item.code === 'artifact/svg-path-unsupported').evidence.tokenOffset, 6);
});

test('大小写指数、小数、隐式重复和相对坐标保留同一条实际直线', async t => {
  const forms = ['M20 20L200 20', 'M2E1,2e1 2e2,2E1', 'm20 20h1.8e2',
    'M+20.0 +20.L2.0e2 20.', 'M20 20h80 100', 'M&#x20;20&#32;20H200'];
  let metrics;
  for (const d of forms) {
    const result = await check(t, arrow(d));
    assertPass(result);
    const actual = result.receipt.composition.metrics;
    if (!metrics) metrics = actual;
    assert.equal(actual.properCrossings, 0);
    assert.equal(actual.maxBends, 0);
    assert.equal(actual.minSegmentPx, metrics.minSegmentPx);
  }
});

test('正常二次曲线继续受检，不能为拒绝其他曲线而禁止已有 Q', async t => {
  assertPass(await check(t, arrow('M20 20L80 20Q100 20 100 40L100 120')));
  assertPass(await check(t, arrow('m20 20l60 0q20 0 20 20v80')));
});

test('readable-v2 的纯 Q 路线不消耗交叉关系对预算', async t => {
  const body = [
    arrow('M20 20Q40 40 60 20', { id: 'one', from: 'a', to: 'b' }),
    arrow('M20 60Q40 80 60 60', { id: 'two', from: 'c', to: 'd' }),
    arrow('M20 100Q40 120 60 100', { id: 'three', from: 'e', to: 'f' }),
  ].join('');
  const result = await check(t, body, {
    rootAttrs: 'data-layout-contract="readable-v2"',
    env: { ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS: '1' },
  });
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.properCrossings, 0);
});

test('readable-v2 的圆角前后直线不生成虚假跨越，采样点不成为微线段', async t => {
  const rounded = arrow('M20 20L80 20Q100 20 100 40L100 120');
  const other = arrow('M50 70H96', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Clear"><rect class="c-mask" x="84" y="64" width="8" height="12"/></g>';
  const result = await check(t, rounded + other + label, {
    publicCli: true, rootAttrs: 'data-layout-contract="readable-v2"',
  });
  assertPass(result);
  const metrics = result.receipt.composition.metrics;
  assert.equal(metrics.properCrossings, 0);
  assert.equal(metrics.labelRouteClearanceIssues, 0);
  assert.equal(metrics.maxBends, 1, 'a rounded right angle is still one visible turn');
  assert.equal(metrics.minSegmentPx, 46);
  assert.equal(metrics.microSegmentCount, 0);
});

test('rounded Workflow detours are measured from the painted path, ignoring stale points', () => {
  const path = 'M20 30H52Q60 30 60 38V92Q60 100 68 100H132Q140 100 140 92V38Q140 30 148 30H180';
  const edge = arrow(path, { extra: 'data-composition-points="20,30;180,30"' });
  const { composition } = checkRenderOutputHtml(`<svg viewBox="0 0 400 250" data-layout-contract="readable-v2">${edge}</svg>`);
  assert.equal(composition.metrics.maxBends, 4);
  assert.equal(composition.metrics.routesOverSuggestedBends, 1);
  assert.equal(composition.metrics.maxStretch, 1.875);
  assert.equal(composition.metrics.minSegmentPx, 32, 'segment lengths still use the visible straight portions');
  assert.equal(composition.metrics.microSegmentCount, 0);
  assert.deepEqual(composition.routeReview.detours.map(item => item.bends), [4]);
});

test('readable-v2 仍检出圆角后可见直线上的真实交叉', async t => {
  const result = await check(t, arrow('M20 20L80 20Q100 20 100 40L100 120')
    + arrow('M92 70H160', { id: 'other', from: 'c', to: 'd' }), {
    publicCli: true, rootAttrs: 'data-layout-contract="readable-v2"',
  });
  assert.equal(result.code, 1);
  assert.equal(result.receipt.checks.find(item => item.name === 'relationship_crossings').ok, false);
  assert.deepEqual(result.receipt.composition.issues.find(item => item.code === 'composition/proper-crossing').point, [100, 70]);
});

test('architecture checking finds a crossing at an exact rounded-corner sample', async t => {
  const result = await check(t, arrow('M20 20H92Q100 20 100 28V120')
    + arrow('M98 5V160', { id: 'other', from: 'c', to: 'd' }), {
    publicCli: true, rootAttrs: 'data-diagram-type="architecture"',
  });
  assert.equal(result.code, 1);
  const crossing = result.receipt.composition.issues.find(item => item.code === 'composition/proper-crossing');
  assert.deepEqual(crossing?.point, [98, 22]);
});

test('crossover underlays require an SVG length with no space before the unit', () => {
  const checkWidth = width => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-quality-profile="showcase">${[
      ['M20 60H200', 'left', 'a', 'b'], ['M100 20V120', 'right', 'c', 'd'],
    ].map(([d, id, from, to]) =>
      `<path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${width}" pointer-events="none"/>`
      + arrow(d, { id, from, to, extra: 'data-composition-crossover="halo" stroke-width="1.5"' }),
    ).join('')}</svg>`,
  );
  const valid = checkWidth(' 1cm ');
  assert.equal(valid.ok, true);
  assert.equal(valid.composition.metrics.resolvedCrossovers, 1);

  const decimal = checkWidth('5.5');
  const encoded = checkWidth('5&#46;5');
  assert.equal(decimal.ok, true);
  assert.equal(decimal.composition.metrics.resolvedCrossovers, 1);
  assert.equal(encoded.ok, true);
  assert.deepEqual(encoded.composition, decimal.composition);

  const invalid = checkWidth('1 cm');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.composition.metrics.properCrossings, 1);
  assert.equal(invalid.composition.metrics.resolvedCrossovers, 0);
});

test('showcase crossover halos resolve stroke percentages against the SVG viewport diagonal', () => {
  const checkWidths = (root, routeWidth, underlayWidth) => checkRenderOutputHtml(
    `<svg ${root} data-quality-profile="showcase">${[
      ['M20 50H80', 'left', 'a', 'b'], ['M50 20V80', 'right', 'c', 'd'],
    ].map(([d, id, from, to]) =>
      `<path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${underlayWidth}" pointer-events="none"/>`
      + arrow(d, { id, from, to, extra: `data-composition-crossover="halo" stroke-width="${routeWidth}"` }),
    ).join('')}</svg>`,
  );
  const square = 'viewBox="0 0 100 100"';
  const absolute = checkWidths(square, '1', '5');
  const percentage = checkWidths(square, '1%', '5%');
  assert.equal(absolute.ok, true);
  assert.equal(percentage.ok, true);
  assert.equal(percentage.composition.metrics.resolvedCrossovers, 1);
  assert.deepEqual(percentage.composition, absolute.composition);

  const rectangle = 'viewBox="0 0 120 90"';
  assert.equal(checkWidths(rectangle, '1%', '4%').composition.metrics.resolvedCrossovers, 1);
  assert.equal(checkWidths(rectangle, '1%', '3.7%').composition.metrics.properCrossings, 1);
  assert.equal(checkWidths('width="120px" height="90px"', '1%', '4%').composition.metrics.resolvedCrossovers, 1);
});

test('showcase crossover halos use the nearest SVG viewport and restore the outer viewport', () => {
  const crossing = [
    ['M5 25H45', 'left', 'a', 'b'], ['M25 5V45', 'right', 'c', 'd'],
  ].map(([d, id, from, to]) =>
    `<path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="3%" pointer-events="none"/>`
    + arrow(d, { id, from, to, extra: 'data-composition-crossover="halo" stroke-width="1%"' }),
  ).join('');
  const root = '<svg viewBox="0 0 400 400" data-quality-profile="showcase">';
  for (const viewport of ['viewBox="0 0 50 50"', 'width="50px" height="50px"', 'width="12.5%" height="12.5%"', 'width="5em" height="50"']) {
    const result = checkRenderOutputHtml(`${root}<svg ${viewport}>${crossing}</svg></svg>`);
    assert.equal(result.ok, false, viewport);
    assert.equal(result.composition.metrics.properCrossings, 1, viewport);
    assert.equal(result.composition.metrics.resolvedCrossovers, 0, viewport);
  }
  const outerCrossing = checkRenderOutputHtml(`${root}<svg width="50" height="50"/><svg width="50" height="50"></svg>${crossing}</svg>`);
  assert.equal(outerCrossing.ok, true);
  assert.equal(outerCrossing.composition.metrics.resolvedCrossovers, 1);
});

test('architecture checking flags a label over a neighboring arrowhead without requiring a shaft hit', async t => {
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="86.7" y="104.2" width="4" height="4"/></g>';
  const result = await check(t, arrow('M20 100H100') + another + label, {
    rootAttrs: 'data-diagram-type="architecture"', profile: 'standard',
  });
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.labelRouteClearanceIssues, 0);
  const issue = result.receipt.composition.issues.find(item => item.code === 'composition/label-arrowhead-mask');
  assert.equal(issue?.labelRelationship.id, 'other');
  assert.equal(issue?.otherRelationship.id, 'route');
});

test('a workflow caption can hide the arrow on its own short final turn', () => {
  const inspect = x => checkRenderOutputHtml(
    '<svg data-layout-contract="readable-v2" viewBox="0 0 240 200">'
    + arrow('M160 120H100V100', { extra: 'data-edge-key="1"' })
    + '<g data-edge-key="1" data-edge-from="a" data-edge-to="b" data-edge-label="Approve">'
    + `<rect x="${x}" y="101" width="76" height="14" class="c-mask c-pill"/></g></svg>`,
  ).composition;
  const masked = inspect(92);
  assert.equal(masked.metrics.arrowheadMasks, 1);
  const issue = masked.issues.find(item => item.code === 'composition/label-arrowhead-mask');
  assert.equal(issue.labelRelationship.id, 'route');
  assert.equal(issue.otherRelationship.id, 'route');
  assert.equal(inspect(112).metrics.arrowheadMasks, undefined);
});

test('foreground frame titles identify the covered arrowhead without inventing an edge label', () => {
  const title = '<g data-graph-role="structural-frame-label" data-composition-frame-kind="region" data-composition-frame-id="0" data-composition-frame-label="Workers">';
  const mask = '<rect data-graph-role="structural-frame-label-mask" x="86" y="92" width="34" height="16"/>';
  const inspect = group => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture">${arrow('M20 100H100')}${group}</svg>`,
  ).composition;
  const { metrics, issues } = inspect(title + mask + '</g>');
  assert.equal(metrics.arrowheadMasks, 1);
  const issue = issues.find(item => item.code === 'composition/frame-title-arrowhead-mask');
  assert.deepEqual(issue.frame, { kind: 'region', id: '0' });
  assert.equal(issue.label, 'Workers');
  assert.equal(issue.otherRelationship.id, 'route');
  assert.equal('labelRelationship' in issue, false);
  const behind = checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture">${title}${mask}</g>${arrow('M20 100H100')}</svg>`,
  ).composition;
  assert.equal(behind.metrics.arrowheadMasks, undefined);
  assert.equal(inspect(title + '</g><g>' + mask + '</g>').metrics.arrowheadMasks, undefined);
  assert.equal(inspect(title + mask.replace('y="92"', 'y="120"') + '</g>').metrics.arrowheadMasks, undefined);
});

test('arrowhead mask checks read scales from SVG marker elements', () => {
  const route = arrow('M 10 30 L 100 30');
  const another = arrow('M 60 145 H 160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="81" y="34.2" width="4" height="4"/></g>';
  const marker = '<marker id="arrowhead" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="20" markerHeight="14" refX="9" refY="3.5" orient="auto"><polygon points="0,0 10,3.5 0,7"/></marker>';
  const smaller = marker.replace('markerWidth="20" markerHeight="14"', 'markerWidth="1" markerHeight="0.7"');
  const masks = (definitions, extra = '') => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture"><defs>${definitions}</defs>${extra}${route}${another}${label}</svg>`,
  ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const expected = masks(marker);
  assert.equal(expected.length, 1);
  assert.equal(expected[0].otherRelationship.id, 'route');
  for (const viewBox of ['0,0,10,7', ' -0 , +0\n1E1 7. ', '0&#x2c;0&#32;10,&#55;']) {
    assert.deepEqual(masks(marker.replace('0 0 10 7', viewBox)), expected, viewBox);
  }
  for (const points of [
    '0,0 10,3.50 0,7', '0\t+0 1e1,.35E1 -0,7.', '0,0 10,3&#46;5 0&#x2c;7',
    '10 3.5, 0 7, 0 0', '0 0, 0 7, 10 3.5', '10 3.5, 0 7, 0 0, 10 3.5',
  ]) {
    assert.deepEqual(masks(marker.replace('0,0 10,3.5 0,7', points)), expected, points);
  }
  for (const viewBox of [',0 0 10 7', '0 0 10 7,', '0,,0 10 7', '0 0 +10+7', '0 0 0xA 7', '0 0 1e999 7', '0 0 10']) {
    assert.deepEqual(masks(marker.replace('0 0 10 7', viewBox)), [], viewBox);
  }
  for (const points of [
    ',0 0 10 3.5 0 7', '0 0 10 3.5 0 7,', '0, ,0 10 3.5 0 7', '0 0 10 3.5 0 7 1', '0 0 10 junk 0 7',
    '0 0 10 3.5 0 0', '0 0 10 3.5 0 7 1 1',
  ]) {
    assert.deepEqual(masks(marker.replace('0,0 10,3.5 0,7', points)), [], points);
  }
  assert.deepEqual(masks(smaller), []);
  assert.deepEqual(masks(marker, `<!-- ${smaller} -->`), expected);
  assert.deepEqual(masks(marker, `<![CDATA[${smaller}]]>`), expected);
  assert.deepEqual(masks(marker, `<g data-note='${smaller}'/>`), expected);
  assert.deepEqual(masks(marker, `<desc>${smaller.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</desc>`), expected);
  assert.deepEqual(masks(marker.replace('<marker ', '<marker data-note="a > b" ')), expected);
  assert.deepEqual(masks(marker.replace('<marker ', '<marker data-note="&#34; &#60;path/>" ')), expected);
});

test('arrowhead mask checks honor the marker reference point and orientation', () => {
  const route = arrow('M10 30H100');
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const marker = (refX, refY, orient) => `<marker id="arrowhead" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="20" markerHeight="14" refX="${refX}" refY="${refY}" orient="${orient}"><polygon points="0,0 10,3.5 0,7"/></marker>`;
  const masks = (definition, x, y, targetRoute = route) => {
    const label = `<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="${x}" y="${y}" width="4" height="4"/></g>`;
    return checkRenderOutputHtml(
      `<svg viewBox="0 0 400 250" data-diagram-type="architecture"><defs>${definition}</defs>${targetRoute}${another}${label}</svg>`,
    ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask')
      .map(issue => issue.otherRelationship.id);
  };
  const shifted = marker('0', '3.5', 'auto');
  const atTip = marker('9', '3.5', 'auto');
  assert.deepEqual(masks(atTip, 81, 34.2), ['route']);
  assert.deepEqual(masks(marker('90%', '50%', 'auto'), 81, 34.2), masks(atTip, 81, 34.2));
  assert.deepEqual(masks(marker(' +9e1&#37; ', '5.0E1%', 'aut&#111;'), 81, 34.2), ['route']);
  assert.deepEqual(masks(marker('90 %', '50%', 'auto'), 81, 34.2), []);
  const withoutViewBox = definition => definition.replace(' viewBox="0 0 10 7"', '');
  assert.deepEqual(masks(withoutViewBox(atTip), 91, 32), ['route']);
  assert.deepEqual(masks(withoutViewBox(marker('2.25%', '1.4%', 'auto')), 91, 32), ['route']);
  const unscaled = withoutViewBox(shifted);
  assert.deepEqual(masks(unscaled, 107, 29), ['route']);
  assert.deepEqual(masks(unscaled.replace('markerWidth="20"', 'markerWidth="5"'), 107, 29), []);
  assert.deepEqual(masks(shifted, 81, 34.2), []);
  assert.deepEqual(masks(shifted, 108, 31), ['route']);
  assert.deepEqual(masks(shifted, 124, 31), []);
  assert.deepEqual(masks(shifted.replace('userSpaceOnUse', 'strokeWidth'), 124, 31), ['route']);
  assert.deepEqual(masks(shifted.replace('userSpaceOnUse', 'stroke&#87;idth'), 124, 31), ['route']);
  const shorter = shifted.replace('markerHeight="14"', 'markerHeight="7"');
  assert.deepEqual(masks(shorter, 108, 29), ['route']);
  assert.deepEqual(masks(shorter, 108, 33), []);
  assert.deepEqual(masks(shorter, 115, 29), []);
  const withAspectRatio = (definition, value) => definition.replace('<marker ', `<marker preserveAspectRatio="${value}" `);
  for (const value of ['none', ' defer\nnone slice ']) {
    assert.deepEqual(masks(withAspectRatio(shorter, value), 115, 29), ['route'], value);
  }
  assert.deepEqual(masks(withAspectRatio(shorter, 'xMaxYMin'), 115, 29), []);
  for (const value of ['', 'defer', 'xMiddleYMid meet', 'xMidYMid stretch', 'none meet slice']) {
    assert.deepEqual(masks(withAspectRatio(shorter, value), 108, 29), [], value);
  }
  const centeredSlice = withAspectRatio(shorter, 'xMidYMid slice');
  assert.deepEqual(masks(centeredSlice, 115, 29), ['route']);
  assert.deepEqual(masks(centeredSlice, 117, 23), []);
  assert.deepEqual(masks(centeredSlice, 101, 22), []);
  assert.deepEqual(masks(withAspectRatio(shorter, 'xMidYMin slice'), 101, 22), ['route']);
  for (const [overflow, expected] of [['visible', ['route']], [' ViSiBlE ', ['route']], ['vis&#105;ble', ['route']], ['scroll', []]]) {
    assert.deepEqual(masks(centeredSlice.replace('<marker ', `<marker overflow="${overflow}" `), 101, 22), expected, overflow);
  }
  const tall = shifted.replace('markerWidth="20"', 'markerWidth="10"');
  // Clipping the tip makes a quadrilateral. The second mask crosses only its bounds.
  const clippedTip = withAspectRatio(tall, 'xMinYMid slice');
  assert.deepEqual(masks(clippedTip, 108, 29), ['route']);
  assert.deepEqual(masks(clippedTip, 109, 22), []);
  assert.deepEqual(masks(clippedTip, 115, 29), []);
  assert.deepEqual(masks(withAspectRatio(tall, 'xMaxYMid slice'), 115, 29), ['route']);
  assert.deepEqual(masks(withAspectRatio(tall, 'xMaxYMid&#32;slice'), 115, 29), ['route']);
  assert.deepEqual(masks(marker('left', 'top', 'auto-start-reverse'), 108, 38), ['route']);
  assert.deepEqual(masks(marker('le&#102;t', 't&#111;p', 'auto-start-reverse'), 108, 38), ['route']);
  assert.deepEqual(masks(shifted, 108, 38), []);
  for (const orient of ['90', '90deg', '9&#48;deg', '1.5708rad', '100grad', '0.25turn']) {
    const rotated = marker('0px', '3.5px', orient);
    assert.deepEqual(masks(rotated, 100, 38), ['route'], orient);
    assert.deepEqual(masks(rotated, 108, 31), [], orient);
  }
  assert.deepEqual(masks(marker('0', '3.5', '90 deg'), 100, 38), []);
  assert.deepEqual(masks(marker('0', '3.5', '90 deg'), 81, 34.2), []);
  assert.deepEqual(masks(marker('9', 'invalid', 'auto'), 81, 34.2), []);
  const otherViewBox = marker('9', '3.5', 'auto').replace('viewBox="0 0 10 7"', 'viewBox="0 0 20 14"');
  assert.deepEqual(masks(otherViewBox, 81, 34.2), []);

  const defaults = '<marker id="arrowhead" viewBox="0 0 10 7"><polygon points="0,0 10,3.5 0,7"/></marker>';
  const vertical = arrow('M100 10V30');
  assert.deepEqual(masks(defaults, 102, 30, vertical), ['route']);
  assert.deepEqual(masks(defaults, 105, 30, vertical), []);
});

test('arrowhead mask checks resolve absolute and percentage SVG lengths and skip invalid marker dimensions', () => {
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="84" y="34.2" width="4" height="4"/></g>';
  const marker = (width, height) => `<marker id="arrowhead" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="${width}" markerHeight="${height}" refX="9" refY="3.5" orient="auto"><polygon points="0,0 10,3.5 0,7"/></marker>`;
  const masks = (definition, strokeWidth) => {
    const route = arrow('M10 30H100', { extra: strokeWidth ? `stroke-width="${strokeWidth}"` : '' });
    return checkRenderOutputHtml(
      `<svg viewBox="0 0 400 250" data-diagram-type="architecture"><defs>${definition}</defs>${route}${another}${label}</svg>`,
    ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  };
  const expected = masks(marker('15', '10.5'), '0.5');
  assert.equal(expected.length, 1);
  assert.equal(expected[0].otherRelationship.id, 'route');
  assert.deepEqual(masks('', '0.5'), []);
  const equivalentLengths = [
    ['0.15625in', '0.109375in'], [' +1.5E1PX ', '10.5px'], ['0.396875cm', '0.2778125cm'],
    ['3.96875mm', '2.778125mm'], ['15.875q', '11.1125q'], ['11.25pt', '7.875pt'], ['.9375pc', '.65625pc'],
    ['3.75%', '4.2%'],
  ];
  for (const [width, height] of equivalentLengths) {
    assert.deepEqual(masks(marker(width, height), '0.5'), expected, `${width} × ${height}`);
  }
  const fallback = masks('');
  assert.deepEqual(fallback, expected);
  for (const [width, height] of [['1.5em', '1.05em'], ['15px junk', '10.5px junk'], ['15 px', '10.5px'], ['15', '0'], ['15', '0%']]) {
    assert.deepEqual(masks(marker(width, height)), [], `${width} × ${height}`);
  }
  const standard = marker('10', '7').replace(' markerUnits="userSpaceOnUse" viewBox="0 0 10 7"', '');
  assert.deepEqual(masks(standard, '1.5'), expected);
  const larger = standard.replace('markerWidth="10"', 'markerWidth="11"');
  assert.deepEqual(masks(larger, '1.5'), expected);
  const narrow = standard.replace('markerWidth="10"', 'markerWidth="5"');
  assert.deepEqual(masks(narrow, '1.5'), expected);
  const short = narrow.replace('markerHeight="7"', 'markerHeight="5"');
  assert.deepEqual(masks(short, '1.5'), []);
  assert.deepEqual(masks(short.replace('<marker ', '<marker overflow="vis&#105;ble" '), '1.5'), expected);
  assert.deepEqual(masks(standard, '0.5'), []);
  assert.deepEqual(masks(standard, '0.15%'), []);
  assert.deepEqual(masks('', '1.5'), expected);
  assert.deepEqual(masks('', '0.015625in'), expected);
  assert.deepEqual(masks('', '0.15em'), fallback);
});

test('arrowhead mask checks resolve marker percentages in the nearest SVG viewport', () => {
  const route = arrow('M10 30H100', { extra: 'stroke-width="1.5"' });
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="84" y="34.2" width="4" height="4"/></g>';
  const marker = (width, height, refX, refY) => `<marker id="arrowhead" markerWidth="${width}" markerHeight="${height}" refX="${refX}" refY="${refY}" orient="auto"><polygon points="0 0, 10 3.5, 0 7"/></marker>`;
  const masks = definitions => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture">${definitions}${route}${another}${label}</svg>`,
  ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const expected = masks(`<defs>${marker(10, 7, 9, 3.5)}</defs>`);
  assert.equal(expected.length, 1);
  const percentages = `<defs>${marker('20%', '14%', '18%', '7%')}</defs>`;
  assert.deepEqual(masks(`<svg viewBox="0 0 50 50">${percentages}</svg>`), expected);
  assert.deepEqual(masks(`<SVG viewbox="0 0 50 50" viewBox="0 0 400 250">${percentages}</SVG>`), expected);
  assert.deepEqual(masks(`<SVG WIDTH="50" width="400" HEIGHT="50" height="250">${percentages}</SVG>`), expected);
  assert.deepEqual(masks(`<svg viewBox="0 0 50 50"></svg>${percentages}`), []);
});

test('arrowhead mask checks use HTML SVG name casing and keep the first duplicate attribute', () => {
  const route = arrow('M10 30H100', { extra: 'stroke-width="0.5"' });
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="84" y="32" width="4" height="4"/></g>';
  const masks = definition => {
    const result = checkRenderOutputHtml(
      `<svg viewBox="0 0 400 250" data-diagram-type="architecture"><defs>${definition}</defs>${route}${another}${label}</svg>`,
    );
    assert.equal(result.checks.find(({ name }) => name === 'finite_svg').ok, true);
    return result.composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  };
  const contents = '<g><title>Arrow</title><polygon points="0 0, 10 3.5, 0 7"><desc/></polygon><metadata/></g>';
  const canonical = '<marker id="arrowhead" markerWidth="20" markerHeight="7" refX="9" refY="3.5" viewBox="0 0 10 7" preserveAspectRatio="none" markerUnits="userSpaceOnUse" orient="auto"';
  const lowercase = '<marker id="arrowhead" markerwidth="20" markerheight="7" refx="9" refy="3.5" viewbox="0 0 10 7" preserveaspectratio="none" markerunits="userSpaceOnUse" orient="auto"';
  const expected = masks(`${canonical}>${contents}</marker>`);
  assert.equal(expected.length, 1);
  assert.deepEqual(masks(`${lowercase}>${contents}</marker>`), expected);
  assert.deepEqual(masks(`${lowercase} MARKERWIDTH="NaN" markerHeight="0" refX="0" refY="0" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid" markerUnits="strokeWidth" ORIENT="90" ID="ignored">${contents}</marker>`), expected);
  const uppercaseMarkup = `${lowercase}>${contents}</marker>`.replace(/<\/?[a-z]+|[a-z]+(?==")/g, name => name.toUpperCase());
  assert.deepEqual(masks(uppercaseMarkup), expected);
  assert.deepEqual(masks(`${lowercase}>${contents.replace('><desc', ' POINTS="1 1, 2 2, 3 1"><desc')}</marker>`), expected);
  assert.deepEqual(masks(`${lowercase}>${contents.replace('points=', 'POINTS points=')}</marker>`), []);
});

test('arrowhead mask checks accept plain groups, both SVG polygon closing forms, and descriptive children', () => {
  const route = arrow('M10 30H100');
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="88" y="34.2" width="4" height="4"/></g>';
  const marker = '<marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto"';
  const polygon = '<polygon points="0 0, 10 3.5, 0 7"';
  const masks = definition => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture"><defs>${definition}</defs>${route}${another}${label}</svg>`,
  ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const expected = masks(`${marker}>${polygon}/></marker>`);
  assert.equal(expected.length, 1);
  assert.equal(expected[0].otherRelationship.id, 'route');
  for (const attrs of ['', ' viewBox="0 0 10 7"']) {
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}></polygon></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><g>${polygon}/></g></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><g><title>Arrow</title><g>${polygon}/></g><desc/></g></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><g visibility="visible" opacity="1" data-note="arrow">${polygon}/></g></marker>`), expected);
    for (const groupAttrs of ['transform="translate(20 0)"', 'display="none"', 'visibility="hidden"', 'opacity="0"', 'hidden', 'style="display: none"']) {
      assert.deepEqual(masks(`${marker}${attrs}><g ${groupAttrs}>${polygon}/></g></marker>`), [], groupAttrs);
    }
    assert.deepEqual(masks(`${marker}${attrs}><g>${polygon}/><path/></g></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}>\n<!-- <path/> --><![CDATA[<path/>]]>\n${polygon}>\n<!-- <path/> -->\n</polygon><!-- <path/> --></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><title>Direction</title>${polygon}/></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><desc/>${polygon}/><metadata>Notes <g><path/></g></metadata><desc>End</desc></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><metadata><metadata>Notes</metadata><path/></metadata>${polygon}/><title/></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}><title>Direction</title>Stray text${polygon}/></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}/><desc>End</desc><path/></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}>text</polygon></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}><title>Arrow</title></polygon></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}><desc/><metadata><path/></metadata></polygon></marker>`), expected);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}><title>Arrow</title><path/></polygon></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}>${polygon}></polygon><path/></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}><path/></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}></marker>`), []);
    assert.deepEqual(masks(`${marker}${attrs}/><marker id="unrelated">${polygon}/></marker>`), []);
  }
});

test('arrowhead mask checks account for inherited paint and skip unsupported paint and geometry', () => {
  const route = arrow('M10 30H100');
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  // The mask is entirely inside the triangle and clears every edge of a thin outline.
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="87" y="33" width="1" height="1"/></g>';
  const masks = (marker = '', group = '', polygon = '', { svg = '', outer = '', defs = '' } = {}) => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-diagram-type="architecture" ${svg}><g ${outer}><defs ${defs}>
      <marker id="arrowhead" markerWidth="20" markerHeight="14" viewBox="0 0 10 7" markerUnits="userSpaceOnUse" refX="9" refY="3.5" orient="auto" ${marker}>
        <g ${group}><polygon points="0 0, 10 3.5, 0 7" ${polygon}/></g>
      </marker>
    </defs></g>${route}${another}${label}</svg>`,
  ).composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const expected = masks();
  assert.equal(expected.length, 1);
  for (const place of [attrs => [attrs], attrs => ['', attrs], attrs => ['', '', attrs]]) {
    for (const attrs of [
      'visibility="hidden"', 'visibility="collapse"', 'opacity="0%"',
      'style="visibility: Collapse"', 'style="opacity: 0"',
      'fill="none"', 'fill-opacity="0"', 'fill="none" stroke="red" stroke-opacity="0"',
      'fill="none" stroke="red" stroke-width="0.1"', 'stroke="red" stroke-width="4"',
      'stroke="red" stroke-width="1em"',
      'transform="translate(40 0)"', 'clip-path="url(#clip)"', 'mask="url(#mask)"',
      'style="transform: translate(40px, 0)"', 'style="clip-path: circle(3px)"', 'style="d: path(\'M 0 0\')"',
      'style="translate: 40px"', 'style="mask-image: url(#mask)"', 'style="stroke-dasharray: 1 2"',
      'style="fill: revert"', 'visibility="revert-layer"', 'style="fill: var(--broken"', 'style="fill none"',
      String.raw`style="tr\61 nsform: translate(40px)"`, String.raw`style="fill: re\76 ert-layer"`,
    ]) {
      assert.deepEqual(masks(...place(attrs)), [], attrs);
    }
    assert.deepEqual(masks(...place('fill="var(--arrow)" class="m-default" data-note="arrow"')), expected);
    const metadata = 'role="presentation" focusable="false" tabindex="-1" xml:lang="en" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="pointer-events: none; --note: &quot;a;b&quot;; --custom: { a: 1; }"';
    assert.deepEqual(masks(...place(metadata)), expected, metadata);
  }
  for (const display of ['DISPLAY="none"', 'style="display: none"']) {
    assert.deepEqual(masks(display), expected, display);
    assert.deepEqual(masks('', display), [], display);
    assert.deepEqual(masks('', '', display), [], display);
    assert.deepEqual(masks('', '', '', { outer: display }), expected, display);
    assert.deepEqual(masks('', '', '', { defs: display }), [], display);
  }
  assert.deepEqual(masks('display="none"', 'display="inherit"'), []);
  assert.deepEqual(masks('', '', '', { outer: 'opacity="0"', defs: 'opacity="0"' }), expected);
  assert.deepEqual(masks('opacity="inherit"', '', '', { defs: 'opacity="0"' }), []);
  assert.deepEqual(masks('', '', '', {
    outer: 'transform="translate(40 0)" style="clip-path: inset(100%)"',
    defs: 'filter="opacity(0)"',
  }), expected);
  assert.deepEqual(masks('', '', '', { svg: 'fill="none"' }), []);
  assert.deepEqual(masks('', '', '', { defs: 'fill="none"' }), []);
  assert.deepEqual(masks('', '', '', { outer: 'visibility="hidden"' }), []);
  assert.deepEqual(masks('', '', 'visibility="visible"', { outer: 'visibility="hidden"' }), expected);
  assert.deepEqual(masks('', '', '', { defs: 'fill-opacity="0" stroke="red" stroke-opacity="0"' }), []);
  assert.deepEqual(masks('', '', '', { defs: 'stroke="red" stroke-width="0"' }), expected);
  assert.deepEqual(masks('', '', '', { defs: 'stroke="red" stroke-width="2"' }), []);
  assert.deepEqual(masks('', '', '', { defs: 'color="#f000" fill="currentColor"' }), []);
  assert.deepEqual(masks('', '', 'color="red"', { defs: 'color="#f000" fill="currentColor"' }), expected);

  for (const color of [
    'rgba(255,0,0,0)', 'rgb(255 0 0 / 0)', 'rgb(255 0 0 / 0%)', 'rgb(255 0 0 / none)',
    '#0000', '#ff000000', 'hsla(0, 100%, 50%, 0)', 'hsl(0 100% 50% / -0.5)',
  ]) {
    assert.deepEqual(masks('', '', `fill="${color}"`), [], color);
    assert.deepEqual(masks('', '', `stroke="${color}"`), expected, color);
  }
  for (const color of [
    'rgba(255,0,0,1)', 'rgb(255 0 0 / 50%)', 'hsl(.5turn 100% 50%)', '#0001', '#ff000001',
    'rebeccapurple', 'var(--arrow, red)',
  ]) {
    assert.deepEqual(masks('', '', `fill="${color}"`), expected, color);
  }
  for (const color of [
    'url(#gradient)', 'color(srgb 1 0 0)', 'oklch(60% 0.2 30)', 'color-mix(in srgb, red, blue)',
    'context-stroke', 'context-fill', 'notacolor', '#12345', 'var(--arrow, #0000)',
    'rgba(no,0,0,1)', 'rgb(100%, 0, 0)', 'rgb(1 2 3 / 0 / 1)', 'hsl(0, 100, 50, 1)',
  ]) {
    assert.deepEqual(masks('', '', `fill="${color}"`), [], color);
  }

  assert.deepEqual(masks('visibility="collapse"', 'visibility="hidden"', 'visibility="visible"'), expected);
  assert.deepEqual(masks('visibility="hidden"', '', 'visibility="hidden" style="visibility: visible"'), expected);
  assert.deepEqual(masks('opacity="0"', '', 'opacity="1"'), []);
  assert.deepEqual(masks('', 'display="none"', 'display="inline"'), []);
  assert.deepEqual(masks('fill="none"', 'fill-opacity="0"', 'fill="var(--arrow)" fill-opacity="1"'), expected);
  assert.deepEqual(masks('', '', 'fill-opacity="0" stroke="red"'), []);
  for (const width of ['0', '-0.1']) {
    assert.deepEqual(masks('', '', `stroke="red" stroke-width="${width}"`), expected, width);
    assert.deepEqual(masks('', '', `fill="none" stroke="red" stroke-width="${width}"`), [], width);
  }
  assert.deepEqual(masks('', '', 'stroke="red" stroke-opacity="0" stroke-width="1em"'), expected);
  assert.deepEqual(masks('', '', 'display="inline" DISPLAY="none"'), expected);
  assert.deepEqual(masks('', '', 'style="display: inline; display: none !important; display: inline"'), []);
  assert.deepEqual(masks('', '', 'display="none" style="display: inline"'), expected);
});

test('arrowhead mask checks use the final SVG subpath and default to a rightward marker', () => {
  const another = arrow('M60 145H160', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Return"><rect class="c-mask" x="86.7" y="34.2" width="4" height="4"/></g>';
  const masks = route => checkRenderOutputHtml(`<svg viewBox="0 0 400 250" data-diagram-type="architecture">${route}${another}${label}</svg>`)
    .composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const expected = masks(arrow('M 10 30 L 100 30'));
  assert.equal(expected.length, 1);
  assert.equal(expected[0].otherRelationship.id, 'route');
  for (const d of ['M 10 30 L 100 30 L 100 30', 'M 10 30 Q 100 30 100 30', 'M 10 30 L 100 30 Q 100 30 100 30']) {
    assert.deepEqual(masks(arrow(d)), expected, d);
  }
  const attributes = 'data-edge-id="route" data-edge-from="a" data-edge-to="b" class="a-default" marker-end="url(#arrowhead)"';
  assert.deepEqual(masks(`<line ${attributes} x1="10" y1="30" x2="100" y2="30"/>`), expected);
  assert.deepEqual(masks(`<line ${attributes} x1="100" y1="30" x2="100" y2="30"/>`), expected);
  assert.deepEqual(masks(`<polyline ${attributes} points="10,30 100,30 100,30"/>`), []);
  assert.deepEqual(masks(arrow('M 10 30 L 100 30 M 100 30 L 100 30')), expected);
  assert.deepEqual(masks(arrow('M 150 30 L 100 30 M 100 30 L 100 30')), expected);
  assert.deepEqual(masks(arrow('M 10 30 L 100 30 M 300 200 L 300 200')), []);
  assert.deepEqual(masks(arrow('M 100 30')), []);
});

const disconnected = 'M20 20L100 20M100 100L200 100';
const acrossGap = arrow('M80 60L120 60', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
for (const rootAttrs of ['', 'data-layout-contract="readable-v2"']) {
  test(`多个 M 不产生虚构的交叉、转弯或遮挡：${rootAttrs || 'legacy'}`, async t => {
    const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Gap label"><rect class="c-mask" x="90" y="50" width="20" height="20"/></g>';
    const result = await check(t, arrow(disconnected) + acrossGap + label, { rootAttrs });
    assertPass(result);
    const metrics = result.receipt.composition.metrics;
    assert.equal(metrics.properCrossings, 0);
    assert.equal(metrics.labelRouteClearanceIssues, 0);
    assert.equal(metrics.maxBends, 0);
    assert.equal(metrics.microSegmentCount, 0);
  });
  test(`路径元数据不能跨越可见子路径断点：${rootAttrs || 'legacy'}`, async t => {
    const metadata = 'data-composition-points="20,20;100,20;100,100;200,100"';
    const result = await check(t, arrow(disconnected, { extra: metadata }) + acrossGap, { rootAttrs });
    assertPass(result);
    assert.equal(result.receipt.composition.metrics.maxBends, 0);
  });
  test(`真实连续路径交叉仍然失败：${rootAttrs || 'legacy'}`, async t => {
    const result = await check(t, arrow('M20 20L100 20L100 100L200 100') + acrossGap, { rootAttrs });
    assert.equal(result.code, 1);
    assert.equal(result.receipt.checks.find(item => item.name === 'relationship_crossings').ok, false);
    assert.deepEqual(result.receipt.composition.issues.find(item => item.code === 'composition/proper-crossing').point, [100, 60]);
  });
}

test('drawn crossings follow complete subpaths without inventing ink at a moveto or a shared terminal', async t => {
  const first = arrow('M20 20H80M120 20H240', { id: 'a', from: 'first', to: 'hub' });
  const second = arrow('M100 10V50M240 60V20', { id: 'b', from: 'second', to: 'hub' });
  const result = await check(t, first + second);
  assert.equal(result.receipt.composition.metrics.rawCrossings, 0);
  const crossing = arrow('M170 10V60M170 60V10', { id: 'b', from: 'second', to: 'hub' });
  const repeated = await check(t, first + crossing);
  assert.equal(repeated.receipt.composition.metrics.rawCrossings, 1);
  const capped = await check(t, first + crossing, { env: { ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS: '1' } });
  assert.equal(capped.receipt.composition.metrics.rawCrossings, null);
  assert.equal(capped.code, repeated.code);
});

test('drawn review follows markerless ER trunks without counting a branch junction or inventing an endpoint', () => {
  const erd = body => checkRenderOutputHtml(`<svg data-erd-ui="cards" viewBox="0 0 400 250">${body}</svg>`);
  const trunk = '<path data-er-trunk="" class="a-default" d="M120 10V200" data-composition-points="10,10;10,200"/>';
  const branch = arrow('M40 80H120M120 140H230', { id: 'branch' });
  const crossing = arrow('M40 100H230', { id: 'crossing', from: 'c', to: 'd' });
  assert.equal(erd(trunk + branch).composition.metrics.rawCrossings, 0);
  const { composition, ok } = erd(trunk + branch + crossing);
  assert.equal(ok, true);
  assert.equal(composition.metrics.properCrossings, 0);
  assert.equal(composition.metrics.rawCrossings, 1);
  const [hit] = composition.routeReview.crossings;
  assert.deepEqual(hit.point, [120, 100]);
  assert.deepEqual(hit.left, { kind: 'erd-trunk', artifactPathIndex: 1 });
  assert.equal(hit.right.id, 'crossing');
  assert.equal(hit.right.collectionIndex, 1);
  const broken = erd(trunk.replace('M120 10V200', 'M120 10C30 40 20 10 10 200') + crossing);
  assert.equal(broken.composition.metrics.rawCrossings, null);
  const member = (id, start, end) => arrow(`M40 ${start}H120M120 ${end}H230`, {
    id, from: 'orders', to: id, extra: 'data-er-ends="many one" marker-start="url(#many)"',
  });
  const bundled = trunk + member('account', 20, 70) + member('invoice', 160, 90);
  const trace = erd(bundled + crossing).composition.routeReview.crossings[0];
  assert.deepEqual(trace.left.members.map(({ id, from, to, collectionIndex }) => [id, from, to, collectionIndex]),
    [['invoice', 'orders', 'invoice', 1]]);
  const bridge = erd(bundled + crossing.replace('M40 100', 'M40 80')).composition.routeReview.crossings[0];
  assert.equal(bridge.left.members, undefined, 'the short bridge between separate branches has no relationship of its own');
});

test('Class start markers and unmarked Tree edges contribute to review geometry, decorative paths do not', () => {
  const path = (d, attrs, from, key) =>
    `<path class="a-default" data-edge-from="${from}" data-edge-to="hub" data-edge-key="${key}" ${attrs} d="${d}"/>`;
  for (const attributes of ['data-class-relationship="composition" marker-start="url(#diamond)"', 'data-tree-ancestors="root"']) {
    const body = path('M10 120H220', attributes, 'a', 3) + path('M50 40V180H170V40', attributes, 'b', 5)
      + '<path class="a-default" d="M130 40V200"/>';
    const { composition, ok } = checkRenderOutputHtml(`<svg viewBox="0 0 400 250">${body}</svg>`);
    assert.equal(ok, true);
    assert.equal(composition.metrics.rawCrossings, 2);
    assert.equal(composition.metrics.maxBends, 2);
    const [hit] = composition.routeReview.crossings;
    assert.deepEqual([hit.left.collectionIndex, hit.right.collectionIndex, hit.sharedNode], [3, 5, 'hub']);
    const mixed = checkRenderOutputHtml(`<svg viewBox="0 0 400 250">${path('M10 120H220', attributes, 'a', 3)}${arrow('M50 20V180', { from: 'x', to: 'y' })}</svg>`);
    const [pair] = mixed.composition.routeReview.crossings;
    assert.deepEqual([pair.left.artifactIndex, pair.right.artifactIndex], [1, 2]);
  }
});

test('交叉分析预算耗尽时以失败回执结束，不把未完成检查当作通过', async t => {
  const body = [
    arrow('M20 20H80', { id: 'one', from: 'a', to: 'b' }),
    arrow('M20 60H80', { id: 'two', from: 'c', to: 'd' }),
    arrow('M20 100H80', { id: 'three', from: 'e', to: 'f' }),
  ].join('');
  const result = await check(t, body, {
    env: { ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS: '1' },
  });
  assert.equal(result.code, 1);
  assert.equal(result.receipt.composition.metrics.rawCrossings, null);
  const crossingCheck = result.receipt.checks.find(item => item.name === 'relationship_crossings');
  assert.equal(crossingCheck.ok, false);
  assert.match(crossingCheck.details.join('\n'), /crossing-analysis-budget.*limit 1/);
  assert.equal(
    result.receipt.composition.issues.find(item => item.code === 'composition/crossing-analysis-budget')?.attemptedPairs,
    1,
  );
  assert.match(
    result.receipt.composition.issues.find(item => item.code === 'composition/crossing-analysis-budget')?.supportedFixes?.join('\n') || '',
    /ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS/,
  );
});

test('交叉分析关系对预算只接受安全正整数环境变量', async t => {
  // 318 relationships produce 50,403 eligible pairs, so invalid overrides
  // must fall back to the production 50,000-pair limit rather than merely
  // differing from an explicitly tiny valid override.
  // Spread the routes across the canvas so the checker spends its budget
  // on eligible pairs without reporting thousands of unrelated overlaps.
  const body = Array.from({ length: 318 }, (_, index) => {
    const x = 8 + (index % 18) * 22;
    const y = 8 + Math.floor(index / 18) * 13;
    return arrow(`M${x} ${y}H${x + 12}`, {
      id: `fallback-${index}`,
      from: `source-${index}`,
      to: `target-${index}`,
    });
  }).join('');
  for (const [value, expectedLimit] of [
    ['', 50_000],
    ['not-a-number', 50_000],
    ['0', 50_000],
    ['1.5', 50_000],
    ['9007199254740992', 50_000],
    ['1', 1],
  ]) {
    const result = await check(t, body, {
      env: { ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS: value },
    });
    assert.equal(result.code, 1);
    const issue = result.receipt.composition.issues.find(item => item.code === 'composition/crossing-analysis-budget');
    assert.equal(issue?.exhaustedBudget, 'relationship-pairs');
    assert.equal(issue?.pairLimit, expectedLimit);
    assert.equal(issue?.attemptedPairs, expectedLimit);
    assert.match(issue?.detail || '', new RegExp(`relationship pairs \\(limit ${expectedLimit}\\)`));
  }
});

test('交叉分析限制每个关系对内的线段乘积，并给出可执行的恢复指引', async t => {
  const result = await check(t, [
    arrow('M20 20H100V40H20V60H100', { id: 'many-left', from: 'a', to: 'b' }),
    arrow('M200 120H280V140H200V160H280', { id: 'many-right', from: 'c', to: 'd' }),
  ].join(''), {
    env: { ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS: '1' },
    publicCli: true,
  });
  assert.equal(result.code, 1);
  const issue = result.receipt.composition.issues.find(item => item.code === 'composition/crossing-analysis-budget');
  assert.equal(issue?.exhaustedBudget, 'segment-pairs');
  assert.equal(issue?.attemptedPairs, 1);
  assert.equal(issue?.attemptedSegmentPairs, 1);
  assert.match(issue?.detail || '', /segment pairs \(limit 1\)/);
  assert.match(issue?.supportedFixes?.join('\n') || '', /ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS/);
});

test('公共 deliver CLI 将交叉预算恢复指引写入诊断', async t => {
  const output = path.join(scratch, `${sequence++}-event-stream.html`);
  const result = await execute(t, [
    cli,
    'deliver',
    'dataflow',
    path.join(skillRoot, 'examples', 'event-stream.dataflow.json'),
    output,
    '--json',
  ], 'event-stream dataflow with an intentionally exhausted crossing budget', deadlineMs, {
    ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS: '1',
  });
  assert.equal(result.code, 1);
  const diagnostic = result.receipt.diagnostics.find(item => item.code === 'composition/crossing-analysis-budget');
  assert.match(diagnostic?.supportedFixes?.join('\n') || '', /ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS/);
});

test('公共 deliver CLI 保留线段对预算的特定恢复指引', async t => {
  const output = path.join(scratch, `${sequence++}-event-stream-segment-budget.html`);
  const result = await execute(t, [
    cli,
    'deliver',
    'dataflow',
    path.join(skillRoot, 'examples', 'event-stream.dataflow.json'),
    output,
    '--json',
  ], 'event-stream dataflow with an intentionally exhausted segment-pair budget', deadlineMs, {
    ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS: '1',
  });
  assert.equal(result.code, 1);
  const diagnostic = result.receipt.diagnostics.find(item => item.code === 'composition/crossing-analysis-budget');
  assert.match(diagnostic?.supportedFixes?.join('\n') || '', /ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS/);
  assert.doesNotMatch(diagnostic?.supportedFixes?.join('\n') || '', /ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS/);
});

test('Z 回到当前子路径起点，后续相对 m 不沿旧终点移动', async t => {
  const d = 'M20 20H100V100H20Z m0 120h60';
  const other = arrow('M10 180H30', { id: 'other', from: 'c', to: 'd' });
  const result = await check(t, arrow(d) + other);
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.properCrossings, 0);
});

test('每个新 M 都重置关闭点，两个正交闭合子路径不会出现对角线', async t => {
  assertPass(await check(t, arrow('M20 20H100V60H20Z M160 20H240V60H160Z')));
});

test('关闭路径后继续的相对绘制使用关闭点，仍能发现真实交叉', async t => {
  const body = arrow('M20 20H100V100H20Z m0 120h60')
    + arrow('M60 130V150', { id: 'other', from: 'c', to: 'd' });
  const result = await check(t, body);
  assert.equal(result.code, 1);
  assert.deepEqual(result.receipt.composition.issues.find(item => item.code === 'composition/proper-crossing').point, [60, 140]);
});

test('合法 metadata 不能使残缺路径绕过语法检查', async t => {
  const result = await check(t, arrow('M20', { extra: 'data-composition-points="20,20;200,20"' }), {
    rootAttrs: 'data-layout-contract="readable-v2"',
  });
  assertPathError(result, 'artifact/svg-path-malformed');
});

test('结构框的残缺路径返回独立定位，不在第二个解析入口挂起', async t => {
  const frame = '<path id="outline" data-composition-frame-kind="group" data-composition-frame-id="group-a" d="M20 20Q40 40 80"/>';
  assertPathError(await check(t, frame), 'artifact/svg-path-malformed', { role: 'structural-frame', id: 'outline' });
});

test('结构框子路径之间的空隙不产生边框重合，真实边框仍会失败', async t => {
  const makeFrame = d => `<path data-composition-frame-kind="group" data-composition-frame-id="group-a" d="${d}"/>`;
  const relation = arrow('M120 40H180');
  assertPass(await check(t, makeFrame('M40 40H100 M200 40H280') + relation));
  const crossing = await check(t, makeFrame('M40 40H280') + relation);
  assert.equal(crossing.code, 1);
  assert.equal(crossing.receipt.checks.find(item => item.name === 'container_border_runs').ok, false);
});

test('图标、品牌与普通装饰中的 A/C 不扩大检查器的路径范围', async t => {
  const decorations = `<g data-node-icon="cloud"><path d="M0 0A4 4 0 0 1 8 0"/></g>
    <g data-node-brand="example"><path d="M0 0C1 1 2 2 3 3"/></g>
    <path class="a-default" d="M20 20A40 40 0 0 1 100 100"/>
    <path marker-end="url(#arrowhead)" d="M20 20C40 20 60 20 100 20"/>`;
  assertPass(await check(t, decorations + arrow('M20 20H200')));
});


test('多子路径的预算按连续片段测量，同一关系超预算只计一次', async t => {
  const result = await check(t, arrow('M20 20H60V60H100V100 M160 20H200V60H240V100'));
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.maxBends, 6);
  assert.equal(result.receipt.composition.metrics.routesOverSuggestedBends, 1);
});

test('后续子路径仍参与标签遮挡，不能被关系 ID 去重丢弃', async t => {
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Label"><rect class="c-mask" x="130" y="90" width="20" height="20"/></g>';
  const result = await check(t, arrow('M20 20H60 M100 100H200')
    + arrow('M90 200H210', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' }) + label);
  assert.equal(result.code, 1);
  const issue = result.receipt.composition.issues.find(item => item.code === 'composition/label-route-clearance');
  assert.equal(issue.otherRelationship.id, 'route');
  assert.equal(issue.segmentIndex, 1);
});

test('多子路径只以真实最后一段检测 marker-end，早期片段不产生虚假箭头相撞', async t => {
  const result = await check(t, arrow('M20 20H100 M20 100H150', { from: 'a', to: 'end' })
    + arrow('M20 21H100 M20 150H150', { id: 'other', from: 'b', to: 'end' }), {
    rootAttrs: 'data-layout-contract="readable-v2"',
  });
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.arrowheadCollisions, 0);
});

test('末尾仅有 M 的子路径不把早期直线当作最终箭头', async t => {
  const result = await check(t, arrow('M20 20H100 M200 100', { from: 'a', to: 'end' })
    + arrow('M20 21H100 M200 200', { id: 'other', from: 'b', to: 'end' }), {
    publicCli: true, rootAttrs: 'data-layout-contract="readable-v2"',
  });
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.arrowheadCollisions, 0);
});

for (const [name, left, right, from, to, passes] of [
  ['实际 source', 'M20 20H40V60 M100 100H140', 'M20 20H40V0 M180 100H220', 'a', 'other-end', true],
  ['内部 source', 'M20 20H60 M100 100H120V140', 'M20 60H60 M100 100H120V60', 'a', 'other-end', false],
  ['实际 target', 'M20 20H60 M100 100H120', 'M20 60H60 M100 80V100H120', 'other-start', 'b', true],
  ['内部 target', 'M100 100H120 M200 20H240', 'M100 80V100H120 M200 60H240', 'other-start', 'b', false],
]) {
  test(`workflow 短共享线例外使用 ${name} 而非任意子路径首尾`, async t => {
    const result = await check(t, arrow(left) + arrow(right, { id: 'other', from, to }), {
      rootAttrs: 'data-layout-contract="readable-v2"',
    });
    if (passes) assertPass(result);
    else {
      assert.equal(result.code, 1);
      assert.equal(result.receipt.checks.find(item => item.name === 'relationship_corridors').ok, false);
      assert.equal(result.receipt.composition.metrics.ambiguousCorridors, 1);
    }
  });
}

test('注释、CDATA 和属性文本中的伪路径不参与严格解析或路径编号', async t => {
  const fake = '<path class="a-default" marker-end="url(#arrowhead)" d="M20 20X100 20"/>';
  const frame = '<path data-composition-frame-kind="group" d="M20"/>';
  const ignored = `<!-- ${fake}${frame} --> <![CDATA[${fake}${frame}]]><g data-example='${fake}${frame}'></g>`;
  assertPass(await check(t, ignored + arrow('M20 20H200')));
  assertPathError(await check(t, ignored + arrow('M20')), 'artifact/svg-path-malformed');
});

test('多子路径模式仍对同一关系的重复 SVG 片段只计算一次标签遮挡', async t => {
  const duplicate = arrow('M20 100H200', { extra: 'data-edge-key="0"' });
  const other = arrow('M90 200H210', { id: 'other', from: 'c', to: 'd', extra: 'data-edge-key="1"' });
  const label = '<g data-edge-key="1" data-edge-from="c" data-edge-to="d" data-edge-label="Label"><rect class="c-mask" x="130" y="90" width="20" height="20"/></g>';
  const trigger = arrow('M20 220H60 M100 220H200', { id: 'disjoint', from: 'e', to: 'f' });
  const base = await check(t, duplicate + duplicate + other + label);
  const multi = await check(t, duplicate + duplicate + other + label + trigger);
  assert.equal(base.receipt.composition.metrics.labelRouteClearanceIssues, 1);
  assert.equal(multi.receipt.composition.metrics.labelRouteClearanceIssues, 1);
});

test('每片段各两次转弯仍累计为原关系的四个真实转弯', async t => {
  const result = await check(t, arrow('M20 20H100V60H180 M220 20H300V60H380'));
  assertPass(result);
  assert.equal(result.receipt.composition.metrics.maxBends, 4);
  assert.equal(result.receipt.composition.metrics.routesOverSuggestedBends, 1);
});

test('deliver 保留路径诊断并且不覆盖此前存在的 HTML', async t => {
  const output = path.join(scratch, 'previous.html');
  const wrapper = path.join(scratch, 'broken-renderer.mjs');
  const previous = Buffer.from('<!doctype html><p>previous trusted artifact</p>');
  fs.writeFileSync(output, previous);
  // 只在 renderer 成功写完后破坏其产物；交付、检查、回执与回滚均走生产入口。
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const original = childProcess.spawnSync;
childProcess.spawnSync = (command, args, options) => {
  const result = original(command, args, options);
  if (String(args?.[0]).endsWith('render-architecture.mjs') && result.status === 0) {
    const html = fs.readFileSync(args[2], 'utf8');
    let replaced = false;
    const broken = html.replace(/<path\\b[^>]*>/g, tag => {
      if (replaced || !/class="[^"]*\\ba-(?:default|emphasis|security|dashed)\\b/.test(tag) || !tag.includes('marker-end=')) return tag;
      replaced = true;
      return tag.replace('<path ', '<path id="injected-path" ').replace(/\\bd="[^"]*"/, 'd="M20 20A40 40 0 0 1 100 100"');
    });
    if (!replaced) throw new Error('fixture did not find a rendered arrow');
    fs.writeFileSync(args[2], broken);
  }
  return result;
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'deliver', 'architecture',
  ${JSON.stringify(path.join(skillRoot, 'examples/web-app.architecture.json'))}, ${JSON.stringify(output)}, '--json'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const result = await execute(t, [wrapper], 'deliver with an unsupported rendered path', deadlineMs * 5);
  assert.equal(result.code, 1, JSON.stringify(result.receipt));
  assert.equal(result.receipt.stage, 'check');
  assert.equal(result.receipt.ok, false);
  const issue = result.receipt.diagnostics.find(item => item.code === 'artifact/svg-path-unsupported');
  assert.ok(issue, JSON.stringify(result.receipt));
  assert.equal(issue.subject.id, 'injected-path');
  assert.equal(issue.subject.role, 'relationship');
  assert.ok(issue.subject.pathIndex >= 1);
  assert.equal(issue.evidence.command, 'A');
  assert.equal(issue.evidence.tokenOffset, 6);
  assert.ok(issue.supportedFixes.length > 0);
  assert.deepEqual(fs.readFileSync(output), previous);
});
