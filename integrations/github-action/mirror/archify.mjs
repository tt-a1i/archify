#!/usr/bin/env node
import path from 'node:path';
import { CliExit, exitFrom, fail, reportArtifactArgumentFailure, runNode, skillRoot } from './cli/runtime.mjs';
import { commandCompare } from './cli/compare-command.mjs';
import { commandDeliver } from './cli/delivery-command.mjs';
import { commandExport } from './cli/export-command.mjs';

for (const name of Object.keys(process.env)) {
  if (name.toUpperCase() === 'ARCHIFY_LAYOUT_REPORT_PATH') delete process.env[name];
}
process.env.ARCHIFY_UPDATE_CHECK_DISABLED = '1';
const [command, ...args] = process.argv.slice(2);
const usage = 'archify-action: compare architecture, export-svg architecture, deliver architecture, code-analysis prepare --language ts|py|java|kotlin';
try {
  if (!command || command === '--help' || command === '-h'
    || (args.length === 1 && ['--help', '-h'].includes(args[0]))
    || (command === 'code-analysis' && args[0] === 'prepare' && args.length === 2
      && ['--help', '-h'].includes(args[1]))) console.log(usage);
  else if (command === 'code-analysis' && args[0] === 'prepare') {
    exitFrom(runNode([path.join(skillRoot, 'modules/code-analysis/bin/prepare.mjs'), ...args.slice(1)]));
  } else if (args[0] !== 'architecture') fail(usage);
  else if (command === 'compare') await commandCompare(args);
  else if (command === 'export-svg') await commandExport(args);
  else if (command === 'deliver') await commandDeliver(args);
  else fail(usage);
} catch (error) {
  if (error instanceof CliExit) process.exitCode = error.status;
  else if (error.archifyArgument && args.includes('--json')) reportArtifactArgumentFailure(command, error);
  else throw error;
}
