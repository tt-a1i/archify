import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { SCENARIO_RECIPES, startPromptsFor } from '../../archify/recipes/scenarios.mjs';

const websiteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(websiteRoot, '..');
const startScriptSource = fs.readFileSync(path.join(websiteRoot, 'src/scripts/start.js'), 'utf8');
const measurementContract = fs.readFileSync(path.join(repoRoot, 'docs/artifact-install-v2-measurement.md'), 'utf8');

const START_RECIPE_IDS = {
  architecture: 'system-overview',
  workflow: 'agent-tool-call',
  sequence: 'api-request',
  dataflow: 'event-stream',
  lifecycle: 'object-lifecycle',
  erd: 'database-schema',
  class: 'payment-modules',
  tree: 'platform-hierarchy',
  timeline: 'incident-timeline',
  waterfall: 'checkout-timings',
};

function buildStartData() {
  const data = {};
  for (const [type, id] of Object.entries(START_RECIPE_IDS)) {
    const recipe = SCENARIO_RECIPES.find((candidate) => candidate.id === id);
    assert.ok(recipe && recipe.type === type, `missing start recipe ${id}`);
    data[type] = {
      proof: recipe.proof,
      presentation: recipe.presentation,
      en: {
        title: recipe.en.title,
        question: recipe.en.question,
        include: recipe.en.include,
        ...startPromptsFor(recipe, 'en'),
      },
      zh: {
        title: recipe.zh.title,
        question: recipe.zh.question,
        include: recipe.zh.include,
        ...startPromptsFor(recipe, 'zh'),
      },
    };
  }
  return data;
}

class FakeElement {
  constructor({ id = '', textContent = '', dataset = {} } = {}) {
    this.id = id;
    this.textContent = textContent;
    this.dataset = { ...dataset };
    this.attributes = {};
    this.listeners = {};
    this.children = [];
    this.tabIndex = 0;
    this.href = '';
    this.focused = false;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  replaceChildren(...children) { this.children = children; }
  focus() { this.focused = true; }
  click() { return this.listeners.click?.({ preventDefault() {} }); }
  dispatchKey(key) {
    let prevented = false;
    this.listeners.keydown?.({ key, preventDefault() { prevented = true; } });
    return prevented;
  }
}

function mountStartPage({
  url = 'https://archify.si/start',
  language = 'en',
  clipboardResult = true,
  initialEvents = null,
} = {}) {
  const data = buildStartData();
  const ids = Object.fromEntries([
    'recipe-title', 'recipe-question', 'recipe-prompt', 'include-list', 'proof-link',
    'proof-meta', 'copy-status', 'install-copy-status', 'project-copy-status',
    'agent-prompt-copy-status', 'language', 'agent-state', 'install-command',
    'project-command', 'copy-prompt', 'copy-starter',
  ].map((id) => [id, new FakeElement({ id })]));
  ids['start-data'] = new FakeElement({ id: 'start-data', textContent: JSON.stringify(data) });
  ids['agent-install-prompt'] = new FakeElement({
    id: 'agent-install-prompt',
    textContent: 'Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt',
  });

  const types = Object.keys(data).map((type) => new FakeElement({ dataset: { type } }));
  const agents = ['cursor', 'codex', 'claude-code', 'opencode', 'github-copilot', 'devin'].map((agent) =>
    new FakeElement({ textContent: agent === 'codex' ? 'Codex' : agent, dataset: { agent } }));
  const inputs = ['description', 'repository'].map((input) => new FakeElement({ dataset: { input } }));
  const copySources = [
    ['agent-install-prompt', 'agent-prompt-copy-status'],
    ['install-command', 'install-copy-status'],
    ['project-command', 'project-copy-status'],
  ].map(([copySource, statusId]) => {
    const el = new FakeElement({ dataset: { copySource } });
    el.setAttribute('aria-describedby', statusId);
    return el;
  });

  let currentUrl = new URL(url);
  let replacedPath = '';
  let currentLang = language;
  const copied = [];
  const dispatched = [];
  const stored = new Map();
  if (initialEvents !== null) stored.set('archify.start.events.v1', JSON.stringify(initialEvents));
  let nextClipboardOk = clipboardResult;

  const document = {
    documentElement: { lang: language === 'zh' ? 'zh-Hans' : 'en' },
    getElementById(id) { return ids[id]; },
    createElement() { return new FakeElement(); },
    querySelector(selector) {
      const match = selector.match(/^\[data-agent="([^"]+)"\]$/);
      return match ? agents.find((el) => el.dataset.agent === match[1]) : null;
    },
    querySelectorAll(selector) {
      if (selector === '[data-type]') return types;
      if (selector === '[data-agent]') return agents;
      if (selector === '[data-input]') return inputs;
      if (selector === '[data-copy-source]') return copySources;
      if (selector === '[data-en][data-zh]') return [];
      return [];
    },
  };

  const window = {
    location: {
      get href() { return currentUrl.href; },
      get search() { return currentUrl.search; },
      get pathname() { return currentUrl.pathname; },
    },
    dispatchEvent(event) { dispatched.push(event); },
    ArchifySiteLanguage: {
      read() { return currentLang; },
      write(next) { currentLang = next; return next; },
      page(target, hash) { return `${target}${hash || ''}`; },
    },
  };

  const context = {
    window,
    document,
    ArchifySiteLanguage: window.ArchifySiteLanguage,
    ArchifyClipboard: {
      async copy(text, isCurrent) {
        copied.push(text);
        return typeof isCurrent === 'function' ? (isCurrent() ? nextClipboardOk : false) : nextClipboardOk;
      },
    },
    history: {
      replaceState(_state, _title, next) {
        replacedPath = next;
        currentUrl = new URL(next, currentUrl);
      },
    },
    sessionStorage: {
      getItem(key) { return stored.has(key) ? stored.get(key) : null; },
      setItem(key, value) { stored.set(key, String(value)); },
    },
    CustomEvent: class { constructor(name, options) { this.type = name; this.detail = options.detail; } },
    URL,
    URLSearchParams,
    Set,
    Array,
    Map,
    JSON,
    encodeURIComponent,
  };

  vm.createContext(context);
  vm.runInContext(startScriptSource, context);

  return {
    data,
    ids,
    types,
    agents,
    inputs,
    copySources,
    copied,
    dispatched,
    window,
    stored,
    getUrl: () => currentUrl,
    getReplacedPath: () => replacedPath,
    setClipboardResult(ok) { nextClipboardOk = ok; },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('start page emits all 7 bounded privacy events with strict payload shape and no network calls', async () => {
  assert.doesNotMatch(startScriptSource, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);

  const page = mountStartPage({ url: 'https://archify.si/start?type=workflow&agent=cursor&source=gallery&input=repository' });

  page.copySources[0].click(); // agent_install_prompt_copy
  await flush();
  page.copySources[1].click(); // global_install_copy
  await flush();
  page.copySources[2].click(); // project_install_copy
  await flush();
  page.ids['copy-prompt'].click(); // prompt_copy
  await flush();
  page.ids['copy-starter'].click(); // starter_copy
  await flush();
  page.ids['proof-link'].click(); // proof_open

  const snapshot = page.window.ArchifyStartMetrics.snapshot();
  assert.deepEqual(
    snapshot.map((event) => event.step),
    [
      'start_view',
      'agent_install_prompt_copy',
      'global_install_copy',
      'project_install_copy',
      'prompt_copy',
      'starter_copy',
      'proof_open',
    ],
  );
  for (const event of snapshot) {
    assert.deepEqual(Object.keys(event), ['schemaVersion', 'step', 'source', 'type', 'agent', 'language']);
    assert.equal(event.schemaVersion, 1);
    assert.equal(event.source, 'gallery');
    assert.equal(event.type, 'workflow');
    assert.equal(event.agent, 'cursor');
    assert.equal(event.language, 'en');
    assert.equal('input' in event, false);
    assert.equal('prompt' in event, false);
  }
  assert.equal(page.dispatched.length, snapshot.length);
  assert.deepEqual(
    JSON.parse(JSON.stringify(page.dispatched.map((e) => e.detail))),
    JSON.parse(JSON.stringify(snapshot)),
  );

  // Verify the documented contract stays aligned with runtime events and privacy limits.
  for (const step of snapshot.map((event) => event.step)) {
    assert.ok(measurementContract.includes(`\`${step}\``), `measurement doc missing ${step}`);
  }
  assert.match(measurementContract, /No network request/);
  assert.match(measurementContract, /source=artifact/);
  assert.match(measurementContract, /source=gallery/);
  assert.match(measurementContract, /First-diagram success is not observable from this static page/);
});

test('start metrics caps sessionStorage history at the latest 24 entries', async () => {
  const seed = Array.from({ length: 24 }, (_, idx) => ({
    schemaVersion: 1,
    step: 'prompt_copy',
    source: 'direct',
    type: `seed-${idx}`,
    agent: 'codex',
    language: 'en',
  }));
  const page = mountStartPage({ initialEvents: seed });
  page.ids['copy-prompt'].click();
  await flush();

  const snapshot = page.window.ArchifyStartMetrics.snapshot();
  assert.equal(snapshot.length, 24);
  assert.equal(snapshot[0].type, 'seed-2', 'oldest entries must be evicted past 24');
  assert.equal(snapshot[22].step, 'start_view');
  assert.equal(snapshot[23].step, 'prompt_copy');
});

test('start page omits conversion events on failed copies and reports manual fallback status', async () => {
  const page = mountStartPage({ clipboardResult: false });
  page.copySources[0].click();
  await flush();
  page.ids['copy-prompt'].click();
  await flush();

  const snapshot = page.window.ArchifyStartMetrics.snapshot();
  assert.deepEqual(snapshot.map((event) => event.step), ['start_view']);
  assert.equal(page.ids['agent-prompt-copy-status'].textContent, 'Copy failed. Select the text manually.');
  assert.equal(page.ids['copy-status'].textContent, 'Copy failed. Select the text manually.');
});

test('start page normalizes unknown sources, keeps legacy artifact source, and syncs keyboard/URL/prompt state', () => {
  const unknown = mountStartPage({ url: 'https://archify.si/start?source=evil&type=unknown&agent=unknown&input=unknown' });
  assert.equal(unknown.getUrl().searchParams.get('source'), 'direct');
  assert.equal(unknown.getUrl().searchParams.get('type'), 'architecture');
  assert.equal(unknown.getUrl().searchParams.get('agent'), 'codex');
  assert.equal(unknown.getUrl().searchParams.get('input'), 'description');

  const legacy = mountStartPage({ url: 'https://archify.si/start?source=artifact&type=sequence&agent=codex&input=description&lang=zh' });
  assert.equal(legacy.getUrl().searchParams.get('source'), 'artifact');
  assert.equal(legacy.getUrl().searchParams.has('lang'), false);
  assert.equal(legacy.ids['recipe-prompt'].textContent, legacy.data.sequence.en.descriptionPrompt);

  // Keyboard selection updates aria-selected, URL query params, and rendered prompt.
  const archBtn = legacy.types.find((el) => el.dataset.type === 'sequence');
  assert.equal(archBtn.dispatchKey('ArrowRight'), true);
  const nextTypeIndex = (legacy.types.indexOf(archBtn) + 1) % legacy.types.length;
  const nextType = legacy.types[nextTypeIndex];
  assert.equal(nextType.focused, true);
  assert.equal(nextType.getAttribute('aria-selected'), 'true');
  assert.equal(legacy.getUrl().searchParams.get('type'), nextType.dataset.type);
  assert.equal(legacy.ids['recipe-prompt'].textContent, legacy.data[nextType.dataset.type].en.descriptionPrompt);

  const repoInput = legacy.inputs.find((el) => el.dataset.input === 'description');
  assert.equal(repoInput.dispatchKey('End'), true);
  assert.equal(legacy.inputs.at(-1).focused, true);
  assert.equal(legacy.getUrl().searchParams.get('input'), 'repository');
  assert.equal(legacy.ids['recipe-prompt'].textContent, legacy.data[nextType.dataset.type].en.repositoryPrompt);

  const codexBtn = legacy.agents.find((el) => el.dataset.agent === 'codex');
  assert.equal(codexBtn.dispatchKey('Home'), true);
  assert.equal(legacy.agents[0].focused, true);
  assert.equal(legacy.getUrl().searchParams.get('agent'), 'cursor');
  assert.match(legacy.ids['install-command'].textContent, /--agent cursor --global/);
});
