import { siteArtifact } from './helpers/site-artifacts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, sha256, skillRoot, tmp } from './helpers/cli.mjs';
import { runCli } from '../archify/bin/cli/dispatch.mjs';
import { compactJs } from '../scripts/generate-viewer.mjs';
import { excalidrawScene, svgToExcalidraw } from '../archify/renderers/shared/excalidraw-export.mjs';
import { extractCanonicalSvg } from '../archify/renderers/shared/svg-bake.mjs';

const diagram = name => fs.readFileSync(path.join(skillRoot, '..', 'examples', name + '.html'), 'utf8');
const ofType = (scene, type) => scene.elements.filter(el => el.type === type);

test('the standalone Viewer bundles the same converter as the installed CLI', () => {
  const exportSource = fs.readFileSync(path.join(skillRoot, '../viewer/export.js'), 'utf8');
  assert.equal(
    exportSource.split('/* ARCHIFY:EXCALIDRAW_SCENE */').length,
    2,
    'viewer/export.js must inject excalidrawScene through its marker rather than copying it manually.',
  );
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  const bundled = compactJs(String(excalidrawScene));
  assert.ok(template.includes(bundled), 'Regenerate archify/assets/template.html after editing excalidrawScene.');
});

function checkScene(scene, leftAlignedCards = false) {
  assert.equal(scene.type, 'excalidraw');
  assert.equal(scene.version, 2);
  assert.equal(scene.source, 'https://archify.si');
  assert.equal(scene.appState.gridSize, null);
  assert.match(scene.appState.viewBackgroundColor, /^#[a-f\d]{6}$/i);
  assert.deepEqual(scene.files, {});
  const byId = new Map(scene.elements.map(el => [el.id, el]));
  assert.ok(byId.size > 0);
  assert.equal(byId.size, scene.elements.length);
  for (const el of scene.elements) {
    assert.ok(['rectangle', 'text', 'arrow', 'line'].includes(el.type));
    assert.ok(el.id && Number.isInteger(el.seed) && Number.isInteger(el.versionNonce));
    assert.ok([el.x, el.y, el.width, el.height].every(Number.isFinite), el.id);
    assert.ok(el.width >= 0 && el.height >= 0 && el.width + el.height > 0, el.id);
    assert.doesNotMatch(el.backgroundColor + el.strokeColor, /var\(|color-mix\(|url\(/);
    if (el.type === 'arrow' || el.type === 'line') {
      assert.deepEqual(el.points[0], [0, 0]);
      assert.ok(el.points.length >= 2 && el.points.every(p => p.length === 2 && p.every(Number.isFinite)));
      if (el.type === 'arrow') assert.equal(el.roundness.type, 2);
    }
    if (el.type === 'text') {
      assert.equal(el.fontFamily, 5);
      assert.ok(el.fontSize > 0 && el.text.trim() && el.originalText.trim());
      if (el.containerId) {
        const container = byId.get(el.containerId);
        assert.ok(container && ['rectangle', 'arrow'].includes(container.type));
        assert.deepEqual(container.boundElements, [{ type: 'text', id: el.id }]);
        if (container.type === 'rectangle') {
          const left = leftAlignedCards && container.id.startsWith('node-');
          assert.equal(el.textAlign, left ? 'left' : 'center');
          assert.equal(el.verticalAlign, 'middle');
          for (const [axis, span] of [['x', 'width'], ['y', 'height']]) {
            assert.ok(el[span] <= container[span]);
            if (left && axis === 'x') {
              assert.equal(el.x, container.x + 6);
              assert.ok(el.x + el.width <= container.x + container.width - 6 + 1e-6);
            } else assert.ok(Math.abs((el[axis] - container[axis]) * 2 + el[span] - container[span]) < 1e-6);
          }
        }
      }
    }
    for (const binding of el.boundElements || []) {
      assert.equal(byId.get(binding.id)?.type, binding.type);
      assert.equal(byId.get(binding.id)?.containerId, el.id);
    }
  }
}

function labeled(scene, value) {
  const labels = ofType(scene, 'text').filter(el => el.originalText.split('\n').includes(value));
  assert.equal(labels.length, 1, 'one copy of ' + value);
  return scene.elements.find(el => el.id === labels[0].containerId);
}

for (const [type, inputName, nodes, edges] of [
  ['architecture', 'web-app', 'components', 'connections'],
  ['workflow', 'agent-tool-call', 'nodes', 'edges'],
  ['sequence', 'cache-miss-request', 'participants', 'messages'],
  ['erd', 'orders', 'entities', 'relationships'],
  ['lifecycle', 'agent-run', 'states', 'transitions'],
]) {
  test('export-excalidraw renders ' + type + ' into an editable scene with a verifiable receipt', () => {
    const input = path.join(skillRoot, 'examples', inputName + '.' + type + '.json');
    const spec = JSON.parse(fs.readFileSync(input, 'utf8'));
    const output = path.join(tmp, type + '.excalidraw');
    fs.writeFileSync(output, 'previous drawing');
    const result = run(['export-excalidraw', type, input, output, '--json']);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    const scene = JSON.parse(fs.readFileSync(output, 'utf8'));
    checkScene(scene, ['architecture', 'workflow', 'lifecycle'].includes(type));
    assert.equal(receipt.ok, true);
    assert.equal(receipt.schemaVersion, 1);
    assert.equal(receipt.command, 'export-excalidraw');
    assert.equal(receipt.type, type);
    assert.equal(receipt.input, input);
    assert.equal(receipt.preset, 'sketch');
    assert.equal(receipt.theme, 'light');
    assert.equal(receipt.outputs.length, 1);
    assert.equal(receipt.outputs[0].path, output);
    assert.equal(receipt.outputs[0].elements, scene.elements.length);
    assert.equal(receipt.outputs[0].bytes, fs.statSync(output).size);
    assert.equal(receipt.outputs[0].sha256, sha256(output));
    const texts = ofType(scene, 'text');
    assert.ok(texts.some(el => !el.containerId && el.text === spec.meta.title));
    for (const item of spec[nodes]) {
      const card = labeled(scene, item.label);
      assert.equal(card.type, 'rectangle');
      assert.equal(card.roundness.type, 3);
      assert.equal(card.roughness, 1);
      assert.equal(card.fillStyle, 'hachure');
      if (item.sublabel) assert.ok(texts.find(el => el.containerId === card.id).originalText.includes(item.sublabel));
      if (item.pos) assert.deepEqual([card.x, card.y, card.width, card.height], [...item.pos, ...item.size]);
    }
    assert.equal(ofType(scene, 'arrow').length, spec[edges].length);
    for (const edge of spec[edges].filter(edge => edge.label)) {
      const arrow = labeled(scene, edge.label);
      assert.equal(arrow.type, 'arrow');
      if (['dashed', 'security', 'return'].includes(edge.variant)) assert.equal(arrow.strokeStyle, 'dashed');
    }
    if (type === 'architecture') {
      assert.equal(scene.appState.viewBackgroundColor, '#ffffff');
      assert.equal(labeled(scene, 'API Server').backgroundColor, '#d3f9d8');
      assert.equal(labeled(scene, 'verify JWT').strokeColor, '#c92a2a');
      assert.equal(labeled(scene, 'verify JWT').elbowed, true);
      assert.equal(labeled(scene, 'Auth Provider'), labeled(scene, 'JWT + PKCE'));
      const frames = ofType(scene, 'rectangle').filter(el => el.strokeStyle === 'dashed');
      assert.equal(frames.length, spec.boundaries.length);
      for (const frame of frames) {
        assert.ok(scene.elements.indexOf(frame) < scene.elements.indexOf(labeled(scene, 'Users')));
        assert.match(frame.backgroundColor, /^#[a-f\d]{8}$/i);
      }
      for (const boundary of spec.boundaries) assert.equal(labeled(scene, boundary.label), undefined);
      assert.equal(labeled(scene, 'Legend'), undefined);
      assert.deepEqual(scene, svgToExcalidraw(diagram('web-app-rendered')));
    }
    if (type === 'workflow') assert.ok(texts.some(el => !el.containerId && el.text.includes('Policy & Recovery')));
    if (type === 'sequence') {
      const reply = labeled(scene, 'claims ok');
      assert.ok(reply.points.at(-1)[0] < 0);
      assert.equal(reply.strokeStyle, 'dashed');
    }
    if (type === 'lifecycle') {
      const [down, up] = ['needs input', 'input given'].map(value => texts.find(el => el.text === value));
      assert.ok(down.labelPosition < 0.5 && up.labelPosition < 0.5);
      assert.ok(down.y + down.height < up.y);
    }
    if (type === 'erd') {
      assert.ok(texts.some(el => el.text.includes('PK id bigint')));
      const arrow = labeled(scene, 'placed by');
      assert.ok(arrow.startArrowhead && arrow.endArrowhead);
    }
  });
}

test('the same SVG and offline artifact preserve full routed geometry, decoded labels and both marker ends', () => {
  const svg = '<svg viewBox="0 0 300 200"><title>Queue &amp; DB</title>' +
    '<g data-node-id="x" data-node-label="A &lt; B" data-node-sublabel="早安" data-node-detail="A &amp; B"><rect x="10" y="20" width="100" height="50" class="c-backend"/></g>' +
    '<path data-edge-from="x" data-edge-key="0" data-edge-detail="When x &lt; 3" class="a-security" d="M110 50 L250 95" data-composition-points="110,50;132.5,50;132.5,95;250,95" marker-start="url(#a)" marker-end="url(#b)"/>' +
    '<g data-edge-from="x" data-edge-key="0"><text x="156" y="91">read &amp; write</text></g>' +
    '<path class="tree-edge" d="M250,95 L220,95 220,125"/>' +
    '</svg>';
  const scene = svgToExcalidraw(svg);
  checkScene(scene);
  const html = '<html><body><svg></svg><div class="diagram-container">' + svg + '</div></body></html>';
  assert.deepEqual(scene, svgToExcalidraw(html));
  assert.equal(labeled(scene, 'A < B'), labeled(scene, '早安'));
  const arrow = labeled(scene, 'read & write');
  assert.equal(labeled(scene, 'A < B').customData.detail, 'A & B');
  assert.equal(arrow.customData.detail, 'When x < 3');
  assert.deepEqual([arrow.x, arrow.y], [110, 50]);
  assert.deepEqual(arrow.points, [[0, 0], [22.5, 0], [22.5, 45], [140, 45]]);
  assert.equal(arrow.startArrowhead, 'arrow');
  assert.equal(arrow.endArrowhead, 'arrow');
  assert.deepEqual(ofType(scene, 'arrow')[1].points, [[0, 0], [-30, 0], [-30, 30]]);
});

test('a card exports as one editable box without icon rectangles or an ordinal masquerading as a subtitle', () => {
  const scene = svgToExcalidraw(`<svg viewBox="0 0 240 100">
    <g data-node-card="" data-node-id="api" data-node-label="Gateway">
      <rect x="20" y="20" width="140" height="60" class="c-backend"/>
      <g data-semantic-sigil="gateway"><rect class="sigil-badge" x="28" y="38" width="24" height="24"/></g>
      <text data-node-step="" class="t-muted" x="28" y="34">01</text>
      <text data-node-label="" x="58" y="54" text-anchor="start">Gateway</text>
    </g></svg>`);
  checkScene(scene, true);
  assert.equal(ofType(scene, 'rectangle').length, 1);
  assert.equal(labeled(scene, 'Gateway').id, 'node-api');
  assert.deepEqual(ofType(scene, 'text').map(el => el.originalText), ['Gateway']);
});

test('checkout ledger ERD exports the change marker on the editable field', async () => {
  const input = path.join(skillRoot, 'examples/checkout-ledger.erd.json');
  const output = path.join(tmp, 'ledger-erd.excalidraw');
  const result = await runCli(['export-excalidraw', 'erd', input, output], { capture: true });
  assert.equal(result.status, 0, result.stderr);
  const scene = JSON.parse(fs.readFileSync(output, 'utf8'));
  const label = scene.elements.find(el => el.containerId === 'node-orders' && el.type === 'text');
  for (const value of [label.text, label.originalText]) {
    const lines = value.split('\n');
    assert.deepEqual(lines.filter(line => line.includes('ledger_ref')), ['+ ledger_ref uuid']);
    assert.ok(lines.includes('status varchar(32)'));
  }
});

test('checkout ledger changes stay visible in bound node and edge labels', async () => {
  const input = path.join(skillRoot, 'examples/checkout-ledger.architecture.json');
  const output = path.join(tmp, 'ledger.excalidraw');
  const result = await runCli(['export-excalidraw', 'architecture', input, output], { capture: true });
  assert.equal(result.status, 0, result.stderr);
  const scene = JSON.parse(fs.readFileSync(output, 'utf8'));
  checkScene(scene, true);
  for (const value of ['+ Ledger service', '− Audit service', '~ Checkout API']) {
    assert.equal(labeled(scene, value).type, 'rectangle');
  }
  for (const value of ['+ append entry', '− log event', '+ insert', '− insert', 'HTTPS']) {
    assert.equal(labeled(scene, value).type, 'arrow');
  }
});

test('changed edges retain a mark without a label and never duplicate an SVG prefix', () => {
  const scene = svgToExcalidraw('<svg><g data-node-id="a"><rect width="80" height="40"/></g>' +
    '<path data-edge-from="a" data-change="removed" d="M80 20 L180 20"/>' +
    '<g data-edge-from="a" data-change="modified"><path d="M80 35 L180 35"/>' +
    '<text x="130" y="35"><tspan class="t-change-badge-modified">~ </tspan>sync</text></g></svg>');
  assert.equal(labeled(scene, '−').type, 'arrow');
  assert.equal(labeled(scene, '~ sync').type, 'arrow');
});

test('the shared abort exit keeps its outlined frame behind the deployment states and routes', () => {
  const html = fs.readFileSync(siteArtifact('gallery/artifacts/deployment-release.lifecycle.html'), 'utf8');
  const scene = svgToExcalidraw(html);
  const frame = ofType(scene, 'rectangle').find(el => el.strokeStyle === 'dashed');
  assert.ok(frame);
  assert.deepEqual([frame.x, frame.y, frame.width, frame.height], [266, 60, 404, 84]);
  assert.equal(frame.backgroundColor, 'transparent');
  assert.equal(frame.opacity, 55);
  for (const state of ['Building', 'Verifying']) {
    const card = labeled(scene, state);
    assert.ok(scene.elements.indexOf(frame) < scene.elements.indexOf(card));
    assert.ok(frame.x < card.x && frame.x + frame.width > card.x + card.width);
  }
  const exits = ofType(scene, 'text').filter(el => el.text === 'abort');
  assert.ok(exits.length);
  for (const label of exits) {
    const exit = scene.elements.find(el => el.id === label.containerId);
    assert.ok(scene.elements.indexOf(frame) < scene.elements.indexOf(exit));
    assert.equal(exit.y, frame.y + frame.height);
  }
});

test('remaining renderers preserve diagram-specific text and routes without interactive decorations', () => {
  for (const [name, label, edgeCount] of [
    ['dataflow-product-analytics', 'clickstream', 10],
    ['tree-payment-platform-rendered', 'Payment platform', 9],
    ['class-payments-rendered', 'createOrder(cart: Cart)', 4],
    ['timeline-payment-incident-rendered', 'Deploy v2.4', 0],
    ['waterfall-checkout-request-rendered', 'POST /checkout', 5],
  ]) {
    const scene = svgToExcalidraw(extractCanonicalSvg(diagram(name)));
    checkScene(scene, name.startsWith('dataflow'));
    const texts = ofType(scene, 'text');
    assert.ok(texts.some(el => el.originalText.includes(label)), name);
    assert.ok(!texts.some(el => el.text === 'Expand all'));
    assert.equal(ofType(scene, 'arrow').length, edgeCount);
    if (name.startsWith('tree')) {
      for (const link of ofType(scene, 'arrow')) {
        assert.equal(link.startArrowhead, null);
        assert.equal(link.endArrowhead, null);
      }
    }
    if (name.startsWith('dataflow')) {
      const edge = labeled(scene, 'clickstream');
      assert.equal(labeled(scene, 'user events'), edge);
      assert.deepEqual(edge.points.slice(1, -1).map(([x, y]) => [edge.x + x, edge.y + y]), [[205, 157], [205, 271]]);
      assert.equal(labeled(scene, '01 / Sources'), undefined);
    }
    if (name.startsWith('waterfall')) {
      const cell = labeled(scene, 'POST /checkout');
      const bar = scene.elements.find(el => el.type === 'rectangle' && el !== cell && el.groupIds.includes(cell.groupIds[0]));
      assert.ok(cell.x + cell.width < bar.x);
      assert.deepEqual([bar.x, bar.y, bar.width, bar.height], [237, 93.5, 760, 14]);
      assert.match(bar.customData.sublabel, /100% of 1,200 ms/);
    }
  }
});

test('artifact export is deterministic and applies explicit theme, preset and style overrides', async () => {
  const input = path.resolve(skillRoot, '../examples/web-app-rendered.html');
  const output = path.join(tmp, 'saved.excalidraw');
  const args = ['export-excalidraw', input, output, '--theme=dark', '--preset', 'blueprint'];
  const result = await runCli(args, { capture: true });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), output);
  const digest = sha256(output);
  const scene = JSON.parse(fs.readFileSync(output, 'utf8'));
  const card = labeled(scene, 'API Server');
  assert.equal(scene.appState.viewBackgroundColor, '#06131f');
  assert.equal(card.strokeColor, '#69dfbd');
  assert.equal(card.fillStyle, 'solid');
  assert.equal(card.roughness, 0);
  const again = await runCli([...args, '--json'], { capture: true });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).outputs[0].sha256, digest);
  assert.equal(sha256(output), digest);
  const styled = await runCli([...args, '--style', 'sketch'], { capture: true });
  assert.equal(styled.status, 0, styled.stderr);
  const drawn = labeled(JSON.parse(fs.readFileSync(output, 'utf8')), 'API Server');
  assert.equal(drawn.fillStyle, 'hachure');
  assert.equal(drawn.strokeColor, card.strokeColor);
});

test('pinned brand slots retain their layout offline without embedding images or skipping schema checks', async () => {
  const spec = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  const input = path.join(tmp, 'brand.json');
  const output = path.join(tmp, 'brand.excalidraw');
  async function draw(brand) {
    spec.components[0].brand = brand;
    fs.writeFileSync(input, JSON.stringify(spec));
    const before = sha256(input);
    const result = await runCli(['export-excalidraw', 'architecture', input, output, '--json'], { capture: true });
    assert.equal(sha256(input), before);
    return JSON.parse(result.stdout);
  }
  const bundled = await draw('github');
  const url = 'https://brand.example.invalid/logo.png';
  const offline = await draw({ url, sha256: '0'.repeat(64) });
  assert.ok(offline.ok && bundled.ok);
  assert.equal(offline.outputs[0].sha256, bundled.outputs[0].sha256);
  assert.doesNotMatch(fs.readFileSync(output, 'utf8'), /brand\.example\.invalid|data:image/);
  const invalid = await draw({ url, sha256: 'bad' });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some(entry => entry.subject.path === '/components/0/brand/sha256'));
  assert.equal(sha256(output), offline.outputs[0].sha256);
});

test('bad arguments, malformed artifacts and output aliases preserve existing files', async () => {
  const folder = fs.mkdtempSync(path.join(tmp, 'publication-'));
  const input = path.join(folder, 'source.html');
  const output = path.join(folder, 'drawing.excalidraw');
  fs.writeFileSync(input, '<svg><g data-node-id="invalid"><rect width="NaN" height="10"/></g></svg>');
  fs.writeFileSync(output, 'keep this');
  for (const [args, stage] of [
    [[input, output, '--theme', 'both'], 'arguments'],
    [[input, output, '--preset=bogus'], 'arguments'],
    [[input, output, '--style'], 'arguments'],
    [[input, output, '--animate-flow'], 'arguments'],
    [['architecture', input], 'arguments'],
    [['unknown', input, output], 'arguments'],
    [['architecture', input, output], 'input'],
    [[input, output], 'input'],
    [[input, input], 'output'],
    [[input, output + '.json'], 'output'],
  ]) {
    const result = await runCli(['export-excalidraw', ...args, '--json'], { capture: true });
    assert.equal(result.status, stage === 'arguments' ? 2 : 1, result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.command, 'export-excalidraw');
    assert.equal(receipt.stage, stage);
    assert.ok(receipt.diagnostics[0].code);
    assert.equal(fs.readFileSync(output, 'utf8'), 'keep this');
    assert.deepEqual(fs.readdirSync(folder).sort(), ['drawing.excalidraw', 'source.html']);
  }
});

test('publication rejects input aliases and non-file destinations without leaving staged files', async () => {
  const folder = fs.mkdtempSync(path.join(tmp, 'destinations-'));
  const input = path.join(folder, 'source.html');
  const alias = path.join(folder, 'alias.excalidraw');
  const directory = path.join(folder, 'directory.excalidraw');
  fs.writeFileSync(input, diagram('web-app-rendered'));
  const before = sha256(input);
  fs.linkSync(input, alias);
  fs.mkdirSync(directory);
  for (const target of [alias, directory]) {
    const result = await runCli(['export-excalidraw', input, target, '--json'], { capture: true });
    assert.equal(result.status, 1);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.stage, 'output');
    if (target === directory) {
      assert.equal(receipt.diagnostics[0].evidence.publication, 'not-committed');
      assert.deepEqual(fs.readdirSync(directory), []);
    }
    assert.equal(sha256(input), before);
    assert.equal(sha256(alias), before);
  }
  assert.deepEqual(fs.readdirSync(folder).sort(), ['alias.excalidraw', 'directory.excalidraw', 'source.html']);
});
