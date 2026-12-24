import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { findChrome } from '../archify/bin/visual-check.mjs';
import { runFast } from './helpers/cli.mjs';
import { desktopBrowser } from './helpers/desktop-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('Story Stage steps through settled shots, presents, and returns to playback', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for the real-browser presenter check.',
}, async t => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-present-'));
  const diagram = JSON.parse(fs.readFileSync(new URL('../archify/examples/web-app.architecture.json', import.meta.url)));
  fs.writeFileSync(path.join(dir, 'worker.js'), 'await queue.send(job);');
  fs.writeFileSync(path.join(dir, 'story.json'), JSON.stringify({
    schema_version: 1, title: 'Queue dispatch', duration: 16,
    views: [{ id: 'web', type: 'architecture', diagram }],
    steps: [
      { at: 0, title: 'Overview', body: 'Start with the whole system.' },
      { at: 4, duration: 2.5, title: 'Enqueue', body: 'The API enqueues the job.', enter: { nodes: ['worker', 'queue'], stagger: 1.1 },
        detail: { nodes: ['queue'], title: 'Enqueue', path: 'worker.js', lines: [1] } },
      { at: 11, title: 'Worker', body: 'A worker reads the job.', focus: ['worker'] },
    ],
  }));
  const result = await runFast(['story', 'stage', 'story.json', 'stage.html'], { cwd: dir });
  assert.equal(result.status, 0, result.stdout + result.stderr);

  const browser = desktopBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  const evaluate = async expression => {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(response.exceptionDetails, undefined, response.exceptionDetails?.exception?.description);
    return response.result.value;
  };
  const key = async (key, code = key, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, modifiers });
  };
  const resize = width => send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false });
  await resize(768);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
  await send('Page.navigate', { url: pathToFileURL(path.join(dir, 'stage.html')).href });
  await loaded;
  assert.equal(await evaluate('window.StoryStage === window.ArchifyStoryStage && StoryStage.state().playing'), true);

  async function checkShot(index, presenting) {
    const state = await evaluate(`(() => {
      const { playing, time, presenterMode, shotIndex } = StoryStage.state();
      const visible = selector => !!document.querySelector(selector).getClientRects().length;
      const captions = [...document.querySelectorAll('.story-caption')].map(el => Number(getComputedStyle(el).opacity));
      return { playing, time, presenterMode, shotIndex, captions,
        paused: document.querySelector('.stage-pane > svg').getAnimations({ subtree: true }).every(a => a.playState === 'paused'),
        count: visible('#stage-shot-count') && document.getElementById('stage-shot-count').textContent,
        chrome: ['.stage-toolbar', '#stage-range', '#stage-play', '.steps', '.stage-feedback'].map(visible),
        active: document.querySelector('.stage-step.is-active').dataset.stepIndex,
        disabled: ['stage-prev', 'stage-next'].map(id => document.getElementById(id).disabled),
      };
    })()`);
    const [start, end] = [[0, 4], [4, 6.5], [11, 16]][index];
    assert.ok(state.time > start && state.time < end, JSON.stringify(state));
    assert.deepEqual(state, {
      time: state.time, playing: false, paused: true, presenterMode: presenting, shotIndex: index,
      captions: [0, 1, 2].map(i => Number(i === index)), count: (index + 1) + ' / 3',
      chrome: Array(5).fill(!presenting), active: String(index), disabled: [index === 0, index === 2],
    });
    return state.time;
  }

  await evaluate('StoryStage.seek(0); StoryStage.nextShot()');
  const middle = await checkShot(1, false);
  assert.deepEqual(await evaluate(`['[data-node-id="queue"]', '#story-source-detail'].map(s => getComputedStyle(document.querySelector(s)).opacity)`), ['1', '1']);
  // Block between frames so a pause that is still pending would settle late and move the shot.
  const held = await evaluate(`(async () => {
    StoryStage.play();
    const animations = document.querySelector('.stage-pane > svg').getAnimations({ subtree: true });
    await Promise.all(animations.map(a => a.ready));
    await new Promise(resolve => setTimeout(resolve)); // Leave the frame that resolved ready.
    StoryStage.seek(0);
    StoryStage.nextShot();
    const target = animations.map(a => a.currentTime);
    const until = performance.now() + 100;
    while (performance.now() < until);
    await Promise.all(animations.map(a => a.ready));
    return { drift: Math.max(...animations.map((a, i) => Math.abs(a.currentTime - target[i]))),
      detail: getComputedStyle(document.querySelector('#story-source-detail')).opacity };
  })()`);
  assert.deepEqual(held, { drift: 0, detail: '1' });
  await evaluate('StoryStage.prevShot(); StoryStage.prevShot()');
  await checkShot(0, false);
  await key('p', 'KeyP');
  await checkShot(0, true);
  await key('PageDown');
  assert.equal(await checkShot(1, true), middle);
  await key(' ', 'Space');
  await key('ArrowRight');
  await checkShot(2, true); // A looping Story must not wrap back to the beginning.
  await key('PageUp');
  await checkShot(1, true);
  await key('ArrowLeft');
  await checkShot(0, true);
  await key('Escape');
  await checkShot(0, false);

  for (const width of [320, 768]) {
    await resize(width);
    for (const presenting of [false, true]) {
      await evaluate(`StoryStage.setPresenterMode(${presenting})`);
      const fit = await evaluate(`(() => {
        const within = selector => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        };
        return document.documentElement.scrollWidth <= innerWidth &&
          ['.stage-pane.is-active > svg', '#stage-prev', '#stage-next', '#stage-shot-count', '#stage-present'].every(within);
      })()`);
      assert.ok(fit, `${width}px, presenting=${presenting}`);
    }
  }
  await evaluate('document.getElementById("stage-next").click()');
  await checkShot(1, true);
  await key('p', 'KeyP');
  await checkShot(1, false);
  await evaluate('document.getElementById("stage-present").focus(); document.getElementById("stage-present").click()');
  await checkShot(1, true);
  await evaluate('document.getElementById("stage-prev").click(); document.getElementById("stage-present").click()');
  await checkShot(0, false);
  assert.equal(await evaluate('document.activeElement.id'), 'stage-present');

  await evaluate('document.activeElement.blur()');
  await key(' ', 'Space');
  assert.equal(await evaluate('StoryStage.state().playing'), true);
  await evaluate('StoryStage.pause(); StoryStage.seek(0); document.getElementById("stage-preset").click()');
  await key('PageDown');
  assert.equal(await evaluate('StoryStage.state().time'), 0);
  await key('Escape');
  assert.equal(await evaluate('document.activeElement.id'), 'stage-preset');
  await t.test('Tab leaves each open menu in one focus move and Shift+Tab follows the reverse order', async () => {
    for (const id of ['stage-preset', 'stage-export']) {
      for (const backwards of [false, true]) {
        await evaluate(`document.getElementById('${id}').click();
          window.firstFocus = null;
          document.addEventListener('focusin', e => { firstFocus = e.target; }, { once: true });`);
        await key('Tab', 'Tab', backwards ? 8 : 0);
        const state = await evaluate(`(() => {
          const focused = document.activeElement;
          const trigger = document.getElementById('${id}');
          return { expanded: trigger.getAttribute('aria-expanded'), id: focused.id,
            movedOnce: firstFocus === focused, outside: focused !== document.body && !trigger.nextElementSibling.contains(focused) };
        })()`);
        assert.equal(state.expanded, 'false');
        assert.ok(state.movedOnce && state.outside, JSON.stringify(state));
        if (backwards) assert.equal(state.id, id);
        else if (id === 'stage-preset') assert.equal(state.id, 'stage-export');
        else assert.notEqual(state.id, id);
      }
    }
  });
  await evaluate('document.getElementById("stage-range").focus()');
  await key('ArrowRight');
  assert.equal(await evaluate('StoryStage.state().shotIndex'), 0);
  await key('p', 'KeyP');
  await checkShot(0, true);
  await key('Escape');
  assert.equal(await evaluate('document.activeElement.id'), 'stage-range', 'restore focus to the scrubber');
  await evaluate('document.getElementById("stage-theme").focus()');
  await key('p', 'KeyP');
  await key('t', 'KeyT');
  await key('ArrowRight');
  await checkShot(1, true);
  await key('Escape');
  assert.equal(await evaluate('document.activeElement.id'), 'stage-theme');
  await checkShot(1, false);

  const lock = await evaluate(`(async () => {
    const controls = ['stage-prev', 'stage-next', 'stage-present'].map(id => document.getElementById(id));
    const pending = StoryStage.exportVideo({ seconds: 1 });
    const locked = controls.every(button => button.disabled);
    StoryStage.setPresenterMode(true);
    StoryStage.nextShot();
    StoryStage.cancelExport();
    const result = await pending.catch(error => error.name);
    return [locked, result, controls.every(button => !button.disabled)];
  })()`);
  assert.deepEqual(lock, [true, 'AbortError', true]);
  await checkShot(1, false);
});
