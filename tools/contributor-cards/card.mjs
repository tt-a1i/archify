import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { CARD_HEIGHT, CARD_WIDTH, DOMAINS, frontSvgBody } from '../../website/src/data/contributor-card.mjs';
import { pullRequestDomain } from '../../website/scripts/refresh-contributors.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, '../..');
const websiteFontsDir = path.join(repoRoot, 'website/public/fonts');

export const DATA_BRANCH = 'contributor-cards';
export const templateVersion = 2;
export const STAGE_WIDTH = 1200;
export const STAGE_HEIGHT = 630;
export const STAGE_SCALE = 2;
export const PNG_WIDTH = STAGE_WIDTH * STAGE_SCALE;
export const PNG_HEIGHT = STAGE_HEIGHT * STAGE_SCALE;

const ALLOWED_AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_AVATAR_BYTES = 512 * 1024;
const VALID_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

const BUNDLED_FONTS = [
  ['JetBrains Mono', 'jetbrains-mono-normal-latin.woff2', '100 800'],
  ['Space Grotesk', 'space-grotesk-normal-latin.woff2', '300 700'],
  ['Inter', 'inter-normal-latin.woff2', '100 900'],
];

export function validRepository(value) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value || '') || value.includes('..')) throw new Error('Expected owner/repository.');
  return value;
}

export function prNumber(value) {
  if (!/^[1-9]\d{0,9}$/.test(String(value))) throw new Error('Expected a positive PR number.');
  return Number(value);
}

function displayTitle(title) {
  const normalized = title.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069·•]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) throw new Error('PR title has no displayable text.');
  return normalized;
}

export function recordFromPull(pull, repository, defaultBranch = 'main') {
  validRepository(repository);
  const number = prNumber(pull.number);
  if (pull.base?.repo?.full_name?.toLowerCase() !== repository.toLowerCase()) throw new Error('PR belongs to a different repository.');
  const allowedBases = new Set([defaultBranch, 'dev']);
  if (!allowedBases.has(pull.base.ref)) throw new Error('Only PRs merged into the default branch or dev receive cards.');
  if (pull.merged !== true || !pull.merged_at || !Number.isFinite(Date.parse(pull.merged_at))) throw new Error('Only merged pull requests receive contribution cards.');
  if (!/^[a-f0-9]{40}$/.test(pull.merge_commit_sha || '')) throw new Error('Missing merge commit.');
  if (pull.user?.type !== 'User' || !VALID_LOGIN.test(pull.user.login || '')) throw new Error('A human GitHub author is required.');
  if (typeof pull.title !== 'string' || !pull.title.trim() || pull.title.length > 512) throw new Error('Invalid PR title.');
  displayTitle(pull.title);
  return {
    templateVersion, repository, number, author: pull.user.login,
    title: pull.title, mergedAt: pull.merged_at, mergeCommit: pull.merge_commit_sha,
    url: `https://github.com/${repository}/pull/${number}`,
  };
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function findContributor(author, { authorId, authorNodeId, contributors = [], authorRecord = null } = {}) {
  const people = Array.isArray(contributors) ? contributors : [];
  const candidates = authorRecord ? [...people, authorRecord] : people;
  const login = author.toLowerCase();
  const byNumericId = Number.isSafeInteger(authorId) && candidates.find(person => person?.id === authorId);
  const byNodeId = typeof authorNodeId === 'string' && authorNodeId && candidates.find(person => person?.id === authorNodeId);
  return byNumericId || byNodeId || candidates.find(person =>
    [person?.login, person?.slug].some(value => typeof value === 'string' && value.toLowerCase() === login)) || null;
}

function validDomain(value) {
  return typeof value === 'string' && Object.hasOwn(DOMAINS, value) ? value : 'cli';
}

export function contributorProfile(record, {
  contributors = [],
  authorRecord = null,
  authorId,
  authorNodeId,
  files = [],
} = {}) {
  const prDomain = validDomain(pullRequestDomain(Array.isArray(files) ? files : []));
  const existing = findContributor(record.author, { authorId, authorNodeId, contributors, authorRecord });
  if (existing && Number.isSafeInteger(existing.no) && existing.no >= 0) {
    const alreadyCounted = Array.isArray(existing.list) && existing.list.some(item => item?.number === record.number);
    const baseDomains = {};
    for (const [key, count] of Object.entries(existing.domains || {})) {
      if (Object.hasOwn(DOMAINS, key) && Number.isSafeInteger(count) && count > 0) baseDomains[key] = count;
    }
    if (!alreadyCounted) baseDomains[prDomain] = (baseDomains[prDomain] || 0) + 1;
    if (!Object.keys(baseDomains).length) baseDomains[prDomain] = 1;
    const prs = Number.isSafeInteger(existing.prs) && existing.prs > 0
      ? existing.prs + (alreadyCounted ? 0 : 1)
      : Object.values(baseDomains).reduce((sum, n) => sum + n, 0);
    return {
      no: existing.no,
      login: record.author,
      prs,
      releases: Number.isSafeInteger(existing.releases) && existing.releases > 0 ? existing.releases : 1,
      since: typeof existing.since === 'string' && existing.since.trim() ? existing.since : 'next',
      firstMerged: typeof existing.firstMerged === 'string' && existing.firstMerged.trim()
        ? existing.firstMerged
        : record.mergedAt.slice(0, 10),
      domains: baseDomains,
      isNewcomer: false,
    };
  }
  const people = Array.isArray(contributors) ? contributors : [];
  const maxNo = people.reduce((max, person) => (Number.isSafeInteger(person?.no) && person.no > max ? person.no : max), 0);
  return {
    no: maxNo + 1,
    login: record.author,
    prs: 1,
    releases: 1,
    since: 'next',
    firstMerged: record.mergedAt.slice(0, 10),
    domains: { [prDomain]: 1 },
    isNewcomer: true,
  };
}

export async function fetchAvatarDataUrl(login, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!VALID_LOGIN.test(login || '')) return '';
  try {
    const response = await fetchImpl(`https://avatars.githubusercontent.com/${encodeURIComponent(login)}?s=192`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return '';
    const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AVATAR_MIMES.has(mime)) return '';
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_AVATAR_BYTES) return '';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return '';
  }
}

let cachedFontCss;
async function bundledFontCss() {
  if (!cachedFontCss) {
    const rules = await Promise.all(BUNDLED_FONTS.map(async ([family, file, weight]) => {
      const bytes = await fs.readFile(path.join(websiteFontsDir, file));
      return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2");font-weight:${weight};font-style:normal}`;
    }));
    cachedFontCss = rules.join('\n');
  }
  return cachedFontCss;
}

export async function cardHtml(record, options = {}) {
  displayTitle(record.title);
  const person = options.person || contributorProfile(record, options);
  const avatar = typeof options.avatar === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(options.avatar)
    ? options.avatar
    : '';
  const fonts = await bundledFontCss();
  const scale = 1.04;
  const width = (CARD_WIDTH * scale).toFixed(2);
  const height = (CARD_HEIGHT * scale).toFixed(2);
  const body = frontSvgBody(person, { lang: 'en', avatar });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'">
  <title>Archify Contributor Card — @${escapeHtml(person.login)}</title>
  <style>
${fonts}
html, body {
  margin: 0;
  width: ${STAGE_WIDTH}px;
  height: ${STAGE_HEIGHT}px;
  overflow: hidden;
  background: #020617;
}
body {
  display: grid;
  place-items: center;
  background:
    radial-gradient(900px 420px at 50% 52%, rgba(8, 86, 245, .28), transparent 70%),
    radial-gradient(600px 300px at 72% 60%, rgba(29, 187, 183, .12), transparent 70%),
    #020617;
}
svg {
  display: block;
  width: ${width}px;
  height: ${height}px;
  filter: drop-shadow(0 28px 48px rgba(0, 0, 0, .65));
}
  </style>
</head>
<body>
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">${body}</svg>
</body>
</html>
`;
}

export async function renderCard(record, outputDirectory, {
  chrome = findChrome(),
  contributors,
  authorRecord,
  authorId,
  authorNodeId,
  files,
  avatar = '',
} = {}) {
  if (!chrome) throw new Error('Chrome is required. Set ARCHIFY_CHROME to its executable.');
  await fs.mkdir(outputDirectory, { recursive: true });
  const stem = path.resolve(outputDirectory, `pr-${record.number}`);
  const person = contributorProfile(record, { contributors, authorRecord, authorId, authorNodeId, files });
  const html = await cardHtml(record, { person, avatar });
  await fs.writeFile(`${stem}.html`, html);
  const browser = new ChromeVisualBrowser(chrome);
  let receipt;
  try {
    const session = await browser.sessionPromise;
    const send = (method, params = {}) => browser.cdp.send(method, params, session, 30000);
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
    await send('Emulation.setDeviceMetricsOverride', {
      width: STAGE_WIDTH,
      height: STAGE_HEIGHT,
      deviceScaleFactor: STAGE_SCALE,
      mobile: false,
    });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    const navigation = await send('Page.navigate', { url: pathToFileURL(`${stem}.html`).href });
    if (navigation.errorText) throw new Error(navigation.errorText);
    await loaded;
    const metrics = await send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        await Promise.all([...document.fonts].map(f => f.load()));
        await document.fonts.ready;
        const svg = document.querySelector('svg');
        if (!svg) throw new Error('Missing contributor card SVG');
        const img = svg.querySelector('image');
        if (img) {
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const fonts = [...document.fonts].map(f => ({ family: f.family, status: f.status }));
        if (fonts.some(f => f.status !== 'loaded')) throw new Error('A bundled font did not load');
        const svgBox = svg.getBoundingClientRect();
        const clipped = [];
        for (const el of svg.querySelectorAll('text')) {
          const box = el.getBoundingClientRect();
          if (box.left < svgBox.left - 1 || box.right > svgBox.right + 1 || box.top < svgBox.top - 1 || box.bottom > svgBox.bottom + 1) {
            clipped.push(el.textContent?.trim() || 'text');
          }
        }
        if (clipped.length) throw new Error('Clipped SVG text: ' + clipped.join(', '));
        return {
          width: ${PNG_WIDTH},
          height: ${PNG_HEIGHT},
          fonts,
          clipped,
          text: [...svg.querySelectorAll('text')].map(el => el.textContent).join(' '),
        };
      })()`,
    });
    if (metrics.exceptionDetails) throw new Error(metrics.exceptionDetails.exception?.description || metrics.exceptionDetails.text);
    receipt = { ...metrics.result.value, contributorNo: person.no, isNewcomer: person.isNewcomer };
    const screenshot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const png = Buffer.from(screenshot.data, 'base64');
    if (png.readUInt32BE(16) !== PNG_WIDTH || png.readUInt32BE(20) !== PNG_HEIGHT) {
      throw new Error(`Wrong export size: ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
    }
    await fs.writeFile(`${stem}.png`, png);
    await fs.writeFile(`${stem}.json`, JSON.stringify({
      ...record,
      contributorNo: person.no,
      domains: person.domains,
      pngSha256: createHash('sha256').update(png).digest('hex'),
    }, null, 2) + '\n');
    await fs.writeFile(`${stem}.check.json`, JSON.stringify(receipt, null, 2) + '\n');
  } finally {
    await browser.close();
  }
  return { stem, receipt, person };
}
