import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = fileURLToPath(new URL('../archify/', import.meta.url));
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('authored slow pace doubles the ambient timeline in the Viewer and recording mode', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser motion checks.',
  timeout: 120000,
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pace-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const cases = {
    architecture: 'web-app.architecture.json', workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json', dataflow: 'product-analytics.dataflow.json',
    lifecycle: 'agent-run.lifecycle.json', timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json',
  };

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  await browser.sessionPromise;
  const { browserContextId } = await browser.cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await browser.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => browser.cdp.send(method, params, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try { localStorage.setItem('archify-motion', 'live'); } catch (_) {}",
  });

  async function timing(html, recording = false) {
    const file = path.join(scratch, recording ? 'recording.html' : 'viewer.html');
    fs.writeFileSync(file, recording ? html.replace('<html ', '<html data-motion-render="" ') : html);
    const loaded = browser.cdp.waitFor('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url: pathToFileURL(file).href });
    await loaded;
    const result = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const root = document.documentElement;
      const svg = document.querySelector('.diagram-container svg');
      return {
        live: root.getAttribute('data-motion') === 'live',
        recording: root.hasAttribute('data-motion-render'),
        cycle: parseFloat(svg.style.getPropertyValue('--flow-cycle')),
        chrome: parseFloat(root.style.getPropertyValue('--flow-cycle-chrome')),
        delays: Array.from(svg.querySelectorAll('[style*="--flow-delay"]'), el =>
          parseFloat(el.style.getPropertyValue('--flow-delay'))),
      };
    })()` });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    assert.equal(result.result.value.recording, recording);
    assert.equal(result.result.value.live, true);
    return result.result.value;
  }

  for (const [mode, example] of Object.entries(cases)) {
    await t.test(mode, { timeout: 20000 }, async () => {
      const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', example), 'utf8'));
      const input = path.join(scratch, 'diagram.json');
      const output = path.join(scratch, 'diagram.html');
      function render() {
        fs.writeFileSync(input, JSON.stringify(doc));
        execFileSync(process.execPath, [path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, output]);
        return fs.readFileSync(output, 'utf8');
      }
      const normal = render();
      doc.meta.motion = { pace: 'slow' };
      const slow = render();
      const svg = slow.match(/<svg\b[^>]*\bdata-motion-pace="slow"[^>]*>/);
      assert.ok(svg, 'slow pace is on the diagram SVG');
      assert.ok(slow.replace(svg[0], svg[0].replace(' data-motion-pace="slow"', '')) === normal,
        'slow pace changes only the diagram SVG attribute');
      if (mode === 'architecture') {
        doc.meta.motion.pace = 'normal';
        assert.ok(render() === normal, 'explicit normal and omitted pace render identically');
      }
      for (const recording of mode === 'architecture' ? [false, true] : [false]) {
        const base = await timing(normal, recording);
        const calm = await timing(slow, recording);
        assert.ok(base.cycle > 0);
        if (mode !== 'timeline' && mode !== 'waterfall') {
          assert.ok(base.delays.some(delay => delay > 0));
        }
        assert.equal(calm.delays.length, base.delays.length);
        const doubled = (actual, original) => assert.ok(
          Math.abs(actual - original * 2) <= 0.002, `${actual} should be double ${original}`,
        );
        doubled(calm.cycle, base.cycle);
        doubled(calm.chrome, base.chrome);
        base.delays.forEach((delay, index) => doubled(calm.delays[index], delay));
      }
    });
  }
});
