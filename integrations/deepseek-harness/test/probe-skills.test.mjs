import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, probeSkills } from './probe-skills.mjs';

test('skill probe waits for every expected root and loads its current body through the registry', async () => {
  let calls = 0;
  const loaded = [];
  const archify = { name: 'archify', provider: 'archify-plugin' };
  const personal = { name: 'personal-probe', provider: 'archify-plugin' };
  const skills = {
    async list(options) {
      assert.deepEqual(options, { cwd: '/workspace' });
      calls += 1;
      return calls === 1 ? [] : calls === 2 ? [archify] : [archify, personal];
    },
    async get(name, options) {
      assert.deepEqual(options, { cwd: '/workspace' });
      loaded.push(name);
      return { name, provider: 'archify-plugin', content: `Current body of ${name}` };
    },
  };
  const result = await probeSkills(skills, '/workspace', ['archify', 'personal-probe'], {
    timeoutMs: 1_000,
    sleep: async () => {},
  });
  assert.equal(calls, 3);
  assert.deepEqual(loaded, ['archify', 'personal-probe']);
  assert.equal(result.definitions['personal-probe'].contentSha256,
    createHash('sha256').update('Current body of personal-probe').digest('hex'));
  assert.equal(result.definitions.archify.provider, 'archify-plugin');
});

test('missing roots and listed-but-unloadable skills remain absent from probe definitions', async () => {
  const result = await probeSkills({
    async list() { return [{ name: 'archify' }]; },
    async get(name) { assert.equal(name, 'archify'); return null; },
  }, '/workspace', ['archify', 'missing-personal'], { timeoutMs: 0 });
  assert.deepEqual(result.skills.map((skill) => skill.name), ['archify']);
  assert.deepEqual(result.definitions, {});
});


test('host probe uses the requested project even when the host process cwd differs', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-probe-cwd-'));
  const out = path.join(scratch, 'probe.json');
  const cwd = path.join(scratch, 'project');
  const env = {
    ARCHIFY_DSH_PROBE_OUT: out,
    ARCHIFY_DSH_PROBE_CWD: cwd,
    ARCHIFY_DSH_PROBE_SKILLS: '["project-probe"]',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  Object.assign(process.env, env);
  await apply({ skills: {
    async list(options) {
      assert.equal(options.cwd, cwd);
      assert.notEqual(options.cwd, process.cwd());
      return [{ name: 'project-probe' }];
    },
    async get(name, options) {
      assert.equal(options.cwd, cwd);
      return { name, content: 'Loaded project body' };
    },
  } });
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.ok(result.definitions['project-probe'].contentLength);
});

test('host probe defaults to both bundled archify and archify-pr skills', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-probe-both-'));
  const out = path.join(scratch, 'probe.json');
  const previousOut = process.env.ARCHIFY_DSH_PROBE_OUT;
  const previousSkills = process.env.ARCHIFY_DSH_PROBE_SKILLS;
  const previousCwd = process.env.ARCHIFY_DSH_PROBE_CWD;
  t.after(() => {
    if (previousOut === undefined) delete process.env.ARCHIFY_DSH_PROBE_OUT;
    else process.env.ARCHIFY_DSH_PROBE_OUT = previousOut;
    if (previousSkills === undefined) delete process.env.ARCHIFY_DSH_PROBE_SKILLS;
    else process.env.ARCHIFY_DSH_PROBE_SKILLS = previousSkills;
    if (previousCwd === undefined) delete process.env.ARCHIFY_DSH_PROBE_CWD;
    else process.env.ARCHIFY_DSH_PROBE_CWD = previousCwd;
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  process.env.ARCHIFY_DSH_PROBE_OUT = out;
  process.env.ARCHIFY_DSH_PROBE_CWD = scratch;
  delete process.env.ARCHIFY_DSH_PROBE_SKILLS;
  await apply({
    skills: {
      async list() {
        return [
          { name: 'archify', provider: 'archify-plugin', path: path.join(scratch, 'archify', 'SKILL.md') },
          { name: 'archify-pr', provider: 'archify-plugin', path: path.join(scratch, 'archify-pr', 'SKILL.md') },
        ];
      },
      async get(name) {
        return {
          name,
          provider: 'archify-plugin',
          path: path.join(scratch, name, 'SKILL.md'),
          resourceBase: { path: path.join(scratch, name) },
          content: `Bundled body for ${name}`,
        };
      },
    },
  });
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(result.skills.map((skill) => skill.name), ['archify', 'archify-pr']);
  assert.equal(result.definitions.archify.provider, 'archify-plugin');
  assert.equal(result.definitions['archify-pr'].provider, 'archify-plugin');
  assert.equal(
    result.definitions['archify-pr'].contentSha256,
    createHash('sha256').update('Bundled body for archify-pr').digest('hex'),
  );
});
