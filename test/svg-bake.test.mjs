import { runCliInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertCamoSafeSvg,
  bakeEmbeddedStylesheet,
  bakeSvg,
  collectSvgRules,
  compileColorMix,
  extractCanonicalSvg,
  loadViewerStyles,
  parseStylesheet,
  resolveThemeVariables,
  substituteVariables,
} from '../archify/renderers/shared/svg-bake.mjs';
import { exportOutputPaths, exportSvgArtifacts } from '../archify/renderers/shared/svg-export.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import { parseXml } from './helpers/xml.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '..', 'archify');
const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-svg-bake-'));
const styles = loadViewerStyles();

const EXAMPLES = {
  architecture: 'brand-aware-delivery.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'drilldown-api.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
  erd: 'orders.erd.json',
  tree: 'payment-platform.tree.json',
  class: 'payments.class.json',
  timeline: 'payment-incident.timeline.json',
  waterfall: 'checkout-request.waterfall.json',
};

const RISK_VERDICTS = ['SAFE', 'LOW RISK', 'MERGEABLE', 'NO IMPACT', 'VERIFIED PR'];

async function renderHtml(type, name = EXAMPLES[type]) {
  const output = path.join(scratch, `${type}-${path.basename(name, '.json')}.html`);
  // Only this helper writes these source-rendered fixtures in this file's private scratch directory.
  if (fs.existsSync(output)) return fs.readFileSync(output, 'utf8');
  const result = await runCliInProcess(['render', type, path.join(skillRoot, 'examples', name), output]);
  assert.equal(result.status, 0, result.stderr);
  return fs.readFileSync(output, 'utf8');
}

function rootAttributes(svg) {
  const open = svg.match(/<svg\b([^>]*)>/)[1];
  return Object.fromEntries([...open.matchAll(/([\w:-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

function styleText(svg) {
  return svg.match(/<style><!\[CDATA\[([\s\S]*?)\]\]><\/style>/)[1];
}

function parseCssColor(value) {
  const text = value.trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{6})$/);
  if (hex) return [...hex[1].match(/../g)].map((pair) => parseInt(pair, 16)).concat(1);
  const fn = text.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(fn, `unsupported baked colour ${value}`);
  const parts = fn[1].split(',').map((part) => Number(part.trim()));
  return [...parts.slice(0, 3), parts[3] ?? 1];
}

function compositeOver(foreground, background) {
  return foreground.slice(0, 3).map((channel, index) => channel * foreground[3] + background[index] * (1 - foreground[3]));
}

function contrastRatio(foreground, background) {
  const luminance = (rgb) => rgb.slice(0, 3).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function cssFill(css, className) {
  let fill = null;
  for (const match of css.matchAll(new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`, 'g'))) {
    const declaration = match[1].match(/fill:\s*([^;]+);/);
    if (declaration) fill = declaration[1];
  }
  assert.ok(fill, `.${className} must resolve to a baked fill`);
  return parseCssColor(fill);
}

function frameHeadings(svg, kind) {
  const pattern = new RegExp(
    `<rect[^>]*data-composition-frame-kind="${kind}"[^>]*/>\\s*`
    + '(<rect[^>]*data-composition-frame-kind="exception-lane"[^>]*/>\\s*)?'
    + '<text[^>]*class="([^"]+)"[^>]*>([^<]+)</text>', 'g');
  return [...svg.matchAll(pattern)]
    .filter((match) => !match[1])
    .map((match) => ({ className: match[2], label: match[3] }));
}

test('every standalone diagram type bakes into strict XML, Camo-safe SVG in both themes', async () => {
  for (const type of Object.keys(EXAMPLES)) {
    const canonical = extractCanonicalSvg(await renderHtml(type));
    for (const theme of ['light', 'dark']) {
      const svg = bakeSvg(canonical, { theme, diagramType: type, styles });
      assert.doesNotThrow(() => parseXml(svg), `${type}/${theme} must be strict XML`);
      const camo = assertCamoSafeSvg(svg, { assert: false });
      assert.deepEqual(camo.problems, [], `${type}/${theme} Camo problems`);
      const attributes = rootAttributes(svg);
      assert.equal(attributes.xmlns, 'http://www.w3.org/2000/svg');
      assert.equal(attributes['data-theme'], theme);
      assert.equal(attributes['data-archify-bake'], 'static');
      assert.equal(attributes['data-animation'], undefined);
      assert.equal(attributes.viewBox, rootAttributes(canonical).viewBox, 'viewBox is preserved');
      const [, , width, height] = attributes.viewBox.split(/\s+/);
      assert.equal(attributes.width, width);
      assert.equal(attributes.height, height);
      const css = styleText(svg);
      assert.match(css, /@font-face/, 'fonts are inlined');
      assert.doesNotMatch(svg, /color-mix\(/, 'color-mix is compiled away, including renderer styles and attributes');
      assert.doesNotMatch(svg, /var\(--/, 'no var() survives anywhere in the standalone SVG');
      assert.doesNotMatch(css, /\n\s*(animation|transition)\s*:/, 'no viewer animation/transition properties');
      assert.doesNotMatch(css, /:hover/, 'hover rules are stripped');
      assert.doesNotMatch(css, /\.diagram-container/, 'viewer canvas selectors are rescoped');
      assert.doesNotMatch(svg, /<animate\b/, 'default export is static');
      assert.match(svg, /<rect class="archify-bake-background"/);
      assert.match(svg, /<metadata id="archify-software-notices">/);
      assert.match(svg, /<metadata id="archify-generator">Generated by Archify \(https:\/\/archify\.si\) · https:\/\/github\.com\/tt-a1i\/archify<\/metadata>/);
      assert.doesNotMatch(svg, /archify-payloads-data|SRC \d/, 'no reader-only payload or beacon markup');
      for (const verdict of RISK_VERDICTS) assert.ok(!svg.includes(verdict), `${verdict} must not appear`);
    }
  }
});

test('renderer-embedded stylesheets expand scoped custom properties per scope and drop unresolved declarations', async () => {
  const variables = new Map([['--database-stroke', '#7c3aed'], ['--text-muted', '#64748b']]);
  const css = `
    svg .er-hue-database { --er-hue: var(--database-stroke); }
    svg .er-band { fill: color-mix(in srgb, var(--er-hue) 4%, transparent); stroke-dasharray: none; }
    svg .er-legend { stroke: var(--text-muted); opacity: var(--never-defined); }
  `;
  const baked = bakeEmbeddedStylesheet(css, variables);
  assert.doesNotMatch(baked, /var\(|color-mix\(/);
  assert.match(baked, /^svg \.er-band \{ stroke-dasharray: none; \}$/m, 'globally resolvable declarations stay on the original selector');
  assert.match(baked, /svg \.er-hue-database:is\(svg \.er-band\), svg \.er-hue-database :is\(svg \.er-band\) \{ fill: rgba\(124, 58, 237, 0\.04\); \}/);
  assert.match(baked, /^svg \.er-legend \{ stroke: #64748b; \}$/m, 'declarations no scope can resolve are dropped');

  const erd = bakeSvg(extractCanonicalSvg(await renderHtml('erd')), { theme: 'light', diagramType: 'erd', styles });
  assert.match(erd, /\.er-hue-[a-z]+:is\([^)]*\.er-band\)/, 'ERD hue scopes are expanded in the baked output');
  assert.doesNotMatch(erd, /style="[^"]*var\(/, 'inline style attributes are resolved');
});

test('baked SVGs use the same stylesheet variables the Viewer resolves per theme and preset', async () => {
  const light = resolveThemeVariables(styles.rules, { theme: 'light', preset: 'classic' });
  const dark = resolveThemeVariables(styles.rules, { theme: 'dark', preset: 'classic' });
  assert.notEqual(light.get('--bg'), dark.get('--bg'));
  assert.match(light.get('--bg'), /^(#[0-9a-f]{3,8}|rgba?\()/i);
  for (const value of [...light.values(), ...dark.values()]) {
    assert.doesNotMatch(value, /var\(|color-mix\(/, `resolved variable still references ${value}`);
  }
  const blueprint = resolveThemeVariables(styles.rules, { theme: 'dark', preset: 'blueprint' });
  assert.notEqual(blueprint.get('--bg'), dark.get('--bg'), 'preset overrides land on top of theme');
  const canonical = extractCanonicalSvg(await renderHtml('sequence'));
  for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook']) {
    const svg = bakeSvg(canonical, { theme: 'dark', preset, diagramType: 'sequence', styles });
    assert.equal(rootAttributes(svg)['data-preset'], preset);
    assert.doesNotThrow(() => parseXml(svg));
    assert.match(styleText(svg), new RegExp(`data-preset="${preset}"`), 'preset rules are rescoped to the root');
  }
  const treeCanonical = extractCanonicalSvg(await renderHtml('tree'));
  for (const preset of ['sketch', 'pastel', 'playbook', 'notebook']) {
    for (const theme of ['light', 'dark']) {
      const bakedTree = bakeSvg(treeCanonical, { theme, preset, diagramType: 'tree', styles });
      assert.equal(rootAttributes(bakedTree)['data-sketch-rendered'], undefined, `${preset}/${theme} headless tree bake has no DOM sketch layer`);
      assert.doesNotMatch(
        styleText(bakedTree),
        /svg:is\([^)]*sketch[^)]*\)\s*\.tree-hue-root\s+\.tree-label/,
        `${preset}/${theme} headless tree root label must not be forced onto the root background color`,
      );
    }
  }
});

test('Classic light card washes keep semantic outlines and muted copy legible', () => {
  const light = resolveThemeVariables(styles.rules, { theme: 'light', preset: 'classic' });
  const muted = parseCssColor(light.get('--text-muted'));
  const mask = parseCssColor(light.get('--mask'));
  for (const tone of ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external']) {
    const fill = parseCssColor(light.get(`--${tone}-card-fill`));
    const stroke = parseCssColor(light.get(`--${tone}-stroke`));
    assert.notDeepEqual(fill, mask, tone);
    assert.ok(contrastRatio(stroke, fill) >= 3, `${tone} outline`);
    assert.ok(contrastRatio(muted, fill) >= 5.5, `${tone} muted text`);
  }
});

test('baked stage and lane headings meet AA contrast on their lane surface in every preset and theme', async () => {
  const cases = [
    ['dataflow', 'stage'],
    ['workflow', 'lane'],
  ];
  for (const [type, kind] of cases) {
    const canonical = extractCanonicalSvg(await renderHtml(type));
    for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook']) {
      for (const theme of ['light', 'dark']) {
        const svg = bakeSvg(canonical, { theme, preset, diagramType: type, styles });
        const css = styleText(svg);
        const background = parseCssColor(svg.match(/<rect class="archify-bake-background"[^>]*fill="([^"]+)"/)[1]);
        const laneSurface = compositeOver(cssFill(css, 'c-lane'), background);
        const headings = frameHeadings(svg, kind);
        assert.ok(headings.length >= 3, `${type}/${preset}/${theme} must expose its ${kind} headings`);
        assert.match(headings[0].label, /^01 \//, `${type}/${preset}/${theme} first heading is the authored ordinal label`);
        for (const heading of headings) {
          const ratio = contrastRatio(cssFill(css, heading.className), laneSurface);
          assert.ok(ratio >= 4.5,
            `${type}/${preset}/${theme} heading "${heading.label}" contrast ${ratio.toFixed(3)}:1 must be at least 4.5:1`);
        }
      }
    }
  }
});

test('a light export from a dark viewer keeps heading contrast (probe inheritance)', () => {
  // viewer/export.js resolves the light palette through a probe element
  // inside the dark document. Custom properties the light scope does not
  // re-declare inherit their dark-resolved value, so --text-heading must
  // be declared for the light theme itself, not only under :root/dark.
  const lightDeclaresHeading = styles.rules.some((rule) => !rule.media
    && rule.selector.split(',').some((part) => part.includes('[data-theme="light"]'))
    && rule.declarations.some((declaration) => declaration.property === '--text-heading'));
  for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook']) {
    const light = resolveThemeVariables(styles.rules, { theme: 'light', preset });
    const dark = resolveThemeVariables(styles.rules, { theme: 'dark', preset });
    const probeHeading = lightDeclaresHeading ? light.get('--text-heading') : dark.get('--text-heading');
    const laneSurface = compositeOver(parseCssColor(light.get('--lane-fill')), parseCssColor(light.get('--bg')));
    const ratio = contrastRatio(parseCssColor(probeHeading), laneSurface);
    assert.ok(ratio >= 4.5,
      `${preset} dark viewer to light export heading contrast ${ratio.toFixed(3)}:1 must be at least 4.5:1`);
  }
});

test('an authored meta.visual_preset survives the bake unless an explicit preset is passed', async () => {
  const input = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'cache-miss-request.sequence.json'), 'utf8'));
  input.meta.visual_preset = 'blueprint';
  const inputPath = path.join(scratch, 'authored-preset.sequence.json');
  fs.writeFileSync(inputPath, JSON.stringify(input));
  const blueprint = resolveThemeVariables(styles.rules, { theme: 'dark', preset: 'blueprint' });
  const classic = resolveThemeVariables(styles.rules, { theme: 'dark', preset: 'classic' });
  assert.notEqual(blueprint.get('--bg'), classic.get('--bg'));

  const authored = await exportSvgArtifacts({ type: 'sequence', input: inputPath, output: path.join(scratch, 'authored-preset'), theme: 'dark' });
  assert.equal(authored.preset, 'blueprint', 'the receipt reports the preset that was baked');
  const svg = fs.readFileSync(authored.outputs[0].path, 'utf8');
  assert.equal(rootAttributes(svg)['data-preset'], 'blueprint');
  assert.equal(svg.match(/<rect class="archify-bake-background"[^>]*fill="([^"]+)"/)[1], blueprint.get('--bg'));

  const overridden = await exportSvgArtifacts({ type: 'sequence', input: inputPath, output: path.join(scratch, 'authored-preset-override'), theme: 'dark', preset: 'editorial' });
  assert.equal(overridden.preset, 'editorial');
  assert.equal(rootAttributes(fs.readFileSync(overridden.outputs[0].path, 'utf8'))['data-preset'], 'editorial');
});

test('variable substitution honours nested fallbacks and color-mix compiles to flat colours', () => {
  const table = new Map([['--a', '#102030'], ['--b', 'rgb(0, 0, 0)']]);
  const lookup = (name) => table.get(name) ?? null;
  assert.equal(substituteVariables('var(--a)', lookup), '#102030');
  assert.equal(substituteVariables('var(--missing, var(--a))', lookup), '#102030');
  assert.equal(substituteVariables('var(--missing, 4px)', lookup), '4px');
  assert.equal(substituteVariables('var(--missing)', lookup), null);
  assert.equal(compileColorMix('color-mix(in srgb, #ffffff 50%, #000000)'), '#808080');
  assert.equal(compileColorMix('color-mix(in srgb, #ff0000 25%, transparent)'), 'rgba(255, 0, 0, 0.25)');
  assert.equal(compileColorMix('1px solid color-mix(in srgb, #ff0000, #0000ff)'), '1px solid #800080');
});

test('stylesheet collection rescopes canvas selectors, keeps per-type classes and resolves variables', async () => {
  const rules = parseStylesheet(`
    :root, [data-theme="dark"] { --bg: #000; --stroke: color-mix(in srgb, #fff 50%, transparent); }
    [data-theme="light"] { --bg: #fff; }
    html[data-preset="classic"][data-theme="dark"] .diagram-container > svg .c-service { fill: var(--bg); stroke: var(--stroke); transition: fill 1s; }
    html[data-preset="editorial"] .diagram-container > svg .c-service { fill: red; }
    svg .semantic-sigil { opacity: .8; cursor: pointer; }
    svg .c-service:hover, svg .t-label { font-weight: 600; }
    @media (max-width: 600px) { svg .t-label { display: none; } }
  `);
  const variables = resolveThemeVariables(rules, { theme: 'dark', preset: 'classic' });
  assert.equal(variables.get('--bg'), '#000');
  assert.equal(variables.get('--stroke'), 'rgba(255, 255, 255, 0.5)');
  const collected = collectSvgRules(rules, { theme: 'dark', preset: 'classic', variables }).join('\n');
  assert.match(collected, /svg\[data-preset="classic"\]\[data-theme="dark"\] \.c-service \{ fill: #000; stroke: rgba\(255, 255, 255, 0\.5\); \}/);
  assert.doesNotMatch(collected, /editorial/, 'other presets are excluded');
  assert.doesNotMatch(collected, /:hover|cursor|transition/, 'interaction-only declarations are dropped');
  assert.match(collected, /svg \.t-label \{ font-weight: 600; \}/);
  assert.doesNotMatch(collected, /display: none/, 'media-scoped rules are skipped');

  // Verify the compacted generated template itself preserves Classic light node preset styles.
  const templateSvg = bakeSvg(extractCanonicalSvg(await renderHtml('architecture')), {
    theme: 'light', preset: 'classic', diagramType: 'architecture', styles,
  });
  assert.match(templateSvg, /svg\[data-preset="classic"\]\[data-theme="light"\] \[data-node-id\]\s*>\s*rect:not\(\.c-mask\)/);
  assert.match(templateSvg, /filter:\s*drop-shadow\(/);
});

test('--animate-flow adds a finite, freezing pulse only for sequence and dataflow without touching the viewBox', async () => {
  for (const type of ['sequence', 'dataflow']) {
    const canonical = extractCanonicalSvg(await renderHtml(type));
    const svg = bakeSvg(canonical, { theme: 'light', diagramType: type, animateFlow: true, styles });
    assert.doesNotThrow(() => parseXml(svg));
    assert.deepEqual(assertCamoSafeSvg(svg, { assert: false }).problems, []);
    assert.equal(rootAttributes(svg)['data-archify-bake'], 'animate-flow');
    assert.equal(rootAttributes(svg).viewBox, rootAttributes(canonical).viewBox);
    const animates = [...svg.matchAll(/<animate\b[^>]*>/g)].map((match) => match[0]);
    assert.ok(animates.length > 0);
    for (const animate of animates) {
      assert.match(animate, /repeatCount="\d+"/, 'every pulse is finite');
      assert.doesNotMatch(animate, /indefinite/);
    }
    assert.ok(animates.some((animate) => /fill="freeze"/.test(animate)), 'the pulse freezes back to invisible');
    const textBefore = canonical.match(/<text\b[^>]*>[\s\S]*?<\/text>/g) || [];
    const textAfter = svg.match(/<text\b[^>]*>[\s\S]*?<\/text>/g) || [];
    assert.deepEqual(textAfter, textBefore, 'text nodes are untouched');
    const statics = bakeSvg(canonical, { theme: 'light', diagramType: type, styles });
    assert.doesNotMatch(statics, /<animate\b/);
  }
  for (const type of ['architecture', 'erd']) {
    const canonical = extractCanonicalSvg(await renderHtml(type));
    const svg = bakeSvg(canonical, { theme: 'light', diagramType: type, animateFlow: true, styles });
    assert.doesNotMatch(svg, /<animate\b/, `${type} never animates`);
    assert.equal(rootAttributes(svg)['data-archify-bake'], 'static');
  }
});

test('assertCamoSafeSvg rejects scripts, javascript URLs, handlers, external references and oversize files', () => {
  const base = '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">';
  const cases = [
    ['svg/script', `${base}<script>alert(1)</script></svg>`],
    ['svg/javascript-url', `${base}<a href="javascript:alert(1)"><text>x</text></a></svg>`],
    ['svg/event-handler', `${base}<rect onclick="alert(1)"/></svg>`],
    ['svg/foreign-object', `${base}<foreignObject><div/></foreignObject></svg>`],
    ['svg/css-import', `${base}<style>@import url("https://example.com/x.css");</style></svg>`],
    ['svg/external-href', `${base}<image href="https://example.com/x.png"/></svg>`],
    ['svg/external-css-url', `${base}<style>svg { background: url(https://example.com/x.png); }</style></svg>`],
    ['svg/missing-xmlns', '<svg viewBox="0 0 10 10"></svg>'],
    ['svg/not-svg', '<html></html>'],
  ];
  for (const [code, svg] of cases) {
    const result = assertCamoSafeSvg(svg, { assert: false });
    assert.ok(result.problems.some((problem) => problem.code === code), `${code} expected, got ${JSON.stringify(result.problems)}`);
    assert.ok(result.problems.every((problem) => problem.fix), 'every problem names a fix');
    assert.throws(() => assertCamoSafeSvg(svg), (error) => error.camo && error.code === result.problems[0].code);
  }
  const safe = `${base}<image href="data:image/png;base64,AAAA"/><use href="#x"/><style>svg{fill:url(#grad)}</style></svg>`;
  assert.deepEqual(assertCamoSafeSvg(safe, { assert: false }).problems, []);
  const oversize = assertCamoSafeSvg(`${base}${'<g/>'.repeat(10)}</svg>`, { assert: false, maxBytes: 64 });
  assert.ok(oversize.problems.some((problem) => problem.code === 'svg/too-large'));
});

test('baking leaves every href outside sibling HTML drilldown navigation for the Camo check', () => {
  const root = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">';
  for (const [body, expected] of [
    ['<a data-archify-drilldown="1" href="https://example.com/detail.html"/>', 'svg/external-href'],
    ['<a data-archify-drilldown="1" href="../detail.html"/>', 'svg/external-href'],
    ['<a data-archify-drilldown="1" href="javascript:void(0)"/>', 'svg/javascript-url'],
    ['<a href="detail.html"/>', 'svg/external-href'],
    ['<image data-archify-drilldown="1" href="detail.html"/>', 'svg/external-href'],
    ['<a data-archify-drilldown="1" href="detail.html" xlink:href="other.html"/>', 'svg/external-href'],
    ['<use xlink:href="https://example.com/defs.svg#shape"/>', 'svg/external-href'],
  ]) {
    const baked = bakeSvg(`${root}${body}</svg>`, { theme: 'light', styles });
    assert.throws(() => assertCamoSafeSvg(baked), { code: expected }, body);
  }
});

test('extractCanonicalSvg returns the diagram canvas, not viewer chrome', async () => {
  const html = await renderHtml('erd');
  const svg = extractCanonicalSvg(html);
  assert.match(svg, /^<svg\b/);
  assert.match(svg, /<\/svg>$/);
  assert.match(svg, /data-preset=/);
  assert.doesNotMatch(svg, /<button\b|<script\b/);
  assert.throws(() => extractCanonicalSvg('<html><body>nope</body></html>'), /canonical/i);
});

test('export-svg writes theme-named files atomically with a receipt the browser can trust', async () => {
  const input = path.join(skillRoot, 'examples', EXAMPLES.sequence);
  const stem = path.join(scratch, 'receipts', 'sequence');
  assert.deepEqual(exportOutputPaths(stem, ['light', 'dark']), { light: `${stem}-light.svg`, dark: `${stem}-dark.svg` });
  assert.deepEqual(exportOutputPaths(`${stem}.svg`, ['light', 'dark']), { light: `${stem}-light.svg`, dark: `${stem}-dark.svg` });
  assert.deepEqual(exportOutputPaths(`${stem}.svg`, ['dark']), { dark: `${stem}.svg` });
  assert.deepEqual(exportOutputPaths(stem, ['dark']), { dark: `${stem}.svg` });

  const result = await runCliInProcess(['export-svg', 'sequence', input, stem, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.command, 'export-svg');
  assert.equal(receipt.theme, 'both');
  assert.equal(receipt.animateFlow, false);
  assert.deepEqual(receipt.outputs.map((entry) => entry.theme), ['light', 'dark']);
  for (const entry of receipt.outputs) {
    const bytes = fs.readFileSync(entry.path);
    assert.equal(bytes.length, entry.bytes);
    assert.ok(bytes.includes('<metadata id="archify-generator">'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
    assert.equal(entry.camo.ok, true);
    assert.deepEqual(entry.camo.problems, []);
    assert.doesNotThrow(() => parseXml(bytes.toString('utf8')));
  }
  assert.equal(fs.readdirSync(path.dirname(stem)).filter((name) => name.includes('.tmp') || name.startsWith('.')).length, 0, 'no staging leftovers');

  const single = await runCliInProcess(['export-svg', 'dataflow', path.join(skillRoot, 'examples', EXAMPLES.dataflow), path.join(scratch, 'flow.svg'), '--theme', 'dark', '--preset', 'blueprint', '--animate-flow', '--json']);
  assert.equal(single.status, 0, single.stderr);
  const singleReceipt = JSON.parse(single.stdout);
  assert.deepEqual(singleReceipt.outputs.map((entry) => [entry.theme, entry.path, entry.animated]), [['dark', path.join(scratch, 'flow.svg'), true]]);
  assert.equal(singleReceipt.preset, 'blueprint');
  assert.equal(rootAttributes(fs.readFileSync(path.join(scratch, 'flow.svg'), 'utf8'))['data-preset'], 'blueprint');

  const programmatic = await exportSvgArtifacts({ type: 'erd', input: path.join(skillRoot, 'examples', EXAMPLES.erd), output: path.join(scratch, 'erd'), theme: 'light' });
  assert.equal(programmatic.outputs.length, 1);
  assert.ok(fs.existsSync(path.join(scratch, 'erd.svg')));
});

test('export-svg omits only generator metadata when meta.feedback_links is false', async () => {
  const type = 'sequence';
  const source = path.join(skillRoot, 'examples', EXAMPLES[type]);
  const diagram = JSON.parse(fs.readFileSync(source, 'utf8'));
  const input = path.join(scratch, 'no-feedback.json');
  diagram.meta.feedback_links = false;
  fs.writeFileSync(input, JSON.stringify(diagram));
  const receipt = await exportSvgArtifacts({ type, input, output: path.join(scratch, 'no-feedback'), styles });
  const canonical = extractCanonicalSvg(await renderHtml(type));
  for (const { theme, path: file } of receipt.outputs) {
    const options = { theme, diagramType: type, styles };
    const shown = bakeSvg(canonical, options);
    assert.ok(shown === bakeSvg(canonical, { ...options, feedbackLinks: true }), 'explicit opt-in preserves default bytes');
    const hidden = fs.readFileSync(file, 'utf8');
    assert.ok(!hidden.includes('archify-generator'));
    assert.ok(hidden === shown.replace(/<metadata id="archify-generator">[^<]*<\/metadata>/, ''), 'all other SVG bytes stay intact');
  }
});

test('export-svg preserves drilldown nodes without exporting their HTML navigation', async () => {
  const { parse: parseSvg } = await import('../archify/shared/vendor/html-parser.mjs');
  const name = 'drilldown-integrations.architecture.json';
  const input = path.join(skillRoot, 'examples', name);
  const canonical = extractCanonicalSvg(await renderHtml('architecture', name));
  assert.match(canonical, /<a\b[^>]*\bhref="drilldown-platform\.html"/);

  const stem = path.join(scratch, 'drilldown');
  const result = await runCliInProcess(['export-svg', 'architecture', input, stem, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.deepEqual(receipt.outputs.map(entry => entry.theme), ['light', 'dark']);
  const walkNodes = node => [node, ...(node.childNodes || []).flatMap(walkNodes)];
  for (const entry of receipt.outputs) {
    const svg = fs.readFileSync(entry.path, 'utf8');
    assert.doesNotThrow(() => parseXml(svg));
    assert.equal(entry.camo.ok, true);
    const elements = walkNodes(parseSvg(svg));
    const drilldown = elements.find(node => node.tagName === 'a'
      && node.attrs?.some(attr => attr.name === 'data-archify-drilldown' && attr.value === '1'));
    assert.ok(drilldown, 'the drilldown anchor wrapper survives baking');
    const attrs = Object.fromEntries(drilldown.attrs.map(({ name: key, value }) => [key, value]));
    assert.equal(attrs.class, 'archify-drilldown-link');
    assert.equal(attrs.href, undefined);
    const descendants = walkNodes(drilldown);
    assert.ok(descendants.some(node => node.attrs?.some(attr => attr.name === 'data-node-id' && attr.value === 'gateway')));
    assert.ok(descendants.some(node => node.attrs?.some(attr => attr.name === 'class' && attr.value === 'archify-drilldown-mark')));
  }
});

test('export-svg rejects bad arguments and renderer failures with structured receipts', async () => {
  const input = path.join(skillRoot, 'examples', EXAMPLES.sequence);
  const badTheme = await runCliInProcess(['export-svg', 'sequence', input, path.join(scratch, 'x'), '--theme', 'neon', '--json']);
  assert.equal(badTheme.status, 2);
  const themeReceipt = JSON.parse(badTheme.stdout);
  assert.equal(themeReceipt.ok, false);
  assert.equal(themeReceipt.stage, 'arguments');
  assert.equal(themeReceipt.diagnostics[0].code, 'cli/unsupported-option');

  const badType = await runCliInProcess(['export-svg', 'explainer', input, path.join(scratch, 'x'), '--json']);
  assert.equal(badType.status, 2);
  assert.equal(JSON.parse(badType.stdout).diagnostics[0].code, 'cli/unknown-diagram-type');

  const unknownOption = await runCliInProcess(['export-svg', 'sequence', input, path.join(scratch, 'x'), '--bogus']);
  assert.equal(unknownOption.status, 2);
  assert.match(unknownOption.stderr, /Unknown export-svg option "--bogus"/);

  const broken = path.join(scratch, 'broken.sequence.json');
  const document = JSON.parse(fs.readFileSync(input, 'utf8'));
  delete document.participants;
  fs.writeFileSync(broken, JSON.stringify(document));
  const failure = await runCliInProcess(['export-svg', 'sequence', broken, path.join(scratch, 'broken'), '--json']);
  assert.equal(failure.status, 1);
  const failureReceipt = JSON.parse(failure.stdout);
  assert.equal(failureReceipt.ok, false);
  assert.equal(failureReceipt.stage, 'render');
  assert.equal(failureReceipt.diagnostics[0].code, 'schema/required');
  assert.ok(!fs.existsSync(path.join(scratch, 'broken-light.svg')), 'no partial output on failure');
});

test('standalone SVG omits unused font subsets, Excalifont, dead viewer CSS, and unrelated notices while keeping required glyphs and licenses', async () => {
  const oflLicense = fs.readFileSync(path.join(skillRoot, 'assets', 'JetBrainsMono-OFL.txt'), 'utf8').trim();
  const makeSvg = (text, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" data-preset="classic"><text x="10" y="30" class="t-primary">${text}</text>${extra}</svg>`;
  const fontFaces = (svg) => [...styleText(svg).matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => ({
    family: m[0].match(/font-family:\s*'([^']+)'/)?.[1],
    range: m[0].match(/unicode-range:\s*([^;]+)/)?.[1] || 'ALL',
  }));

  // ASCII-only classic SVG embeds only the latin JetBrains Mono subset.
  const ascii = bakeSvg(makeSvg('API Gateway -> DB'), { theme: 'light', styles });
  assert.doesNotThrow(() => parseXml(ascii));
  assert.deepEqual(assertCamoSafeSvg(ascii, { assert: false }).problems, []);
  const asciiFaces = fontFaces(ascii);
  assert.equal(asciiFaces.length, 1);
  assert.equal(asciiFaces[0].family, 'JetBrains Mono');
  assert.match(asciiFaces[0].range, /U\+0000-00FF/);
  const asciiCss = styleText(ascii);
  assert.ok(asciiCss.includes(oflLicense), 'embedded JetBrains Mono retains full OFL 1.1 text');
  assert.doesNotMatch(asciiCss, /Excalifont|data-focus-active|data-reach-active|data-route-active|data-lens-active|data-change|\.t-change-added|svg\[data-theme="light"\]\s*\{/, 'dead viewer/diff/unused-preset CSS and variable blocks are omitted');
  const notices = ascii.match(/<metadata id="archify-software-notices">([\s\S]*?)<\/metadata>/)[1];
  const apacheLicense = fs.readFileSync(path.join(skillRoot, 'LICENSE'), 'utf8').trimEnd();
  assert.match(notices, /Copyright \(c\) 2025 Cocoon AI/);
  const unescapedNotices = notices
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
  assert.ok(unescapedNotices.includes(`LICENSE\n${apacheLicense}`), 'standalone SVG must embed verbatim Apache-2.0 LICENSE text per §4(a)');
  assert.match(notices, /LICENSE-MIT/);
  assert.doesNotMatch(notices, /three\.js|OASIS SARIF|Pele 1\.3\.0|Excalifont/i);

  // Each non-Latin JetBrains Mono subset is included whenever matching text is present (including XML entities).
  for (const [label, sample, expectedRange] of [
    ['cyrillic', 'Привет мир', /U\+0400-045F/],
    ['cyrillic entity', '&#x041F;&#x0440;', /U\+0400-045F/],
    ['cyrillic-ext', 'Ғажап', /U\+0460-052F/],
    ['greek', 'Ωμέγα', /U\+0370-0377/],
    ['vietnamese', 'Tiếng Việt', /U\+1EA0-1EF9/],
    ['latin-ext', 'Łódź šč', /U\+0100-02BA/],
  ]) {
    const svg = bakeSvg(makeSvg(sample), { theme: 'light', styles });
    assert.doesNotThrow(() => parseXml(svg));
    const faces = fontFaces(svg);
    assert.ok(faces.some((f) => f.family === 'JetBrains Mono' && expectedRange.test(f.range)), `${label} must include matching JetBrains Mono subset`);
    assert.ok(!faces.some((f) => f.family === 'Excalifont'), `${label} classic preset omits Excalifont`);
  }

  // Non-sketch presets omit Excalifont; hand-drawn presets include it and its notice.
  for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial']) {
    const svg = bakeSvg(makeSvg('Hello'), { theme: 'dark', preset, styles });
    assert.ok(!fontFaces(svg).some((f) => f.family === 'Excalifont'), `${preset} omits Excalifont`);
    assert.doesNotMatch(svg, /Excalifont/);
  }
  for (const preset of ['sketch', 'pastel', 'playbook', 'notebook']) {
    const svg = bakeSvg(makeSvg('Hello'), { theme: 'dark', preset, styles });
    assert.doesNotThrow(() => parseXml(svg));
    assert.ok(fontFaces(svg).some((f) => f.family === 'Excalifont'), `${preset} includes Excalifont`);
    assert.match(svg.match(/<metadata id="archify-software-notices">([\s\S]*?)<\/metadata>/)[1], /Excalifont/);
  }

  // Diff/change CSS rules are retained when data-change appears in the SVG.
  const diffSvg = bakeSvg(makeSvg('Added', '<g data-node-id="a" data-change="added"><rect width="20" height="20"/></g>'), { theme: 'light', styles });
  assert.match(styleText(diffSvg), /\[data-change="added"\]/);
  assert.match(styleText(diffSvg), /\.c-change-swatch-added/);

  // CDATA text contributes code points for font subsetting without decoding literal entity text.
  const cdataSvg = bakeSvg(makeSvg('<![CDATA[Привет]]>'), { theme: 'light', styles });
  assert.doesNotThrow(() => parseXml(cdataSvg));
  assert.ok(fontFaces(cdataSvg).some((f) => f.family === 'JetBrains Mono' && /U\+0400-045F/.test(f.range)), 'CDATA Cyrillic must include Cyrillic JetBrains Mono subset');
  const cdataLiteralEntitySvg = bakeSvg(makeSvg('<![CDATA[&#x041F;]]>'), { theme: 'light', styles });
  assert.ok(!fontFaces(cdataLiteralEntitySvg).some((f) => f.family === 'JetBrains Mono' && /U\+0400-045F/.test(f.range)), 'literal entity text inside CDATA must not trigger Cyrillic subset');

  // Root-level style Excalifont references keep Excalifont even on the classic preset.
  const rootFontSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" style="font-family:Excalifont"><text x="10" y="25">Hello</text></svg>', { theme: 'light', styles });
  assert.ok(fontFaces(rootFontSvg).some((f) => f.family === 'Excalifont'), 'root style Excalifont reference must keep Excalifont');

  // Root-level theme variable references (including style, leading whitespace, and color-mix) are baked before dropping the variable block.
  const expectedLightText = resolveThemeVariables(styles.rules, { theme: 'light', preset: 'classic' }).get('--text');
  const rootVarSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" style="color:var(--text)"><text x="10" y="25" fill="currentColor">A</text></svg>', { theme: 'light', styles });
  assert.equal(rootAttributes(rootVarSvg).style, `color: ${expectedLightText}`);
  assert.doesNotMatch(styleText(rootVarSvg), /svg\[data-theme="light"\]\s*\{/, 'resolved root var does not require variable block');
  const rootSpaceVarSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" fill=" var(--text)"><text x="10" y="25">A</text></svg>', { theme: 'light', styles });
  assert.equal(rootAttributes(rootSpaceVarSvg).fill, expectedLightText);
  assert.doesNotMatch(styleText(rootSpaceVarSvg), /svg\[data-theme="light"\]\s*\{/, 'trimmed root presentation var does not require variable block');
  const rootMixSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" fill="color-mix(in srgb, var(--text) 50%, transparent)"><text x="10" y="25">A</text></svg>', { theme: 'light', styles });
  assert.doesNotMatch(rootAttributes(rootMixSvg).fill, /var\(|color-mix\(/);
  assert.doesNotMatch(styleText(rootMixSvg), /svg\[data-theme="light"\]\s*\{/, 'compiled root color-mix does not require variable block');

  // Nested fallback resolves cleanly and drops the variable block; an unbaked theme variable reference retains it.
  const resolvedFallbackSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><rect width="20" height="20" style="fill:var(--missing-custom, var(--bg))"/></svg>', { theme: 'light', styles });
  assert.match(resolvedFallbackSvg, /fill:\s*#/, 'nested fallback resolves cleanly');
  assert.doesNotMatch(styleText(resolvedFallbackSvg), /svg\[data-theme="light"\]\s*\{/, 'resolved nested fallback does not require variable block');
  const retainedVarSvg = bakeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><rect width="20" height="20" style="fill:var(--text)" data-raw="var(--bg)"/></svg>', { theme: 'light', styles });
  assert.match(styleText(retainedVarSvg), /svg\[data-theme="light"\]\s*\{/, 'unbaked theme variable reference retains variable block');

  // Inline-stage guard falls back to subprocess when host-read env keys differ from invocation env.
  const { canInlineStage } = await import('../archify/renderers/shared/artifact-stages.mjs');
  const seqRenderer = path.join(skillRoot, 'renderers', 'sequence', 'render-sequence.mjs');
  assert.equal(canInlineStage(seqRenderer, { ...process.env, ARCHIFY_BRAND_ALLOW_PRIVATE: '0' }), (process.env.ARCHIFY_BRAND_ALLOW_PRIVATE ?? undefined) === '0');
  assert.equal(canInlineStage(seqRenderer, { ...process.env, ARCHIFY_BRAND_CAPTURE_TIMEOUT_MS: '500' }), (process.env.ARCHIFY_BRAND_CAPTURE_TIMEOUT_MS ?? undefined) === '500');
  assert.equal(canInlineStage(seqRenderer, { ...process.env, ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS: '100' }), false);
  assert.equal(canInlineStage(seqRenderer, { ...process.env, ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS: '1000' }), false);
});

test('export-svg produces identical Camo-safe SVG both in-process and via subprocess fallback', async () => {
  const input = path.join(skillRoot, 'examples', EXAMPLES.sequence);
  const inlineRes = await exportSvgArtifacts({ type: 'sequence', input, output: path.join(scratch, 'mode-inline'), theme: 'light', styles });
  const subRes = await exportSvgArtifacts({ type: 'sequence', input, output: path.join(scratch, 'mode-sub'), theme: 'light', env: { ARCHIFY_CLI_SUBPROCESS: '1' }, styles });
  const inlineSvg = fs.readFileSync(inlineRes.outputs[0].path, 'utf8');
  const subSvg = fs.readFileSync(subRes.outputs[0].path, 'utf8');
  assert.equal(inlineSvg, subSvg, 'in-process and subprocess export-svg must be byte-identical');
  assert.deepEqual(assertCamoSafeSvg(inlineSvg, { assert: false }).problems, []);
});
