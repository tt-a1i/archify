import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  buildCiArtifactName,
  buildPrPackArtifactName,
  normalizeArtifactName,
  publishPrArtifact,
  resolveGithubToken,
  validateArtifactHtmlUrl,
  validateArtifactName,
} from '../archify/shared/github-artifacts.mjs';

const VALID_SHA = '0123456789abcdef0123456789abcdef01234567';
const TEST_TOKEN = 'ghp_SuperSecretTokenValue_987654321';
const shortHash = (raw) => createHash('sha256').update(String(raw)).digest('hex').slice(0, 6);

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('github-artifacts.mjs depends only on allowed Node built-ins', () => {
  const source = fs.readFileSync(
    new URL('../archify/shared/github-artifacts.mjs', import.meta.url),
    'utf8',
  );
  const specifiers = new Set(
    [...source.matchAll(/(?:from|import)\s*\(?['"]([^'"]+)['"]/g)].map((match) => match[1]),
  );
  const allowed = new Set(['node:child_process', 'node:crypto']);
  assert.ok(specifiers.size > 0);
  for (const spec of specifiers) {
    assert.ok(spec.startsWith('node:'), `unexpected non-builtin import: ${spec}`);
    assert.ok(allowed.has(spec), `unexpected builtin import: ${spec}`);
  }
});

test('validateArtifactName accepts valid names up to 231 chars', () => {
  const valid = [
    'archify-delta',
    'archify-walkthrough',
    'archify-pr-auth_flow.v2',
    'A1_b2-c3.d4',
    'a',
    'view-12345',
    '123a',
    'a'.repeat(231),
  ];
  for (const name of valid) {
    assert.deepEqual(validateArtifactName(name), { ok: true, name });
  }
});

test('validateArtifactName rejects invalid, boundary-unsafe, and purely numeric names', () => {
  const invalid = [
    '',
    null,
    undefined,
    123,
    'a'.repeat(232),
    '0',
    '42',
    '999999999',
    '.hidden',
    '.',
    '..',
    'a..b',
    'api_',
    'api-',
    'api.',
    '_api',
    '-api',
    '_',
    '-',
    'a/b',
    'a\\b',
    'a?b',
    'a#b',
    'a%20b',
    'has space',
    'has\nnewline',
    'has\ttab',
    'has\u0000nul',
    'has\u00a0nbsp',
    '视图',
    'a:b',
  ];
  for (const name of invalid) {
    const result = validateArtifactName(name);
    assert.equal(result.ok, false, `expected ${JSON.stringify(name)} to be rejected`);
    assert.equal(typeof result.reason, 'string');
    assert.ok(result.reason.length > 0);
  }
});

test('normalizeArtifactName keeps clean IDs readable and disambiguates lossy normalization', () => {
  assert.equal(normalizeArtifactName('flow'), 'flow');
  assert.equal(normalizeArtifactName('Overview'), 'overview');
  assert.equal(normalizeArtifactName('auth_flow.v2'), 'auth_flow.v2');
  assert.equal(normalizeArtifactName('  flow  '), 'flow');
  assert.equal(normalizeArtifactName('12345'), 'view-12345');
  assert.equal(normalizeArtifactName(42), 'view-42');
  assert.equal(normalizeArtifactName('---'), 'archify-artifact');
  assert.equal(normalizeArtifactName('', 'custom-fallback'), 'custom-fallback');
  assert.equal(normalizeArtifactName('///', '99'), 'view-99');
  assert.equal(normalizeArtifactName('///', '///'), 'archify-artifact');
  assert.equal(normalizeArtifactName('中文视图'), 'archify-artifact');

  const flowDash = normalizeArtifactName('flow-');
  const apiUnderscore = normalizeArtifactName('api_');
  const slash = normalizeArtifactName('a/b');
  const dots = normalizeArtifactName('a..b');
  const hyphen = normalizeArtifactName('a-b');
  assert.notEqual(flowDash, 'flow');
  assert.match(flowDash, /^flow-[0-9a-f]{6}$/);
  assert.match(apiUnderscore, /^api-[0-9a-f]{6}$/);
  assert.equal(validateArtifactName(apiUnderscore).ok, true);
  assert.equal(new Set([slash, dots, hyphen]).size, 3);
  assert.equal(flowDash, normalizeArtifactName('flow-'));

  const longDigits = normalizeArtifactName('9'.repeat(300));
  assert.equal(longDigits.length, 231);
  assert.ok(longDigits.startsWith('view-'));
  assert.match(longDigits, /-[0-9a-f]{6}$/);
  assert.equal(validateArtifactName(longDigits).ok, true);

  const longA = normalizeArtifactName(`${'a'.repeat(235)}1`);
  const longB = normalizeArtifactName(`${'a'.repeat(235)}2`);
  assert.equal(longA.length, 231);
  assert.equal(longB.length, 231);
  assert.notEqual(longA, longB);
  assert.equal(validateArtifactName(longA).ok, true);
  assert.equal(validateArtifactName(longB).ok, true);
});

test('buildCiArtifactName isolates custom comment-ids, case, punctuation, and diagram indices', () => {
  // Default empty / exact 'architecture' stays readable.
  assert.equal(buildCiArtifactName(), 'archify-delta');
  assert.equal(buildCiArtifactName({ commentId: '' }), 'archify-delta');
  assert.equal(buildCiArtifactName({ commentId: 'architecture' }), 'archify-delta');
  assert.equal(buildCiArtifactName({ commentId: 'architecture', index: 0, total: 2 }), 'archify-delta-1');
  assert.equal(buildCiArtifactName({ commentId: 'architecture', index: 1, total: 2 }), 'archify-delta-2');

  // Exact case sensitivity: 'Architecture' is treated as a distinct custom commentId.
  assert.equal(buildCiArtifactName({ commentId: 'Architecture' }), `archify-delta-id-architecture-${shortHash('Architecture')}`);

  // Independent Action jobs never collide: `comment-id: api` multi vs `comment-id: api-1` single.
  const apiMulti0 = buildCiArtifactName({ commentId: 'api', index: 0, total: 2 });
  const apiMulti1 = buildCiArtifactName({ commentId: 'api', index: 1, total: 2 });
  const apiOneSingle = buildCiArtifactName({ commentId: 'api-1', index: 0, total: 1 });
  assert.equal(apiMulti0, `archify-delta-id-api-${shortHash('api')}-d1`);
  assert.equal(apiMulti1, `archify-delta-id-api-${shortHash('api')}-d2`);
  assert.equal(apiOneSingle, `archify-delta-id-api-1-${shortHash('api-1')}`);
  assert.equal(new Set([apiMulti0, apiMulti1, apiOneSingle]).size, 3);

  // Case difference produces distinct hashes.
  const upperApi = buildCiArtifactName({ commentId: 'API' });
  const lowerApi = buildCiArtifactName({ commentId: 'api' });
  assert.notEqual(upperApi, lowerApi);
  assert.equal(upperApi, `archify-delta-id-api-${shortHash('API')}`);
  assert.equal(lowerApi, `archify-delta-id-api-${shortHash('api')}`);

  // Punctuation-only custom IDs never collapse to default 'archify-delta' or each other.
  const underscore = buildCiArtifactName({ commentId: '_' });
  const dot = buildCiArtifactName({ commentId: '.' });
  const slashes = buildCiArtifactName({ commentId: '///' });
  assert.equal(underscore, `archify-delta-id-custom-${shortHash('_')}`);
  assert.equal(dot, `archify-delta-id-custom-${shortHash('.')}`);
  assert.equal(slashes, `archify-delta-id-custom-${shortHash('///')}`);
  assert.equal(new Set(['archify-delta', underscore, dot, slashes]).size, 4);

  // Custom numeric commentId and trailing underscore stay valid and unique.
  const numId = buildCiArtifactName({ commentId: '1' });
  assert.equal(numId, `archify-delta-id-1-${shortHash('1')}`);
  assert.notEqual(numId, 'archify-delta-1');
  const apiTrailing = buildCiArtifactName({ commentId: 'api_' });
  assert.equal(apiTrailing, `archify-delta-id-api-${shortHash('api_')}`);
  assert.equal(validateArtifactName(apiTrailing).ok, true);

  // Long custom commentIds stay <= 231 and preserve hash + -d<index+1> suffix.
  const longFirst = buildCiArtifactName({ commentId: 'x'.repeat(300), index: 0, total: 2 });
  const longSecond = buildCiArtifactName({ commentId: 'x'.repeat(300), index: 1, total: 2 });
  assert.equal(longFirst.length, 231);
  assert.equal(longSecond.length, 231);
  assert.ok(longFirst.endsWith(`-${shortHash('x'.repeat(300))}-d1`));
  assert.ok(longSecond.endsWith(`-${shortHash('x'.repeat(300))}-d2`));
  assert.notEqual(longFirst, longSecond);
  assert.equal(validateArtifactName(longFirst).ok, true);
  assert.equal(validateArtifactName(longSecond).ok, true);
});

test('buildPrPackArtifactName distinguishes primary walkthrough, clean views, and lossy views', () => {
  assert.equal(buildPrPackArtifactName({ viewId: 'anything', isPrimary: true }), 'archify-walkthrough');
  assert.equal(buildPrPackArtifactName({ isPrimary: true }), 'archify-walkthrough');
  assert.equal(buildPrPackArtifactName({ viewId: 'Overview' }), 'archify-pr-overview');
  assert.equal(buildPrPackArtifactName({ viewId: 'flow' }), 'archify-pr-flow');
  assert.equal(buildPrPackArtifactName({ viewId: '42' }), 'archify-pr-42');
  assert.equal(buildPrPackArtifactName({ viewId: '' }), 'archify-pr-view');
  assert.equal(buildPrPackArtifactName({ viewId: '///' }), 'archify-pr-view');

  const flowDash = buildPrPackArtifactName({ viewId: 'flow-' });
  const apiTrailing = buildPrPackArtifactName({ viewId: 'api_' });
  const slashView = buildPrPackArtifactName({ viewId: 'auth/login..flow' });
  assert.match(flowDash, /^archify-pr-flow-[0-9a-f]{6}$/);
  assert.notEqual(flowDash, 'archify-pr-flow');
  assert.match(apiTrailing, /^archify-pr-api-[0-9a-f]{6}$/);
  assert.match(slashView, /^archify-pr-auth-login-flow-[0-9a-f]{6}$/);
  assert.equal(validateArtifactName(apiTrailing).ok, true);

  const longView = buildPrPackArtifactName({ viewId: 'z'.repeat(300) });
  assert.equal(longView.length, 231);
  assert.ok(longView.startsWith('archify-pr-'));
  assert.match(longView, /-[0-9a-f]{6}$/);
  assert.equal(validateArtifactName(longView).ok, true);
});

test('validateArtifactHtmlUrl accepts only canonical positive safe integer segments without query or fragment', () => {
  const target = { owner: 'tt-a1i', repo: 'archify', pullNumber: 42 };

  assert.equal(
    validateArtifactHtmlUrl('https://github.com/tt-a1i/archify/pull/42/artifacts/123', target),
    'https://github.com/tt-a1i/archify/pull/42/artifacts/123',
  );
  assert.equal(
    validateArtifactHtmlUrl('https://github.com/TT-A1I/Archify/pull/42/artifacts/7', target),
    'https://github.com/TT-A1I/Archify/pull/42/artifacts/7',
  );
  assert.equal(
    validateArtifactHtmlUrl(`https://github.com/tt-a1i/archify/pull/42/artifacts/${Number.MAX_SAFE_INTEGER}`, target),
    `https://github.com/tt-a1i/archify/pull/42/artifacts/${Number.MAX_SAFE_INTEGER}`,
  );
  assert.equal(
    validateArtifactHtmlUrl('https://ghe.example.com/tt-a1i/archify/pull/42/artifacts/9', {
      ...target,
      webBaseUrl: 'https://ghe.example.com',
    }),
    'https://ghe.example.com/tt-a1i/archify/pull/42/artifacts/9',
  );
  assert.equal(
    validateArtifactHtmlUrl('http://127.0.0.1:4567/tt-a1i/archify/pull/42/artifacts/9', {
      ...target,
      webBaseUrl: 'http://127.0.0.1:4567',
    }),
    'http://127.0.0.1:4567/tt-a1i/archify/pull/42/artifacts/9',
  );

  const rejected = [
    '',
    null,
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://github.com/tt-a1i/archify/pull/42/artifacts/1',
    'https://evil.com/tt-a1i/archify/pull/42/artifacts/1',
    'https://github.com.evil.com/tt-a1i/archify/pull/42/artifacts/1',
    'https://user:pass@github.com/tt-a1i/archify/pull/42/artifacts/1',
    'https://github.com/other/archify/pull/42/artifacts/1',
    'https://github.com/tt-a1i/other/pull/42/artifacts/1',
    'https://github.com/tt-a1i/archify/pull/420/artifacts/1',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/0',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/07',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/00',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/9007199254740992',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/archify-delta',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1/extra',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/..',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/../artifacts/1',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/%2e%2e',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/%31',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1%2f2',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1\\2',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1?token=secret%2f1',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1?',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1#section',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1#',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1\n[x](https://evil.com)',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1)',
    'https://github.com/tt-a1i/archify/pull/42/artifacts/1 ',
  ];
  for (const url of rejected) {
    assert.equal(validateArtifactHtmlUrl(url, target), null, `expected ${JSON.stringify(url)} to be rejected`);
  }

  assert.equal(
    validateArtifactHtmlUrl('http://evil.example/tt-a1i/archify/pull/42/artifacts/1', {
      ...target,
      webBaseUrl: 'http://evil.example',
    }),
    null,
  );
  assert.equal(
    validateArtifactHtmlUrl('https://github.com/tt-a1i/archify/pull/42/artifacts/1', {
      owner: '..',
      repo: 'archify',
      pullNumber: 42,
    }),
    null,
  );
  assert.equal(
    validateArtifactHtmlUrl('https://github.com/tt-a1i/archify/pull/0/artifacts/1', {
      owner: 'tt-a1i',
      repo: 'archify',
      pullNumber: 0,
    }),
    null,
  );
});

test('resolveGithubToken honors GH_TOKEN > GITHUB_TOKEN precedence, ghBin, and never throws', (t) => {
  let calls = 0;
  const execGhToken = (host) => {
    calls += 1;
    assert.equal(host, 'ghe.example.com');
    return '  gh-cli-token\n';
  };

  assert.equal(
    resolveGithubToken({
      token: ' explicit ',
      env: { ARCHIFY_GITHUB_TOKEN: 'archify-env', GH_TOKEN: 'gh-env', GITHUB_TOKEN: 'github-env' },
      allowGhCli: true,
      execGhToken,
    }),
    'explicit',
  );
  assert.equal(
    resolveGithubToken({
      env: { ARCHIFY_GITHUB_TOKEN: 'archify-env', GH_TOKEN: 'gh-env', GITHUB_TOKEN: 'github-env' },
      allowGhCli: true,
      execGhToken,
    }),
    'archify-env',
  );
  assert.equal(
    resolveGithubToken({
      env: { GH_TOKEN: 'gh-env', GITHUB_TOKEN: 'github-env' },
      allowGhCli: true,
      execGhToken,
    }),
    'gh-env',
  );
  assert.equal(
    resolveGithubToken({
      env: { GITHUB_TOKEN: 'github-env' },
      allowGhCli: true,
      execGhToken,
    }),
    'github-env',
  );
  assert.equal(calls, 0);

  assert.equal(resolveGithubToken({ env: {}, execGhToken }), '');
  assert.equal(calls, 0);

  assert.equal(
    resolveGithubToken({
      env: {},
      hostname: 'ghe.example.com',
      allowGhCli: true,
      execGhToken,
    }),
    'gh-cli-token',
  );
  assert.equal(calls, 1);

  assert.equal(
    resolveGithubToken({
      env: {},
      hostname: '--help',
      allowGhCli: true,
      execGhToken,
    }),
    '',
  );
  assert.equal(calls, 1);

  // Real custom ghBin execution (no mock callback).
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-gh-bin-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const fakeGh = path.join(dir, 'custom-gh');
    fs.writeFileSync(
      fakeGh,
      '#!/bin/sh\nif [ "$1" = "auth" ] && [ "$2" = "token" ] && [ "$3" = "--hostname" ]; then echo "custom-bin-tok-$4"; fi\n',
      { mode: 0o755 },
    );
    assert.equal(
      resolveGithubToken({
        env: {},
        hostname: 'ghe.example.com',
        ghBin: fakeGh,
        allowGhCli: true,
      }),
      'custom-bin-tok-ghe.example.com',
    );
    assert.equal(
      resolveGithubToken({
        env: {},
        hostname: 'github.com',
        ghBin: 'bad\nbin',
        allowGhCli: true,
      }),
      '',
    );
  }

  assert.equal(
    resolveGithubToken({
      env: {},
      allowGhCli: true,
      execGhToken: () => {
        throw new Error(`boom ${TEST_TOKEN}`);
      },
    }),
    '',
  );

  assert.equal(resolveGithubToken({ token: 'bad\r\ntoken', env: {} }), '');
  assert.equal(resolveGithubToken({ token: 'has space', env: {} }), '');
});

test('publishPrArtifact sends exact PUT contract and enforces number / html_url consistency', async () => {
  let captured = null;
  const result = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 7,
    name: 'archify-delta',
    html: '<html><body>ok</body></html>',
    commitOid: VALID_SHA.toUpperCase(),
    token: TEST_TOKEN,
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return jsonResponse(201, {
        id: 101,
        number: 3,
        html_url: 'https://github.com/tt-a1i/archify/pull/7/artifacts/3',
      });
    },
  });

  assert.deepEqual(result, {
    ok: true,
    status: 201,
    name: 'archify-delta',
    id: 101,
    number: 3,
    htmlUrl: 'https://github.com/tt-a1i/archify/pull/7/artifacts/3',
  });
  assert.equal(
    captured.url,
    'https://api.github.com/repos/tt-a1i/archify/pulls/7/artifacts/archify-delta',
  );
  assert.equal(captured.init.method, 'PUT');
  assert.equal(captured.init.redirect, 'error');
  assert.ok(captured.init.signal);
  assert.deepEqual(captured.init.headers, {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${TEST_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'archify',
  });
  assert.deepEqual(JSON.parse(captured.init.body), {
    type: 'embedded_html',
    body: '<html><body>ok</body></html>',
    commit_oid: VALID_SHA,
  });

  // Mismatch between response `number` and `html_url` trailing segment must fail safely.
  const mismatch = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 7,
    name: 'archify-delta',
    html: '<p>ok</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () =>
      jsonResponse(200, {
        id: 42,
        number: 7,
        html_url: 'https://github.com/tt-a1i/archify/pull/7/artifacts/42',
      }),
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.degradable, true);
  assert.equal(mismatch.stopBatch, false);
  assert.equal(mismatch.reason, 'invalid-html-url');
});

test('publishPrArtifact uses PR-scoped number (never DB id) for fallback URLs', async () => {
  let seenUrl = '';
  const official = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 5,
    name: 'archify-walkthrough',
    html: '<p>hi</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    apiBaseUrl: 'https://ghe.example.com/api/v3/',
    webBaseUrl: 'https://ghe.example.com/',
    fetchImpl: async (url) => {
      seenUrl = url;
      return jsonResponse(200, { id: 42, number: 7 });
    },
  });
  assert.equal(seenUrl, 'https://ghe.example.com/api/v3/repos/tt-a1i/archify/pulls/5/artifacts/archify-walkthrough');
  assert.deepEqual(official, {
    ok: true,
    status: 200,
    name: 'archify-walkthrough',
    id: 42,
    number: 7,
    htmlUrl: 'https://ghe.example.com/tt-a1i/archify/pull/5/artifacts/7',
  });

  const idOnly = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 5,
    name: 'archify-walkthrough',
    html: '<p>hi</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () => jsonResponse(200, { id: 42 }),
  });
  assert.equal(idOnly.ok, false);
  assert.equal(idOnly.degradable, true);
  assert.equal(idOnly.stopBatch, false);
  assert.equal(idOnly.reason, 'invalid-html-url');

  for (const bad of ['7', '\ud800', -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const res = await publishPrArtifact({
      owner: 'tt-a1i',
      repo: 'archify',
      pullNumber: 5,
      name: 'archify-pr-overview',
      html: '<p>hi</p>',
      commitOid: VALID_SHA,
      token: TEST_TOKEN,
      fetchImpl: async () => jsonResponse(200, { id: bad, number: bad }),
    });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'invalid-html-url');
  }
});

test('publishPrArtifact emits allowlisted diagnostics only and never blocks on stream cancel', async () => {
  const specialToken = 'ghp_A/B+C=Secret_123';
  const lowerEncoded = encodeURIComponent(specialToken).toLowerCase();
  const base = {
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 9,
    name: 'archify-delta',
    html: '<p>delta</p>',
    commitOid: VALID_SHA,
    token: specialToken,
  };

  // Arbitrary JSON messages and encoded credentials are never echoed in diagnostics.
  const encodedLeak = await publishPrArtifact({
    ...base,
    fetchImpl: async () =>
      jsonResponse(500, {
        message: `bad ${lowerEncoded} and ${specialToken}`,
        errors: [{ field: 'body', code: 'secret_code', message: `leaked ${lowerEncoded}` }],
      }),
  });
  assert.equal(encodedLeak.ok, false);
  assert.ok(!encodedLeak.diagnostic.includes(specialToken));
  assert.ok(!encodedLeak.diagnostic.toLowerCase().includes(lowerEncoded));
  assert.ok(!encodedLeak.diagnostic.includes('secret_code'));
  assert.ok(encodedLeak.diagnostic.includes('HTTP 500'));
  assert.ok(encodedLeak.diagnostic.includes('[body]'));

  // Non-JSON error body must not be echoed into diagnostic.
  const plainText = await publishPrArtifact({
    ...base,
    fetchImpl: async () => new Response(`<html>leak ${TEST_TOKEN}</html>`, { status: 502 }),
  });
  assert.equal(plainText.ok, false);
  assert.equal(plainText.reason, 'server-error');
  assert.ok(!plainText.diagnostic.includes(TEST_TOKEN));
  assert.ok(!plainText.diagnostic.includes('leak'));

  // Streaming byte cap + non-blocking reader.cancel() returning a never-resolving Promise.
  let pulledChunks = 0;
  let cancelCalled = false;
  const chunk = new Uint8Array(32 * 1024).fill(0x61);
  const hugeStream = new ReadableStream({
    pull(controller) {
      pulledChunks += 1;
      if (pulledChunks > 32) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
    },
    cancel() {
      cancelCalled = true;
      return new Promise(() => {});
    },
  });
  const streamed = await publishPrArtifact({
    ...base,
    timeoutMs: 500,
    fetchImpl: async () => new Response(hugeStream, { status: 503 }),
  });
  assert.equal(streamed.ok, false);
  assert.equal(streamed.status, 503);
  assert.equal(streamed.degradable, true);
  assert.ok(pulledChunks <= 4, `expected bounded stream read, got ${pulledChunks} chunks`);
  assert.equal(cancelCalled, true);

  // Hostile response getter must still return structured object and never throw.
  const hostile = await publishPrArtifact({
    ...base,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return Object.defineProperty({}, 'html_url', {
          get() {
            throw new Error(`getter boom ${specialToken}`);
          },
        });
      },
    }),
  });
  assert.equal(hostile.ok, false);
  assert.equal(hostile.degradable, true);
  assert.equal(hostile.stopBatch, false);
  assert.equal(hostile.reason, 'unexpected-error');
  assert.ok(!hostile.diagnostic.includes(specialToken));
});

test('publishPrArtifact classifies 2xx bad responses safely', async () => {
  const maliciousUrl = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 5,
    name: 'archify-delta',
    html: '<p>hi</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () => jsonResponse(200, { id: 1, number: 1, html_url: 'javascript:alert(1)' }),
  });
  assert.equal(maliciousUrl.ok, false);
  assert.equal(maliciousUrl.degradable, true);
  assert.equal(maliciousUrl.stopBatch, false);
  assert.equal(maliciousUrl.reason, 'invalid-html-url');

  const badJson = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 5,
    name: 'archify-delta',
    html: '<p>hi</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () => new Response('not-json', { status: 200 }),
  });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.degradable, true);
  assert.equal(badJson.stopBatch, false);
  assert.equal(badJson.reason, 'invalid-response');

  const arrayJson = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 5,
    name: 'archify-delta',
    html: '<p>hi</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () => jsonResponse(200, []),
  });
  assert.equal(arrayJson.ok, false);
  assert.equal(arrayJson.reason, 'invalid-response');
});

test('publishPrArtifact classifies stopBatch, Retry-After, 409, and structured 422 responses', async () => {
  const base = {
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 9,
    name: 'archify-delta',
    html: '<p>delta</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
  };

  for (const [status, expectedReason, expectedStopBatch] of [
    [403, 'forbidden', true],
    [404, 'not-found', true],
    [429, 'rate-limited', true],
    [500, 'server-error', false],
    [502, 'server-error', false],
    [503, 'server-error', false],
  ]) {
    const result = await publishPrArtifact({
      ...base,
      fetchImpl: async () => jsonResponse(status, { message: `failed with ${TEST_TOKEN}` }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(result.degradable, true);
    assert.equal(result.stopBatch, expectedStopBatch);
    assert.equal(result.reason, expectedReason);
    assert.ok(!JSON.stringify(result).includes(TEST_TOKEN), `token leaked for HTTP ${status}`);
    assert.ok(result.diagnostic.includes(`HTTP ${status}`));
  }

  const retrySeconds = await publishPrArtifact({
    ...base,
    fetchImpl: async () => jsonResponse(429, { message: 'slow down' }, { 'retry-after': '120' }),
  });
  assert.equal(retrySeconds.stopBatch, true);
  assert.equal(retrySeconds.retryAfterSeconds, 120);

  const futureDate = new Date(Date.now() + 45_000).toUTCString();
  const retryDate = await publishPrArtifact({
    ...base,
    fetchImpl: async () => jsonResponse(429, { message: 'slow down' }, { 'retry-after': futureDate }),
  });
  assert.equal(typeof retryDate.retryAfterSeconds, 'number');
  assert.ok(retryDate.retryAfterSeconds >= 40 && retryDate.retryAfterSeconds <= 50);

  const conflict = await publishPrArtifact({
    ...base,
    fetchImpl: async () => jsonResponse(409, { message: 'artifact update conflict' }),
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.degradable, false);
  assert.equal(conflict.stopBatch, false);
  assert.equal(conflict.reason, 'conflict');

  const structuredSize = await publishPrArtifact({
    ...base,
    fetchImpl: async () =>
      jsonResponse(422, {
        message: 'Validation Failed',
        errors: [{ field: 'body', code: 'too_long' }],
      }),
  });
  assert.equal(structuredSize.ok, false);
  assert.equal(structuredSize.degradable, true);
  assert.equal(structuredSize.reason, 'size-limit');
  assert.ok(structuredSize.diagnostic.includes('[body:too_long]'));

  // Explicit non-body structured error must NEVER fall through to generic size-limit heuristic.
  const nonBodyStructured = await publishPrArtifact({
    ...base,
    fetchImpl: async () =>
      jsonResponse(422, {
        message: 'body exceeds maximum size limit',
        errors: [{ field: 'commit_oid', code: 'invalid', message: 'too long' }],
      }),
  });
  assert.equal(nonBodyStructured.ok, false);
  assert.equal(nonBodyStructured.degradable, false);
  assert.equal(nonBodyStructured.reason, 'validation-failed');
  assert.ok(nonBodyStructured.diagnostic.includes('[commit_oid:invalid]'));

  for (const msg of [
    'body exceeds maximum size limit',
    'Artifact payload is too large',
    'body length exceeds 1048576 bytes',
  ]) {
    const result = await publishPrArtifact({
      ...base,
      fetchImpl: async () => jsonResponse(422, { message: msg }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 422);
    assert.equal(result.degradable, true);
    assert.equal(result.stopBatch, false);
    assert.equal(result.reason, 'size-limit');
  }

  for (const msg of [
    'Invalid payload: commit_oid required',
    'commit_oid length must be 40',
    'commit_oid is not part of this pull request',
  ]) {
    const result = await publishPrArtifact({
      ...base,
      fetchImpl: async () => jsonResponse(422, { message: msg }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 422);
    assert.equal(result.degradable, false);
    assert.equal(result.reason, 'validation-failed');
  }

  const netErr = await publishPrArtifact({
    ...base,
    fetchImpl: async () => {
      throw new TypeError(`fetch failed for ${encodeURIComponent(TEST_TOKEN)} / ${TEST_TOKEN}`);
    },
  });
  assert.equal(netErr.ok, false);
  assert.equal(netErr.degradable, true);
  assert.equal(netErr.stopBatch, false);
  assert.equal(netErr.reason, 'network-error');
  assert.ok(!JSON.stringify(netErr).includes(TEST_TOKEN));
  assert.ok(!JSON.stringify(netErr).includes(encodeURIComponent(TEST_TOKEN)));

  const timeoutErr = await publishPrArtifact({
    ...base,
    fetchImpl: async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    },
  });
  assert.equal(timeoutErr.ok, false);
  assert.equal(timeoutErr.degradable, true);
  assert.equal(timeoutErr.stopBatch, false);
  assert.equal(timeoutErr.reason, 'timeout');
});

test('publishPrArtifact classifies non-degradable local validation, type-conflict 422, and 401 failures', async () => {
  const base = {
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 9,
    name: 'archify-delta',
    html: '<p>delta</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    fetchImpl: async () => {
      throw new Error('fetch should not be called on local validation failure');
    },
  };

  const invalidCases = [
    [{ name: '12345' }, 'invalid-name'],
    [{ name: 'api_' }, 'invalid-name'],
    [{ name: 'bad..name' }, 'invalid-name'],
    [{ name: 'a'.repeat(232) }, 'invalid-name'],
    [{ owner: '../bad' }, 'invalid-owner'],
    [{ repo: '' }, 'invalid-repo'],
    [{ pullNumber: 0 }, 'invalid-pull-number'],
    [{ html: '' }, 'invalid-html'],
    [{ commitOid: 'not-a-sha' }, 'invalid-commit-oid'],
    [{ token: '' }, 'missing-token'],
    [{ apiBaseUrl: 'http://evil.example' }, 'invalid-api-base-url'],
    [{ webBaseUrl: 'http://evil.example' }, 'invalid-web-base-url'],
    [{ timeoutMs: 0 }, 'invalid-timeout'],
  ];

  for (const [override, expectedReason] of invalidCases) {
    const result = await publishPrArtifact({ ...base, ...override });
    assert.equal(result.ok, false);
    assert.equal(result.status, null);
    assert.equal(result.degradable, false);
    assert.equal(result.stopBatch, false);
    assert.equal(result.reason, expectedReason);
    assert.ok(!JSON.stringify(result).includes(TEST_TOKEN));
  }

  const typeConflict = await publishPrArtifact({
    ...base,
    fetchImpl: async () =>
      jsonResponse(422, {
        message: 'Validation Failed',
        errors: [{ field: 'type', code: 'immutable', message: 'artifact already exists with a different type' }],
      }),
  });
  assert.equal(typeConflict.ok, false);
  assert.equal(typeConflict.status, 422);
  assert.equal(typeConflict.degradable, false);
  assert.equal(typeConflict.stopBatch, false);
  assert.equal(typeConflict.reason, 'type-conflict');
  assert.ok(typeConflict.diagnostic.includes('[type:immutable]'));

  const unauth = await publishPrArtifact({
    ...base,
    fetchImpl: async () => jsonResponse(401, { message: `Bad credentials ${TEST_TOKEN}` }),
  });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status, 401);
  assert.equal(unauth.degradable, false);
  assert.equal(unauth.stopBatch, false);
  assert.equal(unauth.reason, 'unauthorized');
  assert.ok(!JSON.stringify(unauth).includes(TEST_TOKEN));
});

test('publishPrArtifact works end-to-end against a loopback HTTP server', async (t) => {
  let received = null;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      };
      const addr = server.address();
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 777,
          number: 1,
          html_url: `http://127.0.0.1:${addr.port}/tt-a1i/archify/pull/12/artifacts/1`,
        }),
      );
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());

  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const result = await publishPrArtifact({
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 12,
    name: 'archify-delta',
    html: '<!doctype html><title>demo</title>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
    apiBaseUrl: origin,
    webBaseUrl: origin,
  });

  assert.deepEqual(result, {
    ok: true,
    status: 201,
    name: 'archify-delta',
    id: 777,
    number: 1,
    htmlUrl: `${origin}/tt-a1i/archify/pull/12/artifacts/1`,
  });
  assert.equal(received.method, 'PUT');
  assert.equal(received.url, '/repos/tt-a1i/archify/pulls/12/artifacts/archify-delta');
  assert.equal(received.headers.authorization, `Bearer ${TEST_TOKEN}`);
  assert.equal(received.headers['x-github-api-version'], '2022-11-28');
  assert.equal(received.headers['user-agent'], 'archify');
  assert.deepEqual(received.body, {
    type: 'embedded_html',
    body: '<!doctype html><title>demo</title>',
    commit_oid: VALID_SHA,
  });
});

test('publishPrArtifact rejects invalid explicit number even when html_url looks valid', async () => {
  const base = {
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 7,
    name: 'archify-delta',
    html: '<p>ok</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
  };
  for (const badNumber of [0, -1, '7', null, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const result = await publishPrArtifact({
      ...base,
      fetchImpl: async () =>
        jsonResponse(200, {
          id: 42,
          number: badNumber,
          html_url: 'https://github.com/tt-a1i/archify/pull/7/artifacts/7',
        }),
    });
    assert.equal(result.ok, false, `expected number=${JSON.stringify(badNumber)} to be rejected`);
    assert.equal(result.degradable, true);
    assert.equal(result.stopBatch, false);
    assert.equal(result.reason, 'invalid-html-url');
  }
});

test('publishPrArtifact allowlists transport and unexpected error diagnostics', async () => {
  const base = {
    owner: 'tt-a1i',
    repo: 'archify',
    pullNumber: 7,
    name: 'archify-delta',
    html: '<p>ok</p>',
    commitOid: VALID_SHA,
    token: TEST_TOKEN,
  };

  // Synthetic error message with sensitive text + allowlisted cause code.
  const net = await publishPrArtifact({
    ...base,
    fetchImpl: async () => {
      const err = new TypeError(`connect failed: bearer=${TEST_TOKEN} secret-fragment`);
      err.cause = { code: 'ECONNREFUSED' };
      throw err;
    },
  });
  assert.equal(net.ok, false);
  assert.equal(net.reason, 'network-error');
  assert.equal(net.diagnostic, 'GitHub PR Artifacts: Network error (ECONNREFUSED)');
  assert.ok(!net.diagnostic.includes('secret-fragment'));
  assert.ok(!net.diagnostic.includes(TEST_TOKEN));

  // Non-allowlisted error code and arbitrary timeout message are stripped.
  const timeout = await publishPrArtifact({
    ...base,
    fetchImpl: async () => {
      const err = new Error(`timed out echoing secret-fragment ${TEST_TOKEN}`);
      err.name = 'TimeoutError';
      err.code = `LEAK_${TEST_TOKEN}`;
      throw err;
    },
  });
  assert.equal(timeout.ok, false);
  assert.equal(timeout.reason, 'timeout');
  assert.equal(timeout.diagnostic, 'GitHub PR Artifacts: Request timeout');

  // Unexpected error (hostile getter) emits allowlisted summary only.
  const unexpected = await publishPrArtifact({
    ...base,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return Object.defineProperty({}, 'html_url', {
          get() {
            const err = new Error(`getter leaked ${TEST_TOKEN} arbitrary-detail`);
            err.code = 'NOT_ALLOWED';
            throw err;
          },
        });
      },
    }),
  });
  assert.equal(unexpected.ok, false);
  assert.equal(unexpected.reason, 'unexpected-error');
  assert.equal(unexpected.diagnostic, 'GitHub PR Artifacts: Unexpected error');
});
