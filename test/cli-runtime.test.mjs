import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runArtifactStage } from '../archify/bin/cli/runtime.mjs';

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

async function waitFor(check) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) assert.fail('child process did not reach the expected state');
    await delay(20);
  }
}

test('a timed-out artifact stage fails even when the child would exit successfully', async () => {
  const result = await runArtifactStage(['-e', 'setTimeout(() => {}, 3000)'], { stdio: 'pipe', timeout: 100 });
  assert.equal(result.error?.code, 'ETIMEDOUT');
  assert.notEqual(result.status, 0);
});

test('aborting a renderer stops its entire tree including a TERM-resistant descendant', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-abort-'));
  const ready = path.join(dir, 'ready');
  const controller = new AbortController();
  const descendant = `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.argv[1], process.ppid + ' ' + process.pid);
    setTimeout(() => {}, 15000);
  `;
  const renderer = `
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(descendant)}, process.argv[1]], { stdio: 'ignore' });
  `;
  const pids = [];
  t.after(() => {
    controller.abort();
    for (const pid of pids) if (pid > 1 && alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const pending = runArtifactStage(['-e', renderer, ready], { stdio: 'pipe', signal: controller.signal });
  await waitFor(() => fs.existsSync(ready) && fs.statSync(ready).size);
  pids.push(...fs.readFileSync(ready, 'utf8').split(' ').map(Number));
  controller.abort();
  const result = await pending;
  assert.equal(result.error?.code, 'ABORT_ERR');
  await waitFor(() => pids.every(pid => !alive(pid)));
});

test('an external SIGTERM stops a forced CLI subprocess', { skip: process.platform === 'win32' }, async t => {
  const runtime = new URL('../archify/bin/cli/runtime.mjs', import.meta.url);
  const parent = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runArtifactStage } from ${JSON.stringify(runtime)};
    await runArtifactStage(['-e', 'console.log(process.pid); setTimeout(() => {}, 15000)'],
      { env: { ARCHIFY_CLI_SUBPROCESS: '1' } });
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(parent, 'exit');
  let pid;
  t.after(() => {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGKILL');
  });
  const [data] = await once(parent.stdout, 'data');
  pid = Number(data);
  assert.ok(Number.isInteger(pid) && pid > 1);
  parent.kill('SIGTERM');
  assert.deepEqual(await exited, [null, 'SIGTERM']);
  await waitFor(() => !alive(pid));
});

test('PID-targeted SIGTERM to a group-leading CLI reaps grandchild workers', { skip: process.platform === 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-leader-'));
  const ready = path.join(dir, 'ready');
  const runtime = new URL('../archify/bin/cli/runtime.mjs', import.meta.url);
  const grandchild = `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.argv[1], process.ppid + ' ' + process.pid);
    setTimeout(() => {}, 15000);
  `;
  const stage = `
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(grandchild)}, process.argv[1]], { stdio: 'ignore' });
    setTimeout(() => {}, 15000);
  `;
  // Launch with detached: true to simulate a job-control shell where the CLI leads its
  // own process group, with no special supervisor environment variable.
  const parent = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runNodeStage } from ${JSON.stringify(runtime)};
    await runNodeStage(['-e', ${JSON.stringify(stage)}, process.argv[1]]);
  `, ready], { detached: true, stdio: 'ignore' });
  const exited = once(parent, 'exit');
  const pids = [];
  t.after(() => {
    for (const pid of pids) if (pid > 1 && alive(pid)) process.kill(pid, 'SIGKILL');
    if (parent.pid && alive(parent.pid)) {
      try { process.kill(-parent.pid, 'SIGKILL'); } catch {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await waitFor(() => fs.existsSync(ready) && fs.statSync(ready).size > 0);
  const [stagePid, grandchildPid] = fs.readFileSync(ready, 'utf8').trim().split(' ').map(Number);
  pids.push(stagePid, grandchildPid);
  assert.ok(stagePid > 1 && grandchildPid > 1);
  // Signal ONLY parent.pid (not -parent.pid); tracked descendant reaping must still kill the grandchild.
  process.kill(parent.pid, 'SIGTERM');
  assert.deepEqual(await exited, [null, 'SIGTERM']);
  await waitFor(() => !alive(stagePid) && !alive(grandchildPid));
});

test('group-wide SIGKILL to a group-leading CLI kills stage and grandchildren immediately', { skip: process.platform === 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-jobkill-'));
  const ready = path.join(dir, 'ready');
  const runtime = new URL('../archify/bin/cli/runtime.mjs', import.meta.url);
  const grandchild = `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.argv[1], process.ppid + ' ' + process.pid);
    setTimeout(() => {}, 15000);
  `;
  const stage = `
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(grandchild)}, process.argv[1]], { stdio: 'ignore' });
    setTimeout(() => {}, 15000);
  `;
  // Simulates interactive shell job control (`Ctrl+Z` then `kill -KILL %1`) as well
  // as MCP/preview supervisor group kills, without any supervisor opt-in env var.
  const parent = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runNodeStage } from ${JSON.stringify(runtime)};
    await runNodeStage(['-e', ${JSON.stringify(stage)}, process.argv[1]]);
  `, ready], { detached: true, stdio: 'ignore' });
  const pids = [];
  t.after(() => {
    for (const pid of pids) if (pid > 1 && alive(pid)) process.kill(pid, 'SIGKILL');
    if (parent.pid && alive(parent.pid)) {
      try { process.kill(-parent.pid, 'SIGKILL'); } catch {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const exited = once(parent, 'exit');
  await waitFor(() => fs.existsSync(ready) && fs.statSync(ready).size > 0);
  const [stagePid, grandchildPid] = fs.readFileSync(ready, 'utf8').trim().split(' ').map(Number);
  pids.push(stagePid, grandchildPid);
  assert.ok(stagePid > 1 && grandchildPid > 1);
  process.kill(-parent.pid, 'SIGKILL');
  assert.deepEqual(await exited, [null, 'SIGKILL']);
  await waitFor(() => !alive(stagePid) && !alive(grandchildPid));
});

test('escalation scan rediscovers children spawned by an already-tracked intermediate launcher', { skip: process.platform === 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-late-child-'));
  const ready = path.join(dir, 'ready');
  const late = path.join(dir, 'late');
  const controller = new AbortController();
  const childScript = `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync(process.argv[1], String(process.pid));
    setTimeout(() => {}, 15000);
  `;
  // The intermediate launcher is non-root and already in trackedPids after the first
  // SIGTERM scan; it spawns a second TERM-resistant child in its SIGTERM handler.
  // Without a separate per-pass visited set, the second scan skips queueing it and misses late.
  const middleLauncher = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', ${JSON.stringify(childScript)}, process.argv[1]], { stdio: 'ignore' });
    process.on('SIGTERM', () => {
      const second = spawn(process.execPath, ['-e', ${JSON.stringify(childScript)}, process.argv[2]], { stdio: 'ignore' });
      second.unref();
    });
    setTimeout(() => {}, 15000);
  `;
  const stage = `
    const { spawn } = require('node:child_process');
    process.on('SIGTERM', () => {});
    spawn(process.execPath, ['-e', ${JSON.stringify(middleLauncher)}, process.argv[1], process.argv[2]], { stdio: 'ignore' });
    setTimeout(() => {}, 15000);
  `;
  const pids = [];
  t.after(() => {
    controller.abort();
    for (const pid of pids) if (pid > 1 && alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const pending = runArtifactStage(['-e', stage, ready, late], { stdio: 'pipe', signal: controller.signal });
  await waitFor(() => fs.existsSync(ready) && fs.statSync(ready).size > 0);
  pids.push(Number(fs.readFileSync(ready, 'utf8').trim()));
  controller.abort();
  await waitFor(() => fs.existsSync(late) && fs.statSync(late).size > 0);
  pids.push(Number(fs.readFileSync(late, 'utf8').trim()));
  const result = await pending;
  assert.equal(result.error?.code, 'ABORT_ERR');
  await waitFor(() => pids.every(pid => !alive(pid)));
});
