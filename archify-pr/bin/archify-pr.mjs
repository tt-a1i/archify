#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const START_INSTALL_URL = 'https://archify.si/start#install';
const PROJECT_INSTALL_COMMAND = 'npx -y skills@latest add https://archify.si --skill archify --copy';
const GLOBAL_INSTALL_COMMAND = 'npx -y skills@latest add https://archify.si --skill archify --global --copy';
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

function missingCore({ error, searched }) {
  const message = error
    ? `${error}. Install the archify core Skill or point ARCHIFY_BIN at its bin/archify.mjs.`
    : 'The archify core Skill was not found. Install it or point ARCHIFY_BIN at its bin/archify.mjs.';
  const supportedFixes = [
    `choose your explicit --agent flag and scope at ${START_INSTALL_URL} (use --skill archify to add the core Skill); inside agent sessions Skills CLI may skip prompts, so pass --global explicitly for global installs`,
    `project-scoped core install (run in the target repository; required for Devin on native Windows): ${PROJECT_INSTALL_COMMAND}`,
    `global core install (omit --global on native Windows for Devin): ${GLOBAL_INSTALL_COMMAND}`,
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
      `Choose your exact --agent flag and scope at ${START_INSTALL_URL} (with --skill archify).`,
      'Inside agent sessions Skills CLI may skip prompts, so pass the matching scope explicitly:',
      '  Project install (run in the target repository; required for Devin on native Windows):',
      `    ${PROJECT_INSTALL_COMMAND}`,
      '  Global install (omit --global on native Windows for Devin):',
      `    ${GLOBAL_INSTALL_COMMAND}`,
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
} else if (args.length === 1 && args[0] === '--review-guide') {
  // Follow the CLI itself, including an ARCHIFY_BIN symlink, as Node does for imports.
  const root = path.resolve(path.dirname(fs.realpathSync(resolved.core)), '..');
  const guide = path.join(root, 'references', 'pr-review.md');
  if (isFile(guide)) {
    console.log(guide);
  } else {
    console.error('archify-pr/review-guide-missing: expected the core PR guide at ' + guide);
    process.exitCode = 1;
  }
} else {
  const result = spawnSync(process.execPath, [resolved.core, ...args], { stdio: 'inherit' });
  if (result.error) {
    console.error(`archify-pr: could not start ${resolved.core}: ${result.error.message}`);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
}
