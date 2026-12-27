import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MAX_ATTACHMENTS, attachPrPack, extractAssetUrls, markdownDestination, parseGhVersion, parsePullRequest, portableAttachmentPath, supportsAttach } from '../archify/pr/attach.mjs';
import { PACK_END, PACK_START, locatePackBlock, sha256 } from '../archify/pr/markdown.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const PICTURE_LINE = /^<a href="(https:\/\/github\.com\/user-attachments\/assets\/[^"]+)"><picture><source media="\(prefers-color-scheme: dark\)" srcset="(https:\/\/github\.com\/user-attachments\/assets\/[^"]+)"><img alt="[^"]+" src="\1"><\/picture><\/a>$/;

function svg(label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>${label}</text></svg>`;
}

// Writes a build receipt the way `archify pr build` lays it out.
function receiptFixture({ views = ['topology', 'flow'], bytes, revisions, platform, repository, prefix = 'archify-pr-attach-' } = {}) {
  const dir = createScratchDirectory(path.join(os.tmpdir(), prefix));
  const viewsDir = path.join(dir, 'views');
  fs.mkdirSync(viewsDir);
  const assets = [];
  const lines = [PACK_START, '## Ledger rollout', ''];
  for (const view of views) {
    for (const theme of platform === 'gitlab' ? ['light'] : ['light', 'dark']) {
      const file = path.join(viewsDir, `${view}-${theme}.svg`);
      fs.writeFileSync(file, bytes ? Buffer.alloc(bytes, 0x20) : svg(`${view}-${theme}`));
      const content = fs.readFileSync(file);
      assets.push({ id: `${view}-${theme}`, view, theme, path: file, bytes: content.length, sha256: sha256(content), placeholder: `{{archify:asset:${view}-${theme}}}` });
    }
    const image = platform === 'gitlab'
      ? `![${view}]({{archify:asset:${view}-light}})`
      : `<a href="{{archify:asset:${view}-light}}"><picture><source media="(prefers-color-scheme: dark)" srcset="{{archify:asset:${view}-dark}}"><img alt="${view}" src="{{archify:asset:${view}-light}}"></picture></a>`;
    lines.push(`### ${view}`, '', image, '');
  }
  lines.push(PACK_END);
  const markdown = lines.join('\n');
  const markdownPath = path.join(dir, 'pr-pack.md');
  fs.writeFileSync(markdownPath, `${markdown}\n`);
  const receipt = { schemaVersion: 1, ok: true, command: 'pr build', kind: 'pr-pack-receipt', platform, repository, revisions, markdown: { path: markdownPath, sha256: sha256(markdown) }, assets };
  const receiptPath = path.join(dir, 'pr-pack.receipt.json');
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  return { dir, receiptPath, markdown, assets };
}

// Scripted gh: models the one behaviour that matters, `--attach` rewriting
// Markdown image references to user-attachments URLs and nothing else.
function fakeGh({ body = '', comments = [], headRefOid = 'a'.repeat(40), prUrl = 'https://github.com/acme/checkout/pull/42', version = '2.99.0', auth = true, rewrite = (token) => `https://github.com/user-attachments/assets/${token.replace(/[^a-z0-9]/gi, '')}`, fail = {} } = {}) {
  const state = { body, comments: comments.map((comment) => ({ ...comment })), calls: [], nextComment: 900 };
  const rewriteMarkdown = (text) => text.replace(/!\[([^\]]+)\]\((<[^>]*>|[^)]+)\)/g, (match, token, raw) => {
    const file = raw.startsWith('<') ? raw.slice(1, -1) : raw;
    if (!fs.existsSync(file)) return match;
    const url = rewrite(token, file);
    return url ? `![${token}](${url})` : match;
  });
  const gh = ({ args, input }) => {
    state.calls.push({ args: [...args], input });
    const key = args.slice(0, 2).join(' ');
    if (fail[key]) return { status: 1, stdout: '', stderr: `scripted failure for ${key}` };
    if (args[0] === '--version') return { status: 0, stdout: `gh version ${version} (2026-01-01)\n`, stderr: '' };
    if (key === 'auth status') return auth ? { status: 0, stdout: 'Logged in\n', stderr: '' } : { status: 1, stdout: '', stderr: 'You are not logged into any GitHub hosts.' };
    if (key === 'pr view') {
      const fields = args[args.indexOf('--json') + 1].split(',');
      const full = { number: 42, headRefOid, url: prUrl, body: state.body, comments: state.comments.map(({ id, url, body: commentBody }) => ({ id: `IC_${id}`, url, body: commentBody })) };
      return { status: 0, stdout: JSON.stringify(Object.fromEntries(fields.map((field) => [field, full[field]]))), stderr: '' };
    }
    if (key === 'pr edit') {
      const attached = args.includes('--attach');
      state.body = attached ? rewriteMarkdown(input) : input;
      return { status: 0, stdout: 'https://github.com/acme/checkout/pull/42\n', stderr: '' };
    }
    if (key === 'pr comment') {
      const id = state.nextComment += 1;
      const url = `https://github.com/acme/checkout/pull/42#issuecomment-${id}`;
      state.comments.push({ id, url, body: args.includes('--attach') ? rewriteMarkdown(input) : input });
      return { status: 0, stdout: `${url}\n`, stderr: '' };
    }
    if (args[0] === 'api') {
      const method = args[args.indexOf('-X') + 1];
      const route = args[args.indexOf('-X') + 2];
      const id = Number(/comments\/(\d+)$/.exec(route)?.[1]);
      const comment = state.comments.find((entry) => entry.id === id);
      if (!comment) return { status: 1, stdout: '', stderr: 'HTTP 404' };
      if (method === 'GET') return { status: 0, stdout: JSON.stringify({ id, body: comment.body }), stderr: '' };
      if (method === 'PATCH') {
        comment.body = JSON.parse(input).body;
        return { status: 0, stdout: JSON.stringify({ id }), stderr: '' };
      }
      if (method === 'DELETE') {
        state.comments = state.comments.filter((entry) => entry.id !== id);
        return { status: 0, stdout: '', stderr: '' };
      }
    }
    return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` };
  };
  return { gh, state };
}

const HAND_WRITTEN = '## Why\n\nHand-written motivation.\n\n- [ ] migrate\n- [x] tests\n';

test('GitHub numbers and URLs still accept single-theme GitLab build receipts', async () => {
  const { receiptPath } = receiptFixture({ platform: 'gitlab', views: ['topology'] });
  for (const pullRequest of ['42', 'https://github.com/acme/checkout/pull/42']) {
    const { gh, state } = fakeGh({ body: HAND_WRITTEN });
    const glab = () => assert.fail('a GitHub target must use gh');
    const result = await attachPrPack({ pullRequest, repo: 'acme/checkout', receipt: receiptPath, gh, glab });
    assert.equal(result.target, 'body');
    assert.match(state.body, /!\[topology\]\(https:\/\/github\.com\/user-attachments\/assets\//);
  }
});

test('attachment paths become CommonMark-safe destinations without losing their Windows spelling', () => {
  assert.equal(markdownDestination('out/flow-dark.svg'), 'out/flow-dark.svg');
  assert.equal(markdownDestination('C:\\repo\\out\\flow-dark.svg'), 'C:/repo/out/flow-dark.svg');
  assert.equal(markdownDestination('out/my pack/flow (dark).svg'), '<out/my pack/flow (dark).svg>');
  assert.equal(markdownDestination('C:\\repo\\my pack\\flow.svg'), '<C:/repo/my pack/flow.svg>');
  assert.equal(portableAttachmentPath('\\\\server\\share\\flow.svg'), '//server/share/flow.svg');
});

test('attach keeps a spaced attachment path as one reference from upload through mapping', async () => {
  const { receiptPath, assets } = receiptFixture({ prefix: 'archify pr attach space-' });
  assert.ok(assets.every((asset) => asset.path.includes(' ')), 'fixture paths contain a space');
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const result = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  assert.equal(result.ok, true);
  const upload = state.calls.find((call) => call.args.includes('--attach'));
  const staged = upload.args.filter((arg, index) => upload.args[index - 1] === '--attach');
  assert.equal(path.basename(staged[0]), 'topology-light.svg');
  assert.ok(upload.input.includes(`](${markdownDestination(staged[0])})`), 'the token uses the same path as --attach');
  assert.ok(staged.every((file) => !file.startsWith('<') && !fs.existsSync(file)), 'the paths are bare and removed after upload');
  for (const asset of assets) assert.match(result.assets[asset.path], /^https:\/\/github\.com\/user-attachments\/assets\//);
});

test('GitHub body and comment uploads use the verified bytes if the original SVG changes after preflight', async () => {
  const { receiptPath, assets } = receiptFixture({ views: ['topology'] });
  const original = assets[0].path;
  const expected = fs.readFileSync(original, 'utf8');
  const replacement = expected.replace('topology', 'modified');
  const { gh: fake, state } = fakeGh();
  let uploadedPath, uploadedBytes;
  const gh = (request) => {
    if (request.args[0] === 'auth') fs.writeFileSync(original, replacement);
    if (request.args.includes('--attach')) {
      uploadedPath = request.args[request.args.indexOf('--attach') + 1];
      uploadedBytes = fs.readFileSync(uploadedPath, 'utf8');
      if (process.platform !== 'win32') {
        assert.equal(fs.statSync(uploadedPath).mode & 0o777, 0o600);
        assert.equal(fs.statSync(path.dirname(uploadedPath)).mode & 0o777, 0o700);
      }
    }
    return fake(request);
  };
  for (const target of ['body', 'comment']) {
    fs.writeFileSync(original, expected);
    uploadedPath = uploadedBytes = undefined;
    const result = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target, gh });
    assert.equal(uploadedBytes, expected);
    assert.notEqual(uploadedPath, original);
    assert.equal(fs.existsSync(uploadedPath), false);
    assert.equal(fs.readFileSync(original, 'utf8'), replacement);
    assert.equal(result.attachments[0].path, original);
    assert.match(result.assets[original], /user-attachments/);
  }
  assert.ok(state.body.includes('## Ledger rollout'));
});

test('attach --dry-run runs the preflight only and previews the final layout without writing', async () => {
  const { receiptPath, assets } = receiptFixture();
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const result = await attachPrPack({ pullRequest: 'https://github.com/acme/checkout/pull/42', receipt: receiptPath, dryRun: true, gh });
  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(result.repo, 'acme/checkout');
  assert.deepEqual(result.pullRequest, { number: 42, url: 'https://github.com/acme/checkout/pull/42' });
  assert.equal(result.attachments.length, 4);
  assert.match(result.attachments[0].token, /^archify-asset-0:[a-f0-9]{16}$/);
  assert.deepEqual(result.steps.map((step) => step.action), ['preflight', 'read-target', 'skipped', 'skipped']);
  assert.deepEqual(Object.values(result.assets), [null, null, null, null]);
  assert.match(result.markdown.preview, /<user-attachments:topology-dark>/);
  assert.equal(state.body, HAND_WRITTEN);
  assert.deepEqual(state.calls.map((call) => call.args.slice(0, 2).join(' ')), ['--version', 'auth status', 'pr view']);
  assert.ok(assets.every((asset) => fs.existsSync(asset.path)));
});

test('attach rejects a foreign repository before any writes, including a repository inferred by gh', async () => {
  const { receiptPath } = receiptFixture({ repository: 'https://github.com/Acme/Checkout.git' });
  const { gh, state } = fakeGh();
  const attach = (repository) => attachPrPack({ pullRequest: `https://github.com/${repository}/pull/42`, receipt: receiptPath, dryRun: true, gh });
  assert.equal((await attach('acme/checkout')).ok, true);
  state.calls.length = 0;
  await assert.rejects(attach('other/checkout'), { code: 'pr-attach/repo-mismatch' });
  assert.deepEqual(state.calls, []);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  fs.writeFileSync(receiptPath, JSON.stringify({ ...receipt, repository: 'other/checkout' }));
  await assert.rejects(attachPrPack({ pullRequest: '42', receipt: receiptPath, gh }), { code: 'pr-attach/repo-mismatch' });
  assert.deepEqual(state.calls.map(call => call.args.slice(0, 2).join(' ')), ['--version', 'auth status', 'pr view']);
});

test('attach rejects enterprise URLs, repository redirects, and malformed PR URLs returned by gh', async () => {
  const { receiptPath } = receiptFixture({ views: ['topology'], repository: 'acme/checkout' });
  const candidates = [
    ['42', 'acme/checkout', 'https://github.enterprise.example/acme/checkout/pull/42'],
    ['https://github.com/acme/checkout/pull/42', undefined, 'https://github.com/acme/other/pull/42'],
    ['42', 'acme/checkout', 'https://github.com/acme/checkout/pull/42invalid'],
  ];
  for (const [pullRequest, repo, prUrl] of candidates) {
    const { gh, state } = fakeGh({ body: HAND_WRITTEN, prUrl });
    await assert.rejects(attachPrPack({ pullRequest, repo, receipt: receiptPath, gh }), {
      code: 'pr-attach/repo-mismatch', stage: 'preflight',
    });
    assert.deepEqual(state.calls.map(({ args }) => args.slice(0, 2).join(' ')), ['--version', 'auth status', 'pr view']);
    assert.equal(state.body, HAND_WRITTEN);
  }
});

test('attach preflight rejects invalid attachment lists and byte drift without invoking the forge', async () => {
  const { receiptPath, assets } = receiptFixture({ views: ['topology'] });
  const { gh, state } = fakeGh();
  const attach = () => attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, dryRun: true, gh });
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const [light, dark] = assets;
  for (const changed of [[light], [light, dark, light], [light, { ...dark, id: 'invalid id' }], [light, dark, { ...light, id: 'unreferenced' }]]) {
    fs.writeFileSync(receiptPath, JSON.stringify({ ...receipt, assets: changed }));
    await assert.rejects(attach(), { code: 'pr-attach/attachment-list-mismatch' });
  }
  fs.writeFileSync(receiptPath, JSON.stringify(receipt));
  const content = fs.readFileSync(light.path);
  content[content.indexOf('topology')] ^= 1;
  fs.writeFileSync(light.path, content);
  await assert.rejects(attach(), { code: 'pr-attach/attachment-drifted' });
  fs.unlinkSync(light.path);
  fs.mkdirSync(light.path);
  await assert.rejects(attach(), { code: 'pr-attach/attachment-missing' });
  assert.deepEqual(state.calls, []);
});

test('a staging failure removes files already staged and leaves the PR untouched', async () => {
  const { receiptPath } = receiptFixture({ views: ['topology'] });
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const writeFile = fs.writeFileSync;
  let stagingDirectory;
  fs.writeFileSync = (file, ...args) => {
    if (String(file).includes('archify-pr-upload-')) {
      stagingDirectory = path.dirname(path.dirname(file));
      if (path.basename(file) === 'topology-dark.svg') throw new Error('injected staging failure');
    }
    return writeFile(file, ...args);
  };
  try {
    await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), {
      code: 'pr-attach/staging-failed', stage: 'upload',
    });
  } finally {
    fs.writeFileSync = writeFile;
  }
  assert.ok(stagingDirectory);
  assert.equal(fs.existsSync(stagingDirectory), false);
  assert.equal(state.body, HAND_WRITTEN);
  assert.deepEqual(state.calls.map(call => call.args.slice(0, 2).join(' ')), ['--version', 'auth status', 'pr view']);
});

test('a replaced staging directory survives cleanup and the original upload error is preserved', async () => {
  const { dir, receiptPath } = receiptFixture({ views: ['topology'] });
  const { gh: fake, state } = fakeGh({ body: HAND_WRITTEN });
  const moved = path.join(dir, 'original-staging');
  let staging;
  const gh = (request) => {
    const index = request.args.indexOf('--attach');
    if (index === -1) return fake(request);
    staging = path.dirname(path.dirname(request.args[index + 1]));
    fs.renameSync(staging, moved);
    fs.mkdirSync(staging);
    fs.writeFileSync(path.join(staging, 'replacement.txt'), 'unrelated data');
    return { status: 1, stdout: '', stderr: 'injected upload failure' };
  };
  try {
    await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), error => {
      assert.equal(error.code, 'pr-attach/upload-failed');
      assert.equal(error.stage, 'upload');
      assert.match(error.message, /injected upload failure/);
      assert.equal(error.diagnostics[0].evidence.retainedStagingDirectory, staging);
      assert.match(error.diagnostics[0].evidence.stagingCleanupError, /identity changed/);
      return true;
    });
    assert.equal(fs.readFileSync(path.join(staging, 'replacement.txt'), 'utf8'), 'unrelated data');
    assert.ok(fs.existsSync(path.join(moved, '0', 'topology-light.svg')));
    assert.equal(state.body, HAND_WRITTEN);
  } finally {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
  }
});

test('cleanup failure after a comment upload deletes the temporary comment and reports the retained staging path', async () => {
  const { receiptPath } = receiptFixture({ views: ['topology'] });
  const { gh: fake, state } = fakeGh();
  const gh = (request) => {
    const index = request.args.indexOf('--attach');
    if (index !== -1) staging = path.dirname(path.dirname(request.args[index + 1]));
    return fake(request);
  };
  const remove = fs.rmSync;
  let staging;
  fs.rmSync = (file, options) => {
    if (file === staging) throw Object.assign(new Error('injected busy staging directory'), { code: 'EBUSY' });
    return remove(file, options);
  };
  try {
    await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', target: 'comment', receipt: receiptPath, gh }), error => {
      assert.equal(error.code, 'pr-attach/staging-cleanup-failed');
      assert.equal(error.stage, 'cleanup');
      assert.equal(error.diagnostics[0].evidence.retainedStagingDirectory, staging);
      assert.equal(error.diagnostics[0].evidence.rollback.deletedComment, 901);
      return true;
    });
    assert.ok(fs.existsSync(staging));
    assert.deepEqual(state.comments, []);
    const apiCalls = state.calls.filter(({ args }) => args[0] === 'api');
    assert.deepEqual(apiCalls.map(({ args }) => args.slice(2)), [
      ['GET', 'repos/acme/checkout/issues/comments/901', '--hostname', 'github.com'],
      ['DELETE', 'repos/acme/checkout/issues/comments/901', '--hostname', 'github.com'],
    ]);
  } finally {
    fs.rmSync = remove;
    if (staging) remove(staging, { recursive: true, force: true });
  }
});

test('cleanup failure after a body upload still restores the original body', async () => {
  const { receiptPath } = receiptFixture({ views: ['topology'] });
  const { gh: fake, state } = fakeGh({ body: HAND_WRITTEN });
  let staging;
  const gh = (request) => {
    const index = request.args.indexOf('--attach');
    if (index !== -1) staging = path.dirname(path.dirname(request.args[index + 1]));
    return fake(request);
  };
  const remove = fs.rmSync;
  fs.rmSync = (file, options) => {
    if (file === staging) throw Object.assign(new Error('injected busy staging directory'), { code: 'EBUSY' });
    return remove(file, options);
  };
  try {
    await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', target: 'body', receipt: receiptPath, gh }), error => {
      assert.equal(error.code, 'pr-attach/staging-cleanup-failed');
      assert.equal(error.stage, 'cleanup');
      assert.equal(error.rollback.restored, true);
      return true;
    });
    assert.equal(state.body, HAND_WRITTEN);
  } finally {
    fs.rmSync = remove;
    if (staging) remove(staging, { recursive: true, force: true });
  }
});

test('attach --target body uploads through Markdown tokens, maps every asset and writes one-line pictures inside the anchors', async () => {
  const { receiptPath, assets } = receiptFixture();
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const result = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  assert.equal(result.ok, true);
  assert.equal(result.comment, null);
  assert.deepEqual(result.steps.map((step) => step.action), ['preflight', 'read-target', 'upload', 'write']);
  assert.equal(Object.keys(result.assets).length, 4);
  for (const asset of assets) assert.match(result.assets[asset.path], /^https:\/\/github\.com\/user-attachments\/assets\//);
  const upload = state.calls.find((call) => call.args.includes('--attach'));
  assert.equal(upload.args[upload.args.indexOf('--repo') + 1], 'github.com/acme/checkout');
  assert.equal(upload.args.filter((arg) => arg === '--attach').length, 4);
  assert.match(upload.input, /!\[archify-asset-0:[a-f0-9]{16}\]\(.*topology-light\.svg\)/);
  assert.ok(upload.input.startsWith(HAND_WRITTEN.trimEnd()), 'staged body keeps the hand-written text');
  assert.ok(state.body.startsWith(HAND_WRITTEN.trimEnd()));
  assert.doesNotMatch(state.body, /archify-asset-|\{\{archify:asset/);
  const block = locatePackBlock(state.body);
  const pictures = state.body.slice(block.start, block.end).split('\n').filter((line) => line.startsWith('<a href='));
  assert.equal(pictures.length, 2);
  for (const line of pictures) assert.match(line, PICTURE_LINE);
  assert.equal(result.markdown.sha256, sha256(state.body.slice(block.start, block.end)));
  assert.equal(result.markdown.bodySha256, sha256(state.body));

  // Re-running replaces only the anchored block; the hand-written body survives byte for byte.
  const rerun = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  assert.equal(rerun.ok, true);
  assert.equal(state.body.split(PACK_START).length, 2);
  assert.equal(state.body.split(PACK_END).length, 2);
  assert.ok(state.body.startsWith(HAND_WRITTEN.trimEnd()));
  assert.equal(state.body.slice(locatePackBlock(state.body).end), '\n');
});

test('attach restores the original body when the upload rewrites only part of the tokens', async () => {
  const { receiptPath } = receiptFixture();
  const original = `${HAND_WRITTEN}\n${PACK_START}\nprevious pack\n${PACK_END}\n\nReviewer notes below.\n`;
  const { gh, state } = fakeGh({ body: original, rewrite: (token) => (token.startsWith('archify-asset-3:') ? null : `https://github.com/user-attachments/assets/${token.replace(/[^a-z0-9]/gi, '')}`) });
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), (error) => {
    assert.equal(error.code, 'pr-attach/asset-mapping-incomplete');
    assert.equal(error.stage, 'map');
    assert.deepEqual(error.diagnostics[0].evidence.missing, ['flow-dark']);
    assert.deepEqual(error.rollback, { restored: true, status: 0, stderr: '' });
    return true;
  });
  assert.equal(state.body, original);
  const edits = state.calls.filter((call) => call.args.slice(0, 2).join(' ') === 'pr edit');
  assert.equal(edits.length, 2);
  assert.equal(edits[1].input, original);
  assert.equal(edits[1].args.includes('--attach'), false);
});

test('attach restores the body when the final write fails, and never edits when the upload itself fails', async () => {
  const { receiptPath } = receiptFixture();
  let edits = 0;
  const base = fakeGh({ body: HAND_WRITTEN });
  const gh = (call) => {
    if (call.args.slice(0, 2).join(' ') === 'pr edit' && !call.args.includes('--attach')) {
      edits += 1;
      if (edits === 1) return { status: 1, stdout: '', stderr: 'HTTP 502' };
    }
    return base.gh(call);
  };
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), (error) => {
    assert.equal(error.code, 'pr-attach/write-failed');
    assert.equal(error.rollback.restored, true);
    return true;
  });
  assert.equal(base.state.body, HAND_WRITTEN);

  const failing = fakeGh({ body: HAND_WRITTEN, fail: { 'pr edit': true } });
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh: failing.gh }), (error) => {
    assert.equal(error.code, 'pr-attach/upload-failed');
    assert.equal(error.stage, 'upload');
    return true;
  });
  assert.equal(failing.state.body, HAND_WRITTEN);
});

test('attach --target comment creates a sticky comment, then updates it in place on re-runs', async () => {
  const { receiptPath } = receiptFixture();
  const { gh, state } = fakeGh({ body: HAND_WRITTEN, comments: [{ id: 7, url: 'https://github.com/acme/checkout/pull/42#issuecomment-7', body: 'LGTM from a human' }] });
  const first = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target: 'comment', gh });
  assert.equal(first.ok, true);
  assert.equal(first.comment.id, 901);
  assert.equal(state.comments.length, 2);
  assert.equal(state.comments[0].body, 'LGTM from a human');
  assert.equal(state.body, HAND_WRITTEN);
  const sticky = state.comments[1];
  assert.ok(sticky.body.startsWith(PACK_START));
  assert.ok(sticky.body.endsWith(PACK_END));
  for (const line of sticky.body.split('\n').filter((entry) => entry.startsWith('<a href='))) assert.match(line, PICTURE_LINE);

  state.calls.length = 0;
  const second = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target: 'comment', gh });
  assert.equal(second.comment.id, 901, 'the existing sticky comment is reused');
  assert.equal(state.comments.length, 2, 'the existing comment is updated without a temporary comment');
  assert.equal(state.calls.some((call) => call.args.includes('--attach')), false);
  assert.equal(state.comments[1].id, 901);
  assert.doesNotMatch(state.comments[1].body, /archify-asset-/);
  assert.deepEqual(second.steps.map((step) => step.action), ['preflight', 'read-target', 'skipped', 'write']);
});

test('attach --target comment deletes its temporary comment when mapping fails', async () => {
  const { receiptPath } = receiptFixture();
  const { gh, state } = fakeGh({ rewrite: () => null });
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target: 'comment', gh }), (error) => {
    assert.equal(error.code, 'pr-attach/asset-mapping-incomplete');
    assert.equal(error.rollback.deletedComment, 901);
    return true;
  });
  assert.equal(state.comments.length, 0);
});

test('attach --target comment deletes its temporary comment if final PATCH commits before failing, while preserving concurrent human edits', async () => {
  const { receiptPath } = receiptFixture({ views: ['topology'] });
  const base = fakeGh();
  const gh = (call) => {
    if (call.args[0] === 'api' && call.args.includes('PATCH')) {
      // Simulate GitHub saving the final pack body before the connection drops.
      base.gh(call);
      return { status: 1, stdout: '', stderr: 'connection reset after PATCH' };
    }
    return base.gh(call);
  };
  await assert.rejects(
    attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target: 'comment', gh }),
    (error) => error.code === 'pr-attach/gh-failed' && error.stage === 'write' && error.rollback.deletedComment === 901,
  );
  assert.equal(base.state.comments.length, 0);

  // If a human edited the temporary comment concurrently when PATCH fails, rollback preserves it.
  const humanEdited = fakeGh();
  const humanBody = 'Human reviewer reply added concurrently.';
  const ghRace = (call) => {
    if (call.args[0] === 'api' && call.args.includes('PATCH')) {
      humanEdited.state.comments[0].body = humanBody;
      return { status: 1, stdout: '', stderr: 'HTTP 502' };
    }
    return humanEdited.gh(call);
  };
  await assert.rejects(
    attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, target: 'comment', gh: ghRace }),
    (error) => error.code === 'pr-attach/gh-failed' && error.stage === 'write' && error.rollback.deletedComment === null && error.rollback.reason === 'concurrent-edit',
  );
  assert.equal(humanEdited.state.comments.length, 1);
  assert.equal(humanEdited.state.comments[0].body, humanBody);
});

test('attach preflight blocks oversized and excessive attachments, old gh, missing auth and bad references', async () => {
  const oversized = receiptFixture({ views: ['big'], bytes: 5 * 1024 * 1024 });
  const { gh, state } = fakeGh();
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: oversized.receiptPath, gh }), (error) => {
    assert.equal(error.code, 'pr-attach/attachment-too-large');
    assert.equal(error.stage, 'preflight');
    return true;
  });
  assert.equal(state.calls.length, 0, 'limits are checked before gh runs');

  const many = receiptFixture({ views: Array.from({ length: MAX_ATTACHMENTS / 2 + 1 }, (_, index) => `v${index}`) });
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: many.receiptPath, gh }), (error) => {
    assert.equal(error.code, 'pr-attach/too-many-attachments');
    assert.equal(error.diagnostics[0].evidence.attachments, MAX_ATTACHMENTS + 2);
    return true;
  });

  const ok = receiptFixture();
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: ok.receiptPath, gh: fakeGh({ version: '2.80.0' }).gh }), (error) => error.code === 'pr-attach/gh-version');
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: ok.receiptPath, gh: fakeGh({ auth: false }).gh }), (error) => error.code === 'pr-attach/gh-auth');
  await assert.rejects(attachPrPack({ pullRequest: 'feature-branch', receipt: ok.receiptPath, gh }), (error) => error.code === 'pr-attach/invalid-pull-request');
  await assert.rejects(attachPrPack({ pullRequest: 'https://github.com/acme/checkout/pull/42', repo: 'other/repo', receipt: ok.receiptPath, gh }), (error) => error.code === 'pr-attach/repo-mismatch');
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: ok.receiptPath, target: 'review', gh }), (error) => error.code === 'cli/unsupported-option');

  fs.appendFileSync(path.join(ok.dir, 'pr-pack.md'), 'hand edit\n');
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: ok.receiptPath, gh }), (error) => error.code === 'pr-attach/markdown-drifted');
});

test('attach helpers parse gh versions, PR references and user-attachments tokens strictly', () => {
  assert.deepEqual(parseGhVersion('gh version 2.99.0 (2026-01-01)\nhttps://github.com/cli/cli/releases/tag/v2.99.0'), [2, 99, 0]);
  assert.equal(parseGhVersion('nope'), null);
  assert.equal(supportsAttach([2, 99, 0]), true);
  assert.equal(supportsAttach([3, 0, 0]), true);
  assert.equal(supportsAttach([2, 98, 9]), false);
  assert.equal(supportsAttach(null), false);
  assert.deepEqual(parsePullRequest('https://github.com/acme/checkout/pull/42/files'), { number: 42, repo: 'acme/checkout' });
  assert.deepEqual(parsePullRequest('42', 'acme/checkout'), { number: 42, repo: 'acme/checkout' });
  const attachments = [{ id: 'a-light', token: 'archify-asset-0:0123456789abcdef' }, { id: 'a-dark', token: 'archify-asset-1:0123456789abcdef' }];
  const body = '![archify-asset-0:0123456789abcdef](https://github.com/user-attachments/assets/aaa-111)\n![archify-asset-1:0123456789abcdef](views/a-dark.svg)\n![archify-asset-1:0123456789abcdef](https://evil.example/assets/x)';
  assert.deepEqual(extractAssetUrls(body, attachments), { urls: { 'a-light': 'https://github.com/user-attachments/assets/aaa-111' }, missing: ['a-dark'] });
});

test('attach refuses a build for another PR head before writing unless allowStale is explicit', async () => {
  const { receiptPath } = receiptFixture({ revisions: { baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) } });
  const { gh, state } = fakeGh();
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), (error) => {
    assert.equal(error.code, 'pr-attach/head-sha-outdated');
    assert.equal(error.diagnostics[0].evidence.headRefOid, 'a'.repeat(40));
    return true;
  });
  assert.equal(state.calls.some((call) => call.args.includes('--attach')), false);
  const result = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, allowStale: true, gh });
  assert.equal(result.ok, true);
  assert.match(state.body, /"headSha":"c{40}"/);
});

test('attach fills PR URLs and caches unchanged SVG bytes across metadata-only and partial updates', async () => {
  const { receiptPath, assets, dir } = receiptFixture({ revisions: { headSha: 'a'.repeat(40) } });
  const markdownPath = path.join(dir, 'pr-pack.md');
  const draft = fs.readFileSync(markdownPath, 'utf8').trimEnd().replace('## Ledger rollout', '## Ledger rollout\n[Code]({{archify:pr-url}}/files#diff-abcR10)');
  fs.writeFileSync(markdownPath, `${draft}\n`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath));
  receipt.markdown.sha256 = sha256(draft);
  fs.writeFileSync(receiptPath, JSON.stringify(receipt));
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const first = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  assert.match(state.body, /\[Code\]\(https:\/\/github.com\/acme\/checkout\/pull\/42\/files#diff-abcR10\)/);
  assert.match(state.body, /<!-- archify-pr-pack:start -->\n<!-- archify-pr-meta: /);
  const revisedDraft = draft.replace('## Ledger rollout', '## Ledger rollout update');
  fs.writeFileSync(markdownPath, `${revisedDraft}\n`);
  receipt.markdown.sha256 = sha256(revisedDraft);
  fs.writeFileSync(receiptPath, JSON.stringify(receipt));
  state.calls.length = 0;
  const same = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  assert.deepEqual(same.assets, first.assets);
  assert.match(state.body, /## Ledger rollout update/);
  assert.equal(state.calls.filter((call) => call.args.includes('--attach')).length, 0);
  assert.equal(state.calls.filter((call) => call.args.slice(0, 2).join(' ') === 'pr edit').length, 1);
  fs.appendFileSync(assets[0].path, '<!-- changed -->');
  state.calls.length = 0;
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh }), { code: 'pr-attach/attachment-drifted' });
  assert.deepEqual(state.calls, []);
  const updated = fs.readFileSync(assets[0].path);
  Object.assign(receipt.assets[0], { bytes: updated.length, sha256: sha256(updated) });
  fs.writeFileSync(receiptPath, JSON.stringify(receipt));
  const partial = await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  const upload = state.calls.find((call) => call.args.includes('--attach'));
  assert.equal(upload.args.filter((arg) => arg === '--attach').length, 1);
  assert.notEqual(partial.assets[assets[0].path], first.assets[assets[0].path]);
  for (const asset of assets.slice(1)) assert.equal(partial.assets[asset.path], first.assets[asset.path]);
});

test('attach ignores malformed metadata and untrusted cached URLs', async () => {
  const { receiptPath, assets } = receiptFixture();
  const key = `${assets[0].id}:${sha256(fs.readFileSync(assets[0].path)).slice(0, 16)}`;
  for (const metadata of ['not JSON', JSON.stringify({ v: 1, assets: { [key]: 'https://evil.example/image.svg' } })]) {
    const { gh, state } = fakeGh({ body: `${PACK_START}\n<!-- archify-pr-meta: ${metadata} -->\n${PACK_END}` });
    await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
    const upload = state.calls.find((call) => call.args.includes('--attach'));
    assert.equal(upload.args.filter((arg) => arg === '--attach').length, 4);
    assert.doesNotMatch(state.body, /evil.example/);
  }
});


test('an unchanged-asset refresh restores its original body when the final write fails, without overwriting concurrent human edits', async () => {
  const { dir, receiptPath } = receiptFixture();
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  await attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh });
  const original = state.body;
  // Mutate the markdown slightly so the refresh writes a genuinely different body.
  const markdownPath = path.join(dir, 'pr-pack.md');
  const revisedDraft = fs.readFileSync(markdownPath, 'utf8').trimEnd().replace('## Ledger rollout', '## Ledger rollout v2');
  fs.writeFileSync(markdownPath, `${revisedDraft}\n`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  receipt.markdown.sha256 = sha256(revisedDraft);
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));

  state.calls.length = 0;
  let failed = false;
  const failAfterCommit = (call) => {
    if (!failed && call.args.slice(0, 2).join(' ') === 'pr edit') {
      failed = true;
      state.body = call.input;
      return { status: 1, stdout: '', stderr: 'connection lost after write' };
    }
    return gh(call);
  };
  await assert.rejects(attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh: failAfterCommit }), (error) => error.code === 'pr-attach/write-failed' && error.rollback.restored);
  assert.equal(state.body, original);
  assert.equal(state.calls.some((call) => call.args.includes('--attach')), false);

  // If a human concurrently edited the body before the failed write rolls back, preserve the human edit.
  const humanEdit = `${HAND_WRITTEN}\nReviewer note added concurrently.\n`;
  let raced = false;
  const failWithConcurrentHumanEdit = (call) => {
    if (!raced && call.args.slice(0, 2).join(' ') === 'pr edit') {
      raced = true;
      state.body = humanEdit;
      return { status: 1, stdout: '', stderr: 'HTTP 502' };
    }
    return gh(call);
  };
  await assert.rejects(
    attachPrPack({ pullRequest: '42', repo: 'acme/checkout', receipt: receiptPath, gh: failWithConcurrentHumanEdit }),
    (error) => error.code === 'pr-attach/write-failed' && error.rollback.restored === false && error.rollback.reason === 'concurrent-edit',
  );
  assert.equal(state.body, humanEdit);
});

test('a generic story pack built with --platform github passes attach preflight and pins gh lookups to github.com', async () => {
  const { buildPrPack } = await import('../archify/pr/build.mjs');
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-pr-story-platform-'));
  fs.copyFileSync(path.resolve('archify/examples/payment-platform.tree.json'), path.join(dir, 'tree.json'));
  const manifestPath = path.join(dir, 'pack.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    schema_version: 1, kind: 'pr-pack', platform: 'generic', repository: 'acme/checkout',
    title: 'Platform override story pack', summary: 'Verify story placeholders follow resolvedPlatform.',
    views: [{ id: 'topology', title: 'Topology', type: 'tree', input: 'tree.json' }],
    story: { duration: 10, stages: [{ view: 'topology' }], steps: [{ title: 'Step 1', body: 'Inspect tree.' }] },
  }));
  const built = await buildPrPack(manifestPath, { outDir: path.join(dir, 'out'), platform: 'github' });
  const { gh, state } = fakeGh({ body: HAND_WRITTEN });
  const result = await attachPrPack({ pullRequest: 'https://github.com/acme/checkout/pull/42', receipt: built.receipt, dryRun: true, gh });
  assert.equal(result.ok, true);
  assert.equal(result.attachments.length, 4);
  const authCall = state.calls.find(({ args }) => args.slice(0, 2).join(' ') === 'auth status');
  const viewCall = state.calls.find(({ args }) => args.slice(0, 2).join(' ') === 'pr view');
  assert.ok(authCall.args.includes('--hostname') && authCall.args[authCall.args.indexOf('--hostname') + 1] === 'github.com');
  assert.equal(viewCall.args[viewCall.args.indexOf('--repo') + 1], 'github.com/acme/checkout');
});
