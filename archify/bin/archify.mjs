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
    import('./cli/dispatch.mjs'),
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
    ['Example renderer', 'scripts/render-examples.mjs', 'scripts/example-targets.mjs'],
    ['Shared diagram type registry', 'renderers/shared/diagram-types.mjs'],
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

  let draftGuide;
  const draftRuntimeFiles = ['bin/cli/draft-guide.mjs', 'bin/cli/text-budgets.mjs'];
  const missingDraftRuntime = draftRuntimeFiles.filter(file => !fs.existsSync(path.join(skillRoot, file))).length;
  if (missingDraftRuntime > 0) {
    checks.push({ label: 'Draft guide runtime', ok: false, missing: missingDraftRuntime });
  } else {
    try {
      ({ draftGuide } = await import(`${pathToFileURL(path.join(skillRoot, 'bin/cli/draft-guide.mjs')).href}?doctor=${Date.now()}`));
      if (typeof draftGuide !== 'function') throw new Error('draftGuide export is missing');
    } catch (error) {
      const missing = error.code === 'ERR_MODULE_NOT_FOUND';
      checks.push({
        label: `Draft guide runtime (${error.message})`,
        ok: false,
        missing: missing ? 1 : 0,
        invalid: missing ? 0 : 1,
        failureLabel: missing ? 'missing' : 'invalid',
      });
    }
  }

  let sharedDraftOk = true;
  for (const [label, relative, parseJson] of [
    ['Draft guide authoring defaults', 'references/authoring-defaults.md', false],
    ['Common schema definitions', 'schemas/common.schema.json', true],
  ]) {
    const file = path.join(skillRoot, relative);
    if (!fs.existsSync(file)) {
      checks.push({ label, ok: false, missing: 1 });
      sharedDraftOk = false;
      continue;
    }
    try {
      const content = fs.readFileSync(file, 'utf8');
      if (parseJson) JSON.parse(content);
    } catch (error) {
      checks.push({
        label: `${label} (${error.message})`,
        ok: false,
        missing: 0,
        invalid: 1,
        failureLabel: 'invalid',
      });
      sharedDraftOk = false;
    }
  }

  const nativeTypes = Object.keys(examples).filter((type) => type !== 'explainer');
  if (draftGuide && sharedDraftOk) {
    let draftFailures = 0;
    for (const type of nativeTypes) {
      try {
        const result = draftGuide(skillRoot, type);
        if (!result || result.ok !== true || !result.example || !result.schema || !result.definitions) {
          throw new Error(`incomplete draft guide for "${type}"`);
        }
      } catch (error) {
        draftFailures += 1;
        const missing = error.code === 'ENOENT' || error.code === 'ERR_MODULE_NOT_FOUND';
        checks.push({
          label: `Draft guide (${type}: ${error.message})`,
          ok: false,
          missing: missing ? 1 : 0,
          invalid: missing ? 0 : 1,
          failureLabel: missing ? 'missing' : 'invalid',
        });
      }
    }
    if (draftFailures === 0) {
      checks.push({ label: `Draft guide dependencies (${nativeTypes.length} native types)`, ok: true, missing: 0 });
    }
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
const env = { ...process.env };

const [command, ...args] = process.argv.slice(2);
if (command === 'doctor' && args.length === 0) {
  await commandDoctor();
} else {
  let runCli;
  try {
    ({ runCli } = await import('./cli/dispatch.mjs'));
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.error(
      `Archify installation is incomplete: missing CLI command modules (${error.message}). `
      + `Run "node ${cliPath} doctor" or reinstall Archify.`,
    );
    process.exitCode = 1;
  }
  if (runCli) {
    const result = await runCli([command, ...args], { env, subprocess: import.meta.main === false });
    if (result.status !== 0 || process.exitCode == null) {
      process.exitCode = result.status;
    }
  }
}
