// Maintainer tool: refresh the contributor card data and social images.
//
//   node scripts/refresh-contributors.mjs            # data only
//   node scripts/refresh-contributors.mjs --images   # data + social images (needs Chrome)
//
// Needs an authenticated `gh` CLI and a full clone with release tags
// (`git fetch origin --tags`). The website build only reads the committed
// outputs, so CI never calls GitHub.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CARD_HEIGHT, CARD_WIDTH, frontSvgBody } from '../src/data/contributor-card.mjs';

const REPOSITORY = 'tt-a1i/archify';
const OWNER = 'tt-a1i';
const websiteRoot = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = path.resolve(websiteRoot, '..');
export const DATA_FILE = path.join(websiteRoot, 'src/data/contributors.json');
export const IMAGE_DIR = path.join(websiteRoot, 'public/assets/contributors');
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

// Generated proof artifacts would otherwise dominate every PR that refreshes them.
const GENERATED = /^(docs\/gallery|docs\/assets|docs\/evidence|docs\/reviews|examples\/|archify\/examples\/|archify\.zip$)|rendered\.html$/;

export function fileDomain(file) {
  if (/(^|\/)test\//.test(file) || file.startsWith('benchmarks/') || /(check|visual-check|smoke)[^/]*\.mjs$/.test(file)) return 'quality';
  if (/^archify\/(renderers|schemas|delta|migrations)\//.test(file)) return 'renderers';
  if (file.startsWith('archify/modules/code-analysis')) return 'analysis';
  if (/^(viewer|website)\//.test(file) || /^archify\/(assets|story|brand-marks)\//.test(file)) return 'viewer';
  if (file.startsWith('archify/explainer/')) return 'explainer';
  if (/^(integrations|archify-pr|community|tools|scripts|\.github)\//.test(file) || file.startsWith('archify/pr/')) return 'integrations';
  if (/^(docs|examples)\//.test(file) || /^(README|CHANGELOG|CONTRIBUTING|llms)/.test(file) || /^archify\/(SKILL|references|locales|recipes|examples)/.test(file) || file.endsWith('.md')) return 'docs';
  return 'cli';
}

// A PR belongs to the domain holding most of its authored files. Tests count
// for less so that a feature PR with tests is not labelled as test work.
export function pullRequestDomain(files) {
  const authored = files.filter(file => !GENERATED.test(file));
  const weights = new Map();
  for (const file of authored.length ? authored : files) {
    const domain = fileDomain(file);
    weights.set(domain, (weights.get(domain) || 0) + (domain === 'quality' ? 0.4 : 1));
  }
  return [...weights].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || 'cli';
}

const versionKey = tag => tag.slice(1).split('.').map(Number);
const compareVersions = (a, b) => {
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

// Pure: build card records from merged PRs. A contributor is keyed by their
// GitHub account id, so a renamed account keeps its number and its published
// slug (the card URL); only the displayed login follows the rename. `previous`
// keeps numbers stable; newcomers are numbered after everyone else in
// first-merge order.
export function buildContributors(pulls, previous = []) {
  const accountKey = pull => (pull.id ? `id:${pull.id}` : `login:${pull.login.toLowerCase()}`);
  const byAccount = new Map();
  for (const pull of pulls) {
    const key = accountKey(pull);
    if (!byAccount.has(key)) byAccount.set(key, []);
    byAccount.get(key).push(pull);
  }
  const firstMerge = items => items.reduce((min, item) => (item.mergedAt < min ? item.mergedAt : min), items[0].mergedAt);
  const newest = items => [...items].sort((a, b) => b.mergedAt.localeCompare(a.mergedAt) || b.number - a.number)[0];
  const priorById = new Map(previous.filter(person => person.id).map(person => [person.id, person]));
  const priorBySlug = new Map(previous.map(person => [person.slug, person]));
  const assigned = new Map();
  for (const [key, items] of byAccount) {
    const { id, login } = newest(items);
    // Records written before ids were stored are matched once by login.
    const sameLogin = priorBySlug.get(login.toLowerCase());
    const prior = (id && priorById.get(id)) || (sameLogin && (!sameLogin.id || !id) ? sameLogin : null);
    if (prior) assigned.set(key, { no: prior.no, slug: prior.slug });
  }
  const taken = new Set([...assigned.values()].map(value => value.slug));
  let next = Math.max(0, ...previous.map(person => person.no)) + 1;
  const newcomers = [...byAccount.keys()].filter(key => !assigned.has(key))
    .sort((a, b) => firstMerge(byAccount.get(a)).localeCompare(firstMerge(byAccount.get(b))) || a.localeCompare(b));
  for (const key of newcomers) {
    const slug = newest(byAccount.get(key)).login.toLowerCase();
    if (taken.has(slug) || priorBySlug.has(slug)) throw new Error(`contributors: "${slug}" is the published card slug of another account; choose a slug for the newcomer by hand`);
    taken.add(slug);
    assigned.set(key, { no: next++, slug });
  }
  return [...byAccount].map(([key, items]) => {
    const { no, slug } = assigned.get(key);
    const list = [...items].sort((a, b) => b.mergedAt.localeCompare(a.mergedAt) || b.number - a.number);
    const releases = [...new Set(list.map(item => item.release).filter(Boolean))].sort(compareVersions);
    const domains = {};
    for (const item of list) domains[item.domain] = (domains[item.domain] || 0) + 1;
    return {
      no,
      slug,
      ...(list[0].id ? { id: list[0].id } : {}),
      login: list[0].login,
      prs: list.length,
      releases: releases.length,
      since: releases[0] || 'next',
      firstMerged: firstMerge(items).slice(0, 10),
      domains: Object.fromEntries(Object.entries(domains).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
      list: list.map(item => ({ number: item.number, title: item.title, release: item.release || 'next', domain: item.domain, date: item.mergedAt.slice(0, 10) })),
    };
  }).sort((a, b) => a.no - b.no);
}

// Pure: release eras for the card's merge timeline. Each minor release of the
// current major is its own era; older majors collapse into one era each; merges
// after the last release fall into "next".
export function releaseEras(tagDates, end) {
  const minors = tagDates.filter(({ tag }) => /^v\d+\.\d+\.0$/.test(tag))
    .sort((a, b) => compareVersions(a.tag, b.tag));
  if (!minors.length) return [{ label: 'next', end: dayAfter(end) }];
  const latestMajor = versionKey(minors.at(-1).tag)[0];
  const eras = [];
  for (const { tag, date } of minors) {
    const [major, minor] = versionKey(tag);
    const label = major < latestMajor ? `v${major}.x` : `v${major}.${minor}`;
    if (eras.at(-1)?.label === label) eras.at(-1).end = date;
    else eras.push({ label, end: date });
  }
  eras.push({ label: 'next', end: dayAfter(end) });
  return eras;
}
const dayAfter = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

export function collectPulls() {
  const raw = JSON.parse(execFileSync('gh', ['pr', 'list', '--repo', REPOSITORY, '--state', 'merged', '--limit', '5000', '--json', 'author,number,title,mergedAt,mergeCommit'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const tags = git('tag', '--list', 'v*', '--sort=v:refname').split('\n').filter(tag => /^v\d+\.\d+\.\d+$/.test(tag));
  const all = raw.map(pull => pull.mergedAt);
  const human = raw.filter(pull => pull.author && !pull.author.is_bot && !pull.author.login.endsWith('[bot]'));
  const record = pull => {
    const sha = pull.mergeCommit?.oid;
    let files = [];
    let release = null;
    if (sha) {
      try {
        files = git('diff', '--name-only', `${sha}^1`, sha).split('\n').filter(Boolean);
        const containing = new Set(git('tag', '--contains', sha).split('\n'));
        release = tags.find(tag => containing.has(tag)) || null;
      } catch {
        // A merge commit missing from this clone keeps the PR with no files.
      }
    }
    return { id: pull.author.id, login: pull.author.login, number: pull.number, title: pull.title.trim(), mergedAt: pull.mergedAt, release, domain: pullRequestDomain(files) };
  };
  const pulls = human.filter(pull => pull.author.login !== OWNER).map(record);
  const authorPulls = human.filter(pull => pull.author.login === OWNER).map(record);
  const timeline = { start: all.reduce((a, b) => (a < b ? a : b)).slice(0, 10), end: all.reduce((a, b) => (a > b ? a : b)).slice(0, 10) };
  const tagDates = tags.filter(tag => tag.endsWith('.0')).map(tag => ({ tag, date: git('log', '-1', '--format=%cs', tag).trim() }));
  const project = { since: tags[0] || 'next', releases: tags.length, firstCommit: git('log', '--reverse', '--format=%cs').split('\n')[0] };
  return { pulls, authorPulls, project, timeline, eras: releaseEras(tagDates, timeline.end) };
}

// Pure: the maintainer's card, shown on the homepage. Built from the same PR
// classification but always numbered 0000 and kept out of the contributor
// wall; release facts describe the whole project, which predates PR merges.
export function buildAuthor(pulls, project) {
  const [author] = buildContributors(pulls);
  if (!author) return null;
  return { ...author, no: 0, slug: author.login.toLowerCase(), since: project.since, releases: project.releases, firstMerged: project.firstCommit, list: [] };
}

export function readContributors() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

// ---------- social images ----------

function findChrome() {
  const candidates = [
    process.env.ARCHIFY_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(name => {
      try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch { return ''; }
    }),
  ].filter(Boolean);
  const found = candidates.find(candidate => fs.existsSync(candidate));
  if (!found) throw new Error('Chrome is required for --images. Set ARCHIFY_CHROME to its executable.');
  return found;
}

const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;

export function socialImageHtml(person, avatar, fonts) {
  const scale = 1.02;
  const width = CARD_WIDTH * scale, height = CARD_HEIGHT * scale;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${fonts}
html,body{margin:0;width:${OG_WIDTH}px;height:${OG_HEIGHT}px;overflow:hidden;background:#020617}
body{display:grid;place-items:center;background:radial-gradient(900px 420px at 50% 52%,rgba(8,86,245,.28),transparent 70%),radial-gradient(600px 300px at 72% 60%,rgba(29,187,183,.12),transparent 70%),#020617}
svg{width:${width}px;height:${height}px;filter:drop-shadow(0 30px 50px rgba(0,0,0,.65))}
</style></head><body><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">${frontSvgBody(person, { lang: 'en', avatar })}</svg></body></html>`;
}

async function renderImages(people) {
  const { PipeCdp, stopChrome, withCaptureDirectory } = await import(pathToFileURL(path.join(repoRoot, 'scripts/build-readme-showcase.mjs')).href);
  const fontDir = path.join(websiteRoot, 'public/fonts');
  const fonts = [
    ['JetBrains Mono', 'jetbrains-mono-normal-latin.woff2', '100 800'],
    ['Space Grotesk', 'space-grotesk-normal-latin.woff2', '300 700'],
    ['Inter', 'inter-normal-latin.woff2', '100 900'],
  ].map(([family, file, weight]) => `@font-face{font-family:"${family}";src:url(${dataUrl(path.join(fontDir, file), 'font/woff2')}) format("woff2");font-weight:${weight}}`).join('\n');
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
  // withCaptureDirectory keeps the profile if Chrome does not confirm shutdown.
  await withCaptureDirectory(async temp => {
    const chrome = spawn(findChrome(), [
      '--headless=new', '--remote-debugging-pipe', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
      '--no-default-browser-check', '--force-device-scale-factor=1', `--window-size=${OG_WIDTH},${OG_HEIGHT}`,
      `--user-data-dir=${path.join(temp, 'profile')}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    let cdp;
    try {
      cdp = new PipeCdp(chrome);
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: OG_WIDTH, height: OG_HEIGHT, deviceScaleFactor: 1, mobile: false }, sessionId);
      for (const person of people) {
        let avatar = '';
        try {
          const response = await fetch(`https://avatars.githubusercontent.com/${encodeURIComponent(person.login)}?s=192`);
          if (response.ok) avatar = `data:${response.headers.get('content-type') || 'image/png'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
        } catch {
          // The card falls back to the contributor's initial.
        }
        const file = path.join(temp, `${person.slug}.html`);
        fs.writeFileSync(file, socialImageHtml(person, avatar, fonts));
        const loaded = cdp.waitFor('Page.loadEventFired', sessionId);
        loaded.catch(() => {});
        try {
          const navigation = await cdp.send('Page.navigate', { url: pathToFileURL(file).href }, sessionId);
          if (navigation.errorText) throw new Error(`${person.slug}: ${navigation.errorText}`);
          await loaded;
        } finally {
          loaded.cancel();
        }
        await cdp.send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true }, sessionId);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 86, clip: { x: 0, y: 0, width: OG_WIDTH, height: OG_HEIGHT, scale: 1 } }, sessionId);
        fs.writeFileSync(path.join(IMAGE_DIR, `${person.slug}.jpg`), Buffer.from(shot.data, 'base64'));
      }
    } finally {
      await stopChrome(chrome, path.join(temp, 'profile'), undefined, cdp);
    }
  });
  const keep = new Set(people.map(person => `${person.slug}.jpg`));
  for (const file of fs.readdirSync(IMAGE_DIR)) if (!keep.has(file)) fs.rmSync(path.join(IMAGE_DIR, file));
}

async function main() {
  const previous = fs.existsSync(DATA_FILE) ? readContributors().people : [];
  const { pulls, authorPulls, project, timeline, eras } = collectPulls();
  const people = buildContributors(pulls, previous);
  const author = buildAuthor(authorPulls, project);
  fs.writeFileSync(DATA_FILE, `${JSON.stringify({ repository: REPOSITORY, timeline, eras, ...(author ? { author } : {}), people }, null, 2)}\n`);
  console.log(`Wrote ${people.length} contributors from ${pulls.length} merged pull requests to ${path.relative(repoRoot, DATA_FILE)}`);
  if (process.argv.includes('--images')) {
    await renderImages(people);
    console.log(`Rendered ${people.length} social images to ${path.relative(repoRoot, IMAGE_DIR)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
