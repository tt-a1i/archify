#!/usr/bin/env node

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameEntry } from '../renderers/shared/path-semantics.mjs';
import { checkRenderOutputHtml } from '../renderers/shared/check-html.mjs';

export { checkRenderOutputHtml };

export function checkRenderOutputFile(input) {
  const file = input === '--stdin' ? '<stdin>' : path.resolve(input);
  let bytes;
  try {
    bytes = fs.readFileSync(input === '--stdin' ? 0 : file);
  } catch (error) {
    const failure = {
      ok: false,
      file,
      checks: [{ name: 'file_readable', ok: false, details: [error.message] }],
    };
    return { status: 1, stdout: '', stderr: `${JSON.stringify(failure, null, 2)}\n` };
  }

  const artifact = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
  const html = bytes.toString('utf8');
  const result = checkRenderOutputHtml(html, { file, artifact });
  return { status: result.ok ? 0 : 1, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: '' };
}

function main(input) {
  if (!input || input === '-h' || input === '--help') {
    console.error('Usage: node archify/scripts/check-render-output.mjs <diagram.html|--stdin>');
    return input ? 0 : 2;
  }

  const result = checkRenderOutputFile(input);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  // Let large receipts drain when stdout is piped.
  process.exitCode = main(process.argv[2]);
}
