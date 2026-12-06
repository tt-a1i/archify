#!/usr/bin/env node

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cliPath = fileURLToPath(import.meta.url);
const skillRoot = path.resolve(path.dirname(cliPath), '..');

function loadCommandModules() {
  return Promise.all([
    import('./cli/runtime.mjs'),
    import('./cli/compare-command.mjs'),
    import('./cli/delivery-command.mjs'),
    import('./cli/artifact-commands.mjs'),
    import('./cli/browser-evidence.mjs'),
    import('./cli/finalize-command.mjs'),
    import('./cli/maintenance-commands.mjs'),
  ]);
}

async function commandDoctor() {
  const checks = [];
  const nodeMajor = Number.parseInt(process.versions.node.split('.')[0], 10);
  checks.push({
    label: `Node.js v${process.versions.node} (requires >=18)`,
    ok: nodeMajor >= 18,
    missing: 0,
    failureLabel: 'unsupported',
  });

  // An incomplete installation may have only this entry point. Keep the
  // diagnostic here so it can report missing command modules along with assets.
  try {
    await loadCommandModules();
  } catch (error) {
    const missing = error.code === 'ERR_MODULE_NOT_FOUND';
    checks.push({
      label: `CLI command modules (${error.message})`,
      ok: false,
      missing: missing ? 1 : 0,
      invalid: missing ? 0 : 1,
      failureLabel: missing ? 'missing' : 'invalid',
    });
  }

  const requiredFiles = [
    ['Core template', 'assets/template.html'],
    ['Example renderer', 'scripts/render-examples.mjs'],
    ['Live preview runtime', 'bin/preview.mjs'],
    ['Visual-check runtime',
      'bin/visual-check.mjs', 'bin/visual-check-browser.mjs', 'bin/visual-check-constants.mjs',
      'bin/visual-check-diagnostics.mjs', 'bin/visual-check-failure.mjs', 'bin/visual-check-metrics.mjs',
      'bin/visual-check-observation.mjs', 'bin/visual-check-paths.mjs', 'bin/visual-check-run.mjs',
      'bin/visual-check-state.mjs', 'bin/visual-check-transaction.mjs'],
    ['Finalize runtime', 'bin/finalize.mjs'],
    ['Output path safety runtime', 'renderers/shared/output-path.mjs'],
    ['Atomic output safety runtime', 'renderers/shared/atomic-output.mjs'],
    ['Physical path semantics runtime', 'renderers/shared/path-semantics.mjs'],
    ['Sidecar path naming runtime', 'renderers/shared/sidecar-path.mjs'],
    ['Portable path contract runtime', 'renderers/shared/portable-path.mjs'],
    ['Scenario recipe guide', 'recipes/scenarios.mjs'],
    ['Progressive authoring references',
      'references/authoring-contract.md', 'references/viewer-runtime.md', 'references/delivery-contract.md'],
    ['Architecture compare runtime and proof fixtures', 'delta/architecture-delta.mjs',
      'examples/checkout-platform.base.architecture.json', 'examples/checkout-platform.head.architecture.json'],
  ];
  for (const [label, ...files] of requiredFiles) {
    const missing = files.filter(file => !fs.existsSync(path.join(skillRoot, file))).length;
    checks.push({ label, ok: missing === 0, missing });
  }

  const examples = {
    architecture: 'web-app.architecture.json',
    workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json',
    dataflow: 'product-analytics.dataflow.json',
    lifecycle: 'agent-run.lifecycle.json',
    erd: 'orders.erd.json',
    tree: 'payment-platform.tree.json',
    class: 'payments.class.json',
    timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json',
    explainer: 'delivery.explainer.json',
  };

  const validators = path.join(skillRoot, 'renderers/shared/generated-validators.mjs');
  const validatorsExist = fs.existsSync(validators);
  let validatorsValid = false;
  if (validatorsExist) {
    try {
      const module = await import(`${pathToFileURL(validators).href}?doctor=${Date.now()}`);
      validatorsValid = Object.keys(examples).every((type) => typeof module[type] === 'function');
    } catch {
      validatorsValid = false;
    }
  }
  checks.push({
    label: 'Standalone schema validators',
    ok: validatorsValid,
    missing: validatorsExist ? 0 : 1,
    invalid: validatorsExist && !validatorsValid ? 1 : 0,
    failureLabel: validatorsExist ? 'invalid' : 'missing',
  });

  for (const [type, example] of Object.entries(examples)) {
    const required = [
      path.join(skillRoot, 'renderers', type, `render-${type}.mjs`),
      path.join(skillRoot, 'schemas', `${type}.schema.json`),
      path.join(skillRoot, 'examples', example),
    ];
    const missing = required.filter((file) => !fs.existsSync(file)).length;
    checks.push({
      label: `${type} renderer, schema, and example`,
      ok: missing === 0,
      missing,
    });
  }

  const explainerRuntime = ['parse.mjs', 'validate.mjs', 'inline.mjs', 'sources.mjs', 'writing.mjs', 'diagrams.mjs', 'prepare.mjs', 'patch.mjs', 'diff.mjs', 'revision.mjs', 'layout.mjs', 'render.mjs', 'check.mjs', 'browser-check.mjs', 'charts.mjs', 'page-bundle.mjs', 'vendor/pele/core.js', 'reader.css', 'reader.js'];
  const missingExplainerRuntime = explainerRuntime.filter(file => !fs.existsSync(path.join(skillRoot, 'explainer', file))).length;
  checks.push({label:'Explainer runtime and reader assets',ok:missingExplainerRuntime===0,missing:missingExplainerRuntime});

  const storyRuntime = ['cli.mjs','tool.mjs','output.mjs','svg-bake.mjs','component-stage.mjs','choreography-plan.mjs','story-svg.mjs','story-stage-html.mjs','story-stage-runtime.js','story-plan.mjs','story.js','story.css','story-audio.js','story-container.js','story-export.js','story-attachment.mjs','story-attachment.js','story-attachment.css','messages.json','scope-field.js','brand.svg','native-motion.js','vendor/html-parser.mjs'];
  const missingStoryRuntime = storyRuntime.filter(file => !fs.existsSync(path.join(skillRoot, 'story', file))).length;
  checks.push({label:'Story runtime and playback assets',ok:missingStoryRuntime===0,missing:missingStoryRuntime});

  console.log('Archify doctor\n');
  for (const check of checks) {
    console.log(`[${check.ok ? 'ok' : (check.failureLabel || 'missing')}] ${check.label}`);
  }

  const nodeFailed = checks[0].ok ? 0 : 1;
  const missingFiles = checks.reduce((count, check) => count + check.missing, 0);
  const invalidRuntime = checks.reduce((count, check) => count + (check.invalid || 0), 0);
  if (nodeFailed === 0 && missingFiles === 0 && invalidRuntime === 0) {
    console.log('\nArchify is ready.');
    return;
  }

  const problems = [];
  if (nodeFailed) problems.push('Node.js 18 or newer is required');
  if (missingFiles) problems.push(`${missingFiles} required file${missingFiles === 1 ? '' : 's'} missing`);
  if (invalidRuntime) problems.push(`${invalidRuntime} runtime check${invalidRuntime === 1 ? '' : 's'} failed`);
  console.error(`\nArchify is not ready: ${problems.join('; ')}.`);
  process.exitCode = 1;
}

// Only validate --with-layout may supply this internal path to a renderer.
// Strip inherited spellings before dispatch, including Windows case aliases.
for (const name of Object.keys(process.env)) {
  if (name.toUpperCase() === 'ARCHIFY_LAYOUT_REPORT_PATH') delete process.env[name];
}

const [command, ...args] = process.argv.slice(2);
if (command === 'doctor' && args.length === 0) {
  await commandDoctor();
} else {
  await dispatchCommand(command, args);
}

async function dispatchCommand(command, args) {
  let modules;
  try {
    modules = await loadCommandModules();
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      console.error(
        `Archify installation is incomplete: missing CLI command modules (${error.message}). `
        + `Run "node ${cliPath} doctor" or reinstall Archify.`,
      );
      process.exit(1);
    }
    throw error;
  }
  const [
    { COMMAND_USAGE, fail, rejectCliArgument, reportArtifactArgumentFailure, runNode, usage },
    { commandCompare },
    { commandDeliver },
    { commandCheck, commandExportSvg, commandPatch, commandPreview, commandRender, commandValidate },
    { commandBrowserCheck, commandVisualCheck },
    { commandFinalize },
    { commandBrands, commandDemo, commandExamples, commandGuide, commandMigrate },
  ] = modules;

  // Reuse the canonical help metadata rather than a separate help registry.
  // Only the sole --help form bypasses command argument parsing and operations.
  const soleCommandHelp = args.length === 1 && args[0] === '--help'
    && Object.hasOwn(COMMAND_USAGE, command);

  try {
    switch (soleCommandHelp ? '--help' : command) {
      case undefined:
      case '-h':
      case '--help':
      case 'help':
        console.log(usage());
        break;
      case 'start': {
        if (!args.length || args[0] === '--help' || args[0] === '-h') {
          console.log(`Usage: archify start ${COMMAND_USAGE.start}`);
          break;
        }
        const { startAnalysisView } = await import('../modules/code-analysis/bin/serve.mjs');
        const launchArgs = [...args];
        if (!launchArgs.includes('--out')) launchArgs.push('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'archify-' + createHash('sha256').update(path.resolve(args[0])).digest('hex').slice(0, 16) + '-')));
        let view;
        try { view = await startAnalysisView(launchArgs); }
        catch (error) { console.error(error.message); process.exitCode = error.exitCode === 2 ? 2 : 1; break; }
        const { url, delivered, out } = view;
        console.log(`Archify: ${url}\n${delivered ? `Diagram: ${delivered}\nOpen the URL, then click "Code Analysis" to analyze.` : `Analysis: ${path.join(out, 'analysis/repo.analysis.html')}\nOpen the URL to analyze the repository.`} Press Ctrl+C to stop.`);
        break;
      }
      case 'code-analysis': {
        // serve: deliver the authored diagram, serve it, analyze on click.
        // check: headless analysis with baseline, comparison and an exit code for CI.
        // task: an AI optimization task from a finished run, with an evidence check.
        const commands = { prepare: 'prepare.mjs', serve: 'serve.mjs', check: 'check.mjs', task: 'task.mjs', 'verify-change': 'verify-change.mjs', drift: 'drift.mjs', 'verify-drift': 'verify-drift.mjs', 'import-review': 'import-review.mjs' };
        if (!commands[args[0]]) {
          console.error(`archify code-analysis commands: prepare, serve, check, task, verify-change, drift, verify-drift, import-review.\n${usage()}`);
          process.exitCode = 1;
          break;
        }
        const result = runNode([path.join(skillRoot, 'modules', 'code-analysis', 'bin', commands[args[0]]), ...args.slice(1)]);
        if (result.error) throw result.error;
        process.exitCode = result.status ?? 1;
        break;
      }
      case 'render':
        commandRender(args);
        break;
      case 'story':
        await (await import('../story/cli.mjs')).commandStory(args);
        break;
      case 'compare':
        await commandCompare(args);
        break;
      case 'deliver':
        await commandDeliver(args);
        break;
      case 'patch':
        await commandPatch(args, cliPath);
        break;
      case 'finalize':
        await commandFinalize(args, cliPath);
        break;
      case 'preview':
        await commandPreview(args);
        break;
      case 'validate':
        await commandValidate(args);
        break;
      case 'export-svg':
        await commandExportSvg(args);
        break;
      case 'pr':
        await (await import('../pr/cli.mjs')).commandPr(args, { rejectCliArgument, usage });
        break;
      case 'migrate':
        await commandMigrate(args);
        break;
      case 'inspect':
        if (args[0] !== 'architecture') {
          rejectCliArgument('inspect is currently supported for architecture diagrams only.', {
            code: 'cli/unsupported-option',
            subject: { command: 'inspect', type: args[0] },
            supportedFixes: ['use an architecture diagram', args[0] === 'explainer'
              ? 'use validate explainer <input> --json to validate an explainer document'
              : 'use validate <type> <input.json> --layout-json for other diagram types'],
          });
        }
        await commandValidate([...args, '--layout-json'], { command: 'inspect' });
        break;
      case 'check':
        await commandCheck(args);
        break;
      case 'visual-check':
        await commandVisualCheck(args);
        break;
      case 'browser-check':
        await commandBrowserCheck(args);
        break;
      case 'guide':
        await commandGuide(args);
        break;
      case 'brands':
        await commandBrands(args);
        break;
      case 'examples':
        commandExamples(args);
        break;
      case 'doctor': {
        const unknown = args.find((arg) => arg.startsWith('--'));
        if (unknown) fail(`Unknown doctor option "${unknown}".`);
        fail(usage());
        break;
      }
      case 'demo':
        commandDemo(args);
        break;
      default:
        fail(`Unknown command "${command}".\n\n${usage()}`);
    }
  } catch (error) {
    if (!error.archifyArgument) throw error;
    if (['validate', 'deliver', 'finalize', 'inspect', 'patch', 'export-svg', 'pr', 'compare'].includes(command) && args.includes('--json')) {
      reportArtifactArgumentFailure(command, error);
    } else {
      fail(error.message);
    }
  }
}
