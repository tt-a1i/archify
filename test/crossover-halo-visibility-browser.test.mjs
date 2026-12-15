import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillRoot = path.join(root, 'archify');
const chromeConfigured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
const chrome = chromeConfigured ? findChrome() : null;
if (chromeConfigured && !chrome) throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);

const routeToApi = `Archify.routeProbe.begin({ source: 'users', focusNode: false });
  Archify.routeProbe.choose('api', { updateUrl: false });`;
const fadeHalos = selector => `const style = document.createElement('style');
  style.textContent = '${selector} [data-graph-role="automatic-crossover-underlay"] { opacity: 0.05 !important; }';
  document.head.appendChild(style);`;

test('the browser halo check follows interaction dimming but rejects a halo fainter than its edge', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run the real-browser crossover halo check.',
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-halo-visibility-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const artifact = path.join(scratch, 'web-app.html');
  execFileSync(process.execPath, [path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'),
    path.join(skillRoot, 'examples/web-app.architecture.json'), artifact]);
  assert.match(fs.readFileSync(artifact, 'utf8'), /data-composition-crossover="halo"/,
    'the fixture must contain automatic crossover halos');
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const inspectAfter = async setup => {
    const { identifier } = await browser.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `document.addEventListener('DOMContentLoaded', () => { ${setup} }, { once: true });`,
    }, session);
    try {
      return await browser.inspect({ artifactPath: artifact, width: 1440, height: 900, theme: 'light' });
    } finally {
      await browser.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }, session);
    }
  };

  // Route exploration dims an off-route edge together with its halo by design.
  await inspectAfter(routeToApi);
  // A halo fainter than its edge stays a failure while a route is active.
  await assert.rejects(inspectAfter(routeToApi + fadeHalos('svg[data-route-active]')), /Hidden crossover halo/);
  // A static render keeps every halo fully opaque.
  await assert.rejects(inspectAfter(fadeHalos('svg')), /Hidden crossover halo/);
});
