import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { checkReadLabelClip } from './helpers/edge-label-clip.mjs';

const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/lifecycle-dense-exit-notes.json', import.meta.url));

function contrast(a, b) {
  const luminance = rgb => rgb.slice(0, 3).map(c => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test('Lifecycle states and notes retain their contrast and reading depth', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const chrome = findChrome();
  assert.ok(chrome, 'The configured browser regression requires Chrome');
  const source = fs.readFileSync(fixture);
  const expected = JSON.parse(source).transitions.filter(edge => edge.note)
    .map(edge => ({ id: edge.id, label: edge.label, note: edge.note }));
  assert.ok(expected.length > 0, 'the public fixture carries transition notes');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-lifecycle-note-contrast-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const artifact = path.join(scratch, 'lifecycle.html');
  const input = path.join(scratch, 'lifecycle.json');
  const document = JSON.parse(source);
  document.transitions.find(edge => edge.id === 'advance-0').variant = 'default';
  fs.writeFileSync(input, JSON.stringify(document));
  execFileSync(process.execPath, [cli, 'render', 'lifecycle', input, artifact]);
  assert.deepEqual(fs.readFileSync(fixture), source, 'rendering preserves the authored notes');
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  async function run(expression) {
    const result = await browser.cdp.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    }, session);
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  }
  // Sample the same primary label in both depths without another browser session.
  const primaryLabel = `(() => {
    const label = document.querySelector('g[data-edge-id="advance-0"] text:not([data-detail="fine"])');
    const ink = getComputedStyle(label);
    const muted = getComputedStyle(document.querySelector('g[data-edge-id] text[data-detail="fine"]'));
    const ancestors = [];
    for (let node = label; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      ancestors.push({ opacity: Number(style.opacity), display: style.display, visibility: style.visibility });
    }
    return { text: label.textContent, role: label.getAttribute('class'), fill: ink.fill,
      mutedFill: muted.fill, fillOpacity: Number(ink.fillOpacity), ancestors };
  })()`;
  function assertPrimaryLabel(label) {
    assert.equal(label.text, 'assign worker');
    assert.equal(label.role, 't-muted', 'default primary label uses readable neutral text');
    assert.equal(label.fill, label.mutedFill, 'default label resolves to the existing readable muted ink');
    assert.equal(label.fillOpacity, 1);
    for (const ancestor of label.ancestors) {
      assert.equal(ancestor.opacity, 1, 'primary label and every ancestor remain opaque');
      assert.notEqual(ancestor.visibility, 'hidden');
      assert.notEqual(ancestor.display, 'none');
    }
  }
  for (const theme of ['light', 'dark']) {
    await t.test(`${theme} Read hides notes and Full meets opaque-plate contrast`, async () => {
      await browser.inspect({ artifactPath: artifact, width: 1440, height: 1100, theme });
      const read = await run(`(async () => {
        Archify.view.reset();
        await Archify.readerLayout.whenStable();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const panel = document.querySelector('.diagram-container');
        return { primary: ${primaryLabel}, detail: panel.dataset.detailLevel, notes: [...panel.querySelectorAll('g[data-edge-id] text[data-detail="fine"]')].map(note => ({
          id: note.parentElement.dataset.edgeId, note: note.textContent,
          noteOpacity: getComputedStyle(note).opacity,
          label: note.parentElement.querySelector('text:not([data-detail="fine"])').textContent,
          labelOpacity: getComputedStyle(note.parentElement.querySelector('text:not([data-detail="fine"])')).opacity,
          groupOpacity: getComputedStyle(note.parentElement).opacity,
        })) };
      })()`);
      assert.equal(read.detail, 'read');
      await checkReadLabelClip(browser, 'cancel-2', 'inset(0px 64.5px 12px round 8px) fill-box');
      assertPrimaryLabel(read.primary);
      assert.deepEqual(read.notes.map(({ id, label, note }) => ({ id, label, note })), expected);
      for (const note of read.notes) {
        assert.equal(note.noteOpacity, '0', 'Read hides auxiliary notes');
        assert.equal(note.labelOpacity, '1', 'Read keeps the primary label');
        assert.equal(note.groupOpacity, '1', 'the label group remains visible');
      }
      const full = await run(`(async () => {
        Archify.view.reveal([...document.querySelectorAll('[data-node-id]')].map(node => node.dataset.nodeId), { instant: true, maxScale: 1 });
        const panel = document.querySelector('.diagram-container');
        await Promise.all(panel.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})));
        const rgba = value => {
          const channels = value.match(/[\\d.]+/g).map(Number);
          return [...channels.slice(0, 3), channels[3] ?? 1];
        };
        return { primary: ${primaryLabel}, theme: document.documentElement.dataset.theme, preset: document.documentElement.dataset.preset,
          detail: panel.dataset.detailLevel, notes: [...panel.querySelectorAll('g[data-edge-id] text[data-detail="fine"]')].map(note => {
            const group = note.parentElement, mask = group.querySelector(':scope > rect.c-mask');
            const ink = getComputedStyle(note), plate = getComputedStyle(mask);
            const foreground = rgba(ink.fill), background = rgba(plate.fill);
            const ancestors = [];
            for (let node = note; node; node = node.parentElement) {
              const style = getComputedStyle(node);
              ancestors.push({ opacity: Number(style.opacity), display: style.display, visibility: style.visibility });
            }
            const inkAlpha = foreground[3] * Number(ink.fillOpacity);
            const rendered = foreground.slice(0, 3).map((c, i) => c * inkAlpha + background[i] * (1 - inkAlpha));
            return { id: group.dataset.edgeId, note: note.textContent, clip: plate.clipPath,
              label: group.querySelector('text:not([data-detail="fine"])').textContent,
              ancestors, maskOpacity: Number(plate.opacity), maskVisibility: plate.visibility, maskDisplay: plate.display,
              maskAlpha: background[3] * Number(plate.fillOpacity), inkAlpha,
              foreground: rendered, background: background.slice(0, 3) };
          }) };
      })()`);
      assert.equal(full.theme, theme);
      assert.equal(full.preset, 'classic');
      assert.equal(full.detail, 'full');
      assertPrimaryLabel(full.primary);
      assert.deepEqual(full.notes.map(({ id, label, note }) => ({ id, label, note })), expected);
      for (const note of full.notes) {
        for (const ancestor of note.ancestors) {
          assert.equal(ancestor.opacity, 1, 'Full ink and every ancestor are opaque');
          assert.notEqual(ancestor.visibility, 'hidden');
          assert.notEqual(ancestor.display, 'none');
        }
        assert.equal(note.maskOpacity, 1);
        assert.equal(note.clip, 'none');
        assert.equal(note.maskAlpha, 1, 'the same-group plate supplies an opaque background');
        assert.notEqual(note.maskVisibility, 'hidden');
        assert.notEqual(note.maskDisplay, 'none');
        assert.equal(note.inkAlpha, 1);
        const ratio = contrast(note.foreground, note.background);
        t.diagnostic(`${theme} ${note.id} opaque-plate contrast ${ratio.toFixed(3)}:1; ink ${note.foreground}; plate ${note.background}`);
        assert.ok(Number.isFinite(ratio) && ratio >= 4.5,
          `${theme} ${note.id} note contrast ${ratio.toFixed(3)}:1 must be at least 4.5:1`);
      }
    });
  }
  await t.test('Read shows each authored step clear of its icon and Classic terminal rings contrast with the card', async () => {
    const source = path.join(scratch, 'outcomes.json');
    const file = path.join(scratch, 'outcomes.html');
    const outcomes = ['posted', 'failed', 'waiting', 'skipped'];
    fs.writeFileSync(source, JSON.stringify({
      schema_version: 3, diagram_type: 'lifecycle', meta: { title: 'Delivery', output: 'outcomes.html' },
      mainPath: ['drafted', 'approved', 'posted'],
      states: [
        { id: 'drafted', type: 'start', label: 'Drafted', step: '01' },
        { id: 'approved', type: 'active', label: 'Approved', step: '02' },
        { id: 'posted', type: 'success', label: 'Posted', step: '03', sublabel: 'Receipt stored', tag: 'Final' },
        { id: 'failed', type: 'failure', label: 'Failed' },
        { id: 'waiting', type: 'waiting', label: 'Waiting' },
        { id: 'skipped', type: 'neutral', label: 'Skipped' },
      ],
      transitions: [{ from: 'drafted', to: 'approved' }, ...outcomes.map(to => ({ from: 'approved', to }))],
    }));
    execFileSync(process.execPath, [cli, 'render', 'lifecycle', source, file]);
    for (const theme of ['light', 'dark']) {
      await browser.inspect({ artifactPath: file, width: 1280, height: 820, theme });
      const result = await run(`(() => {
        const panel = document.querySelector('.diagram-container');
        const svg = panel.querySelector(':scope > svg');
        const visible = element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        const steps = [...svg.querySelectorAll('text[data-node-step]')].map(step => {
          const box = step.getBoundingClientRect();
          const peers = step.parentElement.querySelectorAll('[data-semantic-sigil], text:not([data-node-step])');
          const overlap = [...peers].some(peer => {
            const r = peer.getBoundingClientRect();
            return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
          });
          return [step.textContent, visible(step) && getComputedStyle(step).opacity, overlap];
        });
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rings = [...svg.querySelectorAll('[data-lifecycle-final-ring]')].map(ring => {
          const face = ring.parentElement.querySelector('rect[data-animate="node"]');
          const ink = getComputedStyle(ring);
          ctx.fillStyle = getComputedStyle(face).fill;
          ctx.fillRect(0, 0, 2, 1);
          ctx.fillStyle = ink.stroke;
          ctx.globalAlpha = ink.opacity * ink.strokeOpacity;
          ctx.fillRect(1, 0, 1, 1);
          ctx.globalAlpha = 1;
          const pixels = [...ctx.getImageData(0, 0, 2, 1).data];
          return { id: ring.parentElement.dataset.nodeId, painted: visible(ring) && parseFloat(ink.strokeWidth) > 0,
            fill: pixels.slice(0, 3), stroke: pixels.slice(4, 7) };
        });
        return { steps, rings, depth: panel.dataset.detailLevel, preset: svg.dataset.preset,
          theme: document.documentElement.dataset.theme, success: visible(svg.querySelector('[data-semantic-sigil="success"]')) };
      })()`);
      assert.equal(result.depth, 'read');
      assert.equal(result.preset, 'classic');
      assert.equal(result.theme, theme);
      assert.ok(result.success, 'the success icon remains visible beside step 03');
      assert.deepEqual(result.steps, ['01', '02', '03'].map(step => [step, '1', false]));
      assert.deepEqual(result.rings.map(ring => ring.id).sort(), [...outcomes].sort());
      for (const { id, painted, fill, stroke } of result.rings) {
        assert.ok(painted, `${theme} ${id} inset ring is visible`);
        const ratio = contrast(fill, stroke);
        assert.ok(ratio >= 3, `${theme} ${id} inset ring contrast ${ratio.toFixed(3)}:1`);
      }
    }
  });
  await t.test('multiline notes collapse toward the arrow and expand in place on focus', async () => {
    const parallel = fileURLToPath(new URL('./fixtures/lifecycle-parallel-conditions.json', import.meta.url));
    const file = path.join(scratch, 'parallel.html');
    execFileSync(process.execPath, [cli, 'render', 'lifecycle', parallel, file]);
    await browser.inspect({ artifactPath: file, width: 1440, height: 1020, theme: 'dark' });
    const { read, focused, restored } = await run(`(async () => {
      Archify.view.reset();
      await Archify.readerLayout.whenStable();
      const svg = document.querySelector('.diagram-container > svg');
      const group = svg.querySelector('g[data-edge-id="issue"]');
      const line = svg.querySelector('path[data-edge-id="issue"]');
      const label = group.querySelector('text');
      const plate = group.querySelector('rect');
      const notes = [...group.querySelectorAll('text[data-detail="fine"]')];
      function sample() {
        const box = plate.getBoundingClientRect();
        const text = label.getBoundingClientRect();
        return {
          gap: line.getBoundingClientRect().top - text.bottom, lineHeight: text.height,
          aligned: getComputedStyle(plate).translate === getComputedStyle(label).translate,
          notes: notes.map(note => Number(getComputedStyle(note).opacity)),
          lines: notes[0].querySelectorAll('tspan').length,
          inside: notes.every(note => {
            const rect = note.getBoundingClientRect();
            return rect.top >= box.top && rect.bottom <= box.bottom && rect.left >= box.left && rect.right <= box.right;
          }),
        };
      }
      const read = sample();
      svg.setAttribute('data-focus-active', '');
      group.setAttribute('data-focus-match', '');
      const focused = sample();
      group.removeAttribute('data-focus-match');
      svg.removeAttribute('data-focus-active');
      return { read, focused, restored: sample() };
    })()`);
    assert.ok(read.lines > 1 && read.notes.every(opacity => opacity === 0));
    assert.ok(read.aligned && read.gap > 0 && read.gap <= read.lineHeight);
    assert.ok(focused.aligned && focused.inside && focused.notes.every(opacity => opacity === 1));
    assert.ok(focused.gap > read.gap + read.lineHeight);
    assert.deepEqual(restored, read);
    const edit = await run(`(() => {
      const api = Archify.directEdit;
      api.enter();
      const group = document.querySelector('g[data-edge-id="login"]');
      const title = group.querySelector('text');
      const original = group.innerHTML;
      const lines = title.querySelectorAll('tspan').length;
      const changed = api.applyPatch({ ...api.patch(), edges: { login: { label: 'Sign in' } } });
      const visible = [...group.querySelectorAll('text:not([data-detail])')].map(t => t.textContent);
      api.undo();
      return { lines, changed, visible, restored: group.innerHTML === original };
    })()`);
    assert.ok(edit.lines > 1 && edit.changed && edit.restored);
    assert.deepEqual(edit.visible, ['Sign in']);
  });
});
