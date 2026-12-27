import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { runFast } from './helpers/cli.mjs';
import {
  renderArchitectureDeltaHtml,
  validateArchitectureDeltaHtml,
} from '../archify/delta/architecture-delta.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const skillRoot = path.join(repoRoot, 'archify');
const baseFixture = path.join(skillRoot, 'examples/checkout-platform.base.architecture.json');
const headFixture = path.join(skillRoot, 'examples/checkout-platform.head.architecture.json');

function readRepo(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function extractFunctionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Expected function ${name} to exist`);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`Unterminated function ${name}`);
}

function luminance(hex) {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((offset) => parseInt(clean.slice(offset, offset + 2), 16) / 255);
  const linear = rgb.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fgHex, bgHex) {
  const [light, dark] = [luminance(fgHex), luminance(bgHex)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

function emptyReceipt() {
  return {
    schemaVersion: 1,
    command: 'compare',
    completeness: 'complete',
    proofLevel: 'authored-snapshots',
    view: { visualPreset: 'classic' },
    base: { title: 'Base' },
    head: { title: 'Head' },
    summary: {
      components: { added: 0, removed: 0, changed: 0, moved: 0 },
      connections: { added: 0, removed: 0, changed: 0, rerouted: 0 },
      boundaries: { added: 0, removed: 0, changed: 0, geometryChanged: 0 },
      presentationChanged: false,
      provenanceChanged: false,
    },
    changes: { components: [], connections: [], boundaries: [] },
  };
}

function renderMinimalDelta(overrides = {}) {
  const minimalSvg = '<svg viewBox="0 0 100 100"></svg>';
  return renderArchitectureDeltaHtml({
    receipt: emptyReceipt(),
    baseSvg: minimalSvg,
    deltaSvg: minimalSvg,
    headSvg: minimalSvg,
    artifactCss: ':root{--archify-test:1}',
    ...overrides,
  });
}

test('viewer export and delta shell avoid blocking alert() dialogs and start toast expiry on display', () => {
  const exportJs = readRepo('viewer/export.js');
  const deltaMjs = readRepo('archify/delta/architecture-delta.mjs');

  assert.doesNotMatch(exportJs, /\balert\s*\(/, 'viewer/export.js must not call blocking alert()');
  assert.doesNotMatch(deltaMjs, /\bwindow\.alert\s*\(|\balert\s*\(/, 'architecture-delta.mjs must not call blocking alert()');

  const toastSource = extractFunctionSource(exportJs, 'toast');
  const classes = new Set();
  const attrs = new Map();
  let nextFrameId = 1;
  let nextTimerId = 1;
  const frames = new Map();
  const timers = new Map();
  const toastEl = {
    textContent: '',
    style: {},
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
  };
  const ctx = {
    toastEl,
    toastTimer: null,
    toastFrame: null,
    requestAnimationFrame: (cb) => {
      const id = nextFrameId++;
      frames.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    setTimeout: (cb, ms) => {
      const id = nextTimerId++;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  const toast = vm.runInNewContext(`(${toastSource})`, ctx);

  // While rAF is suspended, no hide timer may be scheduled yet.
  toast('first warning', true);
  assert.equal(frames.size, 1);
  assert.equal(timers.size, 0, 'expiration timer must not start before the display rAF fires');
  assert.equal(attrs.get('role'), 'alert');
  assert.equal(attrs.get('data-tone'), 'error');

  // Rapid consecutive call cancels the superseded rAF and keeps only the latest message.
  toast('second info', false);
  assert.equal(frames.size, 1);
  assert.equal(timers.size, 0);
  assert.equal(attrs.get('role'), 'status');
  assert.equal(attrs.get('data-tone'), undefined);

  // Once the display frame fires, text shows and expiry timer starts.
  const [[, displayCb]] = [...frames.entries()];
  frames.clear();
  displayCb();
  assert.equal(toastEl.textContent, 'second info');
  assert.equal(classes.has('show'), true);
  assert.equal(timers.size, 1);
  const [[, timer]] = [...timers.entries()];
  assert.equal(timer.ms, 1500);
  timers.clear();
  timer.cb();
  assert.equal(classes.has('show'), false);

  // Error toast uses the longer 4500ms dismissal duration after rAF.
  toast('export failed', true);
  const [[, errFrame]] = [...frames.entries()];
  frames.clear();
  errFrame();
  assert.equal(toastEl.textContent, 'export failed');
  assert.equal(classes.has('show'), true);
  const [[, errTimer]] = [...timers.entries()];
  assert.equal(errTimer.ms, 4500);
});

test('overlay clipboard helper avoids closed details, verifies selection, and restores focus in finally', async () => {
  const overlayJs = readRepo('archify/modules/code-analysis/overlay/client/overlay.js');
  const helperSource = extractFunctionSource(overlayJs, 'copyTextToClipboard');

  assert.doesNotMatch(
    overlayJs.replace(helperSource, ''),
    /navigator\.clipboard\.writeText/,
    'all overlay copy paths must route through copyTextToClipboard',
  );

  async function runHelper({
    policyAllows = true,
    writeText = null,
    execResult = true,
    execThrows = false,
    selectionFails = false,
    container = null,
    openDialog = null,
  }) {
    let copiedText = null;
    let execCalled = 0;
    let writeTextCalled = 0;
    let restoredFocus = 0;
    let removedCount = 0;
    const mountedInto = [];
    const prevFocus = {
      isConnected: true,
      focus() { restoredFocus += 1; },
    };
    const body = {
      name: 'body',
      appendChild(el) { mountedInto.push({ target: body, el }); },
    };
    const doc = {
      activeElement: prevFocus,
      permissionsPolicy: { allowsFeature: (name) => name === 'clipboard-write' && policyAllows },
      body,
      querySelector: (selector) => (selector === 'dialog[open]' ? openDialog : null),
      createElement: () => ({
        value: '',
        style: {},
        selectionStart: 0,
        selectionEnd: 0,
        setAttribute() {},
        focus() {},
        select() {
          if (selectionFails) {
            this.selectionStart = 0;
            this.selectionEnd = 0;
            return;
          }
          copiedText = this.value;
          this.selectionStart = 0;
          this.selectionEnd = this.value.length;
        },
        setSelectionRange(start, end) {
          if (selectionFails) {
            this.selectionStart = 0;
            this.selectionEnd = 0;
            return;
          }
          this.selectionStart = start;
          this.selectionEnd = end;
        },
        remove() { removedCount += 1; },
      }),
      execCommand: (cmd) => {
        execCalled += 1;
        assert.equal(cmd, 'copy');
        if (execThrows) throw new Error('blocked');
        return execResult;
      },
    };
    const nav = writeText
      ? {
        clipboard: {
          writeText: async (text) => {
            writeTextCalled += 1;
            return writeText(text);
          },
        },
      }
      : {};
    const copyFn = vm.runInNewContext(`(${helperSource})`, { document: doc, navigator: nav, Promise });
    const result = await copyFn('sample brief', container);
    return { result, copiedText, execCalled, writeTextCalled, restoredFocus, removedCount, mountedInto };
  }

  // Case 1: closed <details> container must mount into document.body, never inside the closed details.
  const closedDetails = {
    name: 'closed-details',
    open: false,
    closest: () => null,
    appendChild() { assert.fail('fallback textarea must not be appended inside a closed <details>'); },
  };
  const fromDetails = await runHelper({ policyAllows: false, container: closedDetails, execResult: true });
  assert.equal(fromDetails.result, true);
  assert.equal(fromDetails.mountedInto.length, 1);
  assert.equal(fromDetails.mountedInto[0].target.name, 'body');
  assert.equal(fromDetails.copiedText, 'sample brief');
  assert.equal(fromDetails.removedCount, 1);
  assert.equal(fromDetails.restoredFocus, 1);

  // Case 2: open <dialog> receives the fallback textarea so focus trap does not block selection.
  const dialogMounts = [];
  const openDialog = {
    name: 'dialog',
    closest: () => openDialog,
    appendChild(el) { dialogMounts.push(el); },
  };
  const fromDialog = await runHelper({ policyAllows: false, container: openDialog, openDialog, execResult: true });
  assert.equal(fromDialog.result, true);
  assert.equal(dialogMounts.length, 1);
  assert.equal(fromDialog.mountedInto.length, 0);
  assert.equal(fromDialog.removedCount, 1);

  // Case 3: failed selection skips execCommand and returns false cleanly.
  const badSelection = await runHelper({ policyAllows: false, selectionFails: true });
  assert.equal(badSelection.result, false);
  assert.equal(badSelection.execCalled, 0);
  assert.equal(badSelection.removedCount, 1);
  assert.equal(badSelection.restoredFocus, 1);

  // Case 4: writeText rejects -> falls back to execCommand; both failing resolves false cleanly.
  const rejected = await runHelper({
    policyAllows: true,
    writeText: async () => { throw new Error('NotAllowedError'); },
    execResult: true,
  });
  assert.equal(rejected.result, true);
  assert.equal(rejected.writeTextCalled, 1);
  assert.equal(rejected.execCalled, 1);

  const bothFail = await runHelper({
    policyAllows: true,
    writeText: async () => { throw new Error('NotAllowedError'); },
    execThrows: true,
  });
  assert.equal(bothFail.result, false);
  assert.equal(bothFail.removedCount, 1);
  assert.equal(bothFail.restoredFocus, 1);
});

test('viewer CSS and delta light fallback meet WCAG AA contrast without altering resolved JS themes', () => {
  const themeCss = readRepo('viewer/css/01-theme.css');
  const templateHtml = readRepo('archify/assets/template.html');

  const viewerFallback = /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*html:not\(\[data-theme-resolved\]\)\[data-theme="dark"\]\s*\{[\s\S]*?color-scheme:\s*light;[\s\S]*?--bg:\s*#f4f5f7;[\s\S]*?--text:\s*#111827;[\s\S]*?--panel:\s*#ffffff;/;
  assert.match(themeCss, viewerFallback);
  assert.match(templateHtml, viewerFallback);

  const deltaHtml = renderMinimalDelta();
  const lightBlock = deltaHtml.match(/html\[data-theme="light"\]\{([^}]+)\}/)?.[1];
  const fallbackBlock = deltaHtml.match(/@media\(prefers-color-scheme:light\)\{html:not\(\[data-theme-resolved\]\)\[data-theme="dark"\]\{([^}]+)\}/)?.[1];
  assert.ok(lightBlock, 'delta light theme block must exist');
  assert.ok(fallbackBlock, 'delta no-JS light fallback block must exist');

  for (const [label, block] of [['light', lightBlock], ['no-js fallback', fallbackBlock]]) {
    for (const token of ['d-add', 'd-remove', 'd-change', 'd-move', 'd-focus', 'd-ink', 'd-muted']) {
      const value = block.match(new RegExp(`--${token}:(#[0-9a-fA-F]{6})`))?.[1];
      assert.ok(value, `${label} block must define --${token}`);
      for (const surface of ['#ffffff', '#f8fbfd', '#eef3f7']) {
        const ratio = contrastRatio(value, surface);
        assert.ok(ratio >= 4.5, `${label} --${token} (${value}) on ${surface} contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
      }
    }
  }
});

test('lightweight delta validator enforces structural SVG roots, blocks embedded iframes/srcdoc, and requires nonempty artifact styles', () => {
  const receipt = emptyReceipt();
  const validLight = renderMinimalDelta({ embedSnapshots: false });
  assert.deepEqual(validateArchitectureDeltaHtml(validLight, receipt, { embedSnapshots: false }), { ok: true, checksPassed: 10, checkCount: 10 });

  const svgOther = validLight.replace(
    '<section class="canvas" data-view="base" hidden><svg viewBox="0 0 100 100"></svg></section>',
    '<section class="canvas" data-view="base" hidden><svg-other></svg-other></section>',
  );
  assert.throws(() => validateArchitectureDeltaHtml(svgOther, receipt, { embedSnapshots: false }));

  const foreignIframe = validLight.replace(
    '<svg viewBox="0 0 100 100"></svg>',
    '<svg viewBox="0 0 100 100"><foreignObject><iframe title="nested"></iframe></foreignObject></svg>',
  );
  assert.throws(() => validateArchitectureDeltaHtml(foreignIframe, receipt, { embedSnapshots: false }));

  const missingStyles = validLight.replace(/<style id="archify-artifact-styles">[\s\S]*?<\/style>/, '');
  assert.throws(() => validateArchitectureDeltaHtml(missingStyles, receipt, { embedSnapshots: false }));

  const emptyStyles = validLight.replace(/<style id="archify-artifact-styles">[\s\S]*?<\/style>/, '<style id="archify-artifact-styles">   </style>');
  assert.throws(() => validateArchitectureDeltaHtml(emptyStyles, receipt, { embedSnapshots: false }));

  const duplicateStyles = validLight.replace(
    '</style>',
    '</style><style id="archify-artifact-styles">:root{--dup:1}</style>',
  );
  assert.throws(() => validateArchitectureDeltaHtml(duplicateStyles, receipt, { embedSnapshots: false }));

  const missingCloseSvg = validLight.replace(
    '<section class="canvas" data-view="base" hidden><svg viewBox="0 0 100 100"></svg></section>',
    '<section class="canvas" data-view="base" hidden><svg viewBox="0 0 100 100"></section>',
  );
  assert.throws(() => validateArchitectureDeltaHtml(missingCloseSvg, receipt, { embedSnapshots: false }));

  const extraCloseSvg = validLight.replace(
    '<section class="canvas" data-view="delta"><svg viewBox="0 0 100 100"></svg></section>',
    '<section class="canvas" data-view="delta"><svg viewBox="0 0 100 100"></svg></svg></section>',
  );
  assert.throws(() => validateArchitectureDeltaHtml(extraCloseSvg, receipt, { embedSnapshots: false }));

  const duplicateDataView = validLight.replace(
    '<section class="canvas" data-view="delta">',
    '<div data-view="delta"></div><section class="canvas" data-view="delta">',
  );
  assert.throws(() => validateArchitectureDeltaHtml(duplicateDataView, receipt, { embedSnapshots: false }));
});

test('compare --no-embed-snapshots and CLI help expose lightweight delta contracts', async () => {
  const help = await runFast(['--help']);
  assert.equal(help.status, 0);
  const helpText = `${help.stdout}${help.stderr}`;
  assert.match(helpText, /--no-embed-snapshots/);
  assert.match(helpText, /--pr-artifacts\|--no-pr-artifacts/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pr-sandbox-'));
  try {
    const fullOut = path.join(tmp, 'full.html');
    const lightOut = path.join(tmp, 'light.html');

    const fullRun = await runFast(['compare', 'architecture', baseFixture, headFixture, fullOut, '--json']);
    assert.equal(fullRun.status, 0, fullRun.stderr);
    const fullReceipt = JSON.parse(fullRun.stdout);
    const fullHtml = fs.readFileSync(fullOut, 'utf8');

    const lightRun = await runFast(['compare', 'architecture', baseFixture, headFixture, lightOut, '--no-embed-snapshots', '--json']);
    assert.equal(lightRun.status, 0, lightRun.stderr);
    const lightReceipt = JSON.parse(lightRun.stdout);
    const lightHtml = fs.readFileSync(lightOut, 'utf8');

    assert.equal((fullHtml.match(/class="snapshot-frame"/g) || []).length, 2);
    assert.equal((lightHtml.match(/class="snapshot-frame"/g) || []).length, 0);
    assert.doesNotMatch(lightHtml, /<iframe\b|srcdoc=/i);
    assert.deepEqual(validateArchitectureDeltaHtml(lightHtml, lightReceipt, { embedSnapshots: false }), { ok: true, checksPassed: 10, checkCount: 10 });
    assert.throws(() => validateArchitectureDeltaHtml(lightHtml, lightReceipt, { embedSnapshots: true }));
    assert.throws(() => validateArchitectureDeltaHtml(fullHtml, fullReceipt, { embedSnapshots: false }));

    const fullBytes = Buffer.byteLength(fullHtml);
    const lightBytes = Buffer.byteLength(lightHtml);
    assert.ok(lightBytes < 1_000_000, `expected lightweight delta < 1 MB, got ${lightBytes} bytes`);
    assert.ok(lightBytes < fullBytes * 0.25, `expected lightweight delta < 25% of full (${fullBytes}), got ${lightBytes}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
