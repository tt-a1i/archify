import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  PNG_HEIGHT,
  PNG_WIDTH,
  cardHtml,
  contributorProfile,
  fetchAvatarDataUrl,
  prNumber,
  recordFromPull,
  renderCard,
  validRepository,
} from '../card.mjs';

export const pull = {
  number: 394,
  title: 'chore(review): reduce repeated CodeRabbit evidence requests',
  merged: true,
  merged_at: '2026-09-12T02:23:34Z',
  merge_commit_sha: '6db72a9aea3d0f67a6a034e41f8a5491476a11c1',
  user: { login: 'tt-a1i', type: 'User' },
  base: { ref: 'main', repo: { full_name: 'tt-a1i/archify' } },
};

test('only authentic merged records are accepted; metadata is not inferred from example text', () => {
  assert.equal(recordFromPull(pull, 'tt-a1i/archify').author, 'tt-a1i');
  for (const patch of [
    { merged: false },
    { merged_at: null },
    { merge_commit_sha: 'bad' },
    { user: { login: 'bot[bot]', type: 'Bot' } },
    { user: { login: '../bad', type: 'User' } },
    { title: '' },
    { base: { repo: { full_name: 'someone/else' } } },
  ]) {
    assert.throws(() => recordFromPull({ ...pull, ...patch }, 'tt-a1i/archify'));
  }
  for (const value of ['0', '-1', '1; echo bad', '1/2', '01', '1\n']) assert.throws(() => prNumber(value));
  for (const value of ['../repo', 'https://github.com/x/y', 'x/y/z']) assert.throws(() => validRepository(value));
});

test('accepts the repository default branch and dev, and rejects other bases', () => {
  const withBase = ref => ({ ...pull, base: { ...pull.base, ref } });
  const mainRecord = recordFromPull(pull, 'tt-a1i/archify', 'main');
  assert.deepEqual(recordFromPull(withBase('dev'), 'tt-a1i/archify', 'main'), mainRecord);
  assert.deepEqual(recordFromPull(withBase('trunk'), 'tt-a1i/archify', 'trunk'), mainRecord);
  assert.throws(() => recordFromPull(pull, 'tt-a1i/archify', 'trunk'), /default branch or dev/);
  assert.throws(() => recordFromPull(withBase('feature'), 'tt-a1i/archify', 'main'), /default branch or dev/);
});

test('contributorProfile increments returning contributors without double-counting and pre-allocates newcomers', () => {
  const existing = {
    no: 58,
    slug: 'rollroyces',
    id: 'U_kgDOBYqTgQ',
    login: 'rollroyces',
    prs: 4,
    releases: 2,
    since: 'v3.0.0',
    firstMerged: '2026-09-18',
    domains: { docs: 1, quality: 1, renderers: 1, viewer: 1 },
    list: [{ number: 608, title: 'existing', release: 'v3.3.0', domain: 'quality', date: '2026-10-25' }],
  };
  const nextPr = recordFromPull({ ...pull, number: 1834, user: { login: 'rollroyces', type: 'User' } }, 'tt-a1i/archify');
  const updated = contributorProfile(nextPr, {
    contributors: [existing],
    authorNodeId: 'U_kgDOBYqTgQ',
    files: ['archify/renderers/lifecycle/render-lifecycle.mjs'],
  });
  assert.equal(updated.no, 58);
  assert.equal(updated.prs, 5);
  assert.equal(updated.domains.renderers, 2);
  assert.equal(updated.since, 'v3.0.0');
  assert.equal(updated.isNewcomer, false);

  const alreadyCounted = contributorProfile(
    recordFromPull({ ...pull, number: 608, user: { login: 'rollroyces', type: 'User' } }, 'tt-a1i/archify'),
    { contributors: [existing], authorNodeId: 'U_kgDOBYqTgQ', files: ['test/x.test.mjs'] },
  );
  assert.equal(alreadyCounted.prs, 4);
  assert.equal(alreadyCounted.domains.quality, 1);

  const newcomer = contributorProfile(
    recordFromPull({ ...pull, number: 1825, merged_at: '2026-12-18T16:50:00Z', user: { login: 'alipajand', type: 'User' } }, 'tt-a1i/archify'),
    { contributors: [existing], files: ['archify/modules/code-analysis/extract/ts/index.mjs'] },
  );
  assert.equal(newcomer.no, 59);
  assert.equal(newcomer.prs, 1);
  assert.equal(newcomer.since, 'next');
  assert.equal(newcomer.firstMerged, '2026-12-18');
  assert.deepEqual(newcomer.domains, { analysis: 1 });
  assert.equal(newcomer.isNewcomer, true);
});

test('fetchAvatarDataUrl only accepts bounded raster images and rejects SVG or oversized responses', async () => {
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ok = await fetchAvatarDataUrl('alipajand', {
    fetchImpl: async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png; charset=utf-8' } }),
  });
  assert.ok(ok.startsWith('data:image/png;base64,'));

  const svg = await fetchAvatarDataUrl('alipajand', {
    fetchImpl: async () => new Response('<svg/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } }),
  });
  assert.equal(svg, '');

  const huge = await fetchAvatarDataUrl('alipajand', {
    fetchImpl: async () => new Response(Buffer.alloc(600 * 1024), { status: 200, headers: { 'content-type': 'image/jpeg' } }),
  });
  assert.equal(huge, '');
});

test('cardHtml embeds website fonts, enforces strict CSP, rejects unsafe avatar data URLs, and has zero external links', async () => {
  const record = recordFromPull({ ...pull, title: '修复 · <img src=x onerror="alert(1)">' }, 'tt-a1i/archify');
  const html = await cardHtml(record, {
    files: ['archify/modules/code-analysis/extract/ts/index.mjs'],
    avatar: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  });
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('data:font/woff2;base64,'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('data:image/svg+xml'));
  assert.ok(!html.includes('./assets/'));
  assert.ok(html.includes('ATLAS CARTOGRAPHER'));
  assert.ok(html.includes('2026-09-12'));
});

test('real browser renders website-style contributor cards for long usernames, newcomers, and returning contributors', { timeout: 90000 }, async () => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'archify-card-test-'));
  const contributors = [
    {
      no: 58,
      slug: 'rollroyces',
      login: 'rollroyces',
      prs: 4,
      releases: 2,
      since: 'v3.0.0',
      firstMerged: '2026-09-18',
      domains: { docs: 1, quality: 1, renderers: 1, viewer: 1 },
      list: [],
    },
  ];
  try {
    for (const [number, login, title, files] of [
      [1825, 'alipajand', 'fix(code-analysis): resolve workspace imports', ['archify/modules/code-analysis/extract/ts/index.mjs']],
      [1834, 'rollroyces', 'docs(llms): document GitHub fallback', ['archify/SKILL.md']],
      [395, 'W'.repeat(39), 'W'.repeat(256), ['archify/renderers/architecture/component-ranks.mjs']],
      [397, 'contributor', '<script>document.body.remove()</script> & safe text', ['viewer/export.js']],
    ]) {
      const record = recordFromPull({ ...pull, number, title, user: { type: 'User', login } }, 'tt-a1i/archify');
      const result = await renderCard(record, output, { contributors, files });
      assert.deepEqual(result.receipt.clipped, []);
      assert.ok(result.receipt.text.includes(login.slice(0, 10).toUpperCase()));
      const png = await fs.readFile(`${result.stem}.png`);
      assert.equal(png.readUInt32BE(16), PNG_WIDTH);
      assert.equal(png.readUInt32BE(20), PNG_HEIGHT);
    }
  } finally {
    await fs.rm(output, { recursive: true, force: true });
  }
});

test('titles that become empty cannot create a blank contribution field', async () => {
  for (const title of ['·', ' • ', '\u202e\u2066', '\u0001 · • \u200f']) {
    assert.throws(() => recordFromPull({ ...pull, title }, 'tt-a1i/archify'), /no displayable text/);
    const record = recordFromPull(pull, 'tt-a1i/archify');
    await assert.rejects(cardHtml({ ...record, title }), /no displayable text/);
  }
});
