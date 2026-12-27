import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractSvgs, parseXml } from './helpers/xml.mjs';
import {
  cli, deliveryProvenancePath, makeFakeOpeners, run,
  runFast, sha256, skillRoot, tmp,
} from './helpers/cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function visualEvidencePaths(file) {
  const base = file.replace(/\.html?$/i, '.visual-check');
  return {
    receipt: `${base}.json`,
    contactSheet: `${base}.html`,
    screenshots: [
      `${base}.1440x900.light.png`,
      `${base}.1440x900.dark.png`,
      `${base}.2048x1320.light.png`,
      `${base}.2048x1320.dark.png`,
    ],
  };
}

function copyInstalledSkill(target, sourceRoot = skillRoot) {
  fs.cpSync(sourceRoot, target, {
    recursive: true,
    filter(source) {
      const rel = path.relative(sourceRoot, source);
      return !rel.startsWith('.package-negative-')
        && !rel.split(path.sep).includes('node_modules')
        && rel !== 'test' && !rel.startsWith(`test${path.sep}`)
        // Another test creates this short-lived directory under skillRoot so
        // Ajv resolves from the checkout. Never copy a concurrently removed
        // test fixture into an installed-skill simulation.
        && !rel.startsWith('.validator-check-');
    },
  });
}

test('cli: help lists commands and diagram types', async () => {
  const result = await runFast(['--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /archify render <type>/);
  assert.match(result.stdout, /archify compare architecture <base\.json> <head\.json>/);
  assert.match(result.stdout, /archify deliver <type>/);
  assert.match(result.stdout, /archify finalize <type>/);
  assert.match(result.stdout, /archify preview <type>/);
  assert.match(result.stdout, /archify browser-check <output\.html>/);
  assert.match(result.stdout, /archify visual-check <output\.html>/);
  assert.match(result.stdout, /--open/);
  assert.match(result.stdout, /archify validate <type> <input\.json> .*\[--repo-root path\]/);
  assert.doesNotMatch(result.stdout, /architecture only/);
  assert.match(result.stdout, /archify guide \[scenario or question\]/);
  assert.match(result.stdout, /archify draft <type> --repo-root path --brief/);
  assert.match(result.stdout, /archify build --session file --patch/);
  assert.match(result.stdout, /--draft <native-type>/);
  assert.match(result.stdout, /archify doctor/);
  assert.match(result.stdout, /archify demo \[output-directory\]/);
  assert.match(result.stdout, /archify changes --base <sha> --head <sha> \[--first-parent\] \[--json\]/);
  // Kotlin question mode is supported (kotlin-static-lexical-v2), so help must not exclude it.
  assert.doesNotMatch(result.stdout, /question mode accepts Kotlin/);
  assert.match(result.stdout, /architecture, workflow, sequence, dataflow, lifecycle/);
});

test('cli: failed start removes only its own temporary output', () => {
  const scratch = fs.mkdtempSync(path.join(tmp, 'start-'));
  const env = { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch };
  const start = (...args) => run(['start', tmp, '--locale', 'invalid', ...args], { env });
  const failed = start();
  assert.equal(failed.status, 2, failed.stderr);
  assert.match(failed.stderr, /--locale/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const previous = path.join(scratch, 'previous.html');
  fs.writeFileSync(previous, 'previous');
  assert.equal(start('--out', scratch).status, 2);
  assert.equal(fs.readFileSync(previous, 'utf8'), 'previous');
});

test('cli: sole subcommand --help returns canonical usage without operations', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cli-help-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const global = await runFast(['--help'], { cwd: scratch });
  assert.equal(global.status, 0, global.stderr);
  const commands = ['render', 'compare', 'deliver', 'finalize', 'preview', 'validate',
    'migrate', 'inspect', 'draft', 'build', 'check', 'browser-check', 'visual-check', 'guide', 'brands',
    'examples', 'doctor', 'demo'];
  for (const command of commands) {
    const result = await runFast([command, '--help'], { cwd: scratch });
    assert.equal(result.status, 0, `${command}: ${result.stderr}`);
    assert.equal(result.stderr, '', command);
    assert.equal(result.stdout, global.stdout, `${command} uses canonical help bytes`);
    assert.deepEqual(fs.readdirSync(scratch), [], `${command} help creates no artifact or evidence`);
  }
});

test('cli: subcommand help keeps unknown and mixed arguments failing', async () => {
  const unknown = await runFast(['not-a-command', '--help']);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /Unknown command "not-a-command"/);
  const mixed = run(['visual-check', '--help', 'missing.html']);
  assert.equal(mixed.status, 1);
  assert.equal(mixed.stdout, '');
  assert.equal(mixed.stderr, 'Unknown visual-check option "--help".\n');
  const json = await runFast(['validate', '--help', '--json']);
  assert.equal(json.status, 2);
  assert.equal(json.stderr, '');
  const receipt = JSON.parse(json.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.stage, 'arguments');
  assert.equal(receipt.diagnostics[0].code, 'cli/unknown-option');
  assert.equal(receipt.diagnostics[0].subject.option, '--help');
  const bogus = run(['visual-check', '--bogus']);
  assert.equal(bogus.status, 1);
  assert.equal(bogus.stdout, '');
  assert.equal(bogus.stderr, 'Unknown visual-check option "--bogus".\n');
});

test('cli: doctor reports a complete installation is ready', () => {
  const result = run(['doctor']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\[ok\] Node\.js v\d+/);
  assert.match(result.stdout, /\[ok\] Core template/);
  assert.match(result.stdout, /\[ok\] Example renderer/);
  assert.match(result.stdout, /\[ok\] MCP server/);
  assert.match(result.stdout, /\[ok\] Live preview runtime/);
  assert.match(result.stdout, /\[ok\] Visual-check runtime/);
  assert.match(result.stdout, /\[ok\] Atomic output safety runtime/);
  assert.match(result.stdout, /\[ok\] Sidecar path naming runtime/);
  assert.match(result.stdout, /\[ok\] Finalize runtime/);
  assert.match(result.stdout, /\[ok\] Scenario recipe guide/);
  assert.match(result.stdout, /\[ok\] Shared diagram type registry/);
  assert.match(result.stdout, /\[ok\] Draft guide dependencies \(10 native types\)/);
  assert.match(result.stdout, /\[ok\] Progressive authoring references/);
  assert.match(result.stdout, /\[ok\] Architecture compare runtime and proof fixtures/);
  assert.match(result.stdout, /\[ok\] Standalone schema validators/);
  assert.match(result.stdout, /\[ok\] architecture renderer, schema, and example/);
  assert.match(result.stdout, /\[ok\] lifecycle renderer, schema, and example/);
  assert.match(result.stdout, /\[ok\] Story runtime and playback assets/);
  assert.match(result.stdout, /Archify is ready\./);
});

test('cli: doctor counts missing shared, Explainer and Story runtime files exactly once', () => {
  const installedRoot = path.join(tmp, 'missing-story-and-explainer-runtime');
  copyInstalledSkill(installedRoot);
  const filesIn = dir => fs.readdirSync(path.join(installedRoot, dir), { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.join(dir, entry.name));
  const files = [
    ...filesIn('story'),
    ...filesIn('shared'),
    path.join('shared', 'vendor', 'html-parser.mjs'),
    ...['check-html', 'native-output-check', 'svg-output', 'generated-architecture']
      .map(name => path.join('renderers', 'shared', name + '.mjs')),
    path.join('bin', 'cli', 'explainer-input.mjs'),
    ...filesIn('explainer'),
    ...filesIn(path.join('explainer', 'chunks')),
    path.join('explainer', 'vendor', 'pele', 'core.js'),
    ...filesIn(path.join('explainer', 'vendor', 'pele', 'diagrams')),
  ];
  assert.ok(files.includes(path.join('story', 'story-primitives.mjs')));
  assert.ok(files.includes(path.join('explainer', 'chunks', 'chunk-export.js')));
  assert.ok(files.includes(path.join('explainer', 'vendor', 'pele', 'diagrams', 'pie.js')));
  for (const file of files) fs.unlinkSync(path.join(installedRoot, file));
  const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], { cwd: installedRoot, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[missing\] Story runtime and playback assets/);
  assert.match(result.stdout, /\[missing\] Shared artifact runtime/);
  assert.match(result.stdout, /\[missing\] Standalone schema validators/);
  assert.match(result.stdout, /\[missing\] Explainer runtime and reader assets/);
  assert.match(result.stderr, new RegExp(`Archify is not ready: ${files.length} required files missing\\.`));
});

test('cli: doctor detects each missing visual-check runtime module exactly once', () => {
  const installedRoot = path.join(tmp, 'missing-visual-check-dependency');
  copyInstalledSkill(installedRoot);
  const bin = path.join(installedRoot, 'bin');
  const modules = fs.readdirSync(bin, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^visual-check.*\.mjs$/.test(entry.name));
  assert.ok(modules.length > 0);
  for (const { name } of modules) {
    const file = path.join(bin, name);
    fs.renameSync(file, `${file}.saved`);
    const result = spawnSync(process.execPath, [path.join(bin, 'archify.mjs'), 'doctor'], { cwd: installedRoot, encoding: 'utf8' });
    assert.equal(result.status, 1, name);
    assert.match(result.stdout, /\[missing\] Visual-check runtime/, name);
    assert.match(result.stderr, /1 required file missing\./, name);
    fs.renameSync(`${file}.saved`, file);
  }
});

test('cli: doctor identifies an incomplete installation', () => {
  const incompleteRoot = path.join(tmp, 'incomplete-skill');
  const incompleteBin = path.join(incompleteRoot, 'bin');
  fs.mkdirSync(incompleteBin, { recursive: true });
  fs.copyFileSync(cli, path.join(incompleteBin, 'archify.mjs'));

  const result = spawnSync(process.execPath, [path.join(incompleteBin, 'archify.mjs'), 'doctor'], {
    cwd: incompleteRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[missing\] CLI command modules/);
  assert.match(result.stdout, /\[missing\] Core template/);
  assert.match(result.stdout, /\[missing\] Scenario recipe guide/);
  assert.match(result.stdout, /\[missing\] workflow renderer, schema, and example/);
  assert.match(result.stderr, /Archify is not ready: \d+ required files? missing\./);
});

test('cli: doctor detects a missing CLI dependency or MCP server in an otherwise complete installation', () => {
  const installedRoot = path.join(tmp, 'missing-cli-dependency');
  copyInstalledSkill(installedRoot);
  for (const [relative, diagnostic] of [
    ['bin/cli/staging.mjs', /\[missing\] CLI command modules .*staging\.mjs/],
    ['bin/cli/changes-command.mjs', /\[missing\] PR changes audit runtime/],
    ['pr/preflight.mjs', /\[missing\] PR changes audit runtime/],
    ['mcp/server.mjs', /\[missing\] MCP server/],
  ]) {
    const file = path.join(installedRoot, relative);
    fs.renameSync(file, `${file}.saved`);
    const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
      cwd: installedRoot, encoding: 'utf8',
    });
    fs.renameSync(`${file}.saved`, file);
    assert.equal(result.status, 1, relative);
    assert.match(result.stdout, diagnostic);
    assert.match(result.stdout, /\[ok\] Core template/);
    assert.match(result.stderr, /Archify is not ready: 1 required file missing\./);
  }
});

test('cli: non-doctor commands report a clear reinstall hint when CLI modules are missing', () => {
  const incompleteRoot = path.join(tmp, 'incomplete-skill-non-doctor');
  const incompleteBin = path.join(incompleteRoot, 'bin');
  fs.mkdirSync(incompleteBin, { recursive: true });
  fs.copyFileSync(cli, path.join(incompleteBin, 'archify.mjs'));

  const result = spawnSync(process.execPath, [path.join(incompleteBin, 'archify.mjs'), '--help'], {
    cwd: incompleteRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Archify installation is incomplete: missing CLI command modules/);
  assert.match(result.stderr, /reinstall Archify/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND\n\s+at /);
});

test('cli: doctor rejects a corrupt standalone validator', () => {
  const corruptRoot = path.join(tmp, 'corrupt-skill');
  copyInstalledSkill(corruptRoot);
  fs.writeFileSync(path.join(corruptRoot, 'renderers/shared/generated-validators.mjs'), 'export const workflow = ;\n');

  const result = spawnSync(process.execPath, [path.join(corruptRoot, 'bin/archify.mjs'), 'doctor'], {
    cwd: corruptRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[invalid\] Standalone schema validators/);
  assert.match(result.stderr, /Archify is not ready: 1 runtime check failed\./);
});

test('cli: doctor detects missing or invalid draft guide dependencies', () => {
  const cases = [
    {
      name: 'missing draft-guide.mjs',
      mutate: (root) => fs.unlinkSync(path.join(root, 'bin/cli/draft-guide.mjs')),
      stdout: /\[missing\] Draft guide runtime/,
      stderr: /1 required file missing\./,
    },
    {
      name: 'missing authoring-defaults.md',
      mutate: (root) => fs.unlinkSync(path.join(root, 'references/authoring-defaults.md')),
      stdout: /\[missing\] Draft guide authoring defaults/,
      stderr: /1 required file missing\./,
    },
    {
      name: 'missing common.schema.json',
      mutate: (root) => fs.unlinkSync(path.join(root, 'schemas/common.schema.json')),
      stdout: /\[missing\] Common schema definitions/,
      stderr: /1 required file missing\./,
    },
    {
      name: 'missing architecture draft example',
      mutate: (root) => fs.unlinkSync(path.join(root, 'examples/web-app-grid.architecture.json')),
      stdout: /\[missing\] Draft guide \(architecture:/,
      stderr: /1 required file missing\./,
    },
    {
      name: 'missing lifecycle draft example',
      mutate: (root) => fs.unlinkSync(path.join(root, 'examples/deployment-release.lifecycle.json')),
      stdout: /\[missing\] Draft guide \(lifecycle:/,
      stderr: /1 required file missing\./,
    },
    {
      name: 'corrupt common.schema.json',
      mutate: (root) => fs.writeFileSync(path.join(root, 'schemas/common.schema.json'), '{not-json'),
      stdout: /\[invalid\] Common schema definitions/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'missing section in authoring-defaults.md',
      mutate: (root) => fs.writeFileSync(path.join(root, 'references/authoring-defaults.md'), '# empty\n'),
      stdout: /\[invalid\] Draft guide \(architecture: Missing authoring defaults/,
      stderr: /10 runtime checks failed\./,
    },
  ];
  for (const entry of cases) {
    const installedRoot = path.join(tmp, `draft-${entry.name.replace(/[^a-z0-9]+/gi, '-')}`);
    copyInstalledSkill(installedRoot);
    entry.mutate(installedRoot);
    const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
      cwd: installedRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, entry.name);
    assert.match(result.stdout, entry.stdout, entry.name);
    assert.match(result.stderr, entry.stderr, entry.name);
    assert.doesNotMatch(result.stdout, /Archify is ready\./, entry.name);
  }
});

test('cli: doctor deduplicates missing shared files across checks', () => {
  // Sequence shares its example between the demo and first-draft guide.
  for (const relative of ['examples/cache-miss-request.sequence.json', 'schemas/sequence.schema.json']) {
    const installedRoot = path.join(tmp, `dedup-${relative.replace(/[^a-z0-9]+/gi, '-')}`);
    copyInstalledSkill(installedRoot);
    fs.unlinkSync(path.join(installedRoot, relative));
    const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
      cwd: installedRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, relative);
    assert.match(result.stdout, /\[missing\] sequence renderer, schema, and example/, relative);
    assert.match(result.stdout, /\[missing\] Draft guide \(sequence:/, relative);
    assert.match(result.stderr, /Archify is not ready: 1 required file missing\./, relative);
    assert.doesNotMatch(result.stdout, /Archify is ready\./, relative);
  }
});

test('cli: doctor detects a missing non-primary EXAMPLE_TARGETS input', () => {
  const installedRoot = path.join(tmp, 'missing-example-target-input');
  copyInstalledSkill(installedRoot);
  fs.unlinkSync(path.join(installedRoot, 'examples/subscription-billing.erd.json'));
  const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[missing\] Example renderer \(1 target input missing\)/);
  assert.match(result.stderr, /Archify is not ready: 1 required file missing\./);
  assert.doesNotMatch(result.stdout, /Archify is ready\./);
});

test('cli: doctor rejects corrupt draft guide exports, examples, schemas, and registries', () => {
  const cases = [
    {
      name: 'missing formatDraftGuide export',
      mutate: (root) => {
        const file = path.join(root, 'bin/cli/draft-guide.mjs');
        fs.writeFileSync(file, 'export function draftGuide() { return { ok: true }; }\n');
      },
      stdout: /\[invalid\] Draft guide runtime/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'empty object draft example',
      mutate: (root) => {
        fs.writeFileSync(path.join(root, 'examples/web-app-grid.architecture.json'), '{}');
      },
      stdout: /\[invalid\] Draft guide \(architecture: invalid architecture draft example/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'empty object schema',
      mutate: (root) => {
        fs.writeFileSync(path.join(root, 'schemas/erd.schema.json'), '{}');
      },
      stdout: /\[invalid\] Draft guide \(erd: invalid erd schema structure/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'incomplete diagram-types registry',
      mutate: (root) => {
        fs.writeFileSync(
          path.join(root, 'renderers/shared/diagram-types.mjs'),
          "export const NATIVE_DIAGRAM_TYPES = ['architecture']; export const ALL_DIAGRAM_TYPES = ['architecture', 'explainer'];\n",
        );
      },
      stdout: /\[invalid\] Shared diagram type registry/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'empty example-targets manifest',
      mutate: (root) => {
        fs.writeFileSync(path.join(root, 'scripts/example-targets.mjs'), 'export const EXAMPLE_TARGETS = [];\n');
      },
      stdout: /\[invalid\] Example renderer/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'syntax error in example-targets manifest',
      mutate: (root) => {
        fs.writeFileSync(path.join(root, 'scripts/example-targets.mjs'), 'export const EXAMPLE_TARGETS = ;\n');
      },
      stdout: /\[invalid\] Example renderer/,
      stderr: /1 runtime check failed\./,
    },
    {
      name: 'dropped bundled target in example-targets manifest',
      mutate: (root) => {
        const targetPath = path.join(root, 'scripts/example-targets.mjs');
        const original = fs.readFileSync(targetPath, 'utf8');
        const dropped = original.replace(/\s*\['erd', 'subscription-billing\.erd\.json', 'subscription-billing-rendered\.html'\],\r?\n/, '\n');
        assert.notEqual(dropped, original);
        fs.writeFileSync(targetPath, dropped);
      },
      stdout: /\[invalid\] Example renderer \(EXAMPLE_TARGETS missing expected outputs: subscription-billing-rendered\.html\)/,
      stderr: /1 runtime check failed\./,
    },
  ];
  for (const entry of cases) {
    const installedRoot = path.join(tmp, `corrupt-${entry.name.replace(/[^a-z0-9]+/gi, '-')}`);
    copyInstalledSkill(installedRoot);
    entry.mutate(installedRoot);
    const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
      cwd: installedRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, entry.name);
    assert.match(result.stdout, entry.stdout, entry.name);
    assert.match(result.stderr, entry.stderr, entry.name);
    assert.doesNotMatch(result.stdout, /Archify is ready\./, entry.name);
  }
});

test('cli: doctor rejects an unreadable draft guide dependency', (t) => {
  const installedRoot = path.join(tmp, 'draft-unreadable-defaults');
  copyInstalledSkill(installedRoot);
  const defaultsPath = path.join(installedRoot, 'references/authoring-defaults.md');
  fs.chmodSync(defaultsPath, 0o000);
  try {
    let blockedByPermissions = false;
    try {
      fs.readFileSync(defaultsPath, 'utf8');
    } catch {
      blockedByPermissions = true;
    }
    if (!blockedByPermissions) {
      t.skip('chmod 000 does not block readFileSync in this environment');
      return;
    }
    const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'doctor'], {
      cwd: installedRoot,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\[invalid\] Draft guide authoring defaults/);
    assert.match(result.stderr, /Archify is not ready: 1 runtime check failed\./);
    assert.doesNotMatch(result.stdout, /Archify is ready\./);
  } finally {
    fs.chmodSync(defaultsPath, 0o600);
  }
});

test('cli: examples renders from an installed skill', () => {
  const installedRoot = path.join(tmp, 'installed-skill');
  copyInstalledSkill(installedRoot);

  const result = spawnSync(process.execPath, [path.join(installedRoot, 'bin/archify.mjs'), 'examples'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  for (const output of [
    'workflow-agent-tool-call-rendered.html',
    'sequence-cache-miss-request.html',
    'dataflow-product-analytics.html',
    'lifecycle-agent-run.html',
    'web-app-rendered.html',
    'drilldown-overview.html',
    'drilldown-api-sequence.html',
  ]) {
    assert.equal(fs.existsSync(path.join(installedRoot, 'examples', output)), true, output);
  }
});

test('cli: argument-free commands reject trailing arguments', async () => {
  for (const command of ['examples', 'doctor']) {
    const extra = await runFast([command, 'ignored-extra']);
    assert.equal(extra.status, 2, command);
    assert.match(extra.stderr, /Usage:/, command);

    const unknown = await runFast([command, '--bogus']);
    assert.equal(unknown.status, 2, command);
    assert.match(unknown.stderr, new RegExp(`Unknown ${command} option "--bogus"`), command);
  }
});

test('cli: guide --draft loads the packaged schema and example for each native type', async () => {
  for (const type of ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall']) {
    const result = await runFast(['guide', '--draft', type, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const guide = JSON.parse(result.stdout);
    assert.equal(guide.example.diagram_type, type);
    assert.equal(guide.schema.properties.diagram_type.const, type);
    assert.ok(guide.textBudgets.title > 0 && guide.instructions && guide.checklist);
    // Some authors read only the first 600 characters of one JSON field.
    for (const field of [result.stdout, guide.checklist, guide.instructions]) {
      const opening = field.slice(0, 600);
      assert.match(opening, /complete behavior/i, type);
      assert.match(opening, /guard|failure/i, type);
      assert.match(opening, /outcome/i, type);
      assert.match(opening, /sublabel/, type);
      assert.match(opening, /cards/, type);
    }
    if (type === 'sequence') {
      const plain = await runFast(['guide', '--draft', type]);
      assert.equal(plain.status, 0, plain.stderr);
      for (const text of [plain.stdout, guide.instructions, guide.checklist]) {
        const opening = text.slice(0, 600);
        assert.match(opening, /complete behavior/i);
        assert.match(opening, /28[–-]36\s*px/);
        assert.match(opening, /notes?/i);
        assert.match(opening, /phases?/i);
        assert.match(opening, /variant:\s*"return"/);
        assert.match(opening, /dashed.*async/);
        assert.match(opening, /activations/);
        assert.match(opening, /\bsynchronous/);
      }
    }
  }
  for (const args of [['explainer'], ['architecture', '--lang', 'en'], ['workflow', 'extra']]) {
    assert.equal((await runFast(['guide', '--draft', ...args])).status, 2);
  }
});

test('cli: guide lists all scenario recipes by diagram type', async () => {
  const result = await runFast(['guide']);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Archify scenario recipes \(17\)/);
  for (const type of ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall']) {
    assert.match(result.stdout, new RegExp(`\\[${type}\\]`));
  }
});

test('cli: guide recommends a scenario as structured json', async () => {
  const result = await runFast(['guide', 'Show an API request with Redis cache miss', '--json']);

  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.lang, 'en');
  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.recommendation.id, 'api-request');
  assert.equal(parsed.recommendation.type, 'sequence');
});

test('cli: guide detects Chinese and explains the recommendation boundary', async () => {
  const result = await runFast(['guide', '展示 Kafka topic 消费者组和死信队列']);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /推荐: 事件流拓扑  \[dataflow\]/);
  assert.match(result.stdout, /不要这样用:/);
  assert.match(result.stdout, /必须包含:/);
  assert.match(result.stdout, /可直接复制的提示词:/);
});

test('cli: guide works from an installed skill without node_modules', () => {
  const installedRoot = path.join(tmp, 'installed-guide-skill');
  copyInstalledSkill(installedRoot);
  const installedCli = path.join(installedRoot, 'bin/archify.mjs');

  const result = spawnSync(process.execPath, [installedCli, 'guide', 'incident-runbook', '--json'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).recommendation.id, 'incident-runbook');
});

test('cli: guide returns repair steps, via semantics, and viewport checks as JSON', async () => {
  const result = await runFast(['guide', 'viewport overflow', '--json']);
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.recommendation.id, 'layout-repair');
  assert.equal(parsed.confidence, 'high');
  assert.ok(parsed.matchedSignals.includes('viewport overflow'));
  const prompt = parsed.recommendation.prompt;
  assert.match(prompt, /schema.*overlap.*direction.*crossings.*labels/s);
  assert.match(prompt, /\[start, \.\.\.via, end\]/);
  assert.match(prompt, /absolute.*\[x, y\]/);
  assert.match(prompt, /1440×900.*1600×1000.*1920×1080.*2048×1320/);
  assert.match(prompt, /scrollWidth <= window\.innerWidth/);
  assert.match(prompt, /Reader-declared readable vertical page scroll/);
  assert.match(prompt, /finalize.*diagnostics\[\].*supportedFixes/);
  assert.match(prompt, /standalone validate only for focused diagnosis/);
  assert.doesNotMatch(prompt, /validate after (every|each) edit/i);
});

test('cli: guide prints localized repair advice, including an explicit language override', async () => {
  for (const args of [
    ['guide', '视口溢出，标签重叠，修复顺序'],
    ['guide', 'how do via waypoints work', '--lang', 'zh'],
  ]) {
    const result = await runFast(args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /推荐: 布局修复/);
    assert.match(result.stdout, /schema.*重叠.*方向.*交叉.*标签/s);
    assert.match(result.stdout, /\[start, \.\.\.via, end\]/);
    assert.match(result.stdout, /Reader 已达到投影文字下限并接受可读的页面纵向滚动/);
    assert.match(result.stdout, /finalize/);
    assert.match(result.stdout, /仅在定向诊断时单独运行 validate/);
    assert.doesNotMatch(result.stdout, /每次修改后(?:运行\s*)?validate/);
  }
});

test('cli: demo creates a ready-to-open diagram in a chosen directory', () => {
  const outputDirectory = path.join(tmp, 'my-demo');
  const output = path.join(outputDirectory, 'archify-demo.html');
  const result = run(['demo', outputDirectory]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(output), true);
  assert.match(fs.readFileSync(output, 'utf8'), /Sample Web App Diagram/);
  assert.match(result.stdout, new RegExp(`Demo ready: ${output.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(result.stdout, /Next: open the HTML in your browser/);
  assert.match(result.stdout, /archify render architecture/);
});

test('cli: demo defaults to the current directory', () => {
  const workingDirectory = path.join(tmp, 'default-demo');
  fs.mkdirSync(workingDirectory);
  const result = run(['demo'], { cwd: workingDirectory });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(workingDirectory, 'archify-demo.html')), true);
});

test('cli: demo rejects a mistyped option without creating an output directory', async () => {
  const workingDirectory = path.join(tmp, 'demo-option-guard');
  fs.mkdirSync(workingDirectory);

  const result = await runFast(['demo', '--typo'], { cwd: workingDirectory });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown demo option "--typo"/);
  assert.deepEqual(fs.readdirSync(workingDirectory), []);
});

test('cli: render writes a diagram html file', async () => {
  const out = path.join(tmp, 'workflow.html');
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const result = await runFast(['render', 'workflow', input, out]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(out), true);
  assert.match(fs.readFileSync(out, 'utf8'), /Agent Tool Call Workflow/);
});

test('cli: visual-check returns a skipped receipt with exit 2 when Chrome is unavailable', () => {
  const out = path.join(tmp, 'visual-check-skipped.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const missingChrome = path.join(tmp, 'missing-chrome');
  const result = run(['visual-check', out, '--json'], {
    env: { ...process.env, ARCHIFY_CHROME: missingChrome },
  });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, 'skipped');
  assert.equal(receipt.evidenceKind, 'automated-browser');
  assert.equal(receipt.visualReview, 'pending');
  assert.equal(receipt.chrome.status, 'unavailable');
  assert.equal(fs.existsSync(out.replace(/\.html$/, '.visual-check.json')), true);
});

test('cli: browser-check returns deterministic evidence without requesting perceptual review', () => {
  const out = path.join(tmp, 'browser-check-skipped.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const missingChrome = path.join(tmp, 'missing-browser-check-chrome');
  const result = run(['browser-check', out, '--json'], {
    env: { ...process.env, ARCHIFY_CHROME: missingChrome },
  });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.command, 'browser-check');
  assert.equal(receipt.status, 'skipped');
  assert.equal(receipt.evidenceKind, 'automated-browser');
  assert.equal(receipt.visualReview, 'not-requested');
  assert.equal(receipt.captures.status, 'not-requested');
  assert.equal(receipt.chrome.status, 'unavailable');
  assert.equal(fs.existsSync(out.replace(/\.html$/, '.browser-check.json')), true);
  assert.equal(fs.existsSync(out.replace(/\.html$/, '.browser-check.contact.png')), false);
});

test('cli: finalize emits one compact receipt and keeps complete stage evidence in its sidecar', () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const out = path.join(tmp, 'finalize-skipped.html');
  const outDir = path.join(tmp, 'finalize-skipped-evidence');
  const missingChrome = path.join(tmp, 'missing-finalize-chrome');
  const result = run([
    'finalize', 'architecture', input, out,
    '--quality', 'showcase', '--json', '--out-dir', outDir,
  ], { env: { ...process.env, ARCHIFY_CHROME: missingChrome } });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal(result.stdout.trim().split('\n').length, 1, 'agent stdout stays compact');
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, 'skipped');
  assert.equal(summary.failedStage, 'browser-check');
  assert.deepEqual(summary.gates, {
    validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'skipped',
  });
  assert.equal(summary.visualReview, 'not-requested');
  assert.equal(summary.evidence.receipt, path.join(outDir, 'finalize-skipped.finalize.json'));
  assert.equal(summary.evidence.summaryReceipt, path.join(outDir, 'finalize-skipped.finalize-summary.json'));
  assert.equal(summary.evidence.browserCheckReceipt, path.join(outDir, 'finalize-skipped.browser-check.json'));
  const full = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
  assert.equal(full.stages.validate.receipt.validation.checkCount, 9);
  assert.equal(full.stages['browser-check'].receipt.status, 'skipped');
  const persistedSummary = JSON.parse(fs.readFileSync(summary.evidence.summaryReceipt, 'utf8'));
  assert.deepEqual(persistedSummary, summary);
  assert.equal('stages' in persistedSummary, false);
  assert.equal(fs.existsSync(out), true, 'verified delivery remains available when browser evidence is skipped');
});

test('cli: visual-check summary preserves skipped and failed evidence without claiming image review', () => {
  const out = path.join(tmp, 'visual-summary.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const outDir = path.join(tmp, 'visual-summary-evidence');
  const result = run(['visual-check', out, '--summary', '--out-dir', outDir], {
    env: { ...process.env, ARCHIFY_CHROME: path.join(tmp, 'summary-missing-chrome') },
  });
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal(result.stdout.trim().split('\n').length, 1);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, 'skipped');
  assert.equal(summary.visualReview, 'pending');
  assert.deepEqual(summary.evidence.screenshots, []);
  const full = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
  assert.deepEqual(summary.artifact, full.artifact);
  assert.deepEqual(summary.diagnostics, full.diagnostics);
  assert.equal(summary.checks.containment, full.containment.status);
  assert.equal(summary.evidence.receipt, path.join(outDir, 'visual-summary.visual-check.json'));

  const failure = run(['visual-check', path.join(tmp, 'summary-missing.html'), '--summary']);
  assert.equal(failure.status, 1);
  const failedSummary = JSON.parse(failure.stdout);
  assert.equal(failedSummary.status, 'fail');
  assert.equal(failedSummary.visualReview, 'pending');
  assert.ok(failedSummary.diagnostics.length > 0);
  assert.deepEqual(failedSummary.evidence.screenshots, []);
  assert.equal(failedSummary.evidence.receipt, undefined, 'an unpublished receipt must not be linked');
});

test('cli: visual-check --out-dir writes the receipt into that directory, not beside the artifact', () => {
  const out = path.join(tmp, 'visual-check-outdir.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const missingChrome = path.join(tmp, 'missing-chrome-outdir');
  const outDir = path.join(tmp, 'visual-check-outdir-evidence');
  const result = run(['visual-check', out, '--json', '--out-dir', outDir], {
    env: { ...process.env, ARCHIFY_CHROME: missingChrome },
  });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, 'skipped');
  assert.equal(fs.existsSync(path.join(outDir, 'visual-check-outdir.visual-check.json')), true);
  assert.equal(fs.existsSync(out.replace(/\.html$/, '.visual-check.json')), false, 'no receipt should land beside the artifact when --out-dir is set');
});

test('cli: visual-check --out-dir redirects failed provenance evidence', () => {
  const out = path.join(tmp, 'visual-check-outdir-provenance.html');
  const outDir = path.join(tmp, 'visual-check-outdir-provenance-evidence');
  fs.writeFileSync(out, '<!doctype html><html><body>not delivered</body></html>');

  const result = run(['visual-check', out, '--json', '--require-provenance', '--out-dir', outDir]);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, 'fail');
  assert.equal(receipt.sidecars.directory, outDir);
  assert.match(receipt.diagnostics[0].code, /^delivery\/provenance-/);
  assert.equal(fs.existsSync(path.join(outDir, 'visual-check-outdir-provenance.visual-check.json')), true);
  assert.equal(fs.existsSync(out.replace(/\.html$/, '.visual-check.json')), false);
});

test('cli: visual-check rejects an invalid raw --out-dir before filesystem mutation', () => {
  const workingDirectory = path.join(tmp, 'visual-check-invalid-raw-outdir');
  fs.mkdirSync(workingDirectory);
  const out = path.join(workingDirectory, 'artifact.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const before = fs.readdirSync(workingDirectory).sort();
  const invalidOutDir = process.platform === 'win32'
    ? `${path.parse(workingDirectory).root.slice(0, 2)}evidence`
    : path.join(workingDirectory, 'x'.repeat(256));
  const normalizedMutation = process.platform === 'win32'
    ? path.join(workingDirectory, 'evidence')
    : invalidOutDir;
  const missingChrome = path.join(workingDirectory, 'missing-chrome');

  const result = run([
    'visual-check', out, '--json', '--out-dir', invalidOutDir,
  ], {
    cwd: workingDirectory,
    env: { ...process.env, ARCHIFY_CHROME: missingChrome },
  });

  assert.equal(result.status, 1, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.command, 'visual-check');
  assert.equal(receipt.diagnostics[0].code, 'output/native-path-syntax');
  assert.equal(receipt.diagnostics[0].subject.output, invalidOutDir);
  assert.deepEqual(fs.readdirSync(workingDirectory).sort(), before);
  assert.equal(fs.existsSync(normalizedMutation), false);
  const evidence = visualEvidencePaths(out);
  assert.equal(fs.existsSync(evidence.receipt), false);
  assert.equal(fs.existsSync(evidence.contactSheet), false);
  assert.equal(evidence.screenshots.every((file) => !fs.existsSync(file)), true);
});

test('cli: visual-check rejects --out-dir with no value', () => {
  const out = path.join(tmp, 'visual-check-outdir-missing-value.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const result = run(['visual-check', out, '--out-dir']);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--out-dir requires a directory path/);
});

test('cli: visual-check describes human output as automated browser evidence, not visual approval', () => {
  const out = path.join(tmp, 'visual-check-browser-evidence.html');
  fs.writeFileSync(out, '<!doctype html><html><body>delivered</body></html>');
  const missingChrome = path.join(tmp, 'missing-browser-evidence-chrome');
  const result = run(['visual-check', out], {
    env: { ...process.env, ARCHIFY_CHROME: missingChrome },
  });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.match(result.stdout, /automated browser evidence skipped:/i);
  assert.match(result.stdout, /perceptual visual review pending/i);
  assert.doesNotMatch(result.stdout, /^visual-check skipped:/m);
});

test('cli: visual-check keeps automated and perceptual claims separate on input failure', () => {
  const result = run(['visual-check', path.join(tmp, 'missing-browser-evidence.html')]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /automated browser evidence failed:/i);
  assert.match(result.stderr, /perceptual visual review pending/i);
  assert.doesNotMatch(result.stderr, /^visual-check failed:/m);
});

test('cli: deliver atomically writes a checked artifact and structured receipt', async () => {
  const out = path.join(tmp, 'delivered-workflow.html');
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const result = await runFast(['deliver', 'workflow', input, out, '--quality', 'showcase', '--json']);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(out), true);
  assert.match(fs.readFileSync(out, 'utf8'), /Agent Tool Call Workflow/);

  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.command, 'deliver');
  assert.equal(receipt.type, 'workflow');
  assert.equal(receipt.input, input);
  assert.equal(receipt.output, fs.realpathSync.native(out));
  assert.deepEqual(receipt.specification, {
    sha256: sha256(input),
    bytes: fs.statSync(input).size,
  });
  assert.match(receipt.artifact.sha256, /^[a-f0-9]{64}$/);
  assert.equal(receipt.artifact.sha256, sha256(out));
  assert.equal(receipt.artifact.bytes, fs.statSync(out).size);
  assert.deepEqual(receipt.validation, {
    checksPassed: 9,
    checkCount: 9,
    compositionProfile: 'showcase',
    compositionStatus: 'pass',
    errors: 0,
    warnings: 0,
  });
  assert.equal('open' in receipt, false);
});

test('cli: deliver --open launches only the committed absolute artifact as one argument', {
  skip: process.platform === 'win32',
}, () => {
  const fake = makeFakeOpeners('successful-open');
  const out = path.join(tmp, `-复杂 path 'quoted'`, 'verified diagram.html');
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const result = run(['deliver', 'workflow', input, out, '--open', '--json'], { env: fake.env });

  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  const physicalOut = fs.realpathSync.native(out);
  assert.deepEqual(receipt.open, {
    requested: true,
    status: 'opened',
    target: physicalOut,
    method: process.platform === 'darwin' ? 'open' : 'xdg-open',
  });
  const invocation = JSON.parse(fs.readFileSync(fake.log, 'utf8'));
  assert.equal(invocation.existed, true, 'the opener must run after the atomic commit');
  assert.deepEqual(invocation.argv, [physicalOut]);
  assert.equal(invocation.target, physicalOut);
  assert.equal(fs.existsSync(out), true);
});

test('cli: opener failure does not invalidate a verified delivery or pollute json stdout', {
  skip: process.platform === 'win32',
}, () => {
  const fake = makeFakeOpeners('failed-open', { exitCode: 17 });
  const out = path.join(tmp, 'open-failure-preserves-delivery.html');
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const result = run(['deliver', 'architecture', input, out, '--open', '--json'], { env: fake.env });

  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.open.status, 'failed');
  assert.equal(receipt.open.failure.code, 'opener/nonzero-exit');
  assert.equal(receipt.open.target, fs.realpathSync.native(out));
  assert.match(result.stderr, /Could not open the verified artifact/);
  assert.match(result.stderr, /exited with status 17\. Open the target manually\./);
  assert.match(result.stderr, new RegExp(out.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(fs.existsSync(out), true);
  assert.equal(receipt.artifact.sha256, sha256(out));
});

test('cli: deliver failure never invokes the optional opener', {
  skip: process.platform === 'win32',
}, () => {
  const fake = makeFakeOpeners('never-open');
  const input = path.join(tmp, 'invalid-open-delivery.json');
  fs.writeFileSync(input, '{broken json');
  const out = path.join(tmp, 'must-not-open.html');
  const result = run(['deliver', 'architecture', input, out, '--open', '--json'], { env: fake.env });

  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).stage, 'input');
  assert.equal(fs.existsSync(fake.log), false);
  assert.equal(fs.existsSync(out), false);
});

test('cli: a missing optional opener module preserves verified delivery with a fallback receipt', () => {
  const installedRoot = path.join(tmp, 'missing-open-module-skill');
  copyInstalledSkill(installedRoot);
  const installedCli = path.join(installedRoot, 'bin/archify.mjs');
  fs.rmSync(path.join(installedRoot, 'bin/open-artifact.mjs'));
  const input = path.join(installedRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'missing-open-module-delivery.html');

  const result = spawnSync(process.execPath, [installedCli, 'deliver', 'workflow', input, out, '--open', '--json'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.open, {
    requested: true,
    status: 'unsupported',
    target: fs.realpathSync.native(out),
    method: null,
  });
  assert.match(result.stderr, /Open it manually/);
  assert.equal(receipt.artifact.sha256, sha256(out));
});

test('cli: deliver preserves the renderer default output contract', async () => {
  const workingDirectory = path.join(tmp, 'delivery-default-output');
  fs.mkdirSync(workingDirectory, { recursive: true });
  const input = path.join(workingDirectory, 'source.architecture.json');
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  source.meta.output = 'verified-default.html';
  fs.writeFileSync(input, JSON.stringify(source));

  const result = await runFast(['deliver', 'architecture', input, '--json'], { cwd: workingDirectory });
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.output, path.join(fs.realpathSync(workingDirectory), 'verified-default.html'));
  assert.equal(fs.existsSync(receipt.output), true);
});

test('cli: deliver works from an installed skill without node_modules', () => {
  const installedRoot = path.join(tmp, 'installed-deliver-skill');
  copyInstalledSkill(installedRoot);
  const installedCli = path.join(installedRoot, 'bin/archify.mjs');
  const cases = [
    ['architecture-boundaries', 'architecture', 'production-deployment.architecture.json'],
    ['architecture-issue-110', 'architecture', 'brand-aware-delivery.architecture.json'],
    ['workflow', 'workflow', 'agent-tool-call.workflow.json'],
    ['sequence', 'sequence', 'cache-miss-request.sequence.json'],
    ['dataflow', 'dataflow', 'product-analytics.dataflow.json'],
    ['lifecycle', 'lifecycle', 'agent-run.lifecycle.json'],
  ];

  for (const [label, type, example] of cases) {
    const input = path.join(installedRoot, 'examples', example);
    const out = path.join(tmp, `installed-${label}-delivery.html`);
    const result = spawnSync(process.execPath, [installedCli, 'deliver', type, input, out, '--json'], {
      cwd: installedRoot,
      encoding: 'utf8',
    });

    assert.equal(result.status, 0, `${label}: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).validation.checkCount, 9, label);
    assert.equal(fs.existsSync(out), true, label);
    const extracted = extractSvgs(fs.readFileSync(out, 'utf8'));
    assert.equal(extracted.direct.length, 1, `${label}: expected one delivered SVG`);
    assert.doesNotThrow(
      () => parseXml(extracted.direct[0]),
      `${label}: delivered SVG must be well-formed XML`,
    );
  }
});

test('cli: deliver XML guard parses markup instead of scanning attribute-like text', () => {
  assert.doesNotThrow(() => parseXml(
    '<svg xmlns="http://www.w3.org/2000/svg" aria-label="mentions data-node-label safely"/>',
  ));
  assert.throws(
    () => parseXml('<svg xmlns="http://www.w3.org/2000/svg" data-node-label></svg>'),
    /attribute without value/i,
  );
  assert.throws(
    () => parseXml('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>'),
    /unexpected close tag/i,
  );
});

test('cli: preview runs from an installed skill without node_modules and exits cleanly', { timeout: 30000 }, async (t) => {
  const installedRoot = path.join(tmp, 'installed-preview-skill');
  copyInstalledSkill(installedRoot);
  const installedCli = path.join(installedRoot, 'bin/archify.mjs');
  const input = path.join(installedRoot, 'examples/web-app.architecture.json');
  const output = path.join(tmp, 'installed-preview.html');
  // Windows child.kill() terminates immediately, bypassing the signal handler.
  const signalRelay = process.platform === 'win32'
    ? ['--import', 'data:text/javascript,process.once("message", () => { process.disconnect(); process.emit("SIGTERM"); });']
    : [];
  const child = spawn(process.execPath, [...signalRelay, installedCli, 'preview', 'architecture', input, output, '--quality', 'showcase', '--no-open'], {
    cwd: installedRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe', ...(process.platform === 'win32' ? ['ipc'] : [])],
  });
  const closed = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  const forceStop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  };
  t.signal.addEventListener('abort', forceStop, { once: true });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    let previewUrl;
    const started = Date.now();
    while (!previewUrl && Date.now() - started < 8000) {
      previewUrl = stdout.match(/preview (http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
      if (!previewUrl) await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.ok(previewUrl, `preview URL missing; stdout=${stdout}; stderr=${stderr}`);

    let state;
    while (Date.now() - started < 15000) {
      state = await fetch(new URL('/state', previewUrl)).then((response) => response.json());
      if (state.status === 'verified') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(state?.status, 'verified', `preview did not verify; stdout=${stdout}; stderr=${stderr}`);
    assert.equal(state.revision, 1);
    assert.equal(fs.existsSync(output), true);

    if (process.platform === 'win32') child.send('stop');
    else child.kill('SIGTERM');
    const exit = await closed;
    assert.deepEqual(exit, { code: 0, signal: null });
    assert.match(stdout, /stopping preview/);
    await assert.rejects(fetch(previewUrl));
    assert.deepEqual(fs.readdirSync(path.dirname(output)).filter((name) => name.startsWith('.archify-preview-')), []);
  } finally {
    t.signal.removeEventListener('abort', forceStop);
    forceStop();
    await closed;
  }
});

test('cli: deliver preserves the previous artifact when the final check fails', () => {
  const installedRoot = path.join(tmp, 'broken-deliver-skill');
  copyInstalledSkill(installedRoot);
  const installedCli = path.join(installedRoot, 'bin/archify.mjs');
  const templatePath = path.join(installedRoot, 'assets/template.html');
  const template = fs.readFileSync(templatePath, 'utf8');
  fs.writeFileSync(templatePath, template.replace('</body>', '<svg aria-label="accidental second svg"></svg>\n</body>'));

  const input = path.join(installedRoot, 'examples/web-app.architecture.json');
  const out = path.join(tmp, 'preserved-delivery.html');
  const trustedPriorArtifact = '<!doctype html><title>trusted prior artifact</title>\n';
  fs.writeFileSync(out, trustedPriorArtifact);

  const result = spawnSync(process.execPath, [installedCli, 'deliver', 'architecture', input, out, '--json'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'check');
  assert.equal(failure.diagnostics[0].code, 'artifact/single-svg');
  assert.equal(failure.diagnostics[0].subject.check, 'single_svg');
  assert.ok(failure.diagnostics[0].supportedFixes.some((fix) => fix.includes('exactly one diagram SVG')));
  assert.equal(failure.checker.checks.find((entry) => entry.name === 'single_svg').ok, false);
  assert.equal(fs.readFileSync(out, 'utf8'), trustedPriorArtifact);
  assert.deepEqual(
    fs.readdirSync(path.dirname(out)).filter((name) => name.includes('.archify-delivery-')),
    [],
  );

  fs.writeFileSync(
    templatePath,
    template.replace('</body>', `\n<select>${'<selectedcontent></selectedcontent>'.repeat(101)}<option>${'<span>x</span>'.repeat(1000)}</option></select>\n</body>`),
  );
  const budgetResult = spawnSync(process.execPath, [installedCli, 'deliver', 'architecture', input, out, '--json'], {
    cwd: installedRoot,
    encoding: 'utf8',
  });
  assert.equal(budgetResult.status, 1);
  const budgetFailure = JSON.parse(budgetResult.stdout);
  assert.equal(budgetFailure.diagnostics[0].code, 'artifact/dom-budget');
  assert.ok(Number.isInteger(budgetFailure.diagnostics[0].subject.line));
  assert.ok(budgetFailure.diagnostics[0].supportedFixes.length > 0);
});

test('cli: deliver reports an output-limit failure distinctly and preserves the previous artifact', () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const out = path.join(tmp, 'output-limit-preserved.html');
  const trustedPriorArtifact = '<!doctype html><title>trusted prior artifact</title>\n';
  fs.writeFileSync(out, trustedPriorArtifact);

  const result = run(['deliver', 'architecture', input, out, '--json'], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'check');
  assert.equal(failure.diagnostics.length, 1);
  assert.equal(failure.diagnostics[0].code, 'artifact/check-output-limit');
  assert.notEqual(failure.diagnostics[0].code, 'artifact/check-failed');
  assert.equal(failure.diagnostics[0].evidence.systemCode, 'ENOBUFS');
  assert.equal(failure.diagnostics[0].evidence.limitBytes, 1024);
  assert.ok(failure.diagnostics[0].evidence.receivedBytes >= 1024);
  assert.ok(failure.diagnostics[0].supportedFixes.some((fix) => fix.includes('ARCHIFY_CHECK_MAX_BUFFER')));
  assert.equal(fs.readFileSync(out, 'utf8'), trustedPriorArtifact);
  const provenance = JSON.parse(fs.readFileSync(deliveryProvenancePath(out), 'utf8'));
  assert.equal(provenance.status, 'failed');
  assert.equal(provenance.stage, 'check');
  assert.deepEqual(
    fs.readdirSync(path.dirname(out)).filter((name) => name.includes('.archify-delivery-')),
    [],
  );
});

test('cli: deliver records the output-limit failure before it releases the delivery', () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const out = path.join(tmp, 'output-limit-order.html');
  const trustedPriorArtifact = '<!doctype html><title>trusted prior artifact</title>\n';
  fs.writeFileSync(out, trustedPriorArtifact);

  // The failure receipt must be recorded before the delivery releases its
  // staging. Both steps are observable from the CLI process: the receipt is
  // published as the `.delivery.json` sidecar (linked into place), and the
  // staging directory is retired through an `.archify-staging-remove-` quarantine.
  const orderLog = path.join(tmp, 'output-limit-order.log');
  const probe = path.join(tmp, 'output-limit-order-probe.mjs');
  fs.writeFileSync(
    probe,
    `import fs from 'node:fs';
const log = process.env.ARCHIFY_ORDER_LOG;
// Instrumentation must never change CLI behavior, so a log write failure is ignored.
const note = (event) => { try { if (log) fs.appendFileSync(log, event + '\\n'); } catch {} };
const publishesReceipt = (to) => typeof to === 'string' && to.endsWith('.delivery.json');
const linkSync = fs.linkSync;
fs.linkSync = function (from, to) {
  if (publishesReceipt(to)) note('record-failure');
  return linkSync.apply(this, arguments);
};
const renameSync = fs.renameSync;
fs.renameSync = function (from, to) {
  if (publishesReceipt(to)) note('record-failure');
  if (typeof to === 'string' && to.includes('.archify-staging-remove-')) {
    const retired = String(from).split(/[\\\\/]/).pop();
    note('release-staging:' + retired);
  }
  return renameSync.apply(this, arguments);
};
`,
  );
  fs.writeFileSync(orderLog, '');
  const nodeOptions = `${process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : ''}--import=${pathToFileURL(probe).href}`;

  const result = run(['deliver', 'architecture', input, out, '--json'], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024', ARCHIFY_ORDER_LOG: orderLog, NODE_OPTIONS: nodeOptions },
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.diagnostics[0].code, 'artifact/check-output-limit');
  assert.equal(fs.readFileSync(out, 'utf8'), trustedPriorArtifact);
  const order = fs.readFileSync(orderLog, 'utf8').trim().split('\n').filter(Boolean);
  const recorded = order.indexOf('record-failure');
  // The delivery staging basename is its mkdtemp name; matching that shape keeps
  // sibling stagings and `.archify-delivery-lock.json` from colliding with it.
  const deliveryStaging = /^release-staging:\.archify-delivery-[A-Za-z0-9]{6}$/;
  const released = order.findIndex((event) => deliveryStaging.test(event));
  assert.notEqual(recorded, -1, `the failure receipt was not recorded (${order.join(' -> ') || 'no events'})`);
  assert.notEqual(released, -1, `the delivery staging directory was not released (${order.join(' -> ') || 'no events'})`);
  assert.ok(
    recorded < released,
    `the failure receipt must be recorded before the delivery staging is released (${order.join(' -> ')})`,
  );
});

test('cli: validate reports an output-limit failure with the same diagnostic', () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const result = run(['validate', 'architecture', input, '--json'], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'validate');
  assert.equal(failure.stage, 'check');
  assert.equal(failure.diagnostics[0].code, 'artifact/check-output-limit');
  assert.equal(failure.diagnostics[0].evidence.systemCode, 'ENOBUFS');
});

test('cli: migrate reports an output-limit failure with the same diagnostic', () => {
  const source = path.join(__dirname, 'fixtures/v1-workflow-700x400.workflow.json');
  const destination = path.join(tmp, 'output-limit-migrated.workflow.json');
  const result = run(['migrate', 'workflow', source, destination, '--to-schema', '2', '--json'], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'migrate');
  const entry = failure.diagnostics.find((diagnosticEntry) => diagnosticEntry.code === 'artifact/check-output-limit');
  assert.ok(entry, `missing output-limit diagnostic in ${JSON.stringify(failure.diagnostics.map((d) => d.code))}`);
  assert.equal(entry.evidence.systemCode, 'ENOBUFS');
  assert.equal(entry.evidence.limitBytes, 1024);
});

test('cli: compare reports an output-limit failure with the same diagnostic', () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const out = path.join(tmp, 'compare-output-limit.html');
  const result = run(['compare', 'architecture', input, input, out, '--json'], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
  });

  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'compare');
  assert.equal(failure.stage, 'check');
  assert.equal(failure.diagnostics[0].code, 'artifact/check-output-limit');
  assert.equal(failure.diagnostics[0].evidence.systemCode, 'ENOBUFS');
});

for (const command of ['validate', 'deliver', 'migrate', 'compare', 'check']) {
  test(`cli: ${command} rejects checker ENOBUFS with status zero`, () => {
    const input = path.join(skillRoot, 'examples/web-app.architecture.json');
    const out = path.join(tmp, `spawn-error-${command}.html`);
    const prior = '<!doctype html><title>trusted artifact</title>\n';
    fs.writeFileSync(out, prior);
    const args = command === 'validate' ? ['validate', 'architecture', input, '--json']
      : command === 'deliver' ? ['deliver', 'architecture', input, out, '--json']
      : command === 'migrate' ? ['migrate', 'workflow', path.join(__dirname, 'fixtures/v1-workflow-700x400.workflow.json'), path.join(tmp, 'spawn-error.workflow.json'), '--to-schema', '2', '--json']
      : command === 'compare' ? ['compare', 'architecture', input, input, out, '--json']
      : ['check', out];
    const wrapper = path.join(tmp, `spawn-error-${command}.mjs`);
    fs.writeFileSync(wrapper, `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const original = childProcess.spawnSync;
childProcess.spawnSync = (executable, args, options) => {
  if (String(args?.[0]).endsWith('check-render-output.mjs')) {
    return { status: 0, signal: null, stdout: '{"ok":true}', stderr: '', error: Object.assign(new Error('buffer exceeded'), { code: 'ENOBUFS' }) };
  }
  return original(executable, args, options);
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, ...${JSON.stringify(args)}];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
    const result = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    const entry = receipt.diagnostics.find(({ code }) => code === 'artifact/check-output-limit');
    assert.ok(entry, result.stdout);
    assert.equal(entry.evidence.systemCode, 'ENOBUFS');
    assert.equal(entry.evidence.status, 0);
    assert.equal(entry.evidence.receivedBytes, Buffer.byteLength('{"ok":true}'));
    if (command === 'deliver' || command === 'compare') assert.equal(fs.readFileSync(out, 'utf8'), prior);
  });
}

for (const [command, args] of [
  ['inspect', ['inspect', 'architecture', path.join(skillRoot, 'examples/web-app.architecture.json'), '--json']],
  ['validate', ['validate', 'architecture', path.join(skillRoot, 'examples/web-app.architecture.json'), '--layout-json', '--json']],
]) {
  test(`cli: ${command} rejects renderer ENOBUFS with status zero in layout mode`, () => {
    const wrapper = path.join(tmp, `renderer-spawn-error-${command}.mjs`);
    fs.writeFileSync(wrapper, `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const original = childProcess.spawnSync;
childProcess.spawnSync = (executable, childArgs, options) => {
  if (String(childArgs?.[0]).endsWith('render-architecture.mjs')) {
    return {
      status: 0,
      signal: null,
      stdout: JSON.stringify({ contract: 'archify.renderer.failure.v1', diagnostics: [] }),
      stderr: '',
      error: Object.assign(new Error('buffer exceeded'), { code: 'ENOBUFS' }),
    };
  }
  return original(executable, childArgs, options);
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, ...${JSON.stringify(args)}];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
    const result = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.command, command);
    assert.equal(receipt.stage, 'render');
    assert.equal(receipt.diagnostics[0].code, 'internal/renderer-process');
    assert.equal(receipt.contract, undefined);
  });
}

test('cli: check reads a relative artifact named -h', async () => {
  const artifact = path.join(tmp, '-h');
  const html = '<!doctype html><html><body><svg viewBox="0 0 240 154"></svg></body></html>';
  fs.writeFileSync(artifact, html);

  const result = await runFast(['check', '-h', '--json'], { cwd: tmp });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.file, fs.realpathSync(artifact));
  assert.deepEqual(receipt.artifact, { sha256: sha256(artifact), bytes: Buffer.byteLength(html) });
});

test('cli: check reports an output-limit failure with a classified receipt', async () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const artifact = path.join(tmp, 'check-output-limit.html');
  const rendered = await runFast(['render', 'architecture', input, artifact]);
  assert.equal(rendered.status, 0, rendered.stderr);

  const result = run(['check', artifact], {
    env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
  });

  assert.equal(result.status, 1);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.command, 'check');
  assert.equal(receipt.diagnostics[0].code, 'artifact/check-output-limit');
  assert.equal(receipt.diagnostics[0].evidence.systemCode, 'ENOBUFS');
  assert.equal(receipt.error, receipt.diagnostics[0].message);
  assert.equal(receipt.diagnostic, receipt.diagnostics[0].message);
});

test('cli: checker output-limit errors remain failures when the child exits zero', async (t) => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const artifact = path.join(tmp, 'zero-exit-output-limit.html');
  assert.equal((await runFast(['render', 'architecture', input, artifact])).status, 0);
  const checker = path.join(skillRoot, 'scripts/check-render-output.mjs');
  const preload = path.join(tmp, 'zero-exit-output-limit.cjs');
  const log = path.join(tmp, 'zero-exit-output-limit.log');
  fs.writeFileSync(preload, `
const fs = require('node:fs');
const childProcess = require('node:child_process');
const spawnSync = childProcess.spawnSync;
childProcess.spawnSync = function (executable, args, options) {
  const result = spawnSync(executable, args, options);
  if (args[0] === ${JSON.stringify(checker)}) {
    if (result.error?.code !== 'ENOBUFS') throw new Error('Expected a real checker buffer overflow');
    // Reproduce the real race: stdout exceeds the limit after the child exits.
    result.status = 0;
    result.signal = null;
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({
      status: result.status, error: result.error.code, bytes: Buffer.byteLength(result.stdout),
    }) + '\\n');
  }
  return result;
};
require('node:module').syncBuiltinESMExports();
`);
  const source = path.join(__dirname, 'fixtures/v1-workflow-700x400.workflow.json');
  const outputs = Object.fromEntries(['migrate', 'deliver', 'compare'].map(command => [
    command, path.join(tmp, `zero-exit-output-limit-${command}.${command === 'migrate' ? 'workflow.json' : 'html'}`),
  ]));
  const cases = {
    migrate: ['migrate', 'workflow', source, outputs.migrate, '--to-schema', '2', '--json'],
    validate: ['validate', 'architecture', input, '--json'],
    deliver: ['deliver', 'architecture', input, outputs.deliver, '--json'],
    compare: ['compare', 'architecture', input, input, outputs.compare, '--json'],
    check: ['check', artifact],
  };
  for (const [command, args] of Object.entries(cases)) {
    await t.test(`${command} preserves its output-limit diagnostic`, () => {
      const previous = 'trusted previous output\n';
      if (outputs[command]) fs.writeFileSync(outputs[command], previous);
      fs.writeFileSync(log, '');
      const result = spawnSync(process.execPath, ['--require', preload, cli, ...args], {
        cwd: skillRoot,
        encoding: 'utf8',
        env: { ...process.env, ARCHIFY_CHECK_MAX_BUFFER: '1024' },
      });
      const witness = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n')[0]);
      assert.equal(witness.status, 0);
      assert.equal(witness.error, 'ENOBUFS');
      assert.ok(witness.bytes > 1024);
      assert.equal(result.status, 1, result.stderr || result.stdout);
      const failure = JSON.parse(result.stdout);
      assert.equal(failure.ok, false);
      assert.equal(failure.command, command);
      const entry = failure.diagnostics.find(diagnosticEntry => diagnosticEntry.code === 'artifact/check-output-limit');
      assert.ok(entry, `missing output-limit diagnostic for ${command}`);
      assert.equal(entry.evidence.systemCode, 'ENOBUFS');
      assert.equal(entry.evidence.limitBytes, 1024);
      assert.equal(entry.evidence.receivedBytes, witness.bytes);
      if (outputs[command]) assert.equal(fs.readFileSync(outputs[command], 'utf8'), previous);
    });
  }
});

test('cli: visual-check input errors identify the artifact and preserve unowned evidence', () => {
  for (const input of [path.join(tmp, 'missing-visual.html'), path.join(tmp, 'wrong-visual.txt')]) {
    if (input.endsWith('.txt')) fs.writeFileSync(input, '<html></html>');
    const base = input.replace(/\.html?$/i, '') + '.visual-check';
    const staleReceipt = JSON.stringify({ ok: true, status: 'pass' });
    const staleContactSheet = 'old contact sheet';
    const staleScreenshot = 'old screenshot';
    fs.writeFileSync(`${base}.json`, staleReceipt);
    fs.writeFileSync(`${base}.html`, staleContactSheet);
    fs.writeFileSync(`${base}.1440x900.light.png`, staleScreenshot);
    const result = run(['visual-check', input, '--json']);
    assert.equal(result.status, 1);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.diagnostics[0].code, input.endsWith('.txt') ? 'viewer/visual-check-input' : 'input/artifact-unreadable');
    assert.equal(receipt.diagnostics[0].subject.artifact, input);
    assert.match(receipt.diagnostics[0].supportedFixes[0], /readable.*html/);
    assert.equal(
      receipt.diagnostics.some((entry) => entry.code === 'viewer/evidence-path-conflict'),
      !input.endsWith('.txt'),
    );
    assert.equal(fs.readFileSync(`${base}.json`, 'utf8'), staleReceipt);
    assert.equal(fs.readFileSync(`${base}.html`, 'utf8'), staleContactSheet);
    assert.equal(fs.readFileSync(`${base}.1440x900.light.png`, 'utf8'), staleScreenshot);
  }
});

test('cli: failed visual provenance preflight preserves unowned stale evidence', async () => {
  const validInput = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const invalidInput = path.join(tmp, 'visual-preflight-failure.workflow.json');
  const invalid = JSON.parse(fs.readFileSync(validInput, 'utf8'));
  invalid.nodes[0].unexpected = true;
  fs.writeFileSync(invalidInput, JSON.stringify(invalid));
  const out = path.join(tmp, 'visual-preflight-failure.html');
  assert.equal((await runFast(['deliver', 'workflow', validInput, out, '--json'])).status, 0);
  assert.equal((await runFast(['deliver', 'workflow', invalidInput, out, '--json'])).status, 1);

  const evidence = visualEvidencePaths(out);
  const staleReceipt = '{"sentinel":"stale receipt"}\n';
  const staleContactSheet = '<!doctype html><title>stale contact sheet</title>\n';
  const staleScreenshot = 'stale screenshot';
  fs.writeFileSync(evidence.receipt, staleReceipt);
  fs.writeFileSync(evidence.contactSheet, staleContactSheet);
  for (const screenshot of evidence.screenshots) fs.writeFileSync(screenshot, staleScreenshot);

  const visual = run(['visual-check', out, '--json', '--require-provenance']);

  assert.equal(visual.status, 1, visual.stderr || visual.stdout);
  const receipt = JSON.parse(visual.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.command, 'visual-check');
  assert.equal(receipt.status, 'fail');
  assert.equal(receipt.artifact.path, path.resolve(out));
  assert.match(receipt.diagnostics[0].code, /^delivery\/provenance-failed$/);
  assert.ok(receipt.diagnostics.some((entry) => entry.code === 'viewer/evidence-path-conflict'));
  assert.equal(fs.readFileSync(evidence.receipt, 'utf8'), staleReceipt);
  assert.equal(fs.readFileSync(evidence.contactSheet, 'utf8'), staleContactSheet);
  assert.equal(evidence.screenshots.every(
    (file) => fs.readFileSync(file, 'utf8') === staleScreenshot,
  ), true);
});

test('installed Skill copy excludes concurrent package-test markers and nested dependencies', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-copy-marker-'));
  const source = path.join(out, 'source');
  const marker = '.package-negative-fixture.txt';
  const nested = path.join(source, 'modules', 'code-analysis', 'node_modules', 'example');
  try {
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(source, marker), 'temporary fixture');
    fs.writeFileSync(path.join(source, 'keep.txt'), 'runtime');
    fs.writeFileSync(path.join(nested, 'dependency.txt'), 'dependency');
    copyInstalledSkill(path.join(out, 'skill'), source);
    assert.equal(fs.readFileSync(path.join(out, 'skill', 'keep.txt'), 'utf8'), 'runtime');
    assert.equal(fs.existsSync(path.join(out, 'skill', marker)), false);
    assert.equal(fs.existsSync(path.join(out, 'skill', 'modules', 'code-analysis', 'node_modules')), false);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('cli: changes pins both commits, follows first-parent history and leaves dirty files alone', async () => {
  const { fixture, git } = await import('./helpers/repository-evidence-fixture.mjs');
  const { root, revision } = fixture();
  const router = path.join(root, 'src/router.js');
  const original = fs.readFileSync(router);
  fs.writeFileSync(router, 'process.exit(0);');
  git(root, 'commit', '-am', 'intermediate');
  const intermediate = git(root, 'rev-parse', 'HEAD');
  fs.writeFileSync(router, original);
  git(root, 'commit', '-am', 'restore');
  const head = git(root, 'rev-parse', 'HEAD');
  fs.writeFileSync(router, 'import(dirty)');
  const before = git(root, 'status', '--porcelain');
  const args = ['changes', '--base', revision.slice(0, 10), '--head', head, '--json'];
  const net = run(args, { cwd: root });
  assert.equal(net.status, 0, net.stderr);
  assert.equal(JSON.parse(net.stdout).claims.checksTouched, 'not_applicable');
  const history = run([...args, '--first-parent'], { cwd: root });
  assert.equal(history.status, 0, history.stderr);
  const receipt = JSON.parse(history.stdout);
  assert.deepEqual(receipt.pins, { base: revision, head });
  assert.equal(receipt.checksTouched.gate, 'BLOCK');
  assert.equal(receipt.checksTouched.items[0].location.commit, intermediate);
  assert.equal(receipt.materiality.tier, 'T2_alert');
  assert.equal(git(root, 'status', '--porcelain'), before);
  assert.equal(fs.readFileSync(router, 'utf8'), 'import(dirty)');
  assert.notEqual(run(['changes', '--base', 'HEAD'], { cwd: root }).status, 0);
});
