import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseFlowchart, importFlowchart } from '../archify/importers/flowchart.mjs';
import { commitImportOutput, OutputPathError } from '../archify/renderers/shared/output-path.mjs';
import { textUnits } from '../archify/renderers/shared/utils.mjs';
import { SaxesParser } from 'saxes';
import { extractSvgs } from './helpers/xml.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const fixturesDir = path.join(__dirname, 'fixtures', 'flowchart');

function readFixture(name) {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

// --- Valid imports -------------------------------------------------------

test('valid simple flowchart imports into typed architecture IR', () => {
  const result = parseFlowchart(readFixture('valid-simple.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.schema_version, 1);
  assert.equal(result.ir.diagram_type, 'architecture');
  assert.equal(result.ir.components.length, 4);
  assert.equal(result.ir.connections.length, 3);
  const labels = result.ir.components.map((c) => c.label);
  assert.ok(labels.includes('API Server'));
  assert.ok(labels.includes('PostgreSQL'));
  assert.ok(labels.includes('Redis Cache'));
  assert.ok(labels.includes('Analytics Worker'));
});

test('valid subgraph flowchart maps subgraphs to boundaries', () => {
  const result = parseFlowchart(readFixture('valid-subgraph.mmd'));
  assert.ok(result.ok);
  assert.equal(result.ir.components.length, 4);
  assert.equal(result.ir.connections.length, 3);
  assert.ok(result.ir.boundaries, 'Expected boundaries from subgraphs');
  assert.equal(result.ir.boundaries.length, 2);
  const boundaryLabels = result.ir.boundaries.map((b) => b.label);
  assert.ok(boundaryLabels.includes('Frontend'));
  assert.ok(boundaryLabels.includes('Backend'));
  const frontend = result.ir.boundaries.find((b) => b.label === 'Frontend');
  assert.ok(frontend.wraps.includes('A'));
  assert.ok(frontend.wraps.includes('B'));
  const backend = result.ir.boundaries.find((b) => b.label === 'Backend');
  assert.ok(backend.wraps.includes('C'));
  assert.ok(backend.wraps.includes('D'));
});

test('nested subgraphs record membership in every enclosing region', () => {
  const result = parseFlowchart(readFixture('valid-nested-subgraphs.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.boundaries.length, 2);
  const outer = result.ir.boundaries.find((b) => b.label === 'Outer');
  const inner = result.ir.boundaries.find((b) => b.label === 'Inner');
  assert.ok(outer, 'Expected an Outer boundary');
  assert.ok(inner, 'Expected an Inner boundary');
  assert.ok(outer.wraps.includes('A'), 'Outer must record A so its wraps list is not empty');
  assert.ok(inner.wraps.includes('A'), 'Inner must record A');
});

test('valid labeled edges preserve labels in connections', () => {
  const result = parseFlowchart(readFixture('valid-labeled-edges.mmd'));
  assert.ok(result.ok);
  assert.equal(result.ir.connections.length, 4);
  const labeledConn = result.ir.connections.find((c) => c.label === 'HTTPS request');
  assert.ok(labeledConn, 'Expected a connection labeled "HTTPS request"');
  const sqlConn = result.ir.connections.find((c) => c.label === 'SQL query');
  assert.ok(sqlConn, 'Expected a connection labeled "SQL query"');
  const cacheConn = result.ir.connections.find((c) => c.label === 'cache miss');
  assert.ok(cacheConn, 'Expected a connection labeled "cache miss"');
  assert.equal(cacheConn.variant, 'dashed');
});

test('valid chained edges create multiple connections from one line', () => {
  const result = parseFlowchart(readFixture('valid-chained.mmd'));
  assert.ok(result.ok);
  assert.equal(result.ir.components.length, 4);
  assert.equal(result.ir.connections.length, 3);
  assert.equal(result.ir.connections[0].from, 'A');
  assert.equal(result.ir.connections[0].to, 'B');
  assert.equal(result.ir.connections[1].from, 'B');
  assert.equal(result.ir.connections[1].to, 'C');
  assert.equal(result.ir.connections[2].from, 'C');
  assert.equal(result.ir.connections[2].to, 'D');
});

test('a later explicit node declaration updates the earlier implicit one', () => {
  const result = parseFlowchart(readFixture('valid-redeclared-labels.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.components.length, 2);
  const a = result.ir.components.find((c) => c.id === 'A');
  const b = result.ir.components.find((c) => c.id === 'B');
  assert.equal(a.label, 'Named source');
  assert.equal(b.label, 'Named target');
});

test('a later explicit declaration inside the same statement still wins', () => {
  const result = parseFlowchart(readFixture('valid-same-statement-redeclare.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  const b = result.ir.components.find((c) => c.id === 'B');
  assert.equal(b.label, 'Named bee', 'The later explicit declaration must not be dropped within one statement');
});

test('an implicit self-reference refined later in the same statement keeps the label', () => {
  const result = parseFlowchart('flowchart LR\n  A --> A[Label]');
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  const a = result.ir.components.find((c) => c.id === 'A');
  assert.equal(a.label, 'Label', 'A --> A[Label] must import the explicit label, not the bare id');
});

test('conflicting explicit declarations within one statement exit non-zero', () => {
  const result = parseFlowchart(readFixture('malformed-conflicting-same-statement.mmd'));
  assert.ok(!result.ok, 'Expected A[One] --> A[Two] to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-conflicting-node-declaration'));
});

test('RL direction places sources to the right of their targets', () => {
  const result = parseFlowchart(readFixture('valid-direction-rl.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  const a = result.ir.components.find((c) => c.id === 'A');
  const b = result.ir.components.find((c) => c.id === 'B');
  assert.ok(a.pos[0] > b.pos[0], `RL: source x=${a.pos[0]} must exceed target x=${b.pos[0]}`);
});

test('BT direction places sources below their targets', () => {
  const result = parseFlowchart(readFixture('valid-direction-bt.mmd'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  const a = result.ir.components.find((c) => c.id === 'A');
  const b = result.ir.components.find((c) => c.id === 'B');
  assert.ok(a.pos[1] > b.pos[1], `BT: source y=${a.pos[1]} must exceed target y=${b.pos[1]}`);
  const labeled = result.ir.connections.find((c) => c.label === 'retry');
  assert.ok(labeled, 'Expected the labeled B→C connection');
  assert.ok(labeled.labelDy < 0, 'BT labels shift upward toward the route midpoint');
});

test('LR and TD layouts keep their original orientation', () => {
  const lr = parseFlowchart('flowchart LR\n  A[Source] --> B[Target]');
  assert.ok(lr.ok);
  const aLr = lr.ir.components.find((c) => c.id === 'A');
  const bLr = lr.ir.components.find((c) => c.id === 'B');
  assert.ok(aLr.pos[0] < bLr.pos[0], 'LR: source must sit left of target');
  const td = parseFlowchart('flowchart TD\n  A[Source] --> B[Target]');
  assert.ok(td.ok);
  const aTd = td.ir.components.find((c) => c.id === 'A');
  const bTd = td.ir.components.find((c) => c.id === 'B');
  assert.ok(aTd.pos[1] < bTd.pos[1], 'TD: source must sit above target');
});

test('all component types are valid Archify componentType values', () => {
  const result = parseFlowchart(readFixture('valid-subgraph.mmd'));
  assert.ok(result.ok);
  const validTypes = ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external'];
  for (const comp of result.ir.components) {
    assert.ok(validTypes.includes(comp.type), `Component ${comp.id} has invalid type "${comp.type}"`);
  }
});

test('all component ids match the Archify id pattern', () => {
  const result = parseFlowchart(readFixture('valid-simple.mmd'));
  assert.ok(result.ok);
  const idPattern = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
  for (const comp of result.ir.components) {
    assert.match(comp.id, idPattern, `Component id "${comp.id}" does not match pattern`);
  }
});

// --- Malformed sources ---------------------------------------------------

test('unclosed subgraph exits non-zero with a stable diagnostic', () => {
  const result = parseFlowchart(readFixture('malformed-unclosed-subgraph.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-unclosed-subgraph'));
});

test('unclosed node shape exits non-zero with a stable diagnostic', () => {
  const result = parseFlowchart(readFixture('malformed-unclosed-shape.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-unclosed-node-shape'));
});

test('missing diagram declaration exits non-zero with a stable diagnostic', () => {
  const result = parseFlowchart(readFixture('malformed-no-declaration.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-missing-declaration'));
});

test('unbalanced end exits non-zero with a stable diagnostic', () => {
  const result = parseFlowchart(readFixture('malformed-unbalanced-end.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-unbalanced-end'));
});

test('conflicting explicit redeclarations exit non-zero instead of silently picking one', () => {
  const result = parseFlowchart(readFixture('malformed-conflicting-redeclaration.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-conflicting-node-declaration'));
});

// --- Unsupported sources --------------------------------------------------

test('classDef directive exits non-zero with a stable named diagnostic', () => {
  const result = parseFlowchart(readFixture('unsupported-classDef.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/unsupported-keyword-classdef'));
});

test('style directive exits non-zero with a stable named diagnostic', () => {
  const result = parseFlowchart(readFixture('unsupported-style.mmd'));
  assert.ok(!result.ok);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/unsupported-keyword-style'));
});

test('open link "---" exits non-zero instead of becoming a dashed edge', () => {
  const result = parseFlowchart(readFixture('unsupported-open-link.mmd'));
  assert.ok(!result.ok, 'Expected the open link "---" to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/unsupported-edge-syntax'));
});

test('dotted open link "-." exits non-zero with the unsupported-edge diagnostic', () => {
  const result = parseFlowchart(readFixture('unsupported-dotted-open-link.mmd'));
  assert.ok(!result.ok, 'Expected the dotted open link "-." to be rejected');
  const diag = result.diagnostics.find((d) => d.code === 'import/unsupported-edge-syntax');
  assert.ok(diag, `Expected import/unsupported-edge-syntax, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(!result.diagnostics.some((d) => d.code === 'import/flowchart-invalid-node-id'),
    'The rejection must not surface as an invalid-node-id parse error');
  assert.ok(diag.message.includes('"-.-"'), 'The diagnostic should name the offending open-link form');
});

test('subgraph "direction" directive exits non-zero instead of inventing components', () => {
  const result = parseFlowchart(readFixture('unsupported-subgraph-direction.mmd'));
  assert.ok(!result.ok, 'Expected the subgraph direction directive to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/unsupported-direction-directive'));
});

test('CLI import command exits non-zero for the open link with a stable diagnostic', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixture = path.join(fixturesDir, 'unsupported-open-link.mmd');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for the open link "---"');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.some((d) => d.code === 'import/unsupported-edge-syntax'));
});

test('CLI import command emits a schema-v1 receipt for a missing input in --json mode', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for missing input');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.command, 'import');
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.some((d) => d.code === 'import/missing-input'));
});

test('CLI import command emits a schema-v1 receipt for an unsupported format in --json mode', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const result = spawnSync(process.execPath, [cli, 'import', 'not-a-format', 'input.mmd', '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for unsupported format');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.some((d) => d.code === 'import/unsupported-format'));
});

test('CLI import command emits a schema-v1 receipt for an unknown option in --json mode', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', 'input.mmd', '--bogus', '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for unknown option');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.some((d) => d.code === 'import/unknown-option'));
});

test('CLI import command rejects invalid UTF-8 input instead of importing replacement characters', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-utf8-'));
  const src = path.join(tmpDir, 'bad.mmd');
  // "caf" + raw 0xE9 is not valid UTF-8; a lossy decode would import "caf�".
  fs.writeFileSync(src, Buffer.concat([
    Buffer.from('flowchart LR\nA["caf', 'utf8'),
    Buffer.from([0xe9]),
    Buffer.from('"] --> B["ok"]\n', 'utf8'),
  ]));
  try {
    const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(result.status, 0, 'Expected non-zero exit for invalid UTF-8 input');
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'input/encoding'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import command reports the source position in human-readable errors', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-position-'));
  const src = path.join(tmpDir, 'stray-end.mmd');
  fs.writeFileSync(src, 'flowchart LR\nA --> B\nend\n', 'utf8');
  try {
    const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', src], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(result.status, 0, 'Expected non-zero exit for a stray "end"');
    assert.ok(
      result.stderr.includes('(line 3, column 1)'),
      `Expected the diagnostic position in stderr, got: ${result.stderr}`,
    );
    assert.ok(result.stderr.includes('[import/flowchart-unbalanced-end]'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import command still accepts a correctly encoded literal U+FFFD', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-utf8-ok-'));
  const src = path.join(tmpDir, 'ok.mmd');
  fs.writeFileSync(src, 'flowchart LR\nA["caf�"] --> B["ok"]\n', 'utf8');
  try {
    const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(result.status, 0, `Expected success for valid UTF-8, got: ${result.stderr}`);
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, true);
    assert.equal(receipt.components, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unspaced directed edge "A-->B" is parsed rather than mangled into a node id', () => {
  const result = parseFlowchart('flowchart LR\nA-->B\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.ir.connections.some((c) => c.from === 'A' && c.to === 'B'));
});

test('spaced open link "A --- B" is rejected with unsupported-edge-syntax', () => {
  const result = parseFlowchart('flowchart LR\nA --- B\n');
  assert.ok(!result.ok, 'Expected the open link to be rejected');
  const diag = result.diagnostics.find((d) => d.code === 'import/unsupported-edge-syntax');
  assert.ok(diag, `Expected unsupported-edge-syntax, got: ${JSON.stringify(result.diagnostics)}`);
});

test('non-spaced open link "A---B" is rejected rather than silently omitted', () => {
  const result = parseFlowchart('flowchart LR\nA---B\n');
  assert.ok(!result.ok, 'Expected the open link to be rejected');
  const diag = result.diagnostics.find((d) => d.code === 'import/unsupported-edge-syntax');
  assert.ok(diag, `Expected unsupported-edge-syntax, got: ${JSON.stringify(result.diagnostics)}`);
  // The edge must not be silently dropped.
  assert.ok(!result.ir || result.ir.connections.length === 0,
    'A rejected open link must not leave a connection');
});

test('long directed arrows are mapped to their edge variant', () => {
  const solid = parseFlowchart('flowchart LR\nA--->B\n');
  assert.ok(solid.ok, `Expected long solid arrow to pass, got: ${JSON.stringify(solid.diagnostics)}`);
  // The default "solid" variant is omitted from the IR to keep it compact.
  assert.equal(solid.ir.connections[0].variant || 'solid', 'solid');

  const dashed = parseFlowchart('flowchart LR\nA-...->B\n');
  assert.ok(dashed.ok, `Expected long dotted arrow to pass, got: ${JSON.stringify(dashed.diagnostics)}`);
  assert.equal(dashed.ir.connections[0].variant, 'dashed');

  const emphasis = parseFlowchart('flowchart LR\nA====>B\n');
  assert.ok(emphasis.ok, `Expected long thick arrow to pass, got: ${JSON.stringify(emphasis.diagnostics)}`);
  assert.equal(emphasis.ir.connections[0].variant, 'emphasis');
});

test('a source-less two-node cycle keeps its nodes on the declared layout axis', () => {
  // "A --> B" + "B --> A" has no in-degree-zero node; the layout must still
  // layer the cycle along the declared axis instead of stacking both nodes
  // in the first column/row.
  const lr = parseFlowchart('flowchart LR\n  A --> B\n  B --> A\n');
  assert.ok(lr.ok, `Expected ok, got diagnostics: ${JSON.stringify(lr.diagnostics)}`);
  const aLr = lr.ir.components.find((c) => c.id === 'A');
  const bLr = lr.ir.components.find((c) => c.id === 'B');
  assert.ok(aLr.pos[0] < bLr.pos[0], `LR cycle: A x=${aLr.pos[0]} must sit left of B x=${bLr.pos[0]}`);

  const td = parseFlowchart('flowchart TD\n  A --> B\n  B --> A\n');
  assert.ok(td.ok, `Expected ok, got diagnostics: ${JSON.stringify(td.diagnostics)}`);
  const aTd = td.ir.components.find((c) => c.id === 'A');
  const bTd = td.ir.components.find((c) => c.id === 'B');
  assert.ok(aTd.pos[1] < bTd.pos[1], `TD cycle: A y=${aTd.pos[1]} must sit above B y=${bTd.pos[1]}`);
});

test('a Mermaid ";" statement separator exits with the dedicated diagnostic', () => {
  const trailing = parseFlowchart('flowchart LR\n  A --> B;\n');
  assert.ok(!trailing.ok, 'Expected a trailing ";" to be rejected');
  const trailingDiag = trailing.diagnostics.find((d) => d.code === 'import/unsupported-statement-separator');
  assert.ok(trailingDiag, `Expected unsupported-statement-separator, got: ${JSON.stringify(trailing.diagnostics)}`);

  const joined = parseFlowchart('flowchart LR\n  A --> B; C --> D\n');
  assert.ok(!joined.ok, 'Expected a ";"-joined statement pair to be rejected');
  const joinedDiag = joined.diagnostics.find((d) => d.code === 'import/unsupported-statement-separator');
  assert.ok(joinedDiag, `Expected unsupported-statement-separator, got: ${JSON.stringify(joined.diagnostics)}`);
  assert.ok(joinedDiag.message.includes('C --> D'), 'The diagnostic must name the topology that would be dropped');

  // The declaration line keeps its own diagnostic for ";"-joined statements.
  const decl = parseFlowchart('flowchart LR; A --> B\n');
  assert.ok(!decl.ok, 'Expected a ";"-joined declaration statement to be rejected');
  assert.ok(decl.diagnostics.some((d) => d.code === 'import/declaration-remainder'));
});

test('labeled arrows accept hyphens in the text and longer arrow shafts', () => {
  const result = parseFlowchart('flowchart LR\nA -- read-only --> B\nC -- submit ----> D\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.ir.connections.some((c) => c.from === 'A' && c.to === 'B' && c.label === 'read-only'));
  assert.ok(result.ir.connections.some((c) => c.from === 'C' && c.to === 'D' && c.label === 'submit'
    && (c.variant || 'solid') === 'solid'));
});

test('dotted labeled arrows accept dots inside the label text', () => {
  const result = parseFlowchart('flowchart LR\nE -. v1.2 .-> F\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.connections[0].label, 'v1.2');
  assert.equal(result.ir.connections[0].variant, 'dashed');
});

test('labeled-arrow text cannot absorb an operator run and drop the node after it', () => {
  // "A -- x --- B --> C" previously imported as a single A→C edge labeled
  // "x --- B", silently dropping node B and the open link. The same applies
  // to the dotted "-. text .->" form, to a label starting with an operator
  // run, and to every other Mermaid link shaft family — thick "===",
  // invisible "~~~", back-arrow "<--", and circle/cross endpoints "o--"/"x--".
  for (const stmt of [
    'A -- x --- B --> C',
    'A -- x -- B --> C',
    'A -- x -.- B --> C',
    'A -- --- B --> C',
    'A -. x --- B .-> C',
    'A -- x === B --> C',
    'A -- x == B --> C',
    'A -- x ~~~ B --> C',
    'A -- x <-- B --> C',
    'A -- x o-- B --> C',
    'A -- x x-- B --> C',
    'A -. x === B .-> C',
  ]) {
    const result = parseFlowchart(`flowchart LR\n${stmt}\n`);
    assert.ok(!result.ok, `Expected "${stmt}" to be rejected, got ok`);
    assert.ok(
      result.diagnostics.some((d) => d.code === 'import/flowchart-edge-label-operator'),
      `Expected import/flowchart-edge-label-operator for "${stmt}", got ${JSON.stringify(result.diagnostics)}`,
    );
  }
});

test('single spaced operator characters are still valid labeled-arrow text', () => {
  for (const [stmt, label] of [
    ['A -- cost - benefit --> B', 'cost - benefit'],
    ['A -- width = height --> B', 'width = height'],
    ['A -- almost ~ done --> B', 'almost ~ done'],
    ['A -- v~beta --> B', 'v~beta'],
    ['A -- x==y --> B', 'x==y'],
  ]) {
    const result = parseFlowchart(`flowchart LR\n${stmt}\n`);
    assert.ok(result.ok, `Expected "${stmt}" to import, got: ${JSON.stringify(result.diagnostics)}`);
    assert.equal(result.ir.connections[0].label, label);
  }
});

test('a trailing ";" on a subgraph declaration does not leak into the title', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph Tier;\n  A[Inside]\nend\nB[Out] --> A\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.ir.boundaries.some((b) => b.label === 'Tier' && b.wraps.includes('A')));
});

test('node ids with internal hyphens are preserved when not starting an edge', () => {
  const result = parseFlowchart('flowchart LR\nA-B --> B-C\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.ir.components.some((c) => c.id === 'A-B'));
  assert.ok(result.ir.components.some((c) => c.id === 'B-C'));
  assert.ok(result.ir.connections.some((c) => c.from === 'A-B' && c.to === 'B-C'));
});

test('every imported valid fixture passes showcase layout validation', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixtures = fs.readdirSync(fixturesDir).filter((f) => f.startsWith('valid-') && f.endsWith('.mmd'));
  assert.ok(fixtures.length >= 8, `Expected the full valid fixture set, found: ${fixtures.join(', ')}`);
  for (const name of fixtures) {
    const fixture = path.join(fixturesDir, name);
    const tmpOut = path.join(os.tmpdir(), `archify-import-${name.replace(/\.mmd$/, '')}-${Date.now()}.json`);
    const imported = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, tmpOut, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(imported.status, 0, `${name}: import failed: ${imported.stderr}`);
    const validated = spawnSync(process.execPath, [cli, 'validate', 'architecture', tmpOut, '--quality', 'showcase', '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(validated.status, 0, `${name}: showcase validation failed: ${validated.stdout}`);
    fs.unlinkSync(tmpOut);
  }
});

// --- Adversarial sources -------------------------------------------------

test('adversarial HTML injection in node labels is preserved as text, not interpreted', () => {
  const result = parseFlowchart(readFixture('adversarial-injection.mmd'));
  assert.ok(result.ok);
  const labels = result.ir.components.map((c) => c.label);
  // The label should contain the raw text including the script tag, not interpret it.
  assert.ok(labels.some((l) => l.includes('<script>')), 'Label should preserve raw text');
  assert.ok(labels.some((l) => l.includes('malicious')), 'Label should preserve raw text');
});

// --- CLI integration -----------------------------------------------------

test('CLI import command produces valid JSON IR from a flowchart file', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixture = path.join(fixturesDir, 'valid-simple.mmd');
  const tmpOut = path.join(os.tmpdir(), `archify-import-${Date.now()}.json`);
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, tmpOut, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.equal(result.status, 0, `Expected exit 0, got ${result.status}. stderr: ${result.stderr}`);
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, true);
  assert.equal(receipt.command, 'import');
  assert.equal(receipt.source, 'mermaid-flowchart');
  assert.equal(receipt.components, 4);
  assert.equal(receipt.connections, 3);
  // Verify the IR file was written and is valid.
  const ir = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));
  assert.equal(ir.schema_version, 1);
  assert.equal(ir.diagram_type, 'architecture');
  assert.equal(ir.components.length, 4);
  fs.unlinkSync(tmpOut);
});

test('CLI import command exits non-zero for malformed input', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixture = path.join(fixturesDir, 'malformed-unclosed-subgraph.mmd');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for malformed input');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.length > 0);
  assert.ok(receipt.diagnostics[0].code.startsWith('import/'));
});

test('CLI import command exits non-zero for unsupported syntax', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixture = path.join(fixturesDir, 'unsupported-classDef.mmd');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.notEqual(result.status, 0, 'Expected non-zero exit for unsupported syntax');
  const receipt = JSON.parse(result.stdout.trim());
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.some((d) => d.code.startsWith('import/unsupported')));
});

// --- Declaration-line remainder / subgraph endpoints / empty subgraphs ----

test('declaration-line remainder is rejected instead of silently dropping topology', () => {
  const result = parseFlowchart('flowchart LR; A[Lost] --> B[Lost]\nC[Kept]\n');
  assert.ok(!result.ok, 'Expected the statement after "flowchart LR;" to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/declaration-remainder'));
});

test('trailing semicolon on the declaration line is still accepted', () => {
  const result = parseFlowchart('flowchart TD;\nA[Alpha] --> B[Beta]\n');
  assert.ok(result.ok, `Expected a bare trailing semicolon to be accepted, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.components.length, 2);
  assert.equal(result.ir.connections.length, 1);
});

test('edge endpoint that names a subgraph is rejected instead of inventing a component', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph Group\n  A[Inside]\nend\nB[Outside] --> Group\n');
  assert.ok(!result.ok, 'Expected an edge into a subgraph to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/edge-references-subgraph'));
});

test('edge source that names a subgraph is rejected too', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph Group\n  A[Inside]\nend\nGroup --> B[Outside]\n');
  assert.ok(!result.ok, 'Expected an edge out of a subgraph to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/edge-references-subgraph'));
});

test('untitled subgraph is rejected at its own line instead of inventing a component', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph\n  A --> B\n');
  assert.ok(!result.ok, 'Expected a bare "subgraph" line to be rejected');
  const untitled = result.diagnostics.find((d) => d.code === 'import/untitled-subgraph');
  assert.ok(untitled, `Expected import/untitled-subgraph, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(untitled.subject.line, 2);
});

test('untitled subgraph followed by "end" is still rejected at the subgraph line', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph\n  A --> B\nend\n');
  assert.ok(!result.ok, 'Expected a bare "subgraph" line to be rejected before the unmatched "end"');
  const untitled = result.diagnostics.find((d) => d.code === 'import/untitled-subgraph');
  assert.ok(untitled, `Expected import/untitled-subgraph, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(untitled.subject.line, 2);
});

test('empty subgraph is rejected before emitting IR that violates the schema', () => {
  const result = parseFlowchart('flowchart LR\nsubgraph Empty\nend\nA[One] --> B[Two]\n');
  assert.ok(!result.ok, 'Expected the empty subgraph to be rejected');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/empty-subgraph'));
});

test('long labels widen the cell so the import passes the advertised validation handoff', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-long-label-'));
  const src = path.join(tmpDir, 'long.mmd');
  const out = path.join(tmpDir, 'long.json');
  fs.writeFileSync(src, 'flowchart LR\nA[Customer subscription management service] --> B[Backend]\n');
  try {
    const imported = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, out, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(imported.status, 0, `import failed: ${imported.stderr}`);
    const ir = JSON.parse(fs.readFileSync(out, 'utf8'));
    const long = ir.components.find((c) => c.id === 'A');
    const est = Array.from(long.label).length * 6.6;
    assert.ok(long.size[0] + 8 >= est, `Expected component width ${long.size[0]} to fit the ~${Math.round(est)}px label`);
    const validated = spawnSync(process.execPath, [cli, 'validate', 'architecture', out, '--quality', 'showcase', '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(validated.status, 0, `showcase validation failed: ${validated.stdout}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Output-path safety ---------------------------------------------------

test('CLI import rejects an output path that aliases the input and preserves the source', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-alias-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  try {
    const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, src, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(result.status, 0, 'Expected non-zero exit for an aliased output path');
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/input-alias'));
    assert.equal(
      fs.readFileSync(src, 'utf8'),
      'flowchart LR\n  A[Alpha] --> B[Beta]\n',
      'The Mermaid source must be preserved when the output aliases the input',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import rejects a hard-linked output alias by inode identity', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-hardlink-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const linked = path.join(tmpDir, 'out.json');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  fs.linkSync(src, linked);
  try {
    const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, linked, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(result.status, 0, 'Expected non-zero exit for a hard-linked output alias');
    const receipt = JSON.parse(result.stdout.trim());
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/input-alias'));
    assert.equal(
      fs.readFileSync(src, 'utf8'),
      'flowchart LR\n  A[Alpha] --> B[Beta]\n',
      'The Mermaid source must survive a hard-linked output alias',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import returns a stable receipt when the output path is a directory', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-eisdir-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const outDir = path.join(tmpDir, 'out.json');
  fs.mkdirSync(outDir);
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  try {
    const jsonResult = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, outDir, '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(jsonResult.status, 0);
    const receipt = JSON.parse(jsonResult.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/write'));
    const textResult = spawnSync(process.execPath, [cli, 'import', 'flowchart', src, outDir], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.notEqual(textResult.status, 0);
    assert.ok(!textResult.stderr.includes('    at '), 'Expected a formatted diagnostic, not a raw stack trace');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Output-commit race safety (source-preservation holds at commit time) -

function runCliImport(args) {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: 'pipe' });
}

function runCliValidate(file, quality = 'showcase') {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  return spawnSync(process.execPath, [cli, 'validate', 'architecture', file, '--quality', quality, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

test('commitImportOutput refuses an output that resolves to the input at commit time', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-commit-alias-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const out = path.join(tmpDir, 'out.json');
  const source = 'flowchart LR\n  A[Alpha] --> B[Beta]\n';
  fs.writeFileSync(src, source);
  fs.symlinkSync(src, out);
  try {
    const commit = commitImportOutput(src, out, '{"ir":true}\n');
    assert.deepEqual(commit, { ok: false, reason: 'output/input-alias' });
    assert.equal(fs.readFileSync(src, 'utf8'), source, 'The Mermaid source must survive a swapped output symlink');
    assert.equal(fs.lstatSync(out).isSymbolicLink(), true, 'The refused commit must not touch the symlink');
    const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.archify-import-'));
    assert.equal(leftovers.length, 0, 'A refused commit must leave no candidate files behind');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitImportOutput replaces an output symlink without following it', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-commit-symlink-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const target = path.join(tmpDir, 'precious.txt');
  const out = path.join(tmpDir, 'out.json');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  fs.writeFileSync(target, 'user data that must survive');
  fs.symlinkSync(target, out);
  try {
    const commit = commitImportOutput(src, out, '{"ir":true}\n');
    assert.deepEqual(commit, { ok: true });
    assert.equal(fs.lstatSync(out).isSymbolicLink(), false, 'rename(2) must replace the symlink, not write through it');
    assert.equal(fs.readFileSync(out, 'utf8'), '{"ir":true}\n');
    assert.equal(
      fs.readFileSync(target, 'utf8'),
      'user data that must survive',
      'The symlink target must keep its original content',
    );
    const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.archify-import-'));
    assert.equal(leftovers.length, 0, 'A committed output must leave no candidate files behind');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitImportOutput removes the candidate and throws when the output cannot be renamed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-commit-eisdir-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const outDir = path.join(tmpDir, 'out');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  fs.mkdirSync(outDir);
  try {
    assert.throws(() => commitImportOutput(src, outDir, '{"ir":true}\n'));
    const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.archify-import-'));
    assert.equal(leftovers.length, 0, 'A failed commit must clean up its candidate file');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitImportOutput removes the candidate when the write itself fails', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-commit-ewrite-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const out = path.join(tmpDir, 'out.json');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  try {
    // A non-string/non-Buffer payload makes writeFileSync throw after the
    // candidate was created — the same leak path as ENOSPC/EIO on write.
    assert.throws(() => commitImportOutput(src, out, undefined), TypeError);
    const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.archify-import-'));
    assert.equal(leftovers.length, 0, 'A failed write must not leak its candidate file');
    assert.equal(fs.existsSync(out), false, 'A failed write must not create the output');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitImportOutput propagates a symbolic-link cycle as OutputPathError instead of writing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-commit-eloop-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const loop = path.join(tmpDir, 'loop.json');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  fs.symlinkSync(loop, loop);
  try {
    // A cycle cannot be proven non-aliasing; the shared contract diagnoses it
    // instead of silently replacing a link on the cycle via rename(2).
    assert.throws(() => commitImportOutput(src, loop, '{"ir":true}\n'), OutputPathError);
    assert.equal(fs.readFileSync(src, 'utf8'), 'flowchart LR\n  A[Alpha] --> B[Beta]\n', 'The Mermaid source must be preserved');
    const leftovers = fs.readdirSync(tmpDir).filter((name) => name.startsWith('.archify-import-'));
    assert.equal(leftovers.length, 0, 'A refused commit must leave no candidate files behind');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import refuses a symlinked output resolving to a non-JSON target and preserves both files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-ioctl-race-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const target = path.join(tmpDir, 'precious.txt');
  const out = path.join(tmpDir, 'out.json');
  fs.writeFileSync(src, 'flowchart LR\n  A[Alpha] --> B[Beta]\n');
  fs.writeFileSync(target, 'user data that must survive');
  fs.symlinkSync(target, out);
  try {
    // The shared output-path contract refuses an output that resolves through
    // a symlink to a non-.json target instead of silently replacing the link.
    const result = runCliImport(['import', 'flowchart', src, out, '--json']);
    assert.notEqual(result.status, 0, 'Expected the import to refuse a symlink resolving to a non-JSON target');
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/cli-resolved-extension'));
    assert.equal(
      fs.readFileSync(target, 'utf8'),
      'user data that must survive',
      'The symlink target must keep its original content',
    );
    assert.equal(fs.lstatSync(out).isSymbolicLink(), true, 'The refused import must not touch the symlink');
    assert.equal(
      fs.readFileSync(src, 'utf8'),
      'flowchart LR\n  A[Alpha] --> B[Beta]\n',
      'The Mermaid source must be preserved',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import refuses a non-JSON output path before parsing or writing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-ext-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const out = path.join(tmpDir, 'output.txt');
  const source = 'flowchart LR\n  A[Alpha] --> B[Beta]\n';
  fs.writeFileSync(src, source);
  try {
    const result = runCliImport(['import', 'flowchart', src, out, '--json']);
    assert.notEqual(result.status, 0, 'Expected the import to refuse a non-.json output path');
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/cli-extension'));
    assert.equal(fs.readFileSync(src, 'utf8'), source, 'The Mermaid source must be preserved');
    assert.equal(fs.existsSync(out), false, 'No output file may be created for a refused path');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI import refuses an output path on a symbolic-link cycle', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-eloop-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const loop = path.join(tmpDir, 'loop.json');
  const source = 'flowchart LR\n  A[Alpha] --> B[Beta]\n';
  fs.writeFileSync(src, source);
  fs.symlinkSync(loop, loop);
  try {
    const result = runCliImport(['import', 'flowchart', src, loop, '--json']);
    assert.notEqual(result.status, 0, 'Expected the import to refuse a symbolic-link cycle output');
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics.some((d) => d.code === 'output/symlink-cycle'));
    assert.equal(fs.readFileSync(src, 'utf8'), source, 'The Mermaid source must be preserved');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Authored subgraph identity -------------------------------------------

test('an edge to an authored subgraph id is rejected instead of inventing a component', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph G [Group Label]',
    '    A[Alpha]',
    '  end',
    '  B[Beta]',
    '  B --> G',
  ].join('\n'));
  assert.equal(result.ok, false, 'The import must not report ok with an invented component for the subgraph id');
  assert.ok(result.diagnostics.some((d) => d.code === 'import/edge-references-subgraph'));
});

test('subgraph boundary labels carry the title alone, not the raw declaration text', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph G [Group Label]',
    '    A[Alpha]',
    '  end',
  ].join('\n'));
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.boundaries.length, 1);
  assert.equal(result.ir.boundaries[0].label, 'Group Label');
  assert.equal(result.ir.components.length, 1, 'No component may be invented from the subgraph id or title');
});

test('quoted subgraph titles parse to the quoted text', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph G["Group Label"]',
    '    A[Alpha]',
    '  end',
  ].join('\n'));
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  assert.equal(result.ir.boundaries[0].label, 'Group Label');
});

test('an authored node named sg1 imports as an ordinary component after a subgraph', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph Outer [Stuff]',
    '    A[Alpha]',
    '  end',
    '  sg1[Small Node]',
    '  A --> sg1',
  ].join('\n'));
  assert.ok(result.ok, `A Mermaid-unreserved name must not be rejected: ${JSON.stringify(result.diagnostics)}`);
  const sg = result.ir.components.find((c) => c.id === 'sg1');
  assert.ok(sg, 'Expected the sg1 component to be imported');
  assert.equal(sg.label, 'Small Node');
  assert.ok(result.ir.connections.some((c) => c.from === 'A' && c.to === 'sg1'));
});

test('an explicitly declared node sharing a subgraph identity keeps the node for its edges', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph X [Gate]',
    '    A[Alpha]',
    '  end',
    '  Gate[Real Node]',
    '  Gate --> B[Beta]',
  ].join('\n'));
  assert.ok(result.ok, `Expected the explicit node declaration to win: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.ir.components.some((c) => c.id === 'Gate' && c.label === 'Real Node'));
  assert.ok(result.ir.connections.some((c) => c.from === 'Gate' && c.to === 'B'));
});

test('a subgraph with an empty title is rejected', () => {
  const result = parseFlowchart([
    'flowchart TD',
    '  subgraph []',
    '    A[Alpha]',
    '  end',
  ].join('\n'));
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/subgraph-empty-title'));
});

test('CLI import rejects the subgraph-edge case end to end and preserves the source', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-subgraph-edge-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const out = path.join(tmpDir, 'out.json');
  const source = [
    'flowchart TD',
    '  subgraph G [Group Label]',
    '    A[Alpha]',
    '  end',
    '  B[Beta]',
    '  B --> G',
    '',
  ].join('\n');
  fs.writeFileSync(src, source);
  try {
    const result = runCliImport(['import', 'flowchart', src, out, '--json']);
    assert.notEqual(result.status, 0, 'The subgraph-edge topology must not import as ok');
    const receipt = JSON.parse(result.stdout.trim());
    assert.ok(receipt.diagnostics.some((d) => d.code === 'import/edge-references-subgraph'));
    assert.equal(fs.existsSync(out), false, 'A rejected import must not write an output file');
    assert.equal(fs.readFileSync(src, 'utf8'), source, 'The Mermaid source must be preserved');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Import -> validate handoff (gate-valid geometry) ----------------------

const LONG_LABEL = 'This is an extremely long relationship label that is likely wider than the available route gap';

function importThenValidateShowcase(mmd, expectPinnedBelowRow = false, quality = 'showcase') {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-handoff-'));
  const src = path.join(tmpDir, 'diagram.mmd');
  const out = path.join(tmpDir, 'out.json');
  fs.writeFileSync(src, mmd);
  try {
    const imported = runCliImport(['import', 'flowchart', src, out]);
    assert.equal(imported.status, 0, `Expected import to succeed: ${imported.stderr}`);
    const validated = runCliValidate(out, quality);
    assert.equal(
      validated.status,
      0,
      `A supported import must pass the advertised validation handoff: ${validated.stdout}`,
    );
    if (expectPinnedBelowRow) {
      const ir = JSON.parse(fs.readFileSync(out, 'utf8'));
      const labeled = ir.connections.find((c) => c.label === LONG_LABEL);
      assert.ok(labeled, 'Expected the long-labeled connection');
      const [from, to] = [labeled.from, labeled.to].map((id) =>
        ir.components.find((c) => c.id === id));
      if (labeled.labelAt) {
        // Pinned labels anchor either in the guaranteed-empty strip above the
        // topmost row or in the clear lane below the upper row.  The label
        // rect is [lx - w/2, ly - 10, w, 14].
        const minTop = Math.min(...ir.components.map((c) => c.pos[1]));
        const laneTop = from.pos[1] === to.pos[1]
          ? Math.max(from.pos[1] + from.size[1], to.pos[1] + to.size[1])
          : Math.min(from.pos[1] + from.size[1], to.pos[1] + to.size[1]);
        const ly = labeled.labelAt[1];
        assert.ok(
          ly + 4 <= minTop || ly - 10 >= laneTop,
          `Expected the oversized label pinned into a clear zone, got ${JSON.stringify(labeled)}`,
        );
        assert.equal(labeled.labelDy, undefined);
      } else {
        // Unpinned same-row labels stay on the route: the layout must have
        // widened the column boundary until the measured rect fits the gap.
        const [left, right] = to.pos[0] > from.pos[0] ? [from, to] : [to, from];
        const gap = right.pos[0] - (left.pos[0] + left.size[0]);
        const units = textUnits(LONG_LABEL);
        assert.ok(
          gap >= Math.max(30, units * 4.8 + 10),
          `Expected the column gap widened for the ${units}-unit label, got gap ${gap}: ${JSON.stringify(labeled)}`,
        );
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('a long horizontal edge label imports to gate-valid geometry (LR)', () => {
  importThenValidateShowcase(`flowchart LR\n  A[Alpha] -->|${LONG_LABEL}| B[Beta]\n`, true);
});

test('a long horizontal edge label imports to gate-valid geometry (RL)', () => {
  importThenValidateShowcase(`flowchart RL\n  A[Alpha] -->|${LONG_LABEL}| B[Beta]\n`, true);
});

test('a long edge label on a bent route clears the component row at standard quality', () => {
  // A second edge bends the route off the straight two-point path; the
  // canvas-left clamp then anchors the wide label inside a component row and
  // fails the standard-quality handoff (showcase's auto-placement masked this).
  importThenValidateShowcase([
    'flowchart LR',
    '  A[Alpha] --> B[Beta]',
    `  A -->|"${LONG_LABEL}"| C[Gamma]`,
    '',
  ].join('\n'), true, 'standard');
});

test('a long vertical edge label imports to gate-valid geometry (TB)', () => {
  importThenValidateShowcase(`flowchart TB\n  A[Alpha] -->|${LONG_LABEL}| B[Beta]\n`);
});

test('a small cycle imports to gate-valid geometry (A-B-C-B)', () => {
  importThenValidateShowcase([
    'flowchart LR',
    '  A[Alpha] --> B[Beta]',
    '  B --> C[Gamma]',
    '  C --> B',
    '',
  ].join('\n'));
});

test('a shared-successor diamond imports to gate-valid geometry (A-B-D, A-D)', () => {
  importThenValidateShowcase([
    'flowchart LR',
    '  A[Alpha] --> B[Beta]',
    '  B --> D[Delta]',
    '  A --> D',
    '',
  ].join('\n'));
});

// --- Existing behavior unchanged ----------------------------------------

test('importFlowchart receipt has stable schemaVersion and command fields', () => {
  const result = importFlowchart(readFixture('valid-simple.mmd'));
  assert.ok(result.ok);
  assert.equal(result.receipt.schemaVersion, 1);
  assert.equal(result.receipt.command, 'import');
  assert.equal(result.receipt.source, 'mermaid-flowchart');
});

// --- Text preservation / P2 review fixes -----------------------------------

test('empty quoted component label is rejected instead of falling back to the id', () => {
  const result = parseFlowchart('flowchart LR\n  A[""] --> B[Next]\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-label'));
});

test('whitespace-only quoted component label is rejected instead of falling back to the id', () => {
  const result = parseFlowchart('flowchart LR\n  A[" "] --> B[Next]\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-label'));
});

test('nonempty quoted component labels are preserved as authored', () => {
  const result = parseFlowchart('flowchart LR\n  A["  Next  "] --> B[Done]\n');
  assert.ok(result.ok, `Expected ok, got: ${JSON.stringify(result.diagnostics)}`);
  const a = result.ir.components.find((c) => c.id === 'A');
  assert.equal(a.label, '  Next  ', 'Leading and trailing spaces inside the quotes must be preserved');
});

test('empty unquoted component shape is rejected instead of falling back to the id', () => {
  const result = parseFlowchart('flowchart LR\n  A[] --> B[Next]\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-label'));
});

test('whitespace-only unquoted component shape is rejected instead of falling back to the id', () => {
  const result = parseFlowchart('flowchart LR\n  A[ ] --> B[Next]\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-label'));
});

test('invalid XML characters in component labels are rejected at the importer', () => {
  const result = parseFlowchart('flowchart LR\n  A[Hello\u0000world] --> B[Next]\n');
  assert.equal(result.ok, false);
  const xmlDiag = result.diagnostics.find((d) => d.code === 'import/xml-disallowed-character');
  assert.ok(xmlDiag, `Expected xml diagnostic, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(xmlDiag.message.includes('U+0000'));
});

test('invalid XML characters in pipe edge labels are rejected at the importer', () => {
  const result = parseFlowchart('flowchart LR\n  A[Source] -->|\u0000| B[Target]\n');
  assert.equal(result.ok, false);
  const xmlDiag = result.diagnostics.find((d) => d.code === 'import/xml-disallowed-character');
  assert.ok(xmlDiag, `Expected xml diagnostic, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(xmlDiag.message.includes('U+0000'));
});

test('invalid XML characters in inline edge labels are rejected at the importer', () => {
  const result = parseFlowchart('flowchart LR\n  A[Source] -- \u0000 --> B[Target]\n');
  assert.equal(result.ok, false);
  const xmlDiag = result.diagnostics.find((d) => d.code === 'import/xml-disallowed-character');
  assert.ok(xmlDiag, `Expected xml diagnostic, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(xmlDiag.message.includes('U+0000'));
});

test('whitespace-only pipe edge labels are rejected', () => {
  const result = parseFlowchart('flowchart LR\n  A[Source] -->| | B[Target]\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-edge-label'));
});

test('quoted pipe edge labels import the inner text without the quotes', () => {
  const result = parseFlowchart('flowchart LR\n  A[Source] -->|"HTTPS checkout request"| B[Target]\n');
  assert.ok(result.ok, `Expected import to succeed: ${JSON.stringify(result.diagnostics)}`);
  const conn = result.ir.connections.find((c) => c.from === 'A' && c.to === 'B');
  assert.equal(conn.label, 'HTTPS checkout request');
});

test('empty quoted pipe edge labels are rejected like unquoted empty labels', () => {
  for (const label of ['""', '"   "']) {
    const result = parseFlowchart(`flowchart LR\n  A[Source] -->|${label}| B[Target]\n`);
    assert.equal(result.ok, false, `Expected |${label}| to be rejected`);
    assert.ok(result.diagnostics.some((d) => d.code === 'import/flowchart-empty-edge-label'));
  }
});

test('invalid XML characters in subgraph titles are rejected at the importer', () => {
  const result = parseFlowchart('flowchart LR\n  subgraph "Hello\u0000world"\n    A[Inside]\n  end\n  B[Outside] --> A\n');
  assert.equal(result.ok, false);
  const xmlDiag = result.diagnostics.find((d) => d.code === 'import/xml-disallowed-character');
  assert.ok(xmlDiag, `Expected xml diagnostic, got: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(xmlDiag.message.includes('U+0000'));
});

test('whitespace-only subgraph titles are rejected', () => {
  const result = parseFlowchart('flowchart LR\n  subgraph " "\n    A[Inside]\n  end\n  B[Outside] --> A\n');
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'import/subgraph-empty-title'));
});

function parseXml(source) {
  return new SaxesParser({ xmlns: true }).write(source).close();
}

test('imported and delivered flowcharts produce XML-clean SVG without disallowed characters', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-xml-clean-'));
  const src = path.join(tmpDir, 'clean.mmd');
  const ir = path.join(tmpDir, 'clean.json');
  const html = path.join(tmpDir, 'clean.html');
  const source = [
    'flowchart LR',
    '  subgraph "Edge"',
    '    Web[Web App]',
    '  end',
    '  Web -->|Long label text| API(API Server)',
    '  API --> DB[(PostgreSQL)]',
  ].join('\n');
  fs.writeFileSync(src, source);
  try {
    const imported = runCliImport(['import', 'flowchart', src, ir, '--json']);
    assert.equal(imported.status, 0, `import failed: ${imported.stderr}`);
    const validated = runCliValidate(ir);
    assert.equal(validated.status, 0, `validate failed: ${validated.stdout}`);
    const delivered = spawnSync(process.execPath, [cli, 'deliver', 'architecture', ir, html, '--quality', 'showcase', '--json'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.equal(delivered.status, 0, `deliver failed: ${delivered.stdout}`);
    const svgs = extractSvgs(fs.readFileSync(html, 'utf8'));
    assert.ok(svgs.direct.length > 0, 'delivered HTML should contain an SVG');
    for (const svg of svgs.direct) {
      assert.doesNotThrow(() => parseXml(svg), 'delivered SVG must be well-formed XML');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Review round: keyword-prefixed ids, adjacency, diagnostic columns -----

test('hyphenated node ids that start with a keyword prefix import as nodes', () => {
  const result = parseFlowchart([
    'flowchart LR',
    '  style-guide[Style Guide] --> click-tracker[Clicks]',
    '  click-tracker --> default-route[Default Route]',
    '  class-registry --> elk-cluster',
    '  interaction-log --> B',
  ].join('\n'));
  assert.ok(result.ok, `Expected ok, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
  const ids = result.ir.components.map((c) => c.id);
  for (const id of ['style-guide', 'click-tracker', 'default-route', 'class-registry', 'elk-cluster', 'interaction-log', 'B']) {
    assert.ok(ids.includes(id), `missing component ${id}`);
  }
  assert.equal(result.ir.connections.length, 4);
});

test('standalone styling keywords are still rejected when followed by whitespace or colon', () => {
  for (const [line, code] of [
    ['  style guide fill:#fff', 'import/unsupported-keyword-style'],
    ['  classDef hero fill:#f9f', 'import/unsupported-keyword-classdef'],
    ['  click N call fn()', 'import/unsupported-keyword-click'],
    ['  accTitle: My Chart', 'import/unsupported-keyword-acctitle'],
    ['  linkStyle 0 stroke:#fff', 'import/unsupported-keyword-linkstyle'],
  ]) {
    const result = parseFlowchart(`flowchart LR\n${line}\n  A --> B\n`);
    assert.ok(!result.ok, `Expected rejection for "${line}"`);
    assert.ok(result.diagnostics.some((d) => d.code === code), `Expected ${code}, got ${JSON.stringify(result.diagnostics)}`);
  }
});

test('a node following a completed edge on the same line is diagnosed, not imported disconnected', () => {
  for (const line of ['  A --> B C', '  A --> B C[Third]', '  A[One] B[Two]']) {
    const result = parseFlowchart(`flowchart LR\n${line}\n`);
    assert.ok(!result.ok, `Expected rejection for "${line}"`);
    assert.ok(
      result.diagnostics.some((d) => d.code === 'import/flowchart-expected-edge'),
      `Expected import/flowchart-expected-edge for "${line}", got ${JSON.stringify(result.diagnostics)}`,
    );
  }
  // Chained edges on one line remain valid — only bare adjacency is rejected.
  const chained = parseFlowchart('flowchart LR\n  A --> B --> C\n');
  assert.ok(chained.ok, `Expected ok, got ${JSON.stringify(chained.diagnostics)}`);
});

test('diagnostic columns point into the source line, not the trimmed text', () => {
  // "    A[One] --- B[Two]" — the open link starts at column 12 in the file
  // (4-space indent plus column 8 of the trimmed statement).
  const openLink = parseFlowchart('flowchart LR\n  subgraph G\n    A[One] --- B[Two]\n  end\n');
  assert.ok(!openLink.ok);
  const linkDiag = openLink.diagnostics.find((d) => d.code === 'import/unsupported-edge-syntax');
  assert.ok(linkDiag, `Expected unsupported-edge-syntax, got ${JSON.stringify(openLink.diagnostics)}`);
  assert.equal(linkDiag.subject.line, 3);
  assert.equal(linkDiag.subject.column, 12);
  assert.equal(linkDiag.evidence.source.column, 12);

  const keyword = parseFlowchart('flowchart LR\n   classDef x fill:#f9f\n');
  assert.ok(!keyword.ok);
  const keywordDiag = keyword.diagnostics.find((d) => d.code === 'import/unsupported-keyword-classdef');
  assert.equal(keywordDiag.subject.column, 4);
});

test('CLI --json without an output path delivers the imported IR in the payload', () => {
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const fixture = path.join(fixturesDir, 'valid-simple.mmd');
  const result = spawnSync(process.execPath, [cli, 'import', 'flowchart', fixture, '--json'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.equal(result.status, 0, `import failed: ${result.stderr}`);
  const payload = JSON.parse(result.stdout.trim());
  assert.equal(payload.ok, true);
  assert.equal(payload.components, 4);
  assert.ok(payload.ir, 'the --json payload must carry the imported IR when no output path is given');
  assert.equal(payload.ir.diagram_type, 'architecture');
  assert.equal(payload.ir.components.length, 4);
});

test('CLI import failure receipts drain fully to a pipe before exit', () => {
  // `import/declaration-remainder` quotes the offending remainder, so a long
  // remainder produces a failure receipt larger than the 64 KiB pipe buffer —
  // exiting the process before stdout drains would truncate the JSON receipt.
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-receipt-drain-'));
  try {
    const src = path.join(tmpDir, 'decl-remainder.mmd');
    fs.writeFileSync(src, `flowchart LR ${'x'.repeat(192 * 1024)}\n`);

    const run = (stdio) => spawnSync(process.execPath, [cli, 'import', 'flowchart', src, '--json'], {
      encoding: 'utf8',
      stdio,
    });

    // A regular file gets synchronous writes — the untruncated reference.
    const reference = path.join(tmpDir, 'receipt.json');
    const descriptor = fs.openSync(reference, 'w');
    let fileRun;
    try {
      fileRun = run(['ignore', descriptor, 'pipe']);
    } finally {
      fs.closeSync(descriptor);
    }
    assert.equal(fileRun.status, 1, fileRun.stderr);
    const expected = fs.readFileSync(reference, 'utf8');
    assert.ok(Buffer.byteLength(expected) > 64 * 1024, 'fixture must exceed a 64 KiB pipe buffer');
    assert.equal(JSON.parse(expected).diagnostics[0].code, 'import/declaration-remainder');

    const piped = run('pipe');
    assert.equal(piped.status, 1, piped.stderr);
    assert.equal(piped.stdout, expected, 'a piped failure receipt must not truncate');
    assert.equal(JSON.parse(piped.stdout).diagnostics[0].code, 'import/declaration-remainder');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
