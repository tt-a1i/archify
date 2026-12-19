import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

function renderArchitecture(scratch, name, mutate) {
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'web-app.architecture.json'), 'utf8'));
  doc.meta.animation = 'trace';
  if (mutate) mutate(doc);
  const input = path.join(scratch, `${name}.json`);
  const output = path.join(scratch, `${name}.html`);
  fs.writeFileSync(input, JSON.stringify(doc));
  execFileSync(process.execPath, [
    path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'), input, output,
  ]);
  return output;
}

test('Autoplay dwell honors authored, absent, partial, and malformed/null blocks in real Chrome', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser autoplay dwell checks.',
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dwell-browser-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const files = {
    absent: renderArchitecture(scratch, 'absent'),
    authored: renderArchitecture(scratch, 'authored', (doc) => {
      doc.meta.motion = { dwell: { storyFollowMinMs: 2400, journeyStepMs: 2200, viewIntervalMs: 5200 } };
    }),
    partial: renderArchitecture(scratch, 'partial', (doc) => {
      doc.meta.motion = { dwell: { journeyStepMs: 2600 } };
    }),
    slow: renderArchitecture(scratch, 'slow', (doc) => {
      doc.meta.motion = { dwell: { storyFollowMinMs: 4500, journeyStepMs: 4500, viewIntervalMs: 9000 } };
    }),
  };

  // Build malformed, null-block, and out-of-bounds variants by modifying the delivered HTML.
  const baseHtml = fs.readFileSync(files.authored, 'utf8');
  const replaceBlock = (replacement) => baseHtml.replace(
    /<script id="archify-motion-data" type="application\/json">.*?<\/script>/,
    replacement,
  );
  files.malformed = path.join(scratch, 'malformed.html');
  fs.writeFileSync(files.malformed, replaceBlock('<script id="archify-motion-data" type="application/json">{bad-json</script>'));
  files.nullBlock = path.join(scratch, 'null-block.html');
  fs.writeFileSync(files.nullBlock, replaceBlock('<script id="archify-motion-data" type="application/json">null</script>'));
  files.outOfBounds = path.join(scratch, 'out-of-bounds.html');
  fs.writeFileSync(files.outOfBounds, replaceBlock('<script id="archify-motion-data" type="application/json">{"dwell":{"storyFollowMinMs":10,"journeyStepMs":999999,"viewIntervalMs":"fast"}}</script>'));

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  await browser.cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.dwellErrors = [];
    addEventListener('error', (e) => window.dwellErrors.push(e.message));
    addEventListener('unhandledrejection', (e) => window.dwellErrors.push(String(e.reason)));
    try { localStorage.removeItem('archify-motion'); } catch (_) {}
    window.withClock = (body) => {
      const origSet = window.setTimeout;
      const origClear = window.clearTimeout;
      const origNow = Date.now;
      let now = 1000;
      let serial = 0;
      const jobs = [];
      window.setTimeout = (fn, delay) => {
        const job = { id: ++serial, fn, delay, cancelled: false };
        jobs.push(job);
        return job.id;
      };
      window.clearTimeout = (id) => {
        const job = jobs.find((j) => j.id === id);
        if (job) job.cancelled = true;
      };
      Date.now = () => now;
      try {
        return body({ jobs, advance: (ms) => { now += ms; } });
      } finally {
        window.setTimeout = origSet;
        window.clearTimeout = origClear;
        Date.now = origNow;
      }
    };
  ` });

  async function run(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  }

  async function load(key) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await send('Page.navigate', { url: pathToFileURL(files[key]).href + '?theme=dark' });
    await loaded;
    await run('document.fonts.ready');
    await run('Archify.viewerChromeLayout.whenStable()');
    await run('Archify.motionGovernor.resume()');
    assert.deepEqual(await run('window.dwellErrors'), [], `${key}: unexpected page errors`);
  }

  async function inspectScheduler(key) {
    await load(key);
    return run(`(() => {
      const config = Archify.motionConfig.dwell;
      const scheduled = window.withClock(({ jobs, advance }) => {
        Archify.routeProbe.begin({ source: 'users' });
        Archify.routeProbe.choose('db');
        Archify.routeProbe.playJourney();
        const playingAfterStart = Archify.routeProbe.isJourneyPlaying();
        const journeyDelays = jobs.filter((j) => !j.cancelled).map((j) => j.delay);
        advance(400);
        Archify.routeProbe.pauseJourney({ preserveElapsed: true });
        const journeyPaused = !Archify.routeProbe.isJourneyPlaying();
        jobs.length = 0;
        Archify.routeProbe.playJourney();
        const resumedJob = jobs.filter((j) => !j.cancelled).at(-1);
        const resumedJourneyDelays = jobs.filter((j) => !j.cancelled).map((j) => j.delay);
        if (resumedJob) resumedJob.fn();
        const ownerDuringStep = Archify.motionGovernor.owner();
        const stepAfterAdvance = Archify.routeProbe.result()?.journey ?? -1;
        Archify.routeProbe.clear();
        const activeAfterClear = Archify.routeProbe.active();

        return {
          playingAfterStart,
          ownerDuringStep,
          stepAfterAdvance,
          activeAfterClear,
          journeyDelays,
          journeyPaused,
          resumedJourneyDelays,
        };
      });
      return { config, scheduled, errors: window.dwellErrors };
    })()`);
  }

  await t.test('absent meta.motion preserves 1100/1100/3200 defaults and Journey scheduling', async () => {
    const obs = await inspectScheduler('absent');
    assert.deepEqual(obs.errors, []);
    assert.deepEqual(obs.config, { storyFollowMinMs: 1100, journeyStepMs: 1100, viewIntervalMs: 3200 });
    assert.equal(obs.scheduled.playingAfterStart, true);
    assert.equal(obs.scheduled.stepAfterAdvance, 1);
    assert.equal(obs.scheduled.ownerDuringStep, 'route');
    assert.equal(obs.scheduled.activeAfterClear, null);
    assert.ok(obs.scheduled.journeyDelays.includes(1100), `expected 1100 in ${obs.scheduled.journeyDelays}`);
    assert.equal(obs.scheduled.journeyPaused, true);
    assert.ok(obs.scheduled.resumedJourneyDelays.includes(700), `expected remaining 700ms after 400ms pause, got ${obs.scheduled.resumedJourneyDelays}`);
  });

  await t.test('authored meta.motion overrides dwell config, Journey scheduling, and pause/resume remaining time', async () => {
    const obs = await inspectScheduler('authored');
    assert.deepEqual(obs.errors, []);
    assert.deepEqual(obs.config, { storyFollowMinMs: 2400, journeyStepMs: 2200, viewIntervalMs: 5200 });
    assert.equal(obs.scheduled.playingAfterStart, true);
    assert.equal(obs.scheduled.stepAfterAdvance, 1);
    assert.equal(obs.scheduled.ownerDuringStep, 'route');
    assert.equal(obs.scheduled.activeAfterClear, null);
    assert.ok(obs.scheduled.journeyDelays.includes(2200), `expected 2200 in ${obs.scheduled.journeyDelays}`);
    assert.ok(obs.scheduled.resumedJourneyDelays.includes(1800), `expected remaining 1800ms after 400ms pause, got ${obs.scheduled.resumedJourneyDelays}`);
  });

  await t.test('partial meta.motion overrides only authored keys while keeping defaults for omitted keys', async () => {
    const obs = await inspectScheduler('partial');
    assert.deepEqual(obs.errors, []);
    assert.deepEqual(obs.config, { storyFollowMinMs: 1100, journeyStepMs: 2600, viewIntervalMs: 3200 });
    assert.ok(obs.scheduled.journeyDelays.includes(2600), `expected 2600 in ${obs.scheduled.journeyDelays}`);
    assert.ok(obs.scheduled.resumedJourneyDelays.includes(2200), `expected remaining 2200ms after 400ms pause, got ${obs.scheduled.resumedJourneyDelays}`);
  });

  await t.test('malformed JSON, null block, and out-of-bounds payloads fall back cleanly to defaults', async () => {
    for (const key of ['malformed', 'nullBlock', 'outOfBounds']) {
      const obs = await inspectScheduler(key);
      assert.deepEqual(obs.errors, [], key);
      assert.deepEqual(obs.config, { storyFollowMinMs: 1100, journeyStepMs: 1100, viewIntervalMs: 3200 }, key);
      assert.ok(obs.scheduled.journeyDelays.includes(1100), `${key}: expected default 1100ms journey dwell`);
      assert.ok(obs.scheduled.resumedJourneyDelays.includes(700), `${key}: expected default 700ms remaining after 400ms pause`);
    }
  });

  await t.test('real wall-clock progression advances faster under defaults than under a slow authored dwell and halts on pause', async () => {
    // 1. Default (1100ms): Journey advances from step 0 to >= step 1 within 1600ms, then stops advancing after pause.
    await load('absent');
    const defaultProgress = await run(`(async () => {
      Archify.routeProbe.begin({ source: 'users' });
      Archify.routeProbe.choose('db');
      Archify.routeProbe.playJourney();
      const startCurrent = document.querySelector('[data-route-journey-state="current"]')?.dataset.nodeId ?? null;
      await new Promise((r) => setTimeout(r, 1600));
      const midCurrent = document.querySelector('[data-route-journey-state="current"]')?.dataset.nodeId ?? null;
      Archify.routeProbe.pauseJourney();
      await new Promise((r) => setTimeout(r, 1400));
      const afterPauseCurrent = document.querySelector('[data-route-journey-state="current"]')?.dataset.nodeId ?? null;
      return { startCurrent, midCurrent, afterPauseCurrent, playing: Archify.routeProbe.isJourneyPlaying() };
    })()`);
    assert.equal(defaultProgress.startCurrent, 'users');
    assert.notEqual(defaultProgress.midCurrent, 'users', 'default 1100ms journey should advance within 1600ms');
    assert.equal(defaultProgress.afterPauseCurrent, defaultProgress.midCurrent, 'paused journey must not advance');
    assert.equal(defaultProgress.playing, false);

    // 2. Slow authored dwell (4500ms): Journey stays on step 0 ('users') after the same 1600ms window.
    await load('slow');
    const slowProgress = await run(`(async () => {
      Archify.routeProbe.begin({ source: 'users' });
      Archify.routeProbe.choose('db');
      Archify.routeProbe.playJourney();
      const startCurrent = document.querySelector('[data-route-journey-state="current"]')?.dataset.nodeId ?? null;
      await new Promise((r) => setTimeout(r, 1600));
      const midCurrent = document.querySelector('[data-route-journey-state="current"]')?.dataset.nodeId ?? null;
      Archify.routeProbe.pauseJourney();
      return { startCurrent, midCurrent };
    })()`);
    assert.equal(slowProgress.startCurrent, 'users');
    assert.equal(slowProgress.midCurrent, 'users', '4500ms authored journey dwell must still hold on step 0 at 1600ms');
  });
});
