import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { compileDataflow } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { renderSequence } from '../archify/renderers/sequence/render-sequence.mjs';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { compileTree } from '../archify/renderers/tree/render-tree.mjs';
import { compileWaterfall } from '../archify/renderers/waterfall/render-waterfall.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { addReferenceBundles, applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { validateSchema } from '../archify/renderers/shared/validator.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import { validateWithCliInProcess } from './helpers/showcase-validation.mjs';

const bundle = 'optional-reference-bundle';
const qualityProfile = 'showcase';
const template = fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url), 'utf8');

const cases = {
  'web-app.architecture': { '/boundaries/1/wraps/1': 'aip', '/connections/0/to': 'cnd', '/connections/4/to': 'aip' },
  'agent-tool-call.workflow': {
    '/edges/0/to': 'caht', '/edges/1/from': 'caht', '/mainPath/1': 'caht',
    '/edges/7/to': 'extenral', '/edges/8/from': 'extenral', '/edges/9/from': 'extenral', '/mainPath/6': 'extenral',
  },
  'cache-miss-request.sequence': { '/messages/0/to': 'weeb', '/messages/4/to': 'rdeis', '/activations/0/participant': 'weeb' },
  'product-analytics.dataflow': { '/flows/0/to': 'edeg', '/flows/5/to': 'warehosue' },
  'deployment-release.lifecycle': { '/mainPath/1': 'builidng', '/transitions/0/to': 'builidng', '/transitions/7/to': 'canclelled' },
  'orders.erd': { '/relationships/1/to': 'odrer', '/entities/4/attributes/1/references': 'prodcut.id', '/entities/2/attributes/1/references': 'odrer.id' },
  'payments.class': { '/relationships/0/to': 'payemnt_gateway', '/relationships/1/to': 'odrer' },
  'payment-platform.tree': { '/nodes/4/parent': 'ordres', '/nodes/6/parent': 'payemnts' },
  'payment-incident.timeline': { '/events/1/lane': 'monitroing', '/events/2/lane': 'respones' },
  'checkout-request.waterfall': { '/spans/1/parent': 'requset', '/spans/6/parent': 'payemnt' },
};

function fixture(name) {
  const doc = JSON.parse(fs.readFileSync(new URL(`../archify/examples/${name}.json`, import.meta.url), 'utf8'));
  if (doc.diagram_type === 'waterfall') {
    doc.spans.push({ id: 'provider', name: 'Acquire authorization', start: 460, duration: 300, parent: 'payment' });
  }
  doc.meta.quality_profile = qualityProfile;
  return doc;
}

const compilers = {
  tree: (doc, options) => compileTree(doc, options).renderSvg(),
  timeline: (doc, options) => compileTimeline(doc, options).renderSvg(),
  waterfall: (doc, options) => compileWaterfall(doc, options).renderSvg(),
  sequence: renderSequence,
  dataflow: (dataflow, options) => compileDataflow({ dataflow, ...options }),
};

function cliValidator() {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-reference-bundles-'));
  const input = path.join(dir, 'scene.json');
  return async doc => {
    fs.writeFileSync(input, JSON.stringify(doc));
    const receipt = await validateWithCliInProcess(doc.diagram_type, input, dir, qualityProfile);
    return { ...receipt, diagnostics: receipt.diagnostics ?? [] };
  };
}

function validate(doc) {
  const type = doc.diagram_type;
  const compile = compilers[type];
  if (!compile && type !== 'workflow') return cliValidator()(doc);
  function check(diagram, svg) {
    return checkRenderOutputHtml(renderDiagramHtml({
      template, diagramType: type, meta: diagram.meta, cards: diagram.cards, diagram, svg,
    }));
  }
  return withIsolatedDiagnosticRecording(() => {
    try {
      validateSchema(type, doc);
      const options = { template, qualityProfile };
      let svg;
      if (type === 'workflow') {
        const result = compileWorkflow({
          workflow: doc, ...options,
          verifyRenderedSvg(candidate, { diagram = doc } = {}) {
            const { ok, composition } = check(diagram, candidate);
            return ok && composition.issues.length === 0;
          },
        });
        if (!result.ok) return result;
        svg = result.svg;
      } else {
        svg = compile(doc, options);
      }
      const { ok, composition } = check(doc, svg);
      assert.equal(ok, true, JSON.stringify(composition.issues));
      assert.deepEqual(composition.issues, []);
      return { ok, diagnostics: [] };
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      return { ok: false, diagnostics: error.archifyDiagnostics };
    }
  }, { capture: true });
}

function assertBundle(receipt, type, paths) {
  assert.equal(receipt.ok, false);
  const primaries = receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
  assert.equal(primaries.length, 1, JSON.stringify(receipt.diagnostics));
  const [primary] = primaries;
  const { kind, scope, changes } = primary.evidence.verifiedRepair;
  assert.equal(kind, bundle);
  assert.equal(scope, `complete-${type}-compile`);
  assert.deepEqual(changes.map(change => change.path).sort(), [...paths].sort());
  assert.ok(changes.every(({ op }) => op === 'replace'));
  assert.match(primary.supportedFixes[0], /^If the source confirms all of these references, /u);
  const siblings = receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepairAt);
  assert.deepEqual(siblings.map(({ subject }) => subject.path).sort(),
    paths.filter(pointer => pointer !== primary.subject.path).sort());
  assert.ok(siblings.every(({ evidence }) => evidence.verifiedRepairAt === primary.subject.path));
  return changes;
}

function draftFrom(original, typos) {
  const draft = structuredClone(original);
  applyRepairChanges(draft, Object.entries(typos).map(([path, value]) => ({ op: 'replace', path, value })));
  return draft;
}

for (const [name, typos] of Object.entries(cases)) {
  const type = name.split('.').at(-1);
  test(`${type} verifies and links one repair across distinct missing IDs`, async () => {
    const original = fixture(name);
    const draft = draftFrom(original, typos);
    const changes = assertBundle(await validate(draft), type, Object.keys(typos));
    applyRepairChanges(draft, changes);
    assert.deepEqual(draft, original);
    assert.equal((await validate(draft)).ok, true);
  });
}

test('Workflow CLI validates after applying its joint edge and mainPath repair', async () => {
  const name = 'agent-tool-call.workflow';
  const original = fixture(name);
  const draft = draftFrom(original, cases[name]);
  const run = cliValidator();
  applyRepairChanges(draft, assertBundle(await run(draft), 'workflow', Object.keys(cases[name])));
  assert.deepEqual(draft, original);
  assert.equal((await run(draft)).ok, true);
});

test('Workflow lists the complete replacements for a repeated typo once', async () => {
  const original = fixture('agent-tool-call.workflow');
  const paths = ['/edges/7/to', '/edges/8/from', '/edges/9/from', '/mainPath/6'];
  const draft = draftFrom(original, Object.fromEntries(paths.map(pointer => [pointer, 'extenral'])));
  const { ok, diagnostics } = await validate(draft);
  assert.equal(ok, false);
  assert.deepEqual(diagnostics.map(({ subject }) => subject.path), paths);
  const [primary, ...siblings] = diagnostics;
  assert.deepEqual(primary.supportedFixes, paths.map(pointer => `set ${pointer} to verified node id "external"`));
  for (const { supportedFixes } of siblings) {
    assert.deepEqual(supportedFixes, [`See the complete replacement list on ${primary.subject.path}.`]);
  }
  const changes = primary.supportedFixes.map(fix => {
    const [, path, value] = /^set (\S+) to verified node id "([^"]+)"$/u.exec(fix);
    return { op: 'replace', path, value };
  });
  applyRepairChanges(draft, changes);
  assert.deepEqual(draft, original);
  assert.equal((await validate(draft)).ok, true);
});

test('Workflow keeps the native diagnostic for a mainPath-only typo', async () => {
  const original = fixture('agent-tool-call.workflow');
  const { ok, diagnostics } = await validate(draftFrom(original, { '/mainPath/1': 'caht' }));
  assert.equal(ok, false);
  const [entry] = diagnostics;
  assert.equal(entry.code, 'workflow/unknown-endpoint');
  assert.deepEqual(entry.subject, { diagramType: 'workflow', mainPath: 'caht', path: '/mainPath/1' });
  assert.equal(entry.evidence.unknownNodeId, 'caht');
  assert.ok(entry.supportedFixes.includes('set /mainPath/1 to verified node id "chat"'));
});

test('Workflow verifies a joint repair for two IDs missing only from mainPath', async () => {
  const original = fixture('agent-tool-call.workflow');
  const typos = { '/mainPath/1': 'caht', '/mainPath/6': 'extenral' };
  const draft = draftFrom(original, typos);
  const receipt = await validate(draft);
  assert.ok(receipt.diagnostics.every(({ code }) => code === 'workflow/unknown-endpoint'));
  applyRepairChanges(draft, assertBundle(receipt, 'workflow', Object.keys(typos)));
  assert.deepEqual(draft, original);
  assert.equal((await validate(draft)).ok, true);
});

const invalidTree = () => draftFrom(fixture('payment-platform.tree'), cases['payment-platform.tree']);

const controls = {
  'unrelated geometry'() {
    const doc = draftFrom(fixture('web-app.architecture'), cases['web-app.architecture']);
    doc.components[1].pos = doc.components[0].pos;
    return doc;
  },
  'unresolved FK column'() {
    return draftFrom(fixture('orders.erd'), {
      ...cases['orders.erd'], '/entities/2/attributes/1/references': 'odrer.missing_column',
    });
  },
  'ambiguous spelling'() {
    const doc = invalidTree();
    doc.nodes.push({ id: 'ordre', label: 'Ambiguous', parent: 'platform' });
    return doc;
  },
  'duplicate declaration'() {
    const doc = invalidTree();
    doc.nodes[2].id = 'orders';
    return doc;
  },
  'parent cycle'() {
    const doc = invalidTree();
    doc.nodes[1].parent = 'create_ordre';
    return doc;
  },
  'scene size over 200'() {
    const doc = invalidTree();
    doc.nodes.push(...Array.from({ length: 199 }, (_, i) => ({
      id: `child${i}`, label: `Child ${i}`, parent: i % 2 ? 'ordres' : 'payemnts',
    })));
    return doc;
  },
};

for (const [name, makeDraft] of Object.entries(controls)) {
  test(`no bundle or unclassified diagnostic for ${name}`, async () => {
    const { ok, diagnostics } = await validate(makeDraft());
    assert.equal(ok, false);
    assert.ok(diagnostics.some(({ severity }) => severity === 'error'));
    for (const { code, evidence } of diagnostics) {
      assert.notEqual(code, 'internal/unclassified');
      assert.notEqual(evidence.verifiedRepair?.kind, bundle);
      assert.equal(evidence.verifiedRepairAt, undefined);
    }
  });
}

test('a failed joint probe preserves repeated-site advice and skips the partial probes', () => {
  const diagram = { diagram_type: 'tree', nodes: [{ id: 'orders' }, { id: 'payments' }],
    parents: ['ordres', 'ordres', 'payemnts', 'payemnts'] };
  const diagnostics = diagram.parents.map((id, index) => ({ subject: { path: `/parents/${index}` }, evidence: { id } }));
  const probes = [];
  const repeated = addReferenceBundles(diagram, 'nodes', diagnostics, {
    role: 'parent', verifiedField: 'verifiedParentId', reference: ({ evidence }) => ({ id: evidence.id }),
    verifyReference(changes) {
      probes.push(changes.length);
      return false;
    },
  });
  assert.deepEqual(probes, [4]);
  assert.deepEqual([...repeated], diagnostics);
  for (const { supportedFixes, evidence } of diagnostics) {
    assert.deepEqual(supportedFixes, ['Check the source for the intended parent before replacing this reference.']);
    assert.equal(evidence.verifiedRepair, undefined);
  }
});

test('Class keeps the paired endpoint repair and leaves compound member types intact', async () => {
  const doc = {
    schema_version: 1, diagram_type: 'class',
    meta: { title: 'Order lookups', quality_profile: qualityProfile },
    types: [
      { id: 'invoice', label: 'Invoice', kind: 'class', pos: [40, 90],
        methods: [{ name: 'lookup', returns: 'Map<Payemnt, Odrer>', visibility: 'public' }] },
      { id: 'store', label: 'Store', kind: 'class', pos: [420, 90] },
    ],
    relationships: [{ from: 'invoic', to: 'strore', kind: 'dependency', label: 'stores' }],
  };
  const run = cliValidator();
  const receipt = await run(doc);
  assert.equal(receipt.ok, false);
  const [primary, sibling] = receipt.diagnostics.filter(({ code }) => code === 'class/unknown-endpoint');
  assert.equal(primary.evidence.verifiedRepair.kind, 'source-confirmed-reference');
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.deepEqual(primary.evidence.verifiedPairs, [{ from: 'invoice', to: 'store' }]);
  applyRepairChanges(doc, primary.evidence.verifiedRepair.changes);
  assert.equal(doc.types[0].methods[0].returns, 'Map<Payemnt, Odrer>');
  assert.equal((await run(doc)).ok, true);
});

test('Workflow deduplicates availableNodeIds across many missing endpoints so receipts stay compact', async () => {
  const base = fixture('agent-tool-call.workflow');
  const nodes = Array.from({ length: 200 }, (_, i) => ({
    id: `node_${String(i).padStart(3, '0')}`, label: `Node ${i}`, type: 'external', lane: base.lanes[0].id, col: i % 4,
  }));
  const edges = Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, from: `missing_from_${i}`, to: `missing_to_${i}` }));
  const receipt = await validate({
    ...base, mainPath: undefined, nodes, edges,
  });
  assert.equal(receipt.ok, false);
  assert.equal(receipt.diagnostics.length, 400);
  const [primary, ...siblings] = receipt.diagnostics;
  assert.equal(primary.evidence.availableNodeIds.length, 200);
  for (const sibling of siblings) {
    assert.equal(sibling.evidence.availableNodeIds, undefined);
    assert.equal(sibling.evidence.availableNodeIdsAt, primary.subject.path);
    assert.equal(sibling.evidence.availableNodeCount, 200);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(receipt.diagnostics)) < 250_000);
});
