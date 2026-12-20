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
    require('node:fs').writeFileSync(process.argv[1], process.ppid + ' ' + process.pid);
    setTimeout(() => {}, 15000);
  `;
  const stage = `
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(grandchild)}, process.argv[1]], { stdio: 'ignore' });
    setTimeout(() => {}, 15000);
  `;
  // Launch with detached: true to simulate a job-control shell where the CLI leads its
  // own process group, WITHOUT opting into ARCHIFY_SUPERVISED_PROCESS_GROUP.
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
  // Signal ONLY parent.pid (not -parent.pid).
  process.kill(parent.pid, 'SIGTERM');
  assert.deepEqual(await exited, [null, 'SIGTERM']);
  await waitFor(() => !alive(stagePid) && !alive(grandchildPid));
});

test('explicit supervisor shared-group mode keeps workers in parent group and reaps descendants on shutdown', { skip: process.platform === 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-supervised-'));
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
  // 1) Group-wide termination by a supervisor (like MCP server).
  const supervised = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runNodeStage } from ${JSON.stringify(runtime)};
    await runNodeStage(['-e', ${JSON.stringify(stage)}, process.argv[1]]);
  `, ready], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ARCHIFY_SUPERVISED_PROCESS_GROUP: '1' },
  });
  const pids = [];
  t.after(() => {
    for (const pid of pids) if (pid > 1 && alive(pid)) process.kill(pid, 'SIGKILL');
    if (supervised.pid && alive(supervised.pid)) {
      try { process.kill(-supervised.pid, 'SIGKILL'); } catch {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const supervisedExited = once(supervised, 'exit');
  await waitFor(() => fs.existsSync(ready) && fs.statSync(ready).size > 0);
  const [stagePid, grandchildPid] = fs.readFileSync(ready, 'utf8').trim().split(' ').map(Number);
  pids.push(stagePid, grandchildPid);
  process.kill(-supervised.pid, 'SIGKILL');
  assert.deepEqual(await supervisedExited, [null, 'SIGKILL']);
  await waitFor(() => !alive(stagePid) && !alive(grandchildPid));

  // 2) PID-targeted SIGTERM in shared-group mode still cleans up TERM-resistant grandchildren.
  const ready2 = path.join(dir, 'ready2');
  const direct = spawn(process.execPath, ['--input-type=module', '-e', `
    import { runNodeStage } from ${JSON.stringify(runtime)};
    await runNodeStage(['-e', ${JSON.stringify(stage)}, process.argv[1]]);
  `, ready2], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ARCHIFY_SUPERVISED_PROCESS_GROUP: '1' },
  });
  const directExited = once(direct, 'exit');
  await waitFor(() => fs.existsSync(ready2) && fs.statSync(ready2).size > 0);
  const [stagePid2, grandchildPid2] = fs.readFileSync(ready2, 'utf8').trim().split(' ').map(Number);
  pids.push(stagePid2, grandchildPid2);
  process.kill(direct.pid, 'SIGTERM');
  assert.deepEqual(await directExited, [null, 'SIGTERM']);
  await waitFor(() => !alive(stagePid2) && !alive(grandchildPid2));
});
