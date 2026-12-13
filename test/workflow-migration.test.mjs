import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createHorizontalRankMapper,
  migrateWorkflowDocument,
} from '../archify/migrations/workflow-v2.mjs';
import {
  createMappedWorkflowCandidate,
  intrinsicWorkflow,
  planningWorkflow,
} from '../archify/renderers/workflow/workflow-migration-geometry.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const fixture = path.join(
  __dirname,
  'fixtures',
  'v1-workflow-explicit-coordinates.workflow.json',
);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-workflow-migration-'));

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function runMigration(source, destination, { importModule, env, output } = {}) {
  // Install the fault injection before loading the CLI, including on Node 18.0.
  const preload = importModule ? ['--input-type=module', '--eval',
    `await import(${JSON.stringify(pathToFileURL(importModule).href)}); await import(${JSON.stringify(pathToFileURL(cli).href)})`,
  ] : [];
  const args = [
    'migrate',
    'workflow',
    source,
    destination,
    '--to-schema',
    '2',
    ...(output !== undefined ? ['--output', output] : []),
    '--json',
  ];
  const options = env ? { env: { ...process.env, ...env } } : {};
  if (importModule) return spawnSync(process.execPath, [...preload, cli, ...args], { encoding: 'utf8', ...options });
  return runCliInProcess(args, options);
}

function runValidation(source) {
  return runCliInProcess(['validate', 'workflow', source, '--json']);
}

function parseJsonOutput(result) {
  assert.doesNotThrow(
    () => JSON.parse(result.stdout),
    `expected JSON stdout, received:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return JSON.parse(result.stdout);
}

function copyFixture(name, mutate = (value) => value) {
  const source = path.join(tmp, name);
  const value = mutate(JSON.parse(fs.readFileSync(fixture, 'utf8')));
  fs.writeFileSync(source, `${JSON.stringify(value, null, 2)}\n`);
  return source;
}

function explicitPinConflictWorkflow() {
  return {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Unmappable explicit label pin',
      output: 'unmappable-explicit-label-pin.html',
      viewBox: [900, 420],
      legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 5, type: 'backend', label: 'B' },
    ],
    edges: [{
      id: 'ab',
      from: 'a',
      to: 'b',
      label: 'outside',
      labelAt: [365, -20],
    }],
  };
}

function heightConstrainedWorkflow() {
  return {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Legacy height capacity',
      output: 'legacy-height-capacity.html',
      viewBox: [720, 240],
      legend: { mode: 'hidden' },
    },
    lanes: [
      { id: 'first', label: 'First' },
      { id: 'second', label: 'Second' },
    ],
    nodes: [
      { id: 'a', lane: 'first', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'second', col: 2, type: 'database', label: 'B' },
    ],
    edges: [],
  };
}

function profileDivergenceWorkflow() {
  return {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'profile divergence',
      output: 'profile-divergence.html',
      quality_profile: 'showcase',
      legend: { mode: 'hidden' },
    },
    lanes: [
      { id: 'top', label: 'Top' },
      { id: 'middle', label: 'Middle' },
      { id: 'bottom', label: 'Bottom' },
      { id: 'issue', label: 'Issue' },
    ],
    nodes: [
      { id: 'left', lane: 'middle', col: 0, type: 'backend', label: 'Left' },
      { id: 'right', lane: 'middle', col: 4, type: 'backend', label: 'Right' },
      { id: 'above', lane: 'top', col: 2, type: 'backend', label: 'Above' },
      { id: 'below', lane: 'bottom', col: 2, type: 'backend', label: 'Below' },
      { id: 'a', lane: 'issue', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'issue', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [
      { id: 'ab', from: 'a', to: 'b' },
      { id: 'horizontal', from: 'left', to: 'right', via: [[244, 243]] },
      { id: 'vertical', from: 'above', to: 'below', via: [[300, 200]] },
    ],
  };
}

test('migration geometry helpers construct mapped v2 candidates without mutating the source', () => {
  const source = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: { title: 'Pure migration geometry', viewBox: [720, 400], legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    mainPath: ['a', 'b'],
    edges: [{
      id: 'ab',
      from: 'a',
      to: 'b',
      label: 'pin',
      fromSide: 'top',
      toSide: 'top',
      via: [[220, 60], [260, 60], [300, 60]],
      labelAt: [260, 42],
      channelX: 260,
    }],
  };
  const sourceBefore = JSON.parse(JSON.stringify(source));

  const intrinsic = intrinsicWorkflow(source);
  assert.equal(intrinsic.schema_version, 2);
  assert.equal('viewBox' in intrinsic.meta, false);
  assert.deepEqual(intrinsic.edges, source.edges);

  const planning = planningWorkflow(source);
  assert.deepEqual(planning.edges, []);
  assert.equal('mainPath' in planning, false);

  const mapX = createHorizontalRankMapper([88, 220, 300], [94, 214, 334]);
  assert.equal(mapX(260), 274, 'the migration module must preserve the mapper re-export');

  const mapped = createMappedWorkflowCandidate(
    source,
    [88, 220, 300],
    [94, 214, 334],
  );
  assert.equal(mapped.document.schema_version, 2);
  assert.deepEqual(mapped.document.meta.viewBox, [720, 400]);
  assert.deepEqual(mapped.document.edges[0].via, [[214, 60], [274, 60], [334, 60]]);
  assert.deepEqual(mapped.document.edges[0].labelAt, [274, 42]);
  assert.equal(mapped.document.edges[0].channelX, 274);
  assert.deepEqual(mapped.changedCoordinates, [
    { path: '/edges/0/via/0/0', from: 220, to: 214 },
    { path: '/edges/0/via/1/0', from: 260, to: 274 },
    { path: '/edges/0/via/2/0', from: 300, to: 334 },
    { path: '/edges/0/labelAt/0', from: 260, to: 274 },
    { path: '/edges/0/channelX', from: 260, to: 274 },
  ]);
  assert.deepEqual(source, sourceBefore);
});

test('document migration treats a legacy explicit viewBox as capacity and expands it monotonically', () => {
  const source = heightConstrainedWorkflow();
  const sourceBefore = JSON.parse(JSON.stringify(source));

  const migration = migrateWorkflowDocument(source);

  assert.equal(migration.ok, true, JSON.stringify(migration, null, 2));
  assert.deepEqual(source, sourceBefore, 'the document migration must not mutate its input');
  assert.deepEqual(migration.document.meta.viewBox, [768, 404]);
  assert.deepEqual(migration.document.meta.viewBox, migration.newRequiredViewBox);
  assert.ok(migration.document.meta.viewBox[0] >= source.meta.viewBox[0]);
  assert.ok(migration.document.meta.viewBox[1] >= source.meta.viewBox[1]);
  assert.ok(migration.preExistingDiagnostics.some(({ message }) => (
    /viewBox height 240/.test(message)
  )), JSON.stringify(migration.preExistingDiagnostics, null, 2));
  assert.deepEqual(migration.migrationDiagnostics, []);
  assert.deepEqual(migration.newSchemaDiagnostics, []);
});

test('CLI atomically commits a capacity-expanded migration and preserves source bytes', async () => {
  const source = path.join(tmp, 'height-capacity-source.workflow.json');
  const destination = path.join(tmp, 'height-capacity-destination.workflow.json');
  const sourceBytes = Buffer.from(`${JSON.stringify(heightConstrainedWorkflow(), null, 2)}\n`);
  fs.writeFileSync(source, sourceBytes);
  fs.writeFileSync(destination, 'destination sentinel\n');

  const result = await runMigration(source, destination);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(fs.readFileSync(source), sourceBytes, 'the CLI must preserve source bytes');
  const destinationBytes = fs.readFileSync(destination);
  const migrated = JSON.parse(destinationBytes);
  const report = parseJsonOutput(result);
  assert.equal(report.ok, true);
  assert.equal(migrated.schema_version, 2);
  assert.deepEqual(migrated.meta.viewBox, [768, 404]);
  assert.deepEqual(migrated.meta.viewBox, report.newRequiredViewBox);
  assert.ok(migrated.meta.viewBox[0] >= 720);
  assert.ok(migrated.meta.viewBox[1] >= 240);
  assert.deepEqual(report.destination, {
    path: path.resolve(destination),
    sha256: sha256(destinationBytes),
    bytes: destinationBytes.length,
  });
  assert.deepEqual(report.migrationDiagnostics, []);
  assert.deepEqual(report.newSchemaDiagnostics, []);
});

test('CLI migration can repair a missing legacy output only in the v2 destination', async () => {
  const source = copyFixture('missing-output-source.workflow.json', (workflow) => {
    delete workflow.meta.output;
    return workflow;
  });
  const destination = path.join(tmp, 'missing-output-destination.workflow.json');
  const sourceBytes = fs.readFileSync(source);

  const withoutReplacement = await runMigration(source, destination);
  assert.notEqual(withoutReplacement.status, 0);
  assert.equal(fs.existsSync(destination), false);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);

  const result = await runMigration(source, destination, { output: 'migrated/legacy-workflow.html' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(fs.readFileSync(source), sourceBytes, 'migration must not repair the source in place');
  const migrated = JSON.parse(fs.readFileSync(destination, 'utf8'));
  assert.equal(migrated.meta.output, 'migrated/legacy-workflow.html');
  assert.equal(migrated.schema_version, 2);
  assert.equal(parseJsonOutput(result).ok, true);
});

test('CLI migration repairs an invalid legacy output only with an explicit portable replacement', async () => {
  const source = copyFixture('invalid-output-source.workflow.json', (workflow) => {
    workflow.meta.output = '/tmp/legacy-workflow.html';
    return workflow;
  });
  const destination = path.join(tmp, 'invalid-output-destination.workflow.json');
  const sourceBytes = fs.readFileSync(source);

  const result = await runMigration(source, destination, { output: 'migrated/portable-workflow.html' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);
  assert.equal(JSON.parse(fs.readFileSync(destination, 'utf8')).meta.output, 'migrated/portable-workflow.html');

  const rejectedDestination = path.join(tmp, 'invalid-replacement-destination.workflow.json');
  const rejected = await runMigration(source, rejectedDestination, { output: '/tmp/not-portable.html' });
  assert.notEqual(rejected.status, 0);
  assert.equal(fs.existsSync(rejectedDestination), false);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);
  assert.ok(parseJsonOutput(rejected).diagnostics.some(({ code }) => code.startsWith('output/')));
});

test('CLI migration replacement does not hide malformed non-output schema errors', async () => {
  const source = copyFixture('malformed-non-output-source.workflow.json', (workflow) => {
    delete workflow.meta.title;
    delete workflow.meta.output;
    return workflow;
  });
  const destination = path.join(tmp, 'malformed-non-output-destination.workflow.json');
  const sourceBytes = fs.readFileSync(source);

  const result = await runMigration(source, destination, { output: 'migrated/repaired-output.html' });
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(destination), false);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);
  const failure = parseJsonOutput(result);
  assert.ok(failure.diagnostics.some(({ code, subject }) => (
    !code.startsWith('output/') && subject?.path === '/meta'
  )), JSON.stringify(failure.diagnostics, null, 2));
});

test('column-capacity diagnostics do not advertise migration across a quality-profile divergence', () => {
  const document = profileDivergenceWorkflow();
  const standard = compileWorkflow({ workflow: document, qualityProfile: 'standard' });
  assert.equal(standard.ok, false);
  const capacity = standard.diagnostics.find(({ code }) => code === 'workflow/column-capacity');
  assert.ok(capacity, JSON.stringify(standard.diagnostics, null, 2));

  const migration = migrateWorkflowDocument(document);
  assert.equal(migration.ok, false, 'the authored showcase migration must reject its pinned crossing');
  assert.ok(migration.newSchemaDiagnostics.some(({ code, evidence }) => (
    code === 'workflow/explicit-pin-conflict'
    && evidence?.invariant === 'explicit route-route crossing'
  )), JSON.stringify(migration, null, 2));
  assert.ok(
    capacity.supportedFixes.every((fix) => !/migrate this workflow/i.test(fix)),
    `a standard-only verification must not advertise the failing authored showcase migration: ${capacity.supportedFixes}`,
  );
});

test('document migration uses the authored profile and returns an independently compilable document', () => {
  const document = profileDivergenceWorkflow();
  document.meta.quality_profile = 'standard';

  const migration = migrateWorkflowDocument(document);

  assert.equal(migration.ok, true, JSON.stringify(migration, null, 2));
  assert.deepEqual(migration.migrationDiagnostics, []);
  assert.deepEqual(migration.newSchemaDiagnostics, []);
  const standalone = compileWorkflow({ workflow: migration.document });
  assert.equal(standalone.ok, true, JSON.stringify(standalone.diagnostics, null, 2));
});

test('document migration defaults an omitted profile to standard', () => {
  const document = profileDivergenceWorkflow();
  delete document.meta.quality_profile;

  const migration = migrateWorkflowDocument(document);

  assert.equal(migration.ok, true, JSON.stringify(migration, null, 2));
  const standalone = compileWorkflow({ workflow: migration.document });
  assert.equal(standalone.ok, true, JSON.stringify(standalone.diagnostics, null, 2));
});

test('CLI migration ignores ambient standard for an authored showcase workflow', async () => {
  const source = path.join(tmp, 'authored-showcase-source.workflow.json');
  const destination = path.join(tmp, 'authored-showcase-destination.workflow.json');
  const sourceBytes = Buffer.from(`${JSON.stringify(profileDivergenceWorkflow(), null, 2)}\n`);
  fs.writeFileSync(source, sourceBytes);

  const migration = await runMigration(source, destination, {
    env: { ARCHIFY_QUALITY_PROFILE: 'standard' },
  });

  assert.notEqual(migration.status, 0);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);
  assert.equal(fs.existsSync(destination), false);
  const report = parseJsonOutput(migration);
  assert.equal(report.ok, false);
  assert.ok(report.newSchemaDiagnostics.some(({ code, evidence }) => (
    code === 'workflow/explicit-pin-conflict'
    && evidence?.invariant === 'explicit route-route crossing'
  )), JSON.stringify(report, null, 2));
});

test('CLI migration ignores ambient showcase for an authored standard workflow', async () => {
  const source = path.join(tmp, 'authored-standard-source.workflow.json');
  const destination = path.join(tmp, 'authored-standard-destination.workflow.json');
  const document = profileDivergenceWorkflow();
  document.meta.quality_profile = 'standard';
  const sourceBytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`);
  fs.writeFileSync(source, sourceBytes);

  const migration = await runMigration(source, destination, {
    env: { ARCHIFY_QUALITY_PROFILE: 'showcase' },
  });

  assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  assert.deepEqual(fs.readFileSync(source), sourceBytes);
  assert.equal(fs.existsSync(destination), true);
  const report = parseJsonOutput(migration);
  assert.equal(report.ok, true);
  const migrated = JSON.parse(fs.readFileSync(destination, 'utf8'));
  const standalone = compileWorkflow({ workflow: migrated });
  assert.equal(standalone.ok, true, JSON.stringify(standalone.diagnostics, null, 2));
});

test('CLI migration makes the blocking new-schema diagnostic primary over pre-existing findings', async () => {
  const source = path.join(tmp, 'blocking-diagnostic-source.workflow.json');
  const destination = path.join(tmp, 'blocking-diagnostic-destination.workflow.json');
  fs.writeFileSync(source, `${JSON.stringify(profileDivergenceWorkflow(), null, 2)}\n`);

  const migration = await runMigration(source, destination, {
    env: { ARCHIFY_QUALITY_PROFILE: 'showcase' },
  });

  assert.notEqual(migration.status, 0);
  assert.equal(fs.existsSync(destination), false);
  const report = parseJsonOutput(migration);
  assert.equal(report.ok, false);
  assert.equal(report.preExistingDiagnostics[0].code, 'workflow/column-capacity');
  const blocker = report.newSchemaDiagnostics.find(({ code }) => code === 'workflow/explicit-pin-conflict');
  assert.ok(blocker, JSON.stringify(report, null, 2));
  assert.equal(report.error, blocker.message);
  assert.deepEqual(report.diagnostics[0], blocker);
  assert.ok(report.diagnostics.some(({ code }) => code === 'workflow/column-capacity'));
});

test('workflow migration remaps absolute x coordinates, expands only the constrained viewBox axis, and reports hashes', async () => {
  const source = copyFixture('pinned-source.workflow.json');
  const destination = path.join(tmp, 'pinned-destination.workflow.json');
  const sourceBefore = fs.readFileSync(source);

  const result = await runMigration(source, destination);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(fs.readFileSync(source), sourceBefore, 'migration must not mutate its source bytes');
  assert.equal(fs.existsSync(destination), true);

  const migratedBytes = fs.readFileSync(destination);
  const migrated = JSON.parse(migratedBytes);
  assert.equal(migrated.schema_version, 2);
  assert.deepEqual(migrated.meta.viewBox, [768, 700], 'width grows to fit v2 while sufficient height is preserved');
  assert.deepEqual(migrated.edges[0].via, [[214, 119]]);
  assert.deepEqual(migrated.edges[1].labelAt, [394, 203]);
  assert.equal(migrated.edges[2].channelX, 574);

  const report = parseJsonOutput(result);
  assert.equal(report.ok, true);
  assert.equal(report.command, 'migrate');
  assert.equal(report.type, 'workflow');
  assert.equal(report.fromSchemaVersion, 1);
  assert.equal(report.toSchemaVersion, 2);
  assert.deepEqual(report.source, {
    path: path.resolve(source),
    sha256: sha256(sourceBefore),
    bytes: sourceBefore.length,
  });
  assert.deepEqual(report.destination, {
    path: path.resolve(destination),
    sha256: sha256(migratedBytes),
    bytes: migratedBytes.length,
  });
  assert.deepEqual(report.preExistingDiagnostics, []);
  assert.ok(Array.isArray(report.migrationDiagnostics));
  assert.deepEqual(report.newSchemaDiagnostics, []);
  assert.deepEqual(report.changedCoordinates, [
    { path: '/edges/0/via/0/0', from: 220, to: 214 },
    { path: '/edges/1/labelAt/0', from: 365, to: 394 },
    { path: '/edges/2/channelX', from: 500, to: 574 },
  ]);
  assert.deepEqual(report.oldRequiredViewBox, [720, 652]);
  assert.deepEqual(report.newRequiredViewBox, [768, 652]);
});

test('workflow migration never shrinks an already spacious explicit viewBox', async () => {
  const source = copyFixture('spacious-source.workflow.json', (workflow) => {
    workflow.meta.viewBox = [1600, 900];
    return workflow;
  });
  const destination = path.join(tmp, 'spacious-destination.workflow.json');

  const result = await runMigration(source, destination);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const migrated = JSON.parse(fs.readFileSync(destination, 'utf8'));
  assert.deepEqual(migrated.meta.viewBox, [1600, 900]);
  assert.equal(parseJsonOutput(result).destination.sha256, sha256(fs.readFileSync(destination)));
});

test('workflow migration reports the measured legacy requirement separately from authored capacity', () => {
  const source = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Spacious legacy capacity',
      output: 'spacious-legacy-capacity.html',
      viewBox: [1600, 900],
      legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [{ id: 'only', lane: 'main', col: 0, type: 'backend', label: 'Only' }],
    edges: [],
  };

  const migration = migrateWorkflowDocument(source);

  assert.equal(migration.ok, true, JSON.stringify(migration, null, 2));
  assert.deepEqual(migration.oldRequiredViewBox, [720, 280]);
  assert.deepEqual(migration.document.meta.viewBox, [1600, 900]);
  assert.deepEqual(migration.newRequiredViewBox, [768, 280]);
});

test('workflow migration staging never aliases a destination named like its verification artifact', async () => {
  const source = copyFixture('artifact-name-source.workflow.json');
  const destination = path.join(tmp, 'migration-check.html');

  const result = await runMigration(source, destination);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(fs.readFileSync(destination, 'utf8')).schema_version, 2);
  assert.equal(parseJsonOutput(result).destination.path, path.resolve(destination));
});

test('workflow migration cleanup failure warns without reversing a successful commit', async () => {
  const source = copyFixture('cleanup-warning-source.workflow.json');
  const destination = path.join(tmp, 'cleanup-warning-destination.workflow.json');
  const importModule = path.join(tmp, 'fail-migration-cleanup.mjs');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
import path from 'node:path';
const rmdirSync = fs.rmdirSync.bind(fs);
let failed = false;
fs.rmdirSync = (directory, ...args) => {
  if (!failed && path.basename(String(directory)).startsWith('.archify-migration-')) {
    failed = true;
    rmdirSync(directory, ...args);
    const error = new Error('simulated migration cleanup failure');
    error.code = 'EPERM';
    throw error;
  }
  return rmdirSync(directory, ...args);
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(fs.readFileSync(destination, 'utf8')).schema_version, 2);
  assert.equal(parseJsonOutput(result).ok, true);
  assert.match(result.stderr, /Warning: could not remove workflow migration staging directory/);
  assert.match(result.stderr, /simulated migration cleanup failure/);
});

test('workflow migration cleanup preserves an unexpected claimant in its private staging directory', async () => {
  const source = copyFixture('cleanup-claimant-source.workflow.json');
  const destination = path.join(tmp, 'cleanup-claimant-destination.workflow.json');
  const importModule = path.join(tmp, 'claim-migration-staging-cleanup.mjs');
  const claimantPathFile = path.join(tmp, 'cleanup-claimant-path.txt');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
import path from 'node:path';
const rmdirSync = fs.rmdirSync.bind(fs);
let claimed = false;
fs.rmdirSync = (directory, ...args) => {
  if (!claimed && path.basename(String(directory)).startsWith('.archify-migration-')) {
    claimed = true;
    const claimant = path.join(directory, 'unknown-claimant.txt');
    fs.writeFileSync(claimant, 'preserve migration claimant');
    fs.writeFileSync(${JSON.stringify(claimantPathFile)}, claimant);
  }
  return rmdirSync(directory, ...args);
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /Warning: could not remove workflow migration staging directory/);
  const claimant = fs.readFileSync(claimantPathFile, 'utf8');
  assert.equal(fs.readFileSync(claimant, 'utf8'), 'preserve migration claimant');
});

test('workflow migration is idempotent when its v2 destination is migrated again', async () => {
  const source = copyFixture('idempotent-source.workflow.json');
  const firstDestination = path.join(tmp, 'idempotent-first.workflow.json');
  const secondDestination = path.join(tmp, 'idempotent-second.workflow.json');

  const first = await runMigration(source, firstDestination);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const second = await runMigration(firstDestination, secondDestination);
  assert.equal(second.status, 0, second.stderr || second.stdout);

  const firstBytes = fs.readFileSync(firstDestination);
  const secondBytes = fs.readFileSync(secondDestination);
  assert.deepEqual(secondBytes, firstBytes);

  const report = parseJsonOutput(second);
  assert.equal(report.fromSchemaVersion, 2);
  assert.equal(report.toSchemaVersion, 2);
  assert.deepEqual(report.changedCoordinates, []);
  assert.deepEqual(report.preExistingDiagnostics, []);
  assert.deepEqual(report.migrationDiagnostics, []);
  assert.deepEqual(report.newSchemaDiagnostics, []);
  assert.equal(report.destination.sha256, report.source.sha256);
  assert.deepEqual(report.newRequiredViewBox, report.oldRequiredViewBox);
});

test('fallback planning preserves straight-edge rank constraints when mapping absolute pins', async () => {
  const source = path.join(tmp, 'fallback-rank-source.workflow.json');
  const destination = path.join(tmp, 'fallback-rank-destination.workflow.json');
  const document = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Fallback rank mapping',
      output: 'fallback-rank-mapping.html',
      viewBox: [720, 520],
      legend: { mode: 'hidden' },
    },
    lanes: [
      { id: 'pin', label: 'Pinned label' },
      { id: 'straight', label: 'Straight constraint' },
      { id: 'blocker', label: 'Blocker' },
    ],
    nodes: [
      { id: 'a', lane: 'pin', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'pin', col: 1, type: 'backend', label: 'B' },
      { id: 'c', lane: 'straight', col: 0, type: 'backend', label: 'C' },
      { id: 'd', lane: 'straight', col: 1, type: 'backend', label: 'D' },
      { id: 'obstacle', lane: 'blocker', col: 4, type: 'database', label: 'Obstacle' },
    ],
    mainPath: ['a', 'b'],
    edges: [
      {
        id: 'pin-edge',
        from: 'a',
        to: 'b',
        label: 'p',
        labelAt: [562, 367],
        route: 'bottom-channel',
        fromSide: 'bottom',
        toSide: 'bottom',
      },
      { id: 'straight-edge', from: 'c', to: 'd', label: 'x', route: 'straight' },
    ],
  };
  fs.writeFileSync(source, `${JSON.stringify(document, null, 2)}\n`);

  const result = await runMigration(source, destination);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const migrated = JSON.parse(fs.readFileSync(destination, 'utf8'));
  assert.deepEqual(migrated.edges[0].labelAt, [643.52, 367]);
  const report = parseJsonOutput(result);
  assert.deepEqual(report.changedCoordinates, [{
    path: '/edges/0/labelAt/0',
    from: 562,
    to: 643.52,
  }]);
  assert.deepEqual(report.newSchemaDiagnostics, []);
});

// The packaged examples used to double as v1 fixtures for this diagnostic.
// They ship as schema v2 now (#1465), so the case keeps its own copy of the
// two v1 spellings whose `route` presets the migration has to refuse.
for (const { fixture, expectedEdge } of [
  { fixture: 'v1-route-preset-conflict.incident.workflow.json', expectedEdge: ['alert', 'page'] },
  { fixture: 'v1-route-preset-conflict.release.workflow.json', expectedEdge: ['pull_request', 'build'] },
]) {
  test(`workflow migration preserves causal route diagnostics for exported ${fixture}`, async () => {
    const source = path.join(__dirname, 'fixtures', fixture);
    const destination = path.join(tmp, `migrated-${fixture}`);
    const sourceBefore = fs.readFileSync(source);

    const validation = await runValidation(source);
    assert.equal(validation.status, 0, validation.stderr || validation.stdout);
    const result = await runMigration(source, destination);
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(destination), false);
    assert.deepEqual(fs.readFileSync(source), sourceBefore);

    const failure = parseJsonOutput(result);
    assert.equal(failure.diagnostics.length, 1, JSON.stringify(failure.diagnostics, null, 2));
    assert.ok(failure.diagnostics.every(({ message }) => !/mainPath step .* no matching edge/.test(message)));
    const [diagnostic] = failure.diagnostics;
    assert.equal(diagnostic.code, 'workflow/route-preset-conflict');
    assert.deepEqual([diagnostic.subject?.from, diagnostic.subject?.to], expectedEdge);
    assert.equal(diagnostic.subject?.route, 'drop');
  });
}

test('workflow migration rejects the source path as its destination without changing the file', async () => {
  const source = copyFixture('same-path.workflow.json');
  const sourceBefore = fs.readFileSync(source);

  const result = await runMigration(source, source);
  assert.notEqual(result.status, 0);
  assert.deepEqual(fs.readFileSync(source), sourceBefore);

  const failure = parseJsonOutput(result);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'migrate');
  assert.ok(Array.isArray(failure.diagnostics));
  assert.equal(failure.diagnostics.length, 1);
  assert.equal(failure.diagnostics[0].code, 'migration/source-destination');
  assert.match(failure.error, /source|destination/i);
  assert.ok(failure.diagnostics[0].supportedFixes.some((fix) => /different.*destination/i.test(fix)));
});

test('workflow migration reports a cyclic-symlink destination as structured JSON', async () => {
  const source = copyFixture('symlink-cycle-source.workflow.json');
  const destination = path.join(tmp, 'migration-cycle-a.workflow.json');
  const otherLink = path.join(tmp, 'migration-cycle-b.workflow.json');
  fs.symlinkSync(otherLink, destination, 'file');
  fs.symlinkSync(destination, otherLink, 'file');

  const result = await runMigration(source, destination);
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr, '');
  const failure = parseJsonOutput(result);
  assert.equal(failure.ok, false);
  assert.equal(failure.diagnostics[0].code, 'output/symlink-cycle');
  assert.equal(failure.diagnostics[0].subject.output, path.resolve(destination));
});

test('workflow migration rejects a dangling destination symlink without touching it', async () => {
  const source = copyFixture('dangling-destination-source.workflow.json');
  const destination = path.join(tmp, 'dangling-destination.workflow.json');
  const missingTarget = path.join(tmp, 'missing-migration-target.workflow.json');
  fs.symlinkSync(missingTarget, destination, 'file');
  const linkBefore = fs.readlinkSync(destination);

  const result = await runMigration(source, destination);

  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.lstatSync(destination).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(destination), linkBefore);
  assert.equal(fs.existsSync(missingTarget), false);
  assert.equal(parseJsonOutput(result).diagnostics[0].code, 'migration/destination-type');
});

test('workflow migration preserves a destination claimant created before final verification', async () => {
  const source = copyFixture('destination-race-source.workflow.json');
  const destination = path.join(tmp, 'destination-race.workflow.json');
  const claimant = '{"claimant":"migration destination"}\n';
  const importModule = path.join(tmp, 'claim-migration-destination.mjs');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
const readFileSync = fs.readFileSync;
let sourceReads = 0;
fs.readFileSync = (file, ...args) => {
  const bytes = readFileSync(file, ...args);
  if (String(file) === ${JSON.stringify(source)}) {
    sourceReads += 1;
    if (sourceReads === 2) {
      fs.writeFileSync(${JSON.stringify(destination)}, ${JSON.stringify(claimant)}, { flag: 'wx' });
    }
  }
  return bytes;
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.readFileSync(destination, 'utf8'), claimant);
  assert.equal(parseJsonOutput(result).diagnostics[0].code, 'migration/destination-changed');
});

test('workflow migration preserves candidate and destination claimants introduced in the publish window', async () => {
  const source = copyFixture('candidate-publish-race-source.workflow.json');
  const destination = path.join(tmp, 'candidate-publish-race.workflow.json');
  const detachedCandidate = path.join(tmp, 'owned-candidate-before-publish.workflow.json');
  const claimant = '{"claimant":"candidate publish window"}\n';
  const importModule = path.join(tmp, 'claim-migration-candidate-during-publish.mjs');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
import path from 'node:path';
const linkSync = fs.linkSync.bind(fs);
let claimed = false;
fs.linkSync = (sourcePath, targetPath, ...args) => {
  if (!claimed
      && path.basename(String(sourcePath)) === 'candidate.workflow.json'
      && path.basename(String(targetPath)) === ${JSON.stringify(path.basename(destination))}) {
    claimed = true;
    fs.renameSync(sourcePath, ${JSON.stringify(detachedCandidate)});
    fs.writeFileSync(sourcePath, ${JSON.stringify(claimant)}, { flag: 'wx' });
  }
  return linkSync(sourcePath, targetPath, ...args);
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.equal(parseJsonOutput(result).diagnostics[0].code, 'migration/destination-changed');
  assert.equal(fs.readFileSync(destination, 'utf8'), claimant);
  const staging = fs.readdirSync(tmp)
    .find((entry) => entry.startsWith('.archify-migration-')
      && fs.existsSync(path.join(tmp, entry, 'candidate.workflow.json')));
  assert.ok(staging, 'the candidate claimant must remain named in private staging');
  assert.equal(fs.readFileSync(path.join(tmp, staging, 'candidate.workflow.json'), 'utf8'), claimant);
  assert.equal(JSON.parse(fs.readFileSync(detachedCandidate, 'utf8')).schema_version, 2);
});

test('workflow migration verifies the final published binding and preserves a last-window target claimant', async () => {
  const source = copyFixture('final-publish-race-source.workflow.json');
  const destination = path.join(tmp, 'final-publish-race.workflow.json');
  const detachedPublished = path.join(tmp, 'detached-final-published.workflow.json');
  const claimant = '{"claimant":"final published window"}\n';
  const importModule = path.join(tmp, 'claim-final-migration-publication.mjs');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
import path from 'node:path';
const unlinkSync = fs.unlinkSync.bind(fs);
let claimed = false;
fs.unlinkSync = (file, ...args) => {
  const result = unlinkSync(file, ...args);
  if (!claimed
      && path.basename(String(file)) === 'candidate.workflow.json'
      && path.basename(path.dirname(String(file))).startsWith('.archify-remove-')) {
    claimed = true;
    fs.renameSync(${JSON.stringify(destination)}, ${JSON.stringify(detachedPublished)});
    fs.writeFileSync(${JSON.stringify(destination)}, ${JSON.stringify(claimant)}, { flag: 'wx' });
  }
  return result;
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.equal(parseJsonOutput(result).diagnostics[0].code, 'migration/destination-changed');
  assert.equal(fs.readFileSync(destination, 'utf8'), claimant);
  assert.equal(JSON.parse(fs.readFileSync(detachedPublished, 'utf8')).schema_version, 2);
});

test('workflow migration preserves an existing destination replaced during candidate mode finalization', async () => {
  const source = copyFixture('destination-chmod-race-source.workflow.json');
  const destination = path.join(tmp, 'destination-chmod-race.workflow.json');
  const detached = path.join(tmp, 'detached-destination-chmod-race.workflow.json');
  const previous = '{"previous":"migration destination"}\n';
  const claimant = '{"claimant":"migration destination during chmod"}\n';
  fs.writeFileSync(destination, previous);
  const importModule = path.join(tmp, 'claim-migration-destination-during-chmod.mjs');
  fs.writeFileSync(importModule, `
import fs from 'node:fs';
import path from 'node:path';
const chmodSync = fs.chmodSync.bind(fs);
const renameSync = fs.renameSync.bind(fs);
const writeFileSync = fs.writeFileSync.bind(fs);
let claimed = false;
fs.chmodSync = (file, ...args) => {
  const result = chmodSync(file, ...args);
  if (!claimed
    && path.basename(String(file)) === 'candidate.workflow.json'
    && path.basename(path.dirname(String(file))).startsWith('.archify-migration-')) {
    claimed = true;
    renameSync(${JSON.stringify(destination)}, ${JSON.stringify(detached)});
    writeFileSync(${JSON.stringify(destination)}, ${JSON.stringify(claimant)}, { flag: 'wx' });
  }
  return result;
};
`);

  const result = await runMigration(source, destination, { importModule });

  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.readFileSync(destination, 'utf8'), claimant);
  assert.equal(fs.readFileSync(detached, 'utf8'), previous);
  assert.equal(parseJsonOutput(result).diagnostics[0].code, 'migration/destination-changed');
});

test('failed workflow migration emits diagnostics and never writes its destination', async () => {
  const source = path.join(tmp, 'pin-conflict-source.workflow.json');
  const destination = path.join(tmp, 'pin-conflict-destination.workflow.json');
  fs.writeFileSync(source, `${JSON.stringify(explicitPinConflictWorkflow(), null, 2)}\n`);
  assert.equal(fs.existsSync(destination), false);

  const result = await runMigration(source, destination);
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(destination), false, 'a failed migration must not leave a partial destination');

  const failure = parseJsonOutput(result);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'migrate');
  assert.ok(Array.isArray(failure.diagnostics));
  assert.ok(
    failure.diagnostics.some(({ code }) => code === 'workflow/explicit-pin-conflict'),
    JSON.stringify(failure.diagnostics, null, 2),
  );
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
