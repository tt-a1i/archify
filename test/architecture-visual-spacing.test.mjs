import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoundaryLayout, forRouting } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import {
  addsFrameCrossings, architectureOutlineRuns, createArchitectureComposition, roundedRoutePaths,
} from '../archify/renderers/architecture/architecture-composition.mjs';
import { architectureRouteAdvisories } from '../archify/renderers/architecture/architecture-validation.mjs';
import { createPlacementPasses } from '../archify/renderers/architecture/architecture-placement.mjs';
import { frameChannelPlacement, improvesOutlineRuns } from '../archify/renderers/architecture/frame-lane-placement.mjs';
import { automaticGeometry, layeredPlans } from '../archify/renderers/architecture/layered-placement.mjs';
import { tryFrameChannel } from '../archify/renderers/architecture/render-architecture.mjs';
import { createArchitectureRouter } from '../archify/renderers/architecture/routing.mjs';
import { diagramTemplate, renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { compositionCost } from '../archify/renderers/shared/composition-choice.mjs';
import { connectorPath } from '../archify/renderers/shared/connector-style.mjs';
import { polylineSegments, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';
import { layoutReportV2FromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { countRoundedRectCrossings } from '../archify/renderers/shared/route-crossings.mjs';
import { extractCanonicalSvg } from '../archify/renderers/shared/svg-bake.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { runFast, skillRoot } from './helpers/cli.mjs';

function diagram(ids, links, groups = []) {
  return {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Job processing', output: 'jobs.html', quality_profile: 'showcase' },
    components: ids.map(id => ({ id, type: 'backend', label: id, sublabel: 'Service' })),
    connections: links.map(([from, to, label]) => ({ from, to, label })),
    boundaries: groups.map((wraps, i) => ({
      kind: i ? 'security-group' : 'region', label: i ? 'Private' : 'Region', wraps,
    })),
  };
}

function compose(arch) {
  const plan = compileArchitecture(arch);
  plan.validateArchitecture();
  assert.equal(plan.composition.routes.length, arch.connections.length);
  assert.equal(plan.composition.labels.length, arch.connections.filter(edge => edge.label).length);
  return plan.composition;
}

function assertClearBypasses({ routes, boxes }) {
  for (const { relation, points } of routes) {
    for (const card of boxes.values()) {
      if (card.id === relation.from || card.id === relation.to) continue;
      for (const segment of polylineSegments(points)) {
        assert.ok(segmentRectClearanceWithin(segment, card, 16) >= 16,
          `${relation.from} → ${relation.to} grazes ${card.id}`);
      }
    }
  }
}

function framedChannel({ gap = 40, track = 17, obstacleX, obstacleY = 182, bypassY, straightBypass = false, label = 'Dispatch' } = {}) {
  const ids = ['api', 'worker', 'store'];
  const links = [['api', 'worker', label]];
  const workerHeight = bypassY === undefined || straightBypass ? 60 : 32;
  const coords = [[360, 80, 150, 60], [180, 190 + gap, 150, workerHeight], [380, 190 + gap, 150, 60]];
  if (obstacleX !== undefined) {
    ids.push('obstacle');
    coords.push([obstacleX, obstacleY, 52, 24]);
  }
  if (bypassY !== undefined) {
    ids.push('outside', 'sink');
    if (straightBypass) coords.push([15, bypassY - 30, 100, 60], [595, bypassY - 30, 100, 60]);
    else coords.push([10, bypassY - 30, 100, 60], [282, 362, 140, 60]);
    links.push(['outside', 'sink']);
  }
  const arch = diagram(ids, links, [['api'], ['worker', 'store']]);
  arch.meta.engineering_profile = 'deployment-ownership';
  if (obstacleX !== undefined) {
    arch.components[3] = { id: 'obstacle', label: 'Job', type: 'backend' };
  }
  const boxes = new Map(arch.components.map((node, i) => {
    const [x, y, width, height] = coords[i];
    return [node.id, { ...node, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }];
  }));
  const points = [[435, 140], [435, 160 + track], [255, 160 + track], [255, 190 + gap]];
  const bypass = straightBypass ? [[115, bypassY], [595, bypassY]] : [[110, bypassY], [352, bypassY], [352, 362]];
  const router = {
    pathFor(relation) {
      const route = relation.from === 'api' ? points : bypass;
      return { points: route, d: connectorPath(route) };
    },
    connectionEndpointSide(relation, end) {
      const sides = relation.from === 'api' ? ['bottom', 'top'] : ['right', straightBypass ? 'left' : 'top'];
      return sides[end === 'source' ? 0 : 1];
    },
  };
  return { ...compileArchitecture(arch, { discoverFixes: false, prepared: { boxes, router } }), arch };
}

test('a local frame channel clears the original run while keeping the connection and its ports', () => {
  for (const gap of [40, 60]) {
    const before = framedChannel({ gap, track: 17 });
    before.validateArchitecture();
    const original = before.buildLayoutReport({ format: 'v2' });
    assert.deepEqual(architectureRouteAdvisories(before.composition).map(d => d.code), ['architecture/outline-run']);
    const [adjusted] = before.frameChannelCandidates();
    assert.ok(adjusted);
    adjusted.validateArchitecture();
    assert.deepEqual(architectureRouteAdvisories(adjusted.composition), []);
    const { edges: [line], groups: [upper, lower], nodes, viewBox } = adjusted.buildLayoutReport({ format: 'v2' });
    const [originalLine] = original.edges;
    assert.deepEqual([line.from, line.to, line.label], [originalLine.from, originalLine.to, originalLine.label]);
    assert.deepEqual([upper.member_ids, lower.member_ids], original.groups.map(frame => frame.member_ids));
    const [source, target] = nodes;
    assert.deepEqual(line.points[0], [source.x + source.width / 2, source.y + source.height]);
    assert.deepEqual(line.points.at(-1), [target.x + target.width / 2, target.y]);
    assert.equal(line.points.length, originalLine.points.length);
    const y = line.points[1][1];
    assert.ok(y - upper.y - upper.height > 24 && lower.y - y > 24);
    assert.equal(viewBox[0], original.viewBox[0]);
    if (gap === 60) assert.deepEqual(nodes, original.nodes);
    assert.deepEqual(before.buildLayoutReport({ format: 'v2' }), original);
  }
});

test('a centered channel needs no adjustment', () => {
  assert.deepEqual([...framedChannel({ gap: 60, track: 30 }).frameChannelCandidates()], []);
});

test('an obstacle inside the channel blocks widening, while a distant card stays fixed', () => {
  // The same card fits between the frame rims and below the original wire.
  const distant = framedChannel({ gap: 46, obstacleX: 700 });
  const occupied = framedChannel({ gap: 46, obstacleX: 300 });
  for (const [plan, canWiden] of [[distant, true], [occupied, false]]) {
    plan.validateArchitecture();
    assert.ok(architectureRouteAdvisories(plan.composition).some(diagnostic =>
      diagnostic.evidence.runs?.some(run => run.frameLabel === 'Region')));
    const runs = [...architectureOutlineRuns(plan.composition)];
    assert.equal(Boolean(frameChannelPlacement(plan.composition, runs)), canWiden);
  }
  const [adjusted] = distant.frameChannelCandidates();
  assert.ok(adjusted);
  const getObstacle = plan => plan.buildLayoutReport({ format: 'v2' }).nodes.find(node => node.id === 'obstacle');
  assert.deepEqual(getObstacle(adjusted), getObstacle(distant));
  assert.deepEqual([...occupied.frameChannelCandidates()], []);
});

test('widening keeps the private frame clear of an unrelated card', () => {
  const layout = { gap: 28, obstacleX: 350 };
  const original = framedChannel({ ...layout, obstacleY: 308 });
  original.validateArchitecture();
  const { composition } = original;
  const { frame, shift } = frameChannelPlacement(composition, [...architectureOutlineRuns(composition)]);
  const card = composition.boxes.get('obstacle');
  const bottom = frame.y + frame.height;
  assert.ok(card.cx > frame.x && card.cx < frame.x + frame.width);
  assert.ok(card.y > bottom && card.cy <= bottom + shift);
  assert.equal(original.frameChannelCandidates().next().done, true);
  assert.equal(framedChannel({ ...layout, obstacleY: 324 }).frameChannelCandidates().next().done, false);
});

test('widening keeps an unrelated wire outside the moving frame', () => {
  const original = framedChannel({ bypassY: 314 });
  original.validateArchitecture();
  const { composition } = original;
  const lower = forRouting(composition.titles.boundaries)[1];
  const paths = roundedRoutePaths(composition.routes);
  const wire = paths.get(1);
  const proposal = frameChannelPlacement(composition, [...architectureOutlineRuns(composition)]);
  assert.ok(proposal?.shift > 0);
  assert.deepEqual(proposal.path.get(composition.routes[1].relation), composition.routes[1].points);
  assert.equal(countRoundedRectCrossings(wire, lower), 0);
  assert.equal(countRoundedRectCrossings(wire, { ...lower, y: lower.y + proposal.shift }), 2);
  assert.equal(original.frameChannelCandidates().next().done, true);
  const after = {
    ...composition,
    routes: composition.routes.map(route => ({ ...route, points: proposal.path.get(route.relation) })),
    titles: {
      ...composition.titles,
      boundaries: composition.titles.boundaries.map(frame => frame.authoredIndex === lower.authoredIndex
        ? { ...frame, y: frame.y + proposal.shift } : frame),
    },
  };
  assert.equal(addsFrameCrossings(composition, after, paths, roundedRoutePaths(after.routes)), true);
});

test('centering rejects a channel that would make the wire follow a card edge', () => {
  const outside = framedChannel({ gap: 60, track: 43, obstacleX: 272, obstacleY: 149, label: '' });
  outside.validateArchitecture();
  const { composition } = outside;
  const runs = [...architectureOutlineRuns(composition)];
  assert.deepEqual(runs.map(({ frameLabel, distancePx }) => [frameLabel, distancePx]), [['Private', 17]]);
  const proposal = frameChannelPlacement(composition, runs);
  assert.ok(proposal);
  const after = {
    ...composition,
    routes: composition.routes.map(route => ({ ...route, points: proposal.path.get(route.relation) })),
  };
  assert.deepEqual([...architectureOutlineRuns(after)]
    .map(({ componentId, distancePx }) => [componentId, distancePx]), [['obstacle', 17]]);
  assert.equal(improvesOutlineRuns(runs, after, proposal.route), false);
  assert.equal(outside.frameChannelCandidates().next().done, true);
});

test('centering keeps the original wire when the channel middle runs through a card', () => {
  const layout = { gap: 60, track: 12, label: '' };
  const blocked = framedChannel({ ...layout, obstacleX: 262 });
  blocked.validateArchitecture();
  const { composition } = blocked;
  const proposal = frameChannelPlacement(composition, [...architectureOutlineRuns(composition)]);
  const { y, height } = composition.boxes.get('obstacle');
  const middle = proposal.path.get(composition.routes[0].relation)[1][1];
  assert.ok(middle > y && middle < y + height);
  assert.deepEqual([...blocked.frameChannelCandidates()], []);
  assert.equal([...framedChannel(layout).frameChannelCandidates()].length, 1);
});

test('centering keeps the original wire when its caption would cover a frame edge', () => {
  const layout = { gap: 60, track: 40 };
  const crowded = framedChannel({ ...layout, label: 'Dispatch the queued job to the next free worker in the pool' });
  crowded.validateArchitecture();
  const { composition } = crowded;
  const proposal = frameChannelPlacement(composition, [...architectureOutlineRuns(composition)]);
  const [caption] = composition.labels;
  const region = composition.titles.boundaries.find(frame => frame.label === 'Region');
  const edge = region.y + region.height;
  assert.ok(caption.y > edge);
  const moved = proposal.labelBoxes.get(caption.relation);
  assert.ok(moved.y < edge && moved.y + moved.height > edge);
  assert.deepEqual([...crowded.frameChannelCandidates()], []);
  assert.equal([...framedChannel(layout).frameChannelCandidates()].length, 1);
});

function checkedChannel(baseline) {
  const { arch } = baseline;
  const artifact = { diagram: arch, meta: arch.meta, diagramType: 'architecture', template: diagramTemplate(skillRoot) };
  const check = svg => checkRenderOutputHtml(renderDiagramHtml({ ...artifact, svg }));
  const svg = baseline.renderSvg();
  const checked = check(svg);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const [trial] = baseline.frameChannelCandidates();
  assert.ok(trial);
  trial.validateArchitecture();
  const candidateSvg = trial.renderSvg();
  const after = check(candidateSvg);
  assert.ok(after.ok);
  assert.deepEqual(after.composition.issues, []);
  return { artifact, check, svg, checked, trial, candidateSvg, after };
}

test('the output check keeps the original when a frame channel reduces label clearance', () => {
  const baseline = framedChannel({ gap: 56, track: 14, bypassY: 194, straightBypass: true });
  const { artifact, svg, checked, after } = checkedChannel(baseline);
  assert.ok(after.composition.metrics.minLabelRouteClearance < checked.composition.metrics.minLabelRouteClearance);
  assert.equal(tryFrameChannel(artifact, baseline, svg, checked), undefined);
});

test('the output check keeps the original when the trial SVG fails validation', () => {
  const baseline = framedChannel();
  const { artifact, check, svg, checked, trial, candidateSvg } = checkedChannel(baseline);
  assert.equal(tryFrameChannel(artifact, baseline, svg, checked)?.svg, candidateSvg);
  const invalidSvg = candidateSvg.replace('width="100%"', 'width="NaN"');
  const rejected = check(invalidSvg);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.checks.find(({ name }) => name === 'finite_svg')?.ok, false);
  const faulty = { ...baseline, frameChannelCandidates: () => [{ ...trial, renderSvg: () => invalidSvg }] };
  assert.equal(tryFrameChannel(artifact, faulty, svg, checked), undefined);
});

test('route stations still use the existing sixteen-unit leading', () => {
  const arch = diagram(['api', 'worker'], [['api', 'worker', 'Dispatch']]);
  const boxes = new Map([
    ['api', { ...arch.components[0], x: 80, y: 80, width: 150, height: 60, cx: 155, cy: 110 }],
    ['worker', { ...arch.components[1], x: 380, y: 80, width: 150, height: 60, cx: 455, cy: 110 }],
  ]);
  const options = {
    arch, connections: arch.connections, auto: false, qualityProfile: 'standard', whollyInferred: false,
    automaticLabelOwnershipMargin: 0, architectureLegendEntries: [],
  };
  const boundaryLayout = createBoundaryLayout(options);
  const plan = arch.connections.map((relation, relationIndex) => ({ relation, relationIndex }));
  const sceneTools = createArchitectureComposition({ ...options, boundaryLayout, plan });
  const route = [[230, 110], [380, 110]];
  const station = overrides => ({
    parts: ['Dispatch'], width: 90, height: 22, x: 260, y: 99, lx: 305, ly: 110, ...overrides,
  });
  const resolve = overrides => sceneTools.resolveConnectionComposition(boxes, () => ({
    points: route, d: connectorPath(route), station: station(overrides),
  }));
  assert.equal(resolve({ leading: 20 }).labels[0].leading, 16);
  assert.equal(resolve({}).labels[0].leading, 16);
});

test('changing a frame channel preserves the typography of a wrapped caption', () => {
  const before = framedChannel({ gap: 56, label: 'Dispatch catalog changes to the processing workers and persist the result' });
  before.validateArchitecture();
  const [adjusted] = before.frameChannelCandidates();
  assert.ok(adjusted);
  const caption = plan => plan.renderSvg().match(/<text\b[^>]*>[^<]*<tspan[^>]*>Dispatch[^<]+<\/tspan>.*?<\/text>/)?.[0];
  const original = caption(before);
  assert.ok(original);
  assert.deepEqual(caption(adjusted)?.match(/(?:font-size|dy)="[^"]+"/g), original.match(/(?:font-size|dy)="[^"]+"/g));
});

async function renderDeployment(t, arch) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-deployment-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'deployment.json'), output = join(dir, 'deployment.html');
  writeFileSync(input, JSON.stringify(arch));
  const rendered = await runFast(['render', 'architecture', input, output], { cwd: dir });
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = readFileSync(output, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const svg = extractCanonicalSvg(html);
  const { nodes, edges, groups } = layoutReportV2FromSvg(svg, 'architecture');
  assert.deepEqual(nodes.map(node => node.id), arch.components.map(card => card.id));
  const identity = ({ from, to, label }) => [from, to, label];
  assert.deepEqual(edges.map(identity), arch.connections.map(identity));
  assert.deepEqual(groups.map(group => group.member_ids), arch.boundaries.map(frame => frame.wraps));
  const encoded = svg.match(/data-layout-choice="([^"]+)"/)?.[1];
  const choice = encoded && JSON.parse(decodeURIComponent(encoded));
  return { dir, input, svg, edges, groups, metrics: checked.composition.metrics, choice };
}

const edgeGeometry = edges => edges.map(({ from, to, label, points }) => ({ from, to, label, points }));

function catalogDeployment() {
  const cards = [
    ['client', 'external', 'Customer', 'Browser session', 'User'],
    ['access', 'frontend', 'Public gateway', 'Regional HTTPS ingress', 'App'],
    ['agent', 'backend', 'Assistant', 'Internal ingress', 'App'],
    ['reader', 'backend', 'Catalog', 'Read-only internal API', 'App'],
    ['writer', 'backend', 'Catalog imports', 'Background ingestion worker', 'App'],
    ['db', 'database', 'Account database', 'Private network', 'Data'],
    ['index', 'database', 'Catalog search', 'Private endpoint', 'Data'],
    ['model', 'cloud', 'Model service', 'Private endpoint', 'AI'],
    ['images', 'cloud', 'Container images', 'Private image pulls', 'Platform'],
    ['secrets', 'security', 'Secret store', 'Private runtime secrets', 'Platform'],
    ['identity', 'external', 'Identity provider', 'OIDC applications', 'Identity'],
  ];
  const arch = diagram(cards.map(([id]) => id), [
    ['client', 'access', 'HTTPS'], ['access', 'agent', 'Internal HTTPS'], ['agent', 'reader', 'Lookup'],
    ['agent', 'db', 'SQL'], ['reader', 'index', 'Search'], ['writer', 'index', 'Index'],
    ['writer', 'model', 'Embed'], ['agent', 'model', 'Inference'], ['access', 'identity', 'Authenticate'],
    ['access', 'images', 'Pull images'], ['access', 'secrets', 'Secret references'],
    ['access', 'writer', 'Rebuild catalog'], ['reader', 'model', 'Query embedding'],
  ]);
  arch.meta.engineering_profile = 'deployment-ownership';
  arch.components = cards.map(([id, type, label, sublabel, tag]) => ({ id, type, label, sublabel, tag }));
  arch.boundaries = [
    { kind: 'region', label: 'Service region', wraps: cards.slice(1, -1).map(([id]) => id) },
    { kind: 'security-group', label: 'Catalog data', wraps: ['db', 'index', 'model', 'images', 'secrets'] },
    { kind: 'security-group', label: 'Catalog services', wraps: ['agent', 'reader', 'writer'] },
  ];
  return arch;
}

test('automatic deployment render preserves the checked frame-channel topology', async t => {
  const arch = catalogDeployment();
  const delivered = await renderDeployment(t, arch);
  const { dir, input, edges, groups, choice } = delivered;
  const oracle = await runFast(['validate', 'architecture', input, '--layout-json', '--layout-format', 'v2'], { cwd: dir });
  assert.equal(oracle.status, 0, oracle.stderr);
  const expected = JSON.parse(oracle.stdout);
  assert.deepEqual(edgeGeometry(edges), edgeGeometry(expected.edges));
  assert.deepEqual(groups.map(group => group.member_ids), expected.groups.map(group => group.member_ids));

  const { strategy, candidates, postSelectionAdjustment: adjusted } = choice;
  assert.equal(adjusted?.kind, 'frame-channel');
  assert.deepEqual(adjusted.baseline, candidates.find(row => row.strategy === strategy));
  assert.deepEqual(adjusted.delivered, compositionCost(delivered.svg, arch, delivered.metrics));
  const [, data, runtime] = groups;
  const edge = edges.find(({ label }) => label === 'Inference');
  const y = edge.points[1][1];
  assert.ok(y - runtime.y - runtime.height > 24 && data.y - y > 24);

  // Widening the channel for Index would lengthen SQL's run along the region.
  arch.connections.find(e => e.label === 'Inference').label = 'Infer from catalog data';
  const fallback = await renderDeployment(t, arch);
  assert.ok(fallback.choice, 'the fallback must still report the selected layout');
  assert.notEqual(fallback.choice.strategy, 'automatic');
  assert.equal(fallback.choice.postSelectionAdjustment, undefined);
  // The same input without the deployment profile bypasses the trial.
  delete arch.meta.engineering_profile;
  const original = await renderDeployment(t, arch);
  assert.equal(fallback.choice.strategy, original.choice.strategy);
  assert.deepEqual(edgeGeometry(fallback.edges), edgeGeometry(original.edges));
  assert.deepEqual(fallback.groups, original.groups);
});

test('the delivered frame-channel score includes the highlighted path penalty', async t => {
  const arch = catalogDeployment();
  const highlighted = edge => edge.label === 'Index' || edge.label === 'Inference';
  for (const edge of arch.connections.filter(highlighted)) edge.variant = 'emphasis';
  const { svg, edges, metrics, choice } = await renderDeployment(t, arch);
  const adjusted = choice.postSelectionAdjustment;
  assert.equal(adjusted?.kind, 'frame-channel');
  const extraBends = edges.filter(highlighted)
    .reduce((sum, { points }) => sum + Math.max(0, points.length - 4), 0);
  assert.ok(extraBends > 0, 'the highlighted path must exercise the bend penalty');
  const cost = compositionCost(svg, arch, metrics);
  assert.deepEqual(adjusted.delivered, { ...cost, score: cost.score + 3 * extraBends });
});

test('an automatic layout winner omits selection metadata even after widening a channel', async t => {
  const apps = ['web', 'auth', 'api'], data = ['job', 'queue', 'worker'];
  const arch = diagram([...apps, ...data], [
    ['web', 'auth', 'Login'], ['auth', 'api', 'Check'], ['api', 'job', 'Start'],
    ['job', 'queue', 'Submit'], ['queue', 'worker', 'Claim'], ['api', 'queue', 'Push'],
  ]);
  arch.meta.engineering_profile = 'deployment-ownership';
  for (const component of arch.components) component.tag = 'Team';
  arch.boundaries = [
    { kind: 'region', label: 'Apps', wraps: apps },
    { kind: 'region', label: 'Data', wraps: data },
    { kind: 'security-group', label: 'Private', wraps: ['web'] },
  ];
  assert.equal(automaticGeometry(arch), true);
  assert.deepEqual(layeredPlans(arch), []);

  const plan = compileArchitecture(arch, { discoverFixes: false });
  plan.validateArchitecture();
  const [upper, lower] = plan.buildLayoutReport({ format: 'v2' }).groups;
  assert.ok(lower.y - upper.y - upper.height < 2 * 24);
  const { svg, edges, groups: [top, bottom] } = await renderDeployment(t, arch);
  const y = edges.find(edge => edge.label === 'Push').points[1][1];
  assert.ok(y - top.y - top.height > 24 && bottom.y - y > 24);
  assert.doesNotMatch(svg, /\bdata-layout-choice=/);
});

test('a framed fan keeps its incoming row centered and both bypasses clear of the local branches', () => {
  const { boxes, routes } = compose(diagram(
    ['input', 'dispatch', 'store', 'runner', 'alert', 'queue'],
    [['input', 'dispatch', 'start job'], ['dispatch', 'store', 'claim work'],
      ['dispatch', 'runner', 'run after commit'], ['dispatch', 'alert', 'send timeout'],
      ['dispatch', 'queue', 'queue failure']],
    [['input', 'dispatch', 'store', 'queue']],
  ));
  const hub = boxes.get('dispatch');
  assert.equal(boxes.get('input').cy, hub.cy);
  assert.ok(Math.abs(hub.cy - (boxes.get('store').cy + boxes.get('queue').cy) / 2) <= 1);
  assertClearBypasses({ boxes, routes });
});

test('a folded fan clears the input card when reaching a leaf below it', () => {
  assertClearBypasses(compose(diagram(['input', 'api', 'job', 'queue', 'db', 'stub'], [
    ['input', 'api', 'dispatch work'], ['api', 'job', 'return id'], ['api', 'queue', 'process job'],
    ['api', 'db', 'prepare retry'], ['api', 'stub', 'schedule refresh'],
  ])));
});

test('a shortcut around a row of siblings stays inside their shared frame', () => {
  const members = ['input', 'api', 'job', 'queue'];
  const scene = compose(diagram(members, [
    ['input', 'api', 'dispatch work'], ['api', 'job', 'return id'],
    ['job', 'queue', 'process job'], ['input', 'queue', 'prepare retry'],
  ], [members]));
  const [frame] = scene.titles.boundaries;
  for (const { points } of scene.routes) {
    assert.ok(points.every(([x, y]) => x >= frame.x + 8 && x <= frame.x + frame.width - 8
      && y >= frame.y + 8 && y <= frame.y + frame.height - 8));
  }
  assertClearBypasses(scene);
});

test('a shared sink leaves the bypass around the last framed card clear', () => {
  const scene = compose(diagram(['input', 'api', 'job', 'queue', 'db', 'sink'], [
    ['input', 'api', 'dispatch work'], ['api', 'job', 'return id'], ['api', 'queue', 'process job'],
    ['api', 'db', 'prepare retry'], ['db', 'sink', 'schedule refresh'], ['queue', 'sink', 'read records'],
    ['job', 'sink', 'add task'], ['input', 'sink', 'run report'],
  ], [['input', 'api', 'queue', 'db']]));
  assertClearBypasses(scene);
});

test('compacting a framed pipeline preserves room for the captions on its external links', () => {
  const members = ['api', 'job', 'queue', 'db', 'cache'];
  const { boxes, labels } = compose(diagram(['input', ...members, 'report'], [
    ['input', 'api', 'dispatch work'], ['api', 'job', 'return id'], ['job', 'queue', 'process job'],
    ['queue', 'db', 'prepare retry'], ['db', 'cache', 'schedule refresh'], ['cache', 'report', 'read records'],
    ['api', 'report', 'add task'], ['job', 'report', 'run report'],
  ], [members]));
  for (const label of labels) {
    if (members.includes(label.relation.from) === members.includes(label.relation.to)) continue;
    for (const card of boxes.values()) {
      const dx = Math.max(0, label.x - card.x - card.width, card.x - label.x - label.width);
      const dy = Math.max(0, label.y - card.y - card.height, card.y - label.y - label.height);
      assert.ok(Math.hypot(dx, dy) >= 8, `${label.relation.label} crowds ${card.id}`);
    }
  }
});

test('framed junction compaction validates and keeps the repaired caption beside the store', () => {
  const writers = ['first', 'middle', 'last'];
  const arch = diagram([...writers, 'store'], writers.map(id =>
    [id, 'store', id === 'middle' ? 'Messages' : 'Save']), [writers]);
  const { connections } = arch;
  const boxes = new Map(arch.components.map((card, i) => {
    const x = card.id === 'store' ? 556 : 80, y = card.id === 'store' ? 210 : 80 + i * 130;
    return [card.id, { ...card, x, y, width: 120, height: 60, cx: x + 60, cy: y + 30 }];
  }));
  const options = {
    arch, connections, auto: true, qualityProfile: 'showcase', whollyInferred: true, inferredStructure: true,
    enforcesBoundaryTitleComposition: true, automaticLabelOwnershipMargin: 4, architectureLegendEntries: [],
  };
  const boundaryLayout = createBoundaryLayout(options);
  const plan = connections.map((relation, relationIndex) => ({ relation, relationIndex }));
  const sceneTools = createArchitectureComposition({ ...options, boundaryLayout, plan });
  const route = (cards, frames, opts) => createArchitectureRouter(cards, connections,
    { automaticPlacement: true, frames: forRouting(frames), ...opts });
  const router = route(boxes, boundaryLayout.boundsFor(boxes));
  const initial = sceneTools.finishAutomaticLabels(sceneTools.resolveConnectionComposition(boxes, router.pathFor));
  // Give the trial router a provisional position two units from the store.
  // Inspect the pass directly, before final caption attachment could hide a lost repair.
  function makeRouter(cards, frames, opts) {
    const trial = route(cards, frames, opts);
    const store = cards.get('store');
    const labelAt = [store.x - 2 - initial.labels[1].width / 2, store.cy - 10];
    return {
      ...trial,
      pathFor: edge => edge === connections[1] ? { ...trial.pathFor(edge), labelAt } : trial.pathFor(edge),
    };
  }
  function clearance(scene) {
    const caption = scene.labels.find(label => label.relation === connections[1]);
    return scene.boxes.get('store').x - caption.x - caption.width;
  }
  const checked = new Map();
  const { compactJunctions } = createPlacementPasses({
    ...options, boundaryLayout, sceneTools, measurements: {}, routing: { makeRouter },
    state: { components: new Map(boxes), router, automaticComposition: initial },
    preservesDirectedColumns: () => true,
    validatesCandidateScene(scene) {
      checked.set(scene, clearance(scene));
      return true;
    },
  });
  const compact = compactJunctions(initial);
  assert.ok(compact.boxes.get('store').x < boxes.get('store').x);
  assert.ok(clearance(compact) >= 10);
  assert.equal(checked.get(compact), clearance(compact));
});

test('two framed writers keep their captions on the outgoing runs to a common store', () => {
  const { boxes, labels, titles: { boundaries: [frame] } } = compose(diagram(
    ['runner', 'store', 'log', 'db'],
    [['runner', 'store', 'begin job'], ['runner', 'log', 'write events'],
      ['store', 'db', 'save state'], ['log', 'db', 'append row']],
    [['runner', 'store', 'log']],
  ));
  for (const label of labels.filter(label => label.relation.to === 'db')) {
    assert.ok(label.x >= frame.x + frame.width + 8);
    assert.ok(label.x + label.width + 10 <= boxes.get('db').x);
  }
});

test('automatic card sizing preserves space on both sides of direct and reciprocal pills', () => {
  const { boxes, routes, labels } = compose(diagram(['cli', 'parse', 'jobs', 'db'], [
    ['cli', 'parse', 'read options'], ['parse', 'jobs', 'Choose a date'],
    ['jobs', 'db', 'Preview and commit'], ['jobs', 'parse', 'return result'],
  ]));
  for (const { relation, points } of routes) {
    assert.equal(points.length, 2);
    assert.equal(points[0][1], points[1][1]);
    const [left, right] = [boxes.get(relation.from), boxes.get(relation.to)].sort((a, b) => a.x - b.x);
    const pill = labels.find(label => label.relation === relation);
    assert.ok(pill.x - left.x - left.width >= 10 && right.x - pill.x - pill.width >= 10, relation.label);
  }
});

test('a five-column tier reserves the full caption between siblings inside a nested frame', () => {
  const arch = diagram(['daemon', 'cli', 'watch', 'db', 'web', 'cfg', 'user', 'client'], [
    ['user', 'cli'], ['cli', 'daemon'], ['watch', 'daemon', 'spawn db-read 子进程'],
    ['daemon', 'db'], ['cli', 'db'], ['web', 'db'], ['client', 'web'], ['daemon', 'cfg'],
  ], [['cli', 'daemon', 'watch', 'db', 'web', 'cfg'], ['daemon', 'watch']]);
  const edge = arch.connections[2];
  let checked = 0;
  for (const [, build] of layeredPlans(arch)) {
    const proposal = build();
    if (!proposal) continue;
    const { boxes, router } = proposal;
    const left = boxes.get(edge.from), right = boxes.get(edge.to);
    if (left.cy !== right.cy || left.x >= right.x || new Set([...boxes.values()].map(c => c.x)).size < 5) continue;
    const { points, station } = router.pathFor(edge);
    assert.equal(points.length, 2);
    assert.equal(points[0][0], left.x + left.width);
    assert.equal(points[1][0], right.x);
    assert.equal(points[0][1], points[1][1]);
    assert.equal(station.parts.join(''), edge.label);
    assert.ok(station.x >= points[0][0] + 10 && station.x + station.width <= points[1][0] - 16);
    checked++;
  }
  assert.ok(checked, 'expected a wide tier with adjacent siblings');
});
