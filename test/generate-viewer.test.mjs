import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compactCss, compactHtml, compactJs, generateViewer, viewerCssSources } from '../scripts/generate-viewer.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const marker = '/* ARCHIFY:READER_LAYOUT */';
const viewerCssMarker = '/* ARCHIFY:VIEWER_CSS */';
const fontsMarker = '/* ARCHIFY:FONTS */';
const analysisEntryMarker = '/* ARCHIFY:ANALYSIS_ENTRY_CSS */';
const exportMarker = '/* ARCHIFY:EXPORT */';
const cleanupMarker = '/* ARCHIFY:EXPORT_CLEANUP */';
const excalidrawMarker = '/* ARCHIFY:EXCALIDRAW_SCENE */';
const chromeMarker = '/* ARCHIFY:CHROME_LAYOUT */';
const cameraMarker = '/* ARCHIFY:CAMERA */';
const radarMarker = '/* ARCHIFY:RADAR */';
const motionMarker = '/* ARCHIFY:MOTION_GOVERNOR */';
const finderMarker = '/* ARCHIFY:NODE_FINDER */';
const outlineMarker = '/* ARCHIFY:NODE_OUTLINE */';
const treeMarker = '/* ARCHIFY:TREE_BRANCHES */';
const intentMarker = '/* ARCHIFY:INTENT_TRACE */';
const legendMarker = '/* ARCHIFY:LEGEND_PREVIEW */';
const routeMarker = '/* ARCHIFY:ROUTE_PROBE */';
const focusMarker = '/* ARCHIFY:FOCUS */';
const sketchMarker = '/* ARCHIFY:SKETCH_SURFACE */';
const editMarker = '/* ARCHIFY:DIRECT_EDIT */';
const fragments = { fonts: fontsMarker, viewerCss: viewerCssMarker, analysisEntry: analysisEntryMarker, export: exportMarker, reader: marker, cleanup: cleanupMarker, excalidraw: excalidrawMarker, chrome: chromeMarker, camera: cameraMarker, radar: radarMarker, motion: motionMarker, finder: finderMarker, outline: outlineMarker, tree: treeMarker, intent: intentMarker, legend: legendMarker, route: routeMarker, focus: focusMarker, sketch: sketchMarker, edit: editMarker };
const exportChildren = { cleanup: cleanupMarker, excalidraw: excalidrawMarker };
const scriptSlots = Object.values(fragments).filter(slot => ![cleanupMarker, excalidrawMarker, fontsMarker, viewerCssMarker, analysisEntryMarker].includes(slot));
const fragmentFiles = (f, name) => Array.isArray(f[name]) ? f[name] : [f[name]];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-viewer-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'archify/assets'), { recursive: true });
  fs.mkdirSync(path.join(root, 'archify/renderers/shared'), { recursive: true });
  const analysisClient = 'archify/modules/code-analysis/overlay/client';
  fs.mkdirSync(path.join(root, analysisClient), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, analysisClient, 'entry.css'), path.join(root, analysisClient, 'entry.css'));
  fs.copyFileSync(path.join(repoRoot, 'archify/renderers/shared/path-semantics.mjs'), path.join(root, 'archify/renderers/shared/path-semantics.mjs'));
  fs.copyFileSync(path.join(repoRoot, 'archify/renderers/shared/excalidraw-export.mjs'), path.join(root, 'archify/renderers/shared/excalidraw-export.mjs'));
  fs.cpSync(path.join(repoRoot, 'viewer'), path.join(root, 'viewer'), { recursive: true });
  const output = path.join(root, 'archify/assets/template.html');
  fs.copyFileSync(path.join(repoRoot, 'scripts/generate-viewer.mjs'), path.join(root, 'scripts/generate-viewer.mjs'));
  const cssDirectory = path.join(root, 'viewer/css');
  const discoveredCss = fs.readdirSync(cssDirectory).filter(file => file.endsWith('.css'))
    .sort().map(file => `css/${file}`);
  assert.deepEqual(discoveredCss, viewerCssSources,
    `viewer/css must match viewerCssSources; missing=${viewerCssSources.filter(file => !discoveredCss.includes(file)).join(', ') || 'none'}; extra=${discoveredCss.filter(file => !viewerCssSources.includes(file)).join(', ') || 'none'}`);
  fs.copyFileSync(path.join(repoRoot, 'archify/assets/template.html'), output);
  return {
    root, output,
    shell: path.join(root, 'viewer/template.source.html'),
    fonts: path.join(root, 'viewer/fonts.css'),
    viewerCss: discoveredCss.map(file => path.join(root, 'viewer', file)),
    analysisEntry: path.join(root, analysisClient, 'entry.css'),
    export: path.join(root, 'viewer/export.js'),
    reader: path.join(root, 'viewer/reader-layout.js'),
    cleanup: path.join(root, 'viewer/export-cleanup.js'),
    excalidraw: path.join(root, 'archify/renderers/shared/excalidraw-export.mjs'),
    chrome: path.join(root, 'viewer/viewer-chrome-layout.js'),
    camera: path.join(root, 'viewer/viewer-camera.js'),
    radar: path.join(root, 'viewer/semantic-radar.js'),
    motion: path.join(root, 'viewer/motion-governor.js'),
    finder: path.join(root, 'viewer/node-finder.js'),
    outline: path.join(root, 'viewer/node-outline.js'),
    tree: path.join(root, 'viewer/tree-branches.js'),
    intent: path.join(root, 'viewer/intent-trace.js'),
    legend: path.join(root, 'viewer/legend-preview.js'),
    route: path.join(root, 'viewer/route-probe.js'),
    focus: path.join(root, 'viewer/focus.js'),
    sketch: path.join(root, 'viewer/sketch-surface.js'),
    edit: path.join(root, 'viewer/direct-edit.js'),
    run: (...args) => spawnSync(process.execPath, [path.join(root, 'scripts/generate-viewer.mjs'), ...args], {
      cwd: os.tmpdir(), encoding: 'utf8',
    }),
  };
}

test('the committed Viewer rebuilds deterministically outside the repository working directory', (t) => {
  const f = fixture(t);
  const baseline = fs.readFileSync(f.output);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const generated = f.run();
    assert.equal(generated.status, 0, generated.stderr);
    assert.deepEqual(fs.readFileSync(f.output), baseline);
  }
  const beforeCheck = fs.statSync(f.output).mtimeMs;
  const checked = f.run('--check');
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(fs.statSync(f.output).mtimeMs, beforeCheck, '--check must not rewrite output');
});

test('the generated Viewer declares color-scheme for the chosen theme', (t) => {
  const f = fixture(t);
  generateViewer({ root: f.root });
  const generated = fs.readFileSync(f.output, 'utf8');
  // The meta tag tells the browser both schemes are supported, so the first
  // paint is not a white flash on dark-preferring systems.
  assert.match(generated, /<meta name="color-scheme" content="dark light">/);
  // Bare color-scheme declarations (not prefers-color-scheme queries) must
  // sit in their own theme block, so native browser UI follows data-theme.
  const darkBlock = generated.search(/\[data-theme="dark"\]\s*\{/);
  const lightBlock = generated.search(/\[data-theme="light"\]\s*\{/);
  const darkDecl = generated.search(/(?<!prefers-)color-scheme:\s*dark/);
  const lightDecl = generated.search(/(?<!prefers-)color-scheme:\s*light/);
  assert.ok(darkBlock !== -1, 'dark theme block exists');
  assert.ok(lightBlock !== -1, 'light theme block exists');
  assert.ok(darkDecl > darkBlock && darkDecl < lightBlock, 'color-scheme: dark lives in the dark theme block');
  assert.ok(lightDecl > lightBlock, 'color-scheme: light lives in the light theme block');
});

test('Viewer generation runs through a preserved symlink entry', (t) => {
  const f = fixture(t);
  const script = path.join(f.root, 'scripts/generate-viewer.mjs');
  const alias = path.join(f.root, 'scripts/generate-viewer-alias.mjs');
  try {
    fs.symlinkSync(script, alias);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
      t.skip(`symlinks unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  const previous = fs.readFileSync(f.output);
  fs.unlinkSync(f.output);
  const result = spawnSync(process.execPath, ['--preserve-symlinks-main', alias], {
    cwd: os.tmpdir(), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'generated archify/assets/template.html');
  assert.deepEqual(fs.readFileSync(f.output), previous);
});

test('importing the generator with an unavailable entry path does not run or throw', (t) => {
  const f = fixture(t);
  const previous = fs.readFileSync(f.output);
  const moduleUrl = pathToFileURL(path.join(f.root, 'scripts/generate-viewer.mjs')).href;
  const missingEntry = path.join(f.root, 'scripts/missing-entry.mjs');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `process.argv[1] = ${JSON.stringify(missingEntry)}; await import(${JSON.stringify(moduleUrl)}); console.log('imported');`], {
    cwd: os.tmpdir(), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'imported');
  assert.deepEqual(fs.readFileSync(f.output), previous);
});

test('editing any authoritative source requires explicit regeneration', (t) => {
  const f = fixture(t);
  const inputs = [f.shell, ...Object.keys(fragments).flatMap((fragment) => fragmentFiles(f, fragment))];
  // Run the CLI subprocess for representative inputs (shell + one CSS fragment)
  // to cover exit codes and stderr wiring; run the full per-file matrix in-process.
  const cliSmokeInputs = new Set([f.shell, f.viewerCss[0]]);
  for (const input of inputs) {
    const previous = fs.readFileSync(f.output);
    const relative = path.relative(f.root, input);
    const isCss = input === f.fonts || input === f.analysisEntry || f.viewerCss.includes(input);
    if (input === f.excalidraw) {
      const src = fs.readFileSync(input, 'utf8');
      fs.writeFileSync(input, src.replace('const sketch =', 'const sourceChange = 1;\n  const sketch ='));
    } else if (input === f.shell) {
      fs.appendFileSync(input, '\n<meta name="archify-source-change" content="1">\n');
    } else if (input === f.fonts) {
      fs.appendFileSync(input, '\n/* source change */\n');
    } else if (isCss) {
      fs.appendFileSync(input, '\n.archify-source-change{display:none}\n');
    } else {
      fs.appendFileSync(input, '\nvoid 0;\n');
    }
    if (cliSmokeInputs.has(input)) {
      const stale = f.run('--check');
      assert.equal(stale.status, 1, relative);
      assert.match(stale.stderr, /stale.*generate:viewer/);
      assert.deepEqual(fs.readFileSync(f.output), previous);
      assert.equal(f.run().status, 0);
      assert.equal(f.run('--check').status, 0);
    } else {
      assert.throws(() => generateViewer({ root: f.root, check: true }), /stale.*generate:viewer/, relative);
      assert.deepEqual(fs.readFileSync(f.output), previous);
      generateViewer({ root: f.root });
      generateViewer({ root: f.root, check: true });
    }
    assert.notDeepEqual(fs.readFileSync(f.output), previous, relative);
  }
});

test('a missing generated template is stale and can be regenerated', (t) => {
  const f = fixture(t);
  fs.unlinkSync(f.output);
  assert.equal(f.run('--check').status, 1);
  assert.equal(fs.existsSync(f.output), false);
  assert.equal(f.run().status, 0);
  assert.equal(f.run('--check').status, 0);
});

test('the story motion runtime is generated from the same authoritative Viewer source',t=>{
  const f=fixture(t),motion=path.join(f.root,'archify/story/native-motion.js');
  generateViewer({root:f.root});
  assert.deepEqual(fs.readFileSync(motion),fs.readFileSync(f.motion));
  fs.appendFileSync(motion,'\n/* stale */');
  assert.throws(()=>generateViewer({root:f.root,check:true}),/stale/);
  generateViewer({root:f.root});assert.deepEqual(fs.readFileSync(motion),fs.readFileSync(f.motion));
});

test('assembly failure matrix preserves a valid artifact', { concurrency: false }, async (t) => {
  const f = fixture(t);
  // Marker rejection depends on source structure, not production bundle size.
  // The CLI tests above and below retain the complete authoritative sources.
  fs.writeFileSync(f.shell, `<style>\n${fontsMarker}\n</style><style>\n${viewerCssMarker}\n</style><style>\n${analysisEntryMarker}\n</style><script>\n${scriptSlots.join('\n')}\n</script>\n`);
  for (const fragment of Object.keys(fragments)) {
    for (const file of fragmentFiles(f, fragment)) {
      if (fragment === 'excalidraw') {
        fs.writeFileSync(file, '// ARCHIFY:EXCALIDRAW_SCENE_START\nexport function excalidrawScene(svg) {\n  return svg;\n}\n// ARCHIFY:EXCALIDRAW_SCENE_END\n');
      } else {
        fs.writeFileSync(file, `/* ${fragment} source */\n${fragment === 'export' ? `${cleanupMarker}\n${excalidrawMarker}\n` : ''}`);
      }
    }
  }
  generateViewer({ root: f.root });
  const markerError = (slot, count) => new RegExp(`Expected exactly one ${slot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} marker in Viewer source \\(found ${count}\\)\\.`);
  async function rejectsWithoutOverwrite(label, owner, mutate, expected) {
    await t.test(`assembly rejects ${label} without overwriting a valid artifact`, () => {
      const previous = fs.readFileSync(f.output);
      const original = fs.readFileSync(owner);
      try {
        mutate();
        for (const check of [false, true]) {
          assert.throws(() => generateViewer({ root: f.root, check }), expected, label);
          assert.deepEqual(fs.readFileSync(f.output), previous);
          assert.deepEqual(fs.readdirSync(path.dirname(f.output)), ['template.html']);
        }
      } finally {
        fs.writeFileSync(owner, original);
        fs.writeFileSync(f.output, previous);
      }
    });
  }
  await rejectsWithoutOverwrite('missing shell', f.shell, () => fs.unlinkSync(f.shell), /ENOENT/);
  for (const [fragment, slot] of Object.entries(fragments)) {
    const isExportChild = fragment in exportChildren;
    const owner = isExportChild ? f.export : f.shell;
    const childError = isExportChild
      ? new RegExp(`export\\.js must contain exactly one ${slot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} marker\\.`)
      : markerError(slot, 0);
    await rejectsWithoutOverwrite(`${fragment}: missing marker`, owner,
      () => fs.writeFileSync(owner, fs.readFileSync(owner, 'utf8').replace(slot, '')), childError);
    await rejectsWithoutOverwrite(`${fragment}: duplicate marker`, owner,
      () => fs.appendFileSync(owner, slot), isExportChild
        ? childError
        : markerError(slot, 2));
    for (const file of fragmentFiles(f, fragment)) {
      const label = path.relative(f.root, file);
      await rejectsWithoutOverwrite(`${label}: missing fragment`, file, () => fs.unlinkSync(file), /ENOENT/);
      await rejectsWithoutOverwrite(`${label}: empty fragment`, file, () => fs.writeFileSync(file, ' \n'), /empty/);
      for (const [embedded, embeddedSlot] of Object.entries(fragments)) {
        const viewerRelative = path.relative(path.join(f.root, 'viewer'), file).split(path.sep).join('/');
        const expected = fragment === 'export' && embedded in exportChildren
          ? new RegExp(`export\\.js must contain exactly one ${embeddedSlot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} marker\\.`)
          : new RegExp(`Unexpected ${embeddedSlot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} marker in ${viewerRelative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`);
        await rejectsWithoutOverwrite(`${label}: ${embedded} marker`, file,
          () => fs.appendFileSync(file, embeddedSlot), expected);
      }
    }
  }
  await rejectsWithoutOverwrite('excalidraw: missing start marker', f.excalidraw,
    () => fs.writeFileSync(f.excalidraw, 'export function excalidrawScene() {\n}\n// ARCHIFY:EXCALIDRAW_SCENE_END\n'), /EXCALIDRAW_SCENE_START/);
  await rejectsWithoutOverwrite('excalidraw: missing end marker', f.excalidraw,
    () => fs.writeFileSync(f.excalidraw, '// ARCHIFY:EXCALIDRAW_SCENE_START\nexport function excalidrawScene() {\n}\n'), /EXCALIDRAW_SCENE_END/);
  await rejectsWithoutOverwrite('excalidraw: duplicate start marker', f.excalidraw,
    () => fs.appendFileSync(f.excalidraw, '// ARCHIFY:EXCALIDRAW_SCENE_START\n'), /EXCALIDRAW_SCENE_START/);
  await rejectsWithoutOverwrite('excalidraw: misordered markers', f.excalidraw,
    () => fs.writeFileSync(f.excalidraw, '// ARCHIFY:EXCALIDRAW_SCENE_END\nexport function excalidrawScene() {\n}\n// ARCHIFY:EXCALIDRAW_SCENE_START\n'), /after/);
  await rejectsWithoutOverwrite('excalidraw: non-declaration block', f.excalidraw,
    () => fs.writeFileSync(f.excalidraw, '// ARCHIFY:EXCALIDRAW_SCENE_START\nfunction other() {}\n// ARCHIFY:EXCALIDRAW_SCENE_END\n'), /begin with export function excalidrawScene/);
  await rejectsWithoutOverwrite('excalidraw: invalid generated script syntax', f.excalidraw,
    () => fs.writeFileSync(f.excalidraw, '// ARCHIFY:EXCALIDRAW_SCENE_START\nexport function excalidrawScene() {\n  return 1;\n// ARCHIFY:EXCALIDRAW_SCENE_END\n'), SyntaxError);
  await rejectsWithoutOverwrite('script validation: closing tag with trailing whitespace', f.shell,
    () => fs.writeFileSync(f.shell, `${fs.readFileSync(f.shell, 'utf8')}\n<script>const broken = ;</script >\n`), SyntaxError);
  await rejectsWithoutOverwrite('script validation: data-type="module" does not skip classic script validation', f.shell,
    () => fs.writeFileSync(f.shell, `${fs.readFileSync(f.shell, 'utf8')}\n<script data-type="module">const broken = ;</script>\n`), SyntaxError);
});

test('classic script validation skips JSON data blocks and ES modules while validating classic scripts', (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.shell, [
    `<style>${fontsMarker}</style><style>${viewerCssMarker}</style><style>${analysisEntryMarker}</style>`,
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"SoftwareApplication"}</script>',
    '<script type="module">export const ok = 1;</script>',
    `<script data-type="module">\n${scriptSlots.join('\n')}\n</script >`,
  ].join('\n'));
  for (const fragment of Object.keys(fragments)) {
    for (const file of fragmentFiles(f, fragment)) {
      if (fragment === 'excalidraw') {
        fs.writeFileSync(file, '// ARCHIFY:EXCALIDRAW_SCENE_START\nexport function excalidrawScene() { return {}; }\n// ARCHIFY:EXCALIDRAW_SCENE_END\n');
      } else {
        fs.writeFileSync(file, `/* ${fragment} */\n${fragment === 'export' ? `${cleanupMarker}\n${excalidrawMarker}\n` : ''}`);
      }
    }
  }
  generateViewer({ root: f.root });
  assert.ok(fs.readFileSync(f.output, 'utf8').includes('application/ld+json'));
});

test('excalidrawScene extraction ignores commented fake declarations and preserves unindented nested braces', (t) => {
  const f = fixture(t);
  const realBody = 'function excalidrawScene(svg) {\n  if (svg) {\n    return svg;\n}\n  return null;\n}';
  fs.writeFileSync(f.shell, `<style>\n${fontsMarker}\n</style><style>\n${viewerCssMarker}\n</style><style>\n${analysisEntryMarker}\n</style><script>\n${scriptSlots.join('\n')}\n</script>\n`);
  for (const fragment of Object.keys(fragments)) {
    for (const file of fragmentFiles(f, fragment)) {
      if (fragment === 'excalidraw') {
        fs.writeFileSync(file, [
          '// export function excalidrawScene() { return "fake"; }',
          '/* export function excalidrawScene() {',
          '} */',
          '// ARCHIFY:EXCALIDRAW_SCENE_START',
          `export ${realBody}`,
          '// ARCHIFY:EXCALIDRAW_SCENE_END',
          '',
        ].join('\n'));
      } else {
        fs.writeFileSync(file, `/* ${fragment} */\n${fragment === 'export' ? `${cleanupMarker}\n${excalidrawMarker}\n` : ''}`);
      }
    }
  }
  generateViewer({ root: f.root });
  const generated = fs.readFileSync(f.output, 'utf8');
  const expected = compactJs(realBody);
  assert.ok(generated.includes(expected), 'unindented nested brace must remain intact inside extracted excalidrawScene');
  assert.ok(!generated.includes('return "fake"') && !generated.includes('return"fake"'), 'commented fake declarations outside markers must be ignored');
});

test('assembly preserves literal replacement tokens, Unicode and verbatim font bytes', (t) => {
  const f = fixture(t);
  const literal = "$& $' $` $$ 中文 \u{1f5fa}";
  const reader = `// ${literal}\r\n(function () { return "${literal}"; })();\r\n`;
  const css = '/* === TOKENS === */\r\n:root { --x: 1; }';
  const tokens = "/* $& $' $` $$ 中文 */\r\n";
  const fonts = tokens + '/* === FONT TOKENS === */\r\n@font-face { src: url(data:font/woff2;base64,AA==); }\r\n';
  const cssSources = f.viewerCss.map((_, index) => `${tokens}\r\n:root { --index: ${index}; }\r\n`);
  fs.writeFileSync(f.shell, `<style id="archify-fonts">\r\n${fontsMarker}\r\n</style><style>${viewerCssMarker}\r\n</style><style>${analysisEntryMarker}\n</style><script>\r\n${scriptSlots.join('')}</script>\n`);
  f.viewerCss.forEach((file, index) => fs.writeFileSync(file, cssSources[index]));
  fs.writeFileSync(f.fonts, fonts);
  fs.writeFileSync(f.analysisEntry, css);
  const excalidrawBody = `function excalidrawScene(svg) {\r\n  return "${literal}";\r\n}`;
  fs.writeFileSync(f.export, reader + cleanupMarker + excalidrawMarker);
  fs.writeFileSync(f.cleanup, reader);
  fs.writeFileSync(f.excalidraw, `// ARCHIFY:EXCALIDRAW_SCENE_START\r\nexport ${excalidrawBody}\r\n// ARCHIFY:EXCALIDRAW_SCENE_END\r\n`);
  for (const [name, slot] of Object.entries(fragments)) {
    if (scriptSlots.includes(slot) && slot !== exportMarker) fs.writeFileSync(f[name], reader);
  }
  const generated = f.run();
  assert.equal(generated.status, 0, generated.stderr);
  const output = fs.readFileSync(f.output, 'utf8');
  // The font source is injected verbatim, including comments and CRLF.
  assert.ok(output.includes(`<style id="archify-fonts">\r\n${fonts}</style>`), 'fonts must remain verbatim');
  // Non-font CSS is compacted with comments stripped and declarations preserved.
  const expectedCss = f.viewerCss.map((_, index) => `:root{--index:${index}}`).join('');
  assert.ok(output.includes(`<style>${expectedCss}</style>`), 'viewer CSS must compact cleanly');
  assert.ok(output.includes('<style>:root{--x:1}</style>'), 'analysis entry CSS must compact cleanly');
  // Literal replacement tokens and Unicode inside JS string literals survive intact.
  const expectedJs = compactJs(reader.repeat(2) + excalidrawBody + reader.repeat(scriptSlots.length - 1));
  assert.ok(output.includes(`<script>${expectedJs}</script>`), 'JS literals and Unicode must survive compaction');
  assert.equal(f.run('--check').status, 0);
});

test('compactors preserve tricky JS, CSS, and HTML semantics', () => {
  const js = [
    'const re = /a\\/b[c/d]e/gi;',
    'const div = (10 + 2) / 3;',
    'if (re.test("x")) /ok/.test("ok");',
    'const tpl = `a ${`b ${1 + 2}`} \\${c}`;',
    'const ops = a + +b + (c - -d) + (e-- > f) + (g < !h) + (1 .toString());',
    'const t = ok ? .5 : 1;',
    'var ok = /x/ instanceof RegExp;',
    'var of = 6; var n1 = of / 2;',
    'var n2 = function() {} / 2;',
    'var n3 = function named() {} / 2;',
    'for (const v of /ab/g) {}',
    'const x = /* multi\nline */ 1;',
    'return /* comment */ re;',
    '// trailing comment',
  ].join('\n');
  const outJs = compactJs(js);
  assert.equal(outJs, [
    'const re=/a\\/b[c/d]e/gi;',
    'const div=(10+2)/3;',
    'if(re.test("x"))/ok/.test("ok");',
    'const tpl=`a ${`b ${1+2}`} \\${c}`;',
    'const ops=a+ +b+(c- -d)+(e-- >f)+(g< !h)+(1 .toString());',
    'const t=ok?.5:1;',
    'var ok=/x/ instanceof RegExp;',
    'var of=6;var n1=of/2;',
    'var n2=function(){}/2;',
    'var n3=function named(){}/2;',
    'for(const v of/ab/g){}',
    'const x=\n1;',
    'return re;',
  ].join('\n'));

  const css = [
    '/* leading comment */',
    '@media (min-width: 10px) and (max-width: 20px) {',
    '  .a :hover { width: calc(100% - 20px); background: url("data:image/svg+xml,a b"); }',
    '}',
    '.a /* note */ :hover { color: red; }',
    '.u { background: url(a\\)/* c */b); }',
    '.x/*sep*/.y { content: "/* keep */"; }',
    '.m { color: red; }',
  ].join('\n');
  assert.equal(
    compactCss(css),
    '@media (min-width:10px) and (max-width:20px){.a :hover{width:calc(100% - 20px);background:url("data:image/svg+xml,a b")}}.a :hover{color:red}.u{background:url(a\\)/* c */b)}.x.y{content:"/* keep */"}.m{color:red}',
  );

  const html = [
    '  <!-- drop me -->',
    '      <!-- ARCHIFY:SVG_SLOT_START -->',
    '    <!-- ARCHIFY:I18N_DATA -->',
    '      <p class="subtitle">[Subtitle description]</p>',
    '  <p>A<code>x</code>B</p>',
    '  <p>A <code>x</code> B</p>',
    '  <div title="first',
    '      second">x</div>',
    '  <pre>  keep   spaces  </pre>',
  ].join('\n');
  assert.equal(
    compactHtml(html),
    '      <!-- ARCHIFY:SVG_SLOT_START -->\n    <!-- ARCHIFY:I18N_DATA -->\n<p class="subtitle">[Subtitle description]</p>\n<p>A<code>x</code>B</p>\n<p>A <code>x</code> B</p>\n<div title="first\n      second">x</div>\n<pre>  keep   spaces  </pre>',
  );
});

test('an invalid invocation cannot silently regenerate the template', (t) => {
  const f = fixture(t);
  const previous = fs.readFileSync(f.output);
  const result = f.run('--chek');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage:/);
  assert.deepEqual(fs.readFileSync(f.output), previous);
});

for (const [name, childSlot] of [['Cleanup', cleanupMarker], ['Excalidraw', excalidrawMarker]]) {
  for (const placement of ['additional shell slot', 'moved to shell']) {
    test(`${name} ownership rejects ${placement} without overwriting output`, (t) => {
      const f = fixture(t);
      const previous = fs.readFileSync(f.output);
      fs.appendFileSync(f.shell, childSlot);
      if (placement === 'moved to shell') {
        fs.writeFileSync(f.export, fs.readFileSync(f.export, 'utf8').replace(childSlot, ''));
      }
      for (const args of [[], ['--check']]) {
        const result = f.run(...args);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /marker/);
        assert.deepEqual(fs.readFileSync(f.output), previous);
        assert.deepEqual(fs.readdirSync(path.dirname(f.output)), ['template.html']);
      }
    });
  }
}
