import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createMcpServer,
  prepareReceiptTarget,
  publishStagedReceipt,
  SERVER_NAME,
  SERVER_VERSION,
  startMcpServer,
  TOOL_DEFINITIONS,
} from '../archify/mcp/server.mjs';
import { runFast, tmp } from './helpers/cli.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const cliPath = path.join(repoRoot, 'archify', 'bin', 'archify.mjs');
const examplesDir = path.join(repoRoot, 'archify', 'examples');
const archifyPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'archify', 'package.json'), 'utf8'));

function parseToolJson(result) {
  assert.ok(Array.isArray(result.content) && result.content.length === 1);
  assert.equal(result.content[0].type, 'text');
  return JSON.parse(result.content[0].text);
}

function validateRequest(id) {
  return {
    jsonrpc: '2.0', id, method: 'tools/call',
    params: {
      name: 'archify_validate',
      arguments: { type: 'architecture', inputPath: path.join(examplesDir, 'web-app.architecture.json') },
    },
  };
}

function compareRequest(args) {
  return {
    jsonrpc: '2.0', id: 'compare', method: 'tools/call',
    params: {
      name: 'archify_compare',
      arguments: {
        basePath: path.join(examplesDir, 'checkout-platform.base.architecture.json'),
        headPath: path.join(examplesDir, 'checkout-platform.head.architecture.json'),
        ...args,
      },
    },
  };
}

function withPreload(filename, source) {
  const preload = path.join(tmp, filename);
  fs.writeFileSync(preload, source);
  return { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
}

function startTestServer(options) {
  const input = new PassThrough();
  const output = new PassThrough({ encoding: 'utf8' });
  const done = startMcpServer({ input, output, ...options });
  const replies = () => (output.read() ?? '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { input, done, replies };
}

function startStdioClient(cwd = repoRoot) {
  const child = spawn(process.execPath, [cliPath, 'mcp'], {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdoutBuffer = '';
  let stderr = '';
  const pending = new Map();
  const unexpectedResponses = [];
  const rawLines = [];

  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString('utf8');
    let newlineIndex = stdoutBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stdoutBuffer.slice(0, newlineIndex).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (line) {
        rawLines.push(line);
        const msg = JSON.parse(line);
        if (Array.isArray(msg)) {
          for (const entry of msg) {
            assert.equal(entry.jsonrpc, '2.0', `batch entry must be JSON-RPC 2.0: ${line}`);
          }
          unexpectedResponses.push(msg);
        } else {
          assert.equal(msg.jsonrpc, '2.0', `stdout line must be JSON-RPC 2.0: ${line}`);
          if (Object.hasOwn(msg, 'id') && pending.has(msg.id)) {
            const { resolve } = pending.get(msg.id);
            pending.delete(msg.id);
            resolve(msg);
          } else {
            unexpectedResponses.push(msg);
          }
        }
      }
      newlineIndex = stdoutBuffer.indexOf('\n');
    }
  });

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  let nextId = 1;
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })}\n`);
  });

  const notify = (method, params) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })}\n`);
  };

  const sendRaw = (line) => {
    child.stdin.write(`${line}\n`);
  };

  const close = () => new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      resolve({ code, signal, stderr, rawLines, leftoverStdout: stdoutBuffer, unexpectedResponses });
    });
    child.stdin.end();
  });

  return { child, request, notify, sendRaw, rawLines, close };
}

test('server.json matches the official MCP Registry 2025-12-11 schema contract', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'server.json'), 'utf8'));
  assert.equal(manifest.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(manifest.name, 'io.github.tt-a1i/archify-mcp');
  assert.equal(typeof manifest.description, 'string');
  assert.ok(manifest.description.length >= 1 && manifest.description.length <= 100);
  assert.equal(manifest.version, archifyPkg.version);
  assert.equal(manifest.websiteUrl, 'https://archify.si');
  assert.deepEqual(manifest.repository, {
    url: 'https://github.com/tt-a1i/archify',
    source: 'github',
  });
  assert.equal(Array.isArray(manifest.packages), true);
  assert.equal(manifest.packages.length, 1);
  assert.deepEqual(manifest.packages[0], {
    registryType: 'npm',
    identifier: '@tt-a1i/archify-mcp',
    version: archifyPkg.version,
    transport: { type: 'stdio' },
  });
});

test('the MCP guide lists the tools advertised to clients', () => {
  const guide = fs.readFileSync(path.join(repoRoot, 'docs/mcp.md'), 'utf8');
  const names = [...guide.matchAll(/`(archify_\w+)`/g)].map(match => match[1]);
  assert.deepEqual(new Set(names), new Set(TOOL_DEFINITIONS.map(tool => tool.name)));
});

test('the MCP entrypoint answers stdio requests when launched through a symlink', () => {
  const link = path.join(tmp, 'archify-mcp.mjs');
  fs.symlinkSync(path.join(repoRoot, 'archify/mcp/server.mjs'), link, 'file');
  const result = spawnSync(process.execPath, [link], {
    input: '{"jsonrpc":"2.0","id":1,"method":"ping"}\n', encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), { jsonrpc: '2.0', id: 1, result: {} });
});

test('archify mcp CLI help and invalid flag contracts', async () => {
  const global = await runFast(['--help']);
  const help = await runFast(['mcp', '--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stderr, '');
  assert.equal(help.stdout, global.stdout);
  assert.match(help.stdout, /archify mcp\n/);

  const badFlag = await runFast(['mcp', '--bogus']);
  assert.equal(badFlag.status, 2);
  assert.equal(badFlag.stdout, '');
  assert.match(badFlag.stderr, /Unknown mcp option "--bogus"/);

  const extraArg = await runFast(['mcp', 'unexpected']);
  assert.equal(extraArg.status, 2);
  assert.equal(extraArg.stdout, '');
});

test('MCP server unit contract: protocol methods, validation errors, and tool schemas', async () => {
  const server = createMcpServer({ cwd: repoRoot });

  const initModern = await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } },
  });
  assert.equal(initModern.result.protocolVersion, '2025-03-26');
  assert.deepEqual(initModern.result.capabilities, { tools: {} });
  assert.deepEqual(initModern.result.serverInfo, { name: SERVER_NAME, version: SERVER_VERSION });
  assert.equal(SERVER_VERSION, archifyPkg.version);
  assert.match(initModern.result.instructions, /archify_get_template/);
  assert.match(initModern.result.instructions, /archify_validate/);
  assert.match(initModern.result.instructions, /archify_render/);
  assert.match(initModern.result.instructions, /archify_finalize/);
  assert.match(initModern.result.instructions, /archify_export_excalidraw/);
  assert.match(initModern.result.instructions, /archify_code_analysis/);
  assert.match(initModern.result.instructions, /cwd/);

  const initFallback = await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'initialize',
    params: { protocolVersion: '1999-01-01' },
  });
  assert.equal(initFallback.result.protocolVersion, '2024-11-05');

  const notif = await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);

  const ping = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' });
  assert.deepEqual(ping.result, {});

  const list = await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    [
      'archify_get_template',
      'archify_validate',
      'archify_render',
      'archify_finalize',
      'archify_export_excalidraw',
      'archify_code_analysis',
      'archify_story_pptx',
      'archify_compare',
    ],
  );
  assert.equal(list.result.tools.length, TOOL_DEFINITIONS.length);
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.description.length > 20);
  }
  const templateTool = list.result.tools.find((tool) => tool.name === 'archify_get_template');
  assert.deepEqual(templateTool.inputSchema.required, ['type']);
  assert.equal(templateTool.inputSchema.properties.type.enum.length, 10);
  assert.equal(templateTool.inputSchema.properties.type.enum.includes('explainer'), false);
  assert.deepEqual(templateTool.inputSchema.properties.detail.enum, ['minimal', 'full']);
  for (const toolName of ['archify_validate', 'archify_render', 'archify_finalize', 'archify_export_excalidraw']) {
    const tool = list.result.tools.find((entry) => entry.name === toolName);
    assert.match(tool.description, /mutually exclusive/i);
  }
  const finalizeTool = list.result.tools.find((tool) => tool.name === 'archify_finalize');
  assert.deepEqual(finalizeTool.inputSchema.required, ['type', 'outputPath']);
  assert.equal(finalizeTool.inputSchema.properties.type.enum.includes('explainer'), true);
  assert.deepEqual(finalizeTool.inputSchema.properties.writing.enum, ['warn', 'strict', 'off']);
  assert.match(list.result.tools.find((entry) => entry.name === 'archify_story_pptx').description, /mutually exclusive/i);
  assert.match(list.result.tools.find((entry) => entry.name === 'archify_compare').description, /mutually exclusive/i);

  const invalidReq = await server.handleMessage({ id: 5, method: 'ping' });
  assert.equal(invalidReq.error.code, -32600);

  const invalidObjectId = await server.handleMessage({ jsonrpc: '2.0', id: { nested: true }, method: 'ping' });
  assert.equal(invalidObjectId.id, null);
  assert.equal(invalidObjectId.error.code, -32600);

  const invalidFloatId = await server.handleMessage({ jsonrpc: '2.0', id: 1.5, method: 'ping' });
  assert.equal(invalidFloatId.id, null);
  assert.equal(invalidFloatId.error.code, -32600);

  const invalidNullId = await server.handleMessage({ jsonrpc: '2.0', id: null, method: 'ping' });
  assert.equal(invalidNullId.id, null);
  assert.equal(invalidNullId.error.code, -32600);

  const invalidMethodObjectId = await server.handleMessage({ jsonrpc: '2.0', id: { nested: true } });
  assert.equal(invalidMethodObjectId.id, null);
  assert.equal(invalidMethodObjectId.error.code, -32600);

  const largeIntegerId = await server.handleMessage({ jsonrpc: '2.0', id: 9007199254740992, method: 'ping' });
  assert.equal(largeIntegerId.id, 9007199254740992);
  assert.deepEqual(largeIntegerId.result, {});

  const unknownMethod = await server.handleMessage({ jsonrpc: '2.0', id: 6, method: 'resources/list' });
  assert.equal(unknownMethod.error.code, -32601);

  const unknownTool = await server.handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope' } });
  assert.equal(unknownTool.error.code, -32602);

  const badType = await server.handleMessage({
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: { name: 'archify_validate', arguments: { type: 'unknown', inputPath: 'x.json' } },
  });
  assert.equal(badType.result.isError, true);

  const bothInputs = await server.handleMessage({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'archify_validate', arguments: { type: 'architecture', inputPath: 'a.json', diagram: {} } },
  });
  assert.equal(bothInputs.result.isError, true);

  const explainerLayout = await server.handleMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'archify_validate', arguments: { type: 'explainer', diagram: {}, withLayout: true } },
  });
  assert.equal(explainerLayout.result.isError, true);

  const mapWithoutIr = await server.handleMessage({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'archify_code_analysis', arguments: { repoPath: repoRoot, mapPath: 'map.json' } },
  });
  assert.equal(mapWithoutIr.result.isError, true);

  const missingTypeExcalidraw = await server.handleMessage({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'archify_export_excalidraw', arguments: { diagram: {}, outputPath: '/tmp/out.excalidraw' } },
  });
  assert.equal(missingTypeExcalidraw.result.isError, true);

  const badTemplateType = await server.handleMessage({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: { name: 'archify_get_template', arguments: { type: 'explainer' } },
  });
  assert.equal(badTemplateType.result.isError, true);
  assert.match(parseToolJson(badTemplateType.result).error, /type must be one of/);

  const badTemplateDetail = await server.handleMessage({
    jsonrpc: '2.0',
    id: 14,
    method: 'tools/call',
    params: { name: 'archify_get_template', arguments: { type: 'workflow', detail: 'verbose' } },
  });
  assert.equal(badTemplateDetail.result.isError, true);
  assert.match(parseToolJson(badTemplateDetail.result).error, /detail must be one of/);

  // archify_finalize input & flag-injection validation
  for (const [idx, args, pattern] of [
    [15, { type: '--help', inputPath: 'x.json', outputPath: 'out.html' }, /type must be one of/],
    [16, { type: 'workflow', outputPath: 'out.html' }, /Provide exactly one/],
    [17, { type: 'workflow', inputPath: 'a.json', diagram: {}, outputPath: 'out.html' }, /Provide exactly one/],
    [18, { type: 'explainer', diagram: {}, markdown: '# hi', outputPath: 'out.html' }, /Provide exactly one/],
    [19, { type: 'workflow', markdown: '# hi', outputPath: 'out.html' }, /markdown is only supported for "explainer"/],
    [20, { type: 'workflow', diagram: {}, writing: 'strict', outputPath: 'out.html' }, /writing is only supported for "explainer"/],
    [21, { type: 'explainer', markdown: '# hi', writing: 'loud', outputPath: 'out.html' }, /writing must be one of/],
    [22, { type: 'workflow', diagram: {}, candidateSha256: '--receipt=/tmp/x', outputPath: 'out.html' }, /candidateSha256 must be 64 lowercase/],
    [23, { type: 'workflow', diagram: {}, outputPath: 'out.html', unexpected: true }, /Unknown argument "unexpected"/],
  ]) {
    const res = await server.handleMessage({
      jsonrpc: '2.0',
      id: idx,
      method: 'tools/call',
      params: { name: 'archify_finalize', arguments: args },
    });
    assert.equal(res.result.isError, true, `case ${idx} must fail`);
    assert.match(parseToolJson(res.result).error, pattern, `case ${idx} error mismatch`);
  }

  // JSON-RPC 2.0 batching (required by MCP 2025-03-26).
  const batchMixed = await server.handleMessage([
    { jsonrpc: '2.0', id: 'b1', method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'b2', method: 'ping' },
  ]);
  assert.equal(Array.isArray(batchMixed), true);
  assert.deepEqual(
    batchMixed.map((entry) => entry.id),
    ['b1', 'b2'],
  );

  const batchNotificationsOnly = await server.handleMessage([
    { jsonrpc: '2.0', method: 'notifications/initialized' },
  ]);
  assert.equal(batchNotificationsOnly, null);

  const batchEmpty = await server.handleMessage([]);
  assert.equal(batchEmpty.error.code, -32600);
});

test('receipt-only publication refuses to overwrite a receipt created after capture', (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mcp-receipt-race-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const staged = path.join(scratch, 'staged.receipt.json');
  fs.writeFileSync(staged, '{"source":"mcp"}\n');
  const destination = path.join(scratch, 'nested', 'report.json');
  const target = prepareReceiptTarget(destination, [], scratch);

  // Another writer saves a receipt before publication runs.
  fs.writeFileSync(destination, '{"source":"concurrent-writer"}\n');
  assert.throws(
    () => publishStagedReceipt(staged, target),
    /Compare receipt could not be published/,
  );
  assert.equal(fs.readFileSync(destination, 'utf8'), '{"source":"concurrent-writer"}\n');

  // Symlinked regular JSON destination is preserved and updated (matching compare CLI).
  const symlinkReal = path.join(scratch, 'real-report.json');
  const symlinkPath = path.join(scratch, 'link-report.json');
  fs.writeFileSync(symlinkReal, '{"source":"old"}\n');
  fs.symlinkSync(symlinkReal, symlinkPath, 'file');
  const linkTarget = prepareReceiptTarget(symlinkPath, [], scratch);
  publishStagedReceipt(staged, linkTarget);
  assert.equal(fs.lstatSync(symlinkPath).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(symlinkReal, 'utf8'), '{"source":"mcp"}\n');
});

test('receipt-only compare preserves structured diagnostics for invalid receipt extension', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mcp-receipt-diag-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const server = createMcpServer({ cwd: scratch });
  const res = await server.handleMessage(compareRequest({ receiptPath: 'delta.txt' }));
  assert.equal(res.result.isError, true);
  const body = parseToolJson(res.result);
  assert.equal(body.ok, false);
  assert.ok(Array.isArray(body.diagnostics) && body.diagnostics.length === 1);
  assert.equal(body.diagnostics[0].code, 'output/cli-extension');
  assert.ok(Array.isArray(body.diagnostics[0].supportedFixes) && body.diagnostics[0].supportedFixes.length > 0);
});

test('a compare timeout during pair commit leaves existing HTML and receipt untouched', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'timeout-'));
  const outputPath = path.join(cwd, 'report.html');
  const receiptPath = path.join(cwd, 'receipt.json');
  const marker = path.join(cwd, 'commit-started');
  fs.writeFileSync(outputPath, 'previous HTML');
  fs.writeFileSync(receiptPath, 'previous receipt');
  const env = withPreload('stall-compare.mjs', `
    import fs from 'node:fs';
    import path from 'node:path';
    delete process.env.NODE_OPTIONS; // Keep normal inline rendering before the fault.
    const link = fs.linkSync;
    fs.linkSync = (from, to) => {
      // commitComparePair has moved any prior files aside at this point.
      if (path.basename(to) === path.basename(process.argv[6])) {
        fs.writeFileSync('commit-started', to);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
      }
      return link(from, to);
    };
  `);
  // Give rendering generous headroom under host load; fire the real CLI timeout
  // as soon as commit-started appears so the test stays fast and deterministic.
  const timeoutMs = 15_000;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let fireCliTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (ms === timeoutMs && !fireCliTimeout && typeof fn === 'function') {
      const timer = realSetTimeout(fn, ms, ...rest);
      fireCliTimeout = () => {
        realClearTimeout(timer);
        fn(...rest);
      };
      return timer;
    }
    return realSetTimeout(fn, ms, ...rest);
  };
  let settled = false;
  let watchTimer;
  let result;
  try {
    const server = createMcpServer({ cwd, env, timeoutMs });
    const pending = server.handleMessage(compareRequest({ outputPath, receiptPath })).finally(() => {
      settled = true;
      realClearTimeout(watchTimer);
    });
    const poll = () => {
      if (settled) return;
      if (fs.existsSync(marker)) {
        fireCliTimeout?.();
        return;
      }
      watchTimer = realSetTimeout(poll, 20);
    };
    watchTimer = realSetTimeout(poll, 20);
    ({ result } = await pending);
  } finally {
    realClearTimeout(watchTimer);
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(result.isError, true);
  assert.match(parseToolJson(result).error, /timed out/i);
  assert.ok(fs.existsSync(marker), 'the CLI reached pair publication');
  assert.equal(fs.readFileSync(outputPath, 'utf8'), 'previous HTML');
  assert.equal(fs.readFileSync(receiptPath, 'utf8'), 'previous receipt');
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['commit-started', 'receipt.json', 'report.html']);
});

test('compare updates a symlinked HTML target and its default adjacent receipt', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'publish-'));
  const dir = path.join(cwd, 'reports');
  fs.mkdirSync(dir);
  const html = path.join(dir, 'report.html');
  const receipt = path.join(dir, 'report.receipt.json');
  const outputPath = path.join(cwd, 'alias.html');
  fs.writeFileSync(html, 'previous HTML');
  fs.symlinkSync(html, outputPath, 'file');
  const { result } = await createMcpServer({ cwd }).handleMessage(compareRequest({ outputPath }));
  assert.ok(!result.isError, result.content[0].text);
  const body = parseToolJson(result);
  assert.ok(fs.lstatSync(outputPath).isSymbolicLink());
  assert.equal(createHash('sha256').update(fs.readFileSync(html)).digest('hex'), body.artifact.sha256);
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt, 'utf8')), body);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['alias.html', 'reports']);
});

test('compare rejects input aliases and receipts outside the HTML directory before publishing', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'unsafe-'));
  const server = createMcpServer({ cwd });
  const basePath = path.join(cwd, 'base.json');
  fs.copyFileSync(path.join(examplesDir, 'checkout-platform.base.architecture.json'), basePath);
  fs.symlinkSync(basePath, path.join(cwd, 'alias.json'), 'file');
  for (const [receiptPath, code] of [['alias.json', 'output/input-alias'], ['elsewhere/report.json', 'delta/receipt-directory']]) {
    const { result } = await server.handleMessage(compareRequest({ basePath, outputPath: 'report.html', receiptPath }));
    assert.equal(result.isError, true);
    const body = parseToolJson(result);
    assert.equal(body.stage, 'prepare');
    assert.equal(body.diagnostics[0].code, code);
  }
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['alias.json', 'base.json']);
});

test('compare preserves a receipt claimed while the CLI is generating the pair', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'claim-'));
  const env = withPreload('claim-receipt.mjs', `
    import fs from 'node:fs';
    delete process.env.NODE_OPTIONS;
    fs.writeFileSync('receipt.json', 'other writer', { flag: 'wx' });
  `);
  const { result } = await createMcpServer({ cwd, env }).handleMessage(
    compareRequest({ outputPath: 'report.html', receiptPath: 'receipt.json' }),
  );
  assert.equal(result.isError, true);
  assert.equal(parseToolJson(result).diagnostics[0].code, 'output/target-changed');
  assert.equal(fs.readFileSync(path.join(cwd, 'receipt.json'), 'utf8'), 'other writer');
  assert.deepEqual(fs.readdirSync(cwd), ['receipt.json']);
});

test('receipt-only compare routes a receipt claimed during generation through commit failure', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'receipt-claim-'));
  const env = withPreload('claim-receipt-only.mjs', `
    import fs from 'node:fs';
    delete process.env.NODE_OPTIONS;
    fs.writeFileSync('receipt.json', 'other writer', { flag: 'wx' });
  `);
  const { result } = await createMcpServer({ cwd, env }).handleMessage(
    compareRequest({ receiptPath: 'receipt.json' }),
  );
  assert.equal(result.isError, true);
  const body = parseToolJson(result);
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.command, 'compare');
  assert.equal(body.stage, 'commit');
  assert.equal(body.diagnostics[0].code, 'delta/output-publication');
  assert.equal(fs.readFileSync(path.join(cwd, 'receipt.json'), 'utf8'), 'other writer');
  assert.deepEqual(fs.readdirSync(cwd), ['receipt.json']);
});

test('receipt-only compare routes a raw receipt publication failure through commit failure', async (t) => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'receipt-raw-failure-'));
  const openSync = fs.openSync;
  let sawCandidate = false;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (typeof file === 'string' && path.basename(file).startsWith('.archify-story-')) {
      sawCandidate = true;
      throw Object.assign(new Error('simulated receipt candidate failure'), { code: 'EACCES' });
    }
    return openSync(file, ...args);
  });
  const { result } = await createMcpServer({ cwd }).handleMessage(
    compareRequest({ receiptPath: 'receipt.json' }),
  );
  assert.ok(sawCandidate, 'the receipt candidate write was attempted');
  assert.equal(result.isError, true);
  const body = parseToolJson(result);
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.command, 'compare');
  assert.equal(body.stage, 'commit');
  assert.equal(body.diagnostics[0].code, 'delta/output-publication');
  assert.equal(body.diagnostics[0].evidence.reason.code, 'EACCES');
  assert.match(body.error, /simulated receipt candidate failure/);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test('compare restores both previous files if publishing the receipt fails after HTML', async (t) => {
  const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(tmp, 'rollback-')));
  const outputPath = path.join(cwd, 'alias.html');
  const receiptPath = path.join(cwd, 'receipt.json');
  const target = path.join(cwd, 'report.html');
  fs.writeFileSync(target, 'previous HTML');
  fs.symlinkSync(target, outputPath, 'file');
  fs.writeFileSync(receiptPath, 'previous receipt');
  const link = fs.linkSync;
  let sawNewHtml = false;
  t.mock.method(fs, 'linkSync', (from, to) => {
    if (to === receiptPath && !sawNewHtml) {
      sawNewHtml = fs.readFileSync(outputPath, 'utf8').includes('<svg');
      throw Object.assign(new Error('simulated receipt write failure'), { code: 'EIO' });
    }
    return link(from, to);
  });
  const { result } = await createMcpServer({ cwd }).handleMessage(compareRequest({ outputPath, receiptPath }));
  assert.ok(sawNewHtml, 'the HTML was already published when the receipt failed');
  assert.equal(result.isError, true);
  const body = parseToolJson(result);
  assert.equal(body.stage, 'commit');
  assert.equal(body.diagnostics[0].code, 'delta/commit-failed');
  assert.ok(fs.lstatSync(outputPath).isSymbolicLink());
  assert.equal(fs.readFileSync(target, 'utf8'), 'previous HTML');
  assert.equal(fs.readFileSync(receiptPath, 'utf8'), 'previous receipt');
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['alias.html', 'receipt.json', 'report.html']);
});

test('archify_render reports the completed HTML when the optional SVG export fails', async () => {
  const server = createMcpServer({ cwd: tmp });
  fs.mkdirSync(path.join(tmp, 'occupied.svg'));
  const response = await server.handleMessage({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: {
      name: 'archify_render',
      arguments: {
        type: 'architecture', inputPath: path.join(examplesDir, 'web-app.architecture.json'),
        outputPath: 'partial.html', svgOutputPath: 'occupied.svg', theme: 'light',
      },
    },
  });
  assert.equal(response.result.isError, true);
  const body = parseToolJson(response.result);
  assert.equal(body.ok, false);
  assert.equal(body.svgError.command, 'export-svg');
  assert.equal(body.htmlWritten, true);
  assert.equal(body.outputPath, path.join(tmp, 'partial.html'));
  assert.ok(fs.readFileSync(body.outputPath, 'utf8').includes('<svg'));
});

test('archify_finalize delivers native workflow and explainer markdown, and preserves last-good output on failure', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mcp-finalize-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const server = createMcpServer({ cwd: scratch });

  // 1. Native diagram finalize (full validate -> deliver -> check -> browser-check)
  const wfOut = path.join(scratch, 'wf.html');
  const wfReceipts = path.join(scratch, 'wf-receipts');
  const wfRes = await server.handleMessage({
    jsonrpc: '2.0',
    id: 'fin-wf',
    method: 'tools/call',
    params: {
      name: 'archify_finalize',
      arguments: {
        type: 'workflow',
        inputPath: path.join(examplesDir, 'agent-tool-call.workflow.json'),
        outputPath: wfOut,
        outDir: wfReceipts,
      },
    },
  });
  assert.ok(!wfRes.result.isError, wfRes.result.content[0].text);
  const wfBody = parseToolJson(wfRes.result);
  assert.equal(wfBody.ok, true);
  assert.equal(wfBody.command, 'finalize');
  assert.equal(wfBody.status, 'pass');
  assert.equal(wfBody.type, 'workflow');
  assert.equal(wfBody.gates.validate, 'pass');
  assert.equal(wfBody.gates.deliver, 'pass');
  assert.equal(wfBody.gates.check, 'pass');
  assert.equal(wfBody.gates['browser-check'], 'pass');
  assert.equal(wfBody.artifact.path, wfOut);
  assert.ok(fs.readFileSync(wfOut, 'utf8').includes('<svg'));
  assert.ok(fs.existsSync(wfBody.evidence.receipt));

  // 2. Explainer inline markdown finalize with explicit receiptPath
  const expOut = path.join(scratch, 'note.html');
  const expReceipt = path.join(scratch, 'note.finalize.json');
  const expRes = await server.handleMessage({
    jsonrpc: '2.0',
    id: 'fin-exp',
    method: 'tools/call',
    params: {
      name: 'archify_finalize',
      arguments: {
        type: 'explainer',
        markdown: [
          '# Why cache misses are slower',
          '',
          'A cache miss adds a database read and a synchronous cache write before responding.',
          '',
          '## Timeline',
          '',
          '1. Read Redis: empty value returned.',
          '2. Query PostgreSQL: wait for SQL execution.',
          '3. Set Redis: write back synchronously before response.',
          '',
        ].join('\n'),
        outputPath: expOut,
        receiptPath: expReceipt,
        writing: 'warn',
      },
    },
  });
  assert.ok(!expRes.result.isError, expRes.result.content[0].text);
  const expBody = parseToolJson(expRes.result);
  assert.equal(expBody.ok, true);
  assert.equal(expBody.command, 'finalize');
  assert.equal(expBody.status, 'pass');
  assert.equal(expBody.type, 'explainer');
  assert.equal(expBody.gates.validate, 'pass');
  assert.equal(expBody.gates.deliver, 'pass');
  assert.equal(expBody.gates.check, 'pass');
  assert.equal(expBody.artifact.path, expOut);
  assert.equal(expBody.evidence.receipt, expReceipt);
  assert.ok(fs.readFileSync(expOut, 'utf8').length > 0);
  assert.ok(fs.existsSync(expReceipt));

  // 3. Invalid input leaves existing last-good output untouched
  const guardedOut = path.join(scratch, 'last-good.html');
  const guardedContent = 'LAST GOOD ARTIFACT';
  fs.writeFileSync(guardedOut, guardedContent, 'utf8');
  const failRes = await server.handleMessage({
    jsonrpc: '2.0',
    id: 'fin-fail',
    method: 'tools/call',
    params: {
      name: 'archify_finalize',
      arguments: {
        type: 'workflow',
        diagram: { diagram_type: 'workflow' },
        outputPath: guardedOut,
        outDir: path.join(scratch, 'fail-receipts'),
      },
    },
  });
  assert.equal(failRes.result.isError, true);
  const failBody = parseToolJson(failRes.result);
  assert.equal(failBody.ok, false);
  assert.equal(failBody.status, 'fail');
  assert.ok(Array.isArray(failBody.diagnostics) && failBody.diagnostics.length > 0);
  assert.equal(fs.readFileSync(guardedOut, 'utf8'), guardedContent);

  // 4. candidateSha256 mismatch fails cleanly without modifying last-good output
  const shaRes = await server.handleMessage({
    jsonrpc: '2.0',
    id: 'fin-sha',
    method: 'tools/call',
    params: {
      name: 'archify_finalize',
      arguments: {
        type: 'workflow',
        inputPath: path.join(examplesDir, 'agent-tool-call.workflow.json'),
        outputPath: guardedOut,
        candidateSha256: '0'.repeat(64),
        outDir: path.join(scratch, 'sha-receipts'),
      },
    },
  });
  assert.equal(shaRes.result.isError, true);
  const shaBody = parseToolJson(shaRes.result);
  assert.equal(shaBody.ok, false);
  assert.equal(shaBody.diagnostics[0].code, 'finalize/candidate-changed');
  assert.equal(fs.readFileSync(guardedOut, 'utf8'), guardedContent);
});

test('startMcpServer rejects limits that disable protection or prevent progress', () => {
  for (const [option, value] of [['timeoutMs', 0], ['timeoutMs', 2 ** 31], ['maxConcurrency', 0], ['maxLineBytes', Infinity]]) {
    assert.throws(() => startTestServer({ [option]: value }), RangeError, option);
  }
});

test('startMcpServer rejects an oversized line once before EOF and resumes at the next newline', async () => {
  const ping = JSON.stringify({ jsonrpc: '2.0', id: 'é', method: 'ping' });
  const maxLineBytes = Buffer.byteLength(ping);
  const { input, done, replies } = startTestServer({ maxLineBytes });
  input.write('é'.repeat(Math.floor(maxLineBytes / 2)));
  input.write('é');
  const oversized = replies();
  input.write(`${ping}\n${ping} \n`);
  input.end(ping);
  await done;

  assert.equal(oversized.length, 1);
  assert.equal(oversized[0].id, null);
  assert.equal(oversized[0].error.code, -32700);
  assert.match(oversized[0].error.message, /exceed|too large/i);
  assert.deepEqual(replies(), [oversized[0], { jsonrpc: '2.0', id: 'é', result: {} }]);
});

test('a hung CLI child times out, releases its slot and lets the server finish on EOF', async () => {
  const env = withPreload('hung-cli.mjs', `
    process.on('SIGTERM', () => {});
    process.stdout.write('{"ok":true}');
    await new Promise(resolve => setTimeout(resolve, 5_000));
    process.exit(0);
  `);
  const { input, done, replies } = startTestServer({ env, timeoutMs: 200, maxConcurrency: 1 });
  const invalid = validateRequest('next');
  invalid.params.arguments.type = 'unknown';
  input.end(JSON.stringify([validateRequest('slow'), invalid]));
  await done;
  const [batch] = replies();
  assert.deepEqual(batch.map(entry => entry.id), ['slow', 'next']);
  assert.equal(batch[0].result.isError, true);
  assert.match(parseToolJson(batch[0].result).error, /timed out.*200/i);
  assert.match(parseToolJson(batch[1].result).error, /type/);
});

test('a code-analysis timeout stops the nested check worker before it can keep writing', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'analysis-'));
  const env = withPreload('stall-check.mjs', `
    import fs from 'node:fs';
    import path from 'node:path';
    if (path.basename(process.argv[1]) === 'check.mjs') {
      const out = process.argv[process.argv.indexOf('--out') + 1];
      fs.writeFileSync(path.join(out, 'started'), String(process.pid));
      const deadline = Date.now() + 5_000;
      while (!fs.existsSync(path.join(out, 'resume')) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      fs.writeFileSync(path.join(out, 'late-write'), 'worker survived');
      process.exit(0);
    }
  `);
  const server = createMcpServer({ cwd, env, timeoutMs: 1_000, maxConcurrency: 1 });
  const { result } = await server.handleMessage({
    jsonrpc: '2.0', id: 'slow', method: 'tools/call',
    params: { name: 'archify_code_analysis', arguments: { repoPath: cwd, outDir: cwd, language: 'ts' } },
  });
  assert.equal(result.isError, true);
  assert.match(parseToolJson(result).error, /timed out/i);
  assert.ok(fs.existsSync(path.join(cwd, 'started')), 'the real check subprocess started');
  fs.writeFileSync(path.join(cwd, 'resume'), '');
  await delay(150);
  assert.equal(fs.existsSync(path.join(cwd, 'late-write')), false);
});

test('one CLI concurrency cap covers batches and separate lines without delaying pings', async (t) => {
  let active = 0;
  let peak = 0;
  let started = 0;
  const children = channel('child_process');
  const observe = ({ process: child }) => child.once('spawn', () => {
    if (child.spawnargs[1] !== cliPath) return;
    started += 1;
    active += 1;
    peak = Math.max(peak, active);
    child.once('close', () => { active -= 1; });
  });
  children.subscribe(observe);
  t.after(() => children.unsubscribe(observe));
  const { input, done, replies } = startTestServer({ maxConcurrency: 2 });
  const batch = [validateRequest(1), { jsonrpc: '2.0', method: 'notifications/initialized' },
    validateRequest(2), validateRequest(3)];
  input.end([batch, validateRequest(4), { jsonrpc: '2.0', id: 5, method: 'ping' }]
    .map(message => JSON.stringify(message)).join('\n'));
  await done;

  assert.equal(started, 4);
  assert.equal(peak, 2);
  assert.equal(active, 0);
  const responses = replies();
  assert.equal(responses.length, 3);
  assert.deepEqual(responses[0], { jsonrpc: '2.0', id: 5, result: {} });
  const batchReply = responses.find(Array.isArray);
  assert.deepEqual(batchReply.map(entry => entry.id), [1, 2, 3]);
  for (const entry of [...batchReply, responses.find(entry => entry.id === 4)]) {
    assert.equal(parseToolJson(entry.result).ok, true);
  }
});

test('startMcpServer keeps stdout error listener until a failing write emits error', async () => {
  const input = new PassThrough();
  const stderr = new PassThrough();
  const output = new Writable({
    autoDestroy: false,
    write(_chunk, _encoding, callback) {
      const err = Object.assign(new Error('pipe closed'), { code: 'EPIPE' });
      process.nextTick(() => callback(err));
    },
  });
  let uncaught = null;
  const onUncaught = (err) => { uncaught = err; };
  process.once('uncaughtException', onUncaught);

  const serverDone = startMcpServer({ input, output, errorOutput: stderr });
  input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`);
  await serverDone;
  await new Promise((resolve) => setTimeout(resolve, 30));
  process.off('uncaughtException', onUncaught);

  assert.equal(uncaught, null, 'delayed stream error after write callback must not become uncaught');
  assert.equal(output.destroyed, false, 'caller-owned output stream must not be closed by the server');
});

test('MCP stdio E2E: initialize -> tools/list -> all tools -> graceful errors -> clean EOF', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mcp-e2e-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const client = startStdioClient(scratch);
  t.after(() => {
    if (client.child.exitCode === null && !client.child.killed) {
      client.child.kill('SIGTERM');
    }
  });

  const init = await client.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'e2e-harness', version: '1.0.0' },
  });
  assert.equal(init.result.serverInfo.name, 'archify-mcp');
  assert.equal(init.result.protocolVersion, '2024-11-05');

  client.notify('notifications/initialized');

  const ping = await client.request('ping');
  assert.deepEqual(ping.result, {});

  const list = await client.request('tools/list');
  assert.equal(list.result.tools.length, 8);
  assert.equal(list.result.tools[0].name, 'archify_get_template');

  // 0. archify_get_template (minimal -> validate -> render on try #1; full; invalid type)
  const tplMinRes = await client.request('tools/call', {
    name: 'archify_get_template',
    arguments: { type: 'workflow', detail: 'minimal' },
  });
  assert.ok(!tplMinRes.result.isError, tplMinRes.result.content[0].text);
  const tplMin = parseToolJson(tplMinRes.result);
  assert.equal(tplMin.ok, true);
  assert.equal(tplMin.type, 'workflow');
  assert.equal(tplMin.detailLevel, 'minimal');
  assert.ok(tplMin.template && typeof tplMin.template === 'object');
  assert.ok(tplMin.textBudgets && typeof tplMin.textBudgets === 'object');
  assert.ok(Array.isArray(tplMin.authoringTips) && tplMin.authoringTips.length === 2);
  assert.equal(tplMin.schema, undefined, 'minimal template must omit full JSON schema');
  assert.equal(tplMin.nextStep.validate.tool, 'archify_validate');
  assert.equal(tplMin.nextStep.render.tool, 'archify_render');
  assert.equal(tplMin.nextStep.render.arguments.outputPath, '<output-path>.html');

  const tplValidateRes = await client.request('tools/call', {
    name: 'archify_validate',
    arguments: { type: 'workflow', diagram: tplMin.template },
  });
  assert.ok(!tplValidateRes.result.isError, tplValidateRes.result.content[0].text);
  assert.equal(parseToolJson(tplValidateRes.result).ok, true);

  const tplRenderPath = path.join(scratch, 'from-template.html');
  const tplRenderRes = await client.request('tools/call', {
    name: 'archify_render',
    arguments: { type: 'workflow', diagram: tplMin.template, outputPath: tplRenderPath },
  });
  assert.ok(!tplRenderRes.result.isError, tplRenderRes.result.content[0].text);
  const tplRenderBody = parseToolJson(tplRenderRes.result);
  assert.equal(tplRenderBody.ok, true);
  assert.equal(tplRenderBody.outputPath, tplRenderPath);
  assert.deepEqual(tplRenderBody.artifacts, { html: tplRenderPath });
  assert.ok(fs.existsSync(tplRenderPath) && fs.readFileSync(tplRenderPath, 'utf8').includes('<svg'));

  const tplFullRes = await client.request('tools/call', {
    name: 'archify_get_template',
    arguments: { type: 'workflow', detail: 'full' },
  });
  assert.ok(!tplFullRes.result.isError, tplFullRes.result.content[0].text);
  const tplFull = parseToolJson(tplFullRes.result);
  assert.equal(tplFull.ok, true);
  assert.equal(tplFull.detailLevel, 'full');
  assert.equal(typeof tplFull.instructions, 'string');
  assert.equal(typeof tplFull.checklist, 'string');
  assert.ok(tplFull.schema && typeof tplFull.schema === 'object');
  assert.ok(tplFull.definitions && typeof tplFull.definitions === 'object');
  assert.ok(tplFull.example && typeof tplFull.example === 'object');
  assert.ok(tplMinRes.result.content[0].text.length < tplFullRes.result.content[0].text.length / 3,
    'minimal template response should stay substantially smaller than full draft guide');

  const tplInvalidRes = await client.request('tools/call', {
    name: 'archify_get_template',
    arguments: { type: 'not-a-type' },
  });
  assert.equal(tplInvalidRes.result.isError, true);
  assert.equal(parseToolJson(tplInvalidRes.result).ok, false);

  // Malformed JSON line yields -32700 without terminating the server.
  client.sendRaw('{not json');

  // 1. archify_validate (valid file + invalid inline)
  const webAppPath = path.join(examplesDir, 'web-app.architecture.json');
  const validateOk = await client.request('tools/call', {
    name: 'archify_validate',
    arguments: { type: 'architecture', inputPath: webAppPath },
  });
  assert.ok(!validateOk.result.isError, validateOk.result.content[0].text);
  assert.equal(parseToolJson(validateOk.result).ok, true);

  const validateBad = await client.request('tools/call', {
    name: 'archify_validate',
    arguments: { type: 'architecture', diagram: { diagram_type: 'architecture' } },
  });
  assert.equal(validateBad.result.isError, true);
  assert.equal(parseToolJson(validateBad.result).ok, false);

  // Split a multibyte UTF-8 character across two stdin chunks and confirm lossless decoding.
  const cafeDiagram = JSON.parse(fs.readFileSync(webAppPath, 'utf8'));
  cafeDiagram.meta.title = 'Café Architecture';
  const cafeHtml = path.join(scratch, 'cafe.html');
  const cafePayload = Buffer.from(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 'café-1',
      method: 'tools/call',
      params: {
        name: 'archify_render',
        arguments: { type: 'architecture', diagram: cafeDiagram, outputPath: cafeHtml },
      },
    })}\n`,
    'utf8',
  );
  const splitIndex = cafePayload.indexOf(Buffer.from([0xc3, 0xa9])) + 1;
  assert.ok(splitIndex > 0, 'expected UTF-8 bytes for é in payload');
  const cafeReplyPromise = new Promise((resolve) => {
    const check = () => {
      const idx = client.rawLines.findIndex((line) => line.includes('café-1'));
      if (idx !== -1) {
        resolve(JSON.parse(client.rawLines[idx]));
        return;
      }
      setTimeout(check, 20);
    };
    check();
  });
  client.child.stdin.write(cafePayload.subarray(0, splitIndex));
  await new Promise((resolve) => setTimeout(resolve, 15));
  client.child.stdin.write(cafePayload.subarray(splitIndex));
  const cafeReply = await cafeReplyPromise;
  assert.equal(cafeReply.id, 'café-1');
  assert.ok(!cafeReply.result.isError, cafeReply.result.content[0].text);
  const cafeOutput = fs.readFileSync(cafeHtml, 'utf8');
  assert.ok(cafeOutput.includes('Café Architecture'), 'UTF-8 title must survive chunk split');
  assert.equal(cafeOutput.includes('\uFFFD'), false, 'must not contain UTF-8 replacement character');

  // 2. archify_render (HTML + SVG)
  const renderedHtml = path.join(scratch, 'web-app.html');
  const renderedSvgStem = path.join(scratch, 'web-app');
  const renderRes = await client.request('tools/call', {
    name: 'archify_render',
    arguments: {
      type: 'architecture',
      inputPath: webAppPath,
      outputPath: renderedHtml,
      svgOutputPath: renderedSvgStem,
      theme: 'light',
    },
  });
  assert.ok(!renderRes.result.isError, renderRes.result.content[0].text);
  const renderBody = parseToolJson(renderRes.result);
  assert.equal(renderBody.ok, true);
  assert.ok(fs.existsSync(renderedHtml) && fs.readFileSync(renderedHtml, 'utf8').includes('<svg'));
  assert.equal(renderBody.svg.ok, true);
  assert.ok(renderBody.svg.outputs.length >= 1 && fs.existsSync(renderBody.svg.outputs[0].path));
  assert.deepEqual(renderBody.artifacts, {
    html: renderedHtml,
    svg: renderBody.svg.outputs.map((entry) => entry.path),
  });

  // 3. archify_export_excalidraw (to temp dir)
  const excalidrawPath = path.join(scratch, 'web-app.excalidraw');
  const excalidrawRes = await client.request('tools/call', {
    name: 'archify_export_excalidraw',
    arguments: {
      type: 'architecture',
      inputPath: webAppPath,
      outputPath: excalidrawPath,
      theme: 'light',
    },
  });
  assert.ok(!excalidrawRes.result.isError, excalidrawRes.result.content[0].text);
  const excalidrawBody = parseToolJson(excalidrawRes.result);
  assert.equal(excalidrawBody.ok, true);
  assert.equal(excalidrawBody.outputPath, excalidrawPath);
  const scene = JSON.parse(fs.readFileSync(excalidrawPath, 'utf8'));
  assert.equal(scene.type, 'excalidraw');
  assert.ok(Array.isArray(scene.elements) && scene.elements.length > 0);

  // 4. archify_compare (base vs head)
  const compareRes = await client.request('tools/call', {
    name: 'archify_compare',
    arguments: {
      basePath: path.join(examplesDir, 'checkout-platform.base.architecture.json'),
      headPath: path.join(examplesDir, 'checkout-platform.head.architecture.json'),
    },
  });
  assert.ok(!compareRes.result.isError, compareRes.result.content[0].text);
  const compareBody = parseToolJson(compareRes.result);
  assert.equal(compareBody.ok, true);
  assert.equal(compareBody.command, 'compare');
  assert.ok(compareBody.validation.checksPassed > 0);
  assert.match(compareBody.artifact.sha256, /^[a-f0-9]{64}$/);
  assert.equal(fs.existsSync(path.join(scratch, 'architecture-delta.html')), false, 'compare without outputPath must not pollute cwd');
  assert.equal(fs.existsSync(path.join(scratch, 'architecture-delta.receipt.json')), false, 'compare without receiptPath must not pollute cwd');

  // Receipt-only compare writes only the requested receipt JSON and no HTML in cwd.
  const receiptOnlyPath = path.join(scratch, 'delta-only.json');
  const compareReceiptOnly = await client.request('tools/call', {
    name: 'archify_compare',
    arguments: {
      basePath: path.join(examplesDir, 'checkout-platform.base.architecture.json'),
      headPath: path.join(examplesDir, 'checkout-platform.head.architecture.json'),
      receiptPath: 'delta-only.json',
    },
  });
  assert.ok(!compareReceiptOnly.result.isError, compareReceiptOnly.result.content[0].text);
  assert.equal(fs.existsSync(receiptOnlyPath), true, 'receipt-only compare must write requested receipt');
  assert.equal(fs.existsSync(path.join(scratch, 'architecture-delta.html')), false, 'receipt-only compare must not leave HTML in cwd');
  assert.equal(fs.existsSync(path.join(scratch, 'delta-only.html')), false, 'receipt-only compare must not create sibling HTML');
  const receiptJson = JSON.parse(fs.readFileSync(receiptOnlyPath, 'utf8'));
  assert.equal(receiptJson.ok, true);
  assert.equal(receiptJson.command, 'compare');

  // 5. archify_code_analysis (tiny local TS repo)
  const sampleRepo = path.join(scratch, 'sample-repo');
  fs.mkdirSync(path.join(sampleRepo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(sampleRepo, 'src', 'a.ts'), "import { b } from './b';\nexport const a = () => b() + 1;\n");
  fs.writeFileSync(path.join(sampleRepo, 'src', 'b.ts'), 'export const b = () => 42;\n');
  const analysisRes = await client.request('tools/call', {
    name: 'archify_code_analysis',
    arguments: { repoPath: sampleRepo, language: 'ts' },
  });
  assert.ok(!analysisRes.result.isError, analysisRes.result.content[0].text);
  const analysisBody = parseToolJson(analysisRes.result);
  assert.equal(analysisBody.status, 'ok');
  assert.equal(analysisBody.command, 'check');
  assert.equal(analysisBody.language, 'ts');

  // 6. archify_story_pptx (rendered HTML + Story JSON)
  const pptxPath = path.join(scratch, 'deck.pptx');
  const storyPath = path.join(scratch, 'story.json');
  fs.writeFileSync(storyPath, JSON.stringify({
    schema_version: 1,
    views: [{ id: 'arch', type: 'architecture', input: 'web-app.html' }],
    steps: [{ view: 'arch', duration: 4, title: 'Overview', body: 'Rendered via MCP.' }],
  }));
  const pptxRes = await client.request('tools/call', {
    name: 'archify_story_pptx',
    arguments: { inputPath: storyPath, outputPath: pptxPath, theme: 'light' },
  });
  assert.ok(!pptxRes.result.isError, pptxRes.result.content[0].text);
  const pptxBody = parseToolJson(pptxRes.result);
  assert.equal(pptxBody.ok, true);
  assert.equal(pptxBody.action, 'pptx');
  assert.equal(pptxBody.outputPath, pptxPath);
  const pptxBytes = fs.readFileSync(pptxPath);
  assert.equal(pptxBytes[0], 0x50); // 'P'
  assert.equal(pptxBytes[1], 0x4b); // 'K'

  // Inline Story referencing a relative view path in cwd resolves via --base-dir.
  const inlinePptxPath = path.join(scratch, 'inline-deck.pptx');
  const inlinePptxRes = await client.request('tools/call', {
    name: 'archify_story_pptx',
    arguments: {
      story: {
        schema_version: 1,
        views: [{ id: 'arch', type: 'architecture', input: 'web-app.html' }],
        steps: [{ view: 'arch', duration: 4, title: 'Inline Overview', body: 'Resolved from cwd.' }],
      },
      outputPath: inlinePptxPath,
      theme: 'light',
    },
  });
  assert.ok(!inlinePptxRes.result.isError, inlinePptxRes.result.content[0].text);
  const inlinePptxBytes = fs.readFileSync(inlinePptxPath);
  assert.equal(inlinePptxBytes[0], 0x50);
  assert.equal(inlinePptxBytes[1], 0x4b);

  // Send a JSON-RPC batch over stdio and confirm both request replies arrive in one array.
  client.sendRaw(JSON.stringify([
    { jsonrpc: '2.0', id: 'batch-1', method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'batch-2', method: 'ping' },
  ]));
  // Wait for batch reply before closing stdin.
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const check = () => {
      if (client.rawLines.some((line) => line.startsWith('[') && line.includes('batch-2'))) {
        resolve();
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error('Timed out waiting for JSON-RPC batch reply'));
        return;
      }
      setTimeout(check, 20);
    };
    check();
  });

  const shutdown = await client.close();
  assert.equal(shutdown.code, 0, shutdown.stderr);
  assert.equal(shutdown.stderr, '', 'stderr must stay clean during normal MCP execution');
  assert.equal(shutdown.leftoverStdout, '');
  // Unexpected responses: parse error (-32700), UTF-8 split reply (café-1), and JSON-RPC batch reply.
  assert.equal(shutdown.unexpectedResponses.length, 3);
  const parseErr = shutdown.unexpectedResponses.find((msg) => !Array.isArray(msg) && msg.id === null);
  assert.ok(parseErr && parseErr.error.code === -32700);
  const cafeSeen = shutdown.unexpectedResponses.find((msg) => !Array.isArray(msg) && msg.id === 'café-1');
  assert.ok(cafeSeen && !cafeSeen.result.isError);
  const batchReply = shutdown.unexpectedResponses.find((msg) => Array.isArray(msg));
  assert.deepEqual(batchReply.map((msg) => msg.id), ['batch-1', 'batch-2']);
});
