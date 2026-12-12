#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const START_INSTALL_URL = 'https://archify.si/start#install';
const FALLBACK_INSTALL_COMMAND = 'npx -y skills@latest add https://archify.si --skill archify --copy';
const args = process.argv.slice(2);
const wantsJson = args.includes('--json');
const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '..');
const home = process.env.HOME || process.env.USERPROFILE || os.homedir();

function isFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function siblingCandidates() {
  return [path.resolve(skillRoot, '..', 'archify', 'bin', 'archify.mjs')];
}

function globalCandidates() {
  return [
    path.join(home, '.agents', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.codex', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.claude', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.cursor', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.config', 'devin', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.gemini', 'config', 'skills', 'archify', 'bin', 'archify.mjs'),
    path.join(home, '.gemini', 'antigravity', 'skills', 'archify', 'bin', 'archify.mjs'),
  ];
}

function resolveCore() {
  const explicit = process.env.ARCHIFY_BIN;
  if (explicit && explicit.trim()) {
    const resolved = path.resolve(explicit);
    if (!isFile(resolved)) {
      return {
        error: `ARCHIFY_BIN points to a missing archify CLI: ${resolved}`,
        searched: [resolved],
      };
    }
    return { core: resolved, searched: [resolved] };
  }
  const searched = [...siblingCandidates(), ...globalCandidates()];
  const core = searched.find(isFile);
  return core ? { core, searched } : { error: null, searched };
}

function inferInstallTarget() {
  const normalized = path.resolve(skillRoot);
  const resolvedHome = path.resolve(home);
  const exactGlobal = [
    [path.join(resolvedHome, '.claude', 'skills', 'archify-pr'), 'claude-code', true],
    [path.join(resolvedHome, '.codex', 'skills', 'archify-pr'), 'codex', true],
    [path.join(resolvedHome, '.cursor', 'skills', 'archify-pr'), 'cursor', true],
    [path.join(resolvedHome, '.config', 'devin', 'skills', 'archify-pr'), 'devin', process.platform !== 'win32'],
  ];
  for (const [candidate, agent, isGlobal] of exactGlobal) {
    if (normalized === path.resolve(candidate)) return { agent, isGlobal };
  }
  const parts = normalized.split(path.sep);
  const parentDir = parts.length >= 3 ? parts[parts.length - 3] : '';
  const skillsDir = parts.length >= 2 ? parts[parts.length - 2] : '';
  if (skillsDir === 'skills') {
    if (parentDir === '.claude') return { agent: 'claude-code', isGlobal: false };
    if (parentDir === '.codex') return { agent: 'codex', isGlobal: false };
    if (parentDir === '.cursor') return { agent: 'cursor', isGlobal: false };
    if (parentDir === '.devin') return { agent: 'devin', isGlobal: false };
  }
  return null;
}

function suggestedInstallCommand() {
  const inferred = inferInstallTarget();
  if (!inferred) return null;
  const scopeFlag = inferred.isGlobal ? ' --global' : '';
  return `npx -y skills@latest add https://archify.si --skill archify --agent ${inferred.agent}${scopeFlag} --copy --yes`;
}

function missingCore({ error, searched }) {
  const message = error
    ? `${error}. Install the archify core Skill or point ARCHIFY_BIN at its bin/archify.mjs.`
    : 'The archify core Skill was not found. Install it or point ARCHIFY_BIN at its bin/archify.mjs.';
  const exactCommand = suggestedInstallCommand();
  const supportedFixes = [
    exactCommand
      ? `install the core Skill for this agent and scope: ${exactCommand}`
      : `select your agent and scope at ${START_INSTALL_URL}, or run interactively: ${FALLBACK_INSTALL_COMMAND} (match archify-pr's scope; omit --global on native Windows for Devin)`,
    'set ARCHIFY_BIN to the absolute path of archify/bin/archify.mjs, then rerun',
  ];
  if (wantsJson) {
    console.log(JSON.stringify({
      schemaVersion: 1,
      ok: false,
      command: 'archify-pr',
      diagnostics: [{
        code: 'archify-pr/core-skill-missing',
        severity: 'error',
        message,
        evidence: { searched },
        supportedFixes,
      }],
    }, null, 2));
  } else {
    console.error([
      `archify-pr: ${message}`,
      '',
      ...(exactCommand
        ? ['Install the core Skill:', `  ${exactCommand}`]
        : [
            `Select your agent and scope at ${START_INSTALL_URL}, or run interactively:`,
            `  ${FALLBACK_INSTALL_COMMAND}`,
            '  (Match the same agent and scope as archify-pr; omit --global on native Windows for Devin.)',
          ]),
      '',
      'Or point at an existing checkout or installation:',
      '  ARCHIFY_BIN=/absolute/path/to/archify/bin/archify.mjs archify-pr <command>',
    ].join('\n'));
  }
  process.exitCode = 1;
}

const resolved = resolveCore();
if (!resolved.core) {
  missingCore(resolved);
} else {
  const result = spawnSync(process.execPath, [resolved.core, ...args], { stdio: 'inherit' });
  if (result.error) {
    console.error(`archify-pr: could not start ${resolved.core}: ${result.error.message}`);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
}
