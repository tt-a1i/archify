#!/usr/bin/env node
// One analysis run in its own process, so the server's event loop stays free
// while the repository is read. Reads the analyzeRepository options as JSON on
// stdin and writes one JSON line: the receipt, or { status: 'error', diagnostics }.
// Used by serve.mjs; not a command of its own.
import { analyzeRepository } from '../overlay/page.mjs';
import { DiagnosticError } from '../core/index.mjs';
import { writeSync } from 'node:fs';

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let stage = 'prepare';
  try {
    // The lock owner creates the stage, so a late worker cannot recreate it.
    const result = analyzeRepository(JSON.parse(input), { createOutput: false, onStage(next) {
      stage = next;
      writeSync(2, 'archify-analysis-stage=' + stage + '\n');
    } });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const diagnostics = error instanceof DiagnosticError ? error.diagnostics
      : error instanceof RangeError && error.message === 'Invalid string length'
        ? [{ code: 'analysis/string-limit', severity: 'error', message: `Code Analysis exceeded the JavaScript string limit during ${stage}.`, subject: {}, evidence: { stage }, supportedFixes: ['narrow the analysis include patterns in the --config file and retry'] }]
        : [{ code: 'internal/unclassified', severity: 'error', message: error.message, subject: {}, evidence: { stage }, supportedFixes: [] }];
    process.stdout.write(`${JSON.stringify({ status: 'error', diagnostics })}\n`);
    process.exitCode = 1;
  }
});
