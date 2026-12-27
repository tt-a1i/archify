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
  const missingPaths = new Set();
  let unkeyedMissing = 0;
  const recordMissingPath = (filePath) => {
    if (typeof filePath === 'string' && filePath.length > 0) {
      missingPaths.add(path.normalize(path.resolve(filePath)));
    } else {
      unkeyedMissing += 1;
    }
  };
  const recordModuleNotFound = (error) => {
    const match = error?.message?.match(/Cannot find module '([^']+)'/);
    if (match) {
      recordMissingPath(match[1]);
      return;
    }
    recordMissingPath(error?.path);
  };
  const countMissingFiles = (files) => {
    let missing = 0;
    for (const file of files) {
      const fullPath = path.join(skillRoot, file);
      if (!fs.existsSync(fullPath)) {
        recordMissingPath(fullPath);
        missing += 1;
      }
    }
    return missing;
  };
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
    if (missing) recordModuleNotFound(error);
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
    ['Shared artifact runtime',
      'shared/markdown.mjs', 'shared/diagram-markup.mjs', 'shared/github-artifacts.mjs', 'shared/vendor/html-parser.mjs',
      'renderers/shared/svg-output.mjs', 'renderers/shared/svg-policy.mjs', 'renderers/shared/check-html.mjs', 'renderers/shared/native-output-check.mjs',
      'renderers/canvas/sanitize.mjs', 'renderers/canvas/check-canvas.mjs'],
    ['MCP server', 'mcp/server.mjs'],
    ['PR changes audit runtime',
      'bin/cli/changes-command.mjs', 'pr/preflight.mjs', 'pr/checks-touched.mjs', 'pr/errors.mjs'],
    ['Live preview runtime', 'bin/preview.mjs'],
    ['Visual-check runtime',
      'bin/visual-check.mjs', 'bin/visual-check-browser.mjs', 'bin/visual-check-canvas.mjs', 'bin/visual-check-constants.mjs',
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
      'references/authoring-contract.md', 'references/viewer-runtime.md', 'references/delivery-contract.md', 'references/open-canvas.md'],
    ['Architecture compare runtime and proof fixtures', 'delta/architecture-delta.mjs',
      'examples/checkout-platform.base.architecture.json', 'examples/checkout-platform.head.architecture.json'],
  ];
  for (const [label, ...files] of requiredFiles) {
    const missing = countMissingFiles(files);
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
    canvas: 'radial.canvas.json',
    explainer: 'delivery.explainer.json',
  };
  const expectedNativeTypes = Object.keys(examples).filter((type) => type !== 'explainer' && type !== 'canvas');
  const expectedSvgTypes = Object.keys(examples).filter((type) => type !== 'explainer');
  const expectedAllTypes = Object.keys(examples);

  // Verify the example renderer and its target manifest syntax/contents.
  const exampleRendererFiles = ['scripts/render-examples.mjs', 'scripts/example-targets.mjs'];
  const missingExampleRenderer = countMissingFiles(exampleRendererFiles);
  if (missingExampleRenderer > 0) {
    checks.push({ label: 'Example renderer', ok: false, missing: missingExampleRenderer });
  } else {
    try {
      const targetsModule = await import(`${pathToFileURL(path.join(skillRoot, 'scripts/example-targets.mjs')).href}?doctor=${Date.now()}`);
      const targets = targetsModule.EXAMPLE_TARGETS;
      if (!Array.isArray(targets) || targets.length === 0) {
        throw new Error('EXAMPLE_TARGETS must be a non-empty array');
      }
      const expectedOutputs = [
        'workflow-agent-tool-call-rendered.html',
        'sequence-cache-miss-request.html',
        'dataflow-product-analytics.html',
        'lifecycle-agent-run.html',
        'web-app-rendered.html',
        'erd-orders-rendered.html',
        'subscription-billing-rendered.html',
        'tree-payment-platform-rendered.html',
        'tree-archify-repository-rendered.html',
        'class-payments-rendered.html',
        'class-payment-processors-rendered.html',
        'timeline-payment-incident-rendered.html',
        'timeline-archify-dev-activity-rendered.html',
        'waterfall-checkout-request-rendered.html',
        'waterfall-example-rebuild-rendered.html',
        'drilldown-overview.html',
        'drilldown-platform.html',
        'drilldown-integrations.html',
        'drilldown-api-dataflow.html',
        'drilldown-api-sequence.html',
      ];
      const seenOutputs = new Set();
      for (const entry of targets) {
        if (!Array.isArray(entry) || entry.length !== 3 || entry.some((part) => typeof part !== 'string' || !part)) {
          throw new Error('EXAMPLE_TARGETS entries must be [type, input, output] string tuples');
        }
        const [mode, input, output] = entry;
        if (!expectedNativeTypes.includes(mode)) throw new Error(`unknown example target type "${mode}"`);
        if (!input.endsWith('.json') || !output.endsWith('.html')) {
          throw new Error(`invalid example target filenames: ${input} -> ${output}`);
        }
        if (seenOutputs.has(output)) throw new Error(`duplicate example target output "${output}"`);
        seenOutputs.add(output);
      }
      const missingOutputs = expectedOutputs.filter((output) => !seenOutputs.has(output));
      if (missingOutputs.length > 0) {
        throw new Error(`EXAMPLE_TARGETS missing expected outputs: ${missingOutputs.join(', ')}`);
      }
      const missingTargetInputs = countMissingFiles(
        [...new Set(targets.map(([, input]) => path.join('examples', input)))],
      );
      checks.push({
        label: missingTargetInputs === 0
          ? 'Example renderer'
          : `Example renderer (${missingTargetInputs} target input${missingTargetInputs === 1 ? '' : 's'} missing)`,
        ok: missingTargetInputs === 0,
        missing: missingTargetInputs,
      });
    } catch (error) {
      const missing = error.code === 'ERR_MODULE_NOT_FOUND';
      if (missing) recordModuleNotFound(error);
      checks.push({
        label: `Example renderer (${error.message})`,
        ok: false,
        missing: missing ? 1 : 0,
        invalid: missing ? 0 : 1,
        failureLabel: missing ? 'missing' : 'invalid',
      });
    }
  }

  // Verify the shared diagram type registry exports the expected 10 native, 11 svg, and 12 total types.
  const diagramTypesFile = path.join(skillRoot, 'renderers/shared/diagram-types.mjs');
  if (!fs.existsSync(diagramTypesFile)) {
    recordMissingPath(diagramTypesFile);
    checks.push({ label: 'Shared diagram type registry', ok: false, missing: 1 });
  } else {
    try {
      const typesModule = await import(`${pathToFileURL(diagramTypesFile).href}?doctor=${Date.now()}`);
      const native = typesModule.NATIVE_DIAGRAM_TYPES;
      const svgTypes = typesModule.SVG_DIAGRAM_TYPES;
      const all = typesModule.ALL_DIAGRAM_TYPES;
      const hasExactSet = (actual, expected) => Array.isArray(actual)
        && actual.length === expected.length
        && new Set(actual).size === expected.length
        && expected.every((item) => actual.includes(item));
      if (!hasExactSet(native, expectedNativeTypes)
        || !hasExactSet(svgTypes, expectedSvgTypes)
        || !hasExactSet(all, expectedAllTypes)) {
        throw new Error('diagram type registry does not match the expected 10 native / 11 svg / 12 total types');
      }
      checks.push({ label: 'Shared diagram type registry', ok: true, missing: 0 });
    } catch (error) {
      const missing = error.code === 'ERR_MODULE_NOT_FOUND';
      if (missing) recordModuleNotFound(error);
      checks.push({
        label: `Shared diagram type registry (${error.message})`,
        ok: false,
        missing: missing ? 1 : 0,
        invalid: missing ? 0 : 1,
        failureLabel: missing ? 'missing' : 'invalid',
      });
    }
  }

  const validators = 'renderers/shared/generated-validators.mjs';
  const missingValidators = countMissingFiles([validators, 'renderers/shared/generated-architecture.mjs']);
  let validatorModule = null;
  let validatorsValid = false;
  if (!missingValidators) {
    try {
      const module = await import(`${pathToFileURL(path.join(skillRoot, validators)).href}?doctor=${Date.now()}`);
      validatorsValid = Object.keys(examples).every((type) => typeof module[type] === 'function');
      if (validatorsValid) validatorModule = module;
    } catch {
      validatorsValid = false;
    }
  }
  checks.push({
    label: 'Standalone schema validators',
    ok: validatorsValid,
    missing: missingValidators,
    invalid: !missingValidators && !validatorsValid ? 1 : 0,
    failureLabel: missingValidators ? 'missing' : 'invalid',
  });

  for (const [type, example] of Object.entries(examples)) {
    const missing = countMissingFiles([
      path.join('renderers', type, `render-${type}.mjs`),
      path.join('schemas', `${type}.schema.json`),
      path.join('examples', example),
    ]);
    checks.push({
      label: `${type} renderer, schema, and example`,
      ok: missing === 0,
      missing,
    });
  }

  let draftGuide;
  let formatDraftGuide;
  const draftRuntimeFiles = ['bin/cli/draft-guide.mjs', 'bin/cli/text-budgets.mjs'];
  const missingDraftRuntime = countMissingFiles(draftRuntimeFiles);
  if (missingDraftRuntime > 0) {
    checks.push({ label: 'Draft guide runtime', ok: false, missing: missingDraftRuntime });
  } else {
    try {
      const draftModule = await import(`${pathToFileURL(path.join(skillRoot, 'bin/cli/draft-guide.mjs')).href}?doctor=${Date.now()}`);
      ({ draftGuide, formatDraftGuide } = draftModule);
      if (typeof draftGuide !== 'function' || typeof formatDraftGuide !== 'function') {
        throw new Error('draftGuide and formatDraftGuide exports are required');
      }
    } catch (error) {
      draftGuide = undefined;
      formatDraftGuide = undefined;
      const missing = error.code === 'ERR_MODULE_NOT_FOUND';
      if (missing) recordModuleNotFound(error);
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
      recordMissingPath(file);
      checks.push({ label, ok: false, missing: 1 });
      sharedDraftOk = false;
      continue;
    }
    try {
      const content = fs.readFileSync(file, 'utf8');
      if (parseJson) {
        const parsed = JSON.parse(content);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.$defs || typeof parsed.$defs !== 'object') {
          throw new Error('common.schema.json is missing $defs');
        }
      }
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

  if (draftGuide && sharedDraftOk) {
    let draftFailures = 0;
    for (const type of expectedNativeTypes) {
      try {
        const result = draftGuide(skillRoot, type);
        if (!result || result.ok !== true
          || !result.example || typeof result.example !== 'object' || Array.isArray(result.example)
          || !result.schema || typeof result.schema !== 'object' || Array.isArray(result.schema)
          || !result.definitions || typeof result.definitions !== 'object' || Array.isArray(result.definitions)) {
          throw new Error(`incomplete draft guide for "${type}"`);
        }
        if (result.schema.type !== 'object'
          || !result.schema.properties || typeof result.schema.properties !== 'object'
          || result.schema.properties.diagram_type?.const !== type
          || !Array.isArray(result.schema.required)) {
          throw new Error(`invalid ${type} schema structure or diagram_type`);
        }
        if (validatorModule && !validatorModule[type](result.example)) {
          const detail = validatorModule[type].errors?.[0];
          const reason = detail ? `${detail.instancePath || '/'} ${detail.message || 'is invalid'}`.trim() : 'schema validation failed';
          throw new Error(`invalid ${type} draft example (${reason})`);
        }
      } catch (error) {
        draftFailures += 1;
        const missing = error.code === 'ENOENT' || error.code === 'ERR_MODULE_NOT_FOUND';
        if (missing) {
          if (error.code === 'ERR_MODULE_NOT_FOUND') recordModuleNotFound(error);
          else recordMissingPath(error.path);
        }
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
      checks.push({ label: `Draft guide dependencies (${expectedNativeTypes.length} native types)`, ok: true, missing: 0 });
    }
  }

  const explainerRuntime = ['parse.mjs', 'validate.mjs', 'inline.mjs', 'sources.mjs', 'writing.mjs', 'diagrams.mjs', 'diagram-worker.mjs', 'prepare.mjs', 'patch.mjs', 'diff.mjs', 'revision.mjs', 'layout.mjs', 'render.mjs', 'check.mjs', 'browser-check.mjs', 'charts.mjs', 'chart-series.mjs', 'page-bundle.mjs', 'vendor/pele/core.js', 'vendor/pele/diagrams/pie.js', 'vendor/pele/diagrams/xychart.js', 'vendor/pele/diagrams/quadrantChart.js', 'vendor/pele/diagrams/sankey.js', 'vendor/pele/diagrams/radar.js', 'vendor/pele/diagrams/venn.js', 'reader.css', 'image.css', 'reader.js', 'chunks/chunk-export.js', 'chunks/chunk-viewer.js', 'chunks/chunk-walks.js', 'chunks/chunk-follow-ups.js', 'chunks/chunk-sources.js'];
  const missingExplainerRuntime = countMissingFiles([
    'bin/cli/explainer-input.mjs',
    ...explainerRuntime.map((file) => path.join('explainer', file)),
  ]);
  checks.push({label:'Explainer runtime and reader assets',ok:missingExplainerRuntime===0,missing:missingExplainerRuntime});

  const storyRuntime = ['cli.mjs','tool.mjs','output.mjs','svg-bake.mjs','component-stage.mjs','choreography-plan.mjs','story-primitives.mjs','story-svg.mjs','code-highlight.mjs','story-pptx.mjs','story-stage-html.mjs','story-stage-runtime.js','story-plan.mjs','story.js','story.css','story-audio.js','story-container.js','story-export.js','story-attachment.mjs','story-attachment.js','story-attachment.css','messages.json','scope-field.js','brand.svg','native-motion.js'];
  const missingStoryRuntime = countMissingFiles(storyRuntime.map((file) => path.join('story', file)));
  checks.push({label:'Story runtime and playback assets',ok:missingStoryRuntime===0,missing:missingStoryRuntime});

  console.log('Archify doctor\n');
  for (const check of checks) {
    console.log(`[${check.ok ? 'ok' : (check.failureLabel || 'missing')}] ${check.label}`);
  }

  const nodeFailed = checks[0].ok ? 0 : 1;
  const missingFiles = missingPaths.size + unkeyedMissing;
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
if (command === 'changes') {
  const { commandChanges } = await import('./cli/changes-command.mjs');
  process.exitCode = commandChanges(args);
} else if (command === 'doctor' && args.length === 0) {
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
