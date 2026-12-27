import { runRendererInProcess } from './helpers/renderer.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { applyExactFix, applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, showcase as cliShowcase, validateWithCli } from './helpers/showcase-validation.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/erd/render-erd.mjs', import.meta.url));

function showcase(t, type) {
  let attempt = 0;
  return cliShowcase(t, type, async (diagramType, input, cwd, quality) => {
    attempt += 1;
    const output = path.join(cwd, `candidate-${attempt}.html`);
    const result = await runRendererInProcess([renderer, input, output], {
      cwd,
      env: { ...process.env, ARCHIFY_QUALITY_PROFILE: quality, ARCHIFY_DIAGNOSTIC_FORMAT: 'json', NODE_NO_WARNINGS: '1' },
    });
    assert.ifError(result.error);
    if (result.status === 0) {
      const checked = checkRenderOutputHtml(fs.readFileSync(output, 'utf8'), { file: output });
      return checked.ok ? checked : validateWithCli(diagramType, input, cwd, quality);
    }
    try {
      const receipt = JSON.parse(result.stderr);
      if (receipt?.source === 'renderer' && receipt.diagnostics?.length) {
        return { ok: false, error: receipt.error, diagnostics: receipt.diagnostics };
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    return validateWithCli(diagramType, input, cwd, quality);
  });
}

function erColumn(name = 'id', extra = {}) {
  return { name, ...extra };
}

function erLink(from, to, extra = {}) {
  return { from, to, fromCardinality: 'many', toCardinality: 'one', ...extra };
}

function labelTable(id, x, y) {
  return { id, label: id, pos: [x, y], width: 120, attributes: [erColumn('id', { type: 'int', key: 'pk' })] };
}

test('ERD: label repairs omit the competing route and the opposite slot renders in one edit', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    meta: { viewBox: [800, 500], legend: { mode: 'hidden' } },
    entities: [labelTable('a', 40, 110), labelTable('b', 440, 110), labelTable('c', 40, 320)],
    relationships: [erLink('a', 'b', { label: 'owns', labelAt: [100, 130], labelDx: 999, labelDy: 999, labelSegment: 7 }), erLink('a', 'c')],
  };
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.match(issue.message, /overlaps entity "a"/);
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /\[100,\s*180\]/);
  assert.equal(issue.supportedFixes.length, 1);
  const repaired = applyExactFix(diagram, issue.supportedFixes[0]);
  const labelAt = repaired.relationships[0].labelAt;
  assert.ok(issue.message.includes(`set labelAt [${labelAt.join(', ')}]`), issue.message);
  await diagramCheck(t, 'erd')(repaired);

  // A second label takes the only free slot.
  Object.assign(diagram.relationships[1], { label: 'links', labelAt });
  const blocked = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.doesNotMatch([blocked.message, ...blocked.supportedFixes].join(' '), /labelAt (?:to )?\[/);
});

test('ERD: absolute and relative label repairs independently clear other routes even in standard', async t => {
  const validate = showcase(t, 'erd');
  // Rounding x to 84 puts the mask 3.84px from one vertical route and
  // 4.09px from the other. Keeping the fractional labelDx reverses the result.
  for (const [left, labelDx, absoluteFits] of [[4, -235.75, false], [3.75, -236.25, true]]) {
    const diagram = {
      meta: { viewBox: [800, 500], legend: { mode: 'hidden' } },
      entities: [labelTable('a', 80, 110), labelTable('b', 440, 110), labelTable('c', left, 320), labelTable('d', left, 10)],
      relationships: [erLink('a', 'b', { label: 'owns', labelDx, labelDy: 2 }), erLink('d', 'c')],
    };
    for (const profile of ['standard', 'showcase']) {
      const issue = failedDiagnostic(await validate(diagram, profile), 'layout/constraint');
      const advice = [issue.message, ...issue.supportedFixes].join(' ');
      assert.match(issue.message, absoluteFits ? /set labelAt \[/ : /set labelDy -?\d/);
      assert.doesNotMatch(advice, absoluteFits ? /labelDy (?:to )?-?\d/ : /labelAt (?:to )?\[/);
      assert.ok(issue.supportedFixes.length);
      for (const fix of issue.supportedFixes) {
        assert.equal((await validate(applyExactFix(diagram, fix))).ok, true, fix);
      }
    }
    Object.assign(diagram.relationships[0], absoluteFits ? { labelDy: 52 } : { labelAt: [84, 180] });
    failedDiagnostic(await validate(diagram), 'composition/label-route-clearance');
  }
});

test('ERD: a labelAt repair preserves another pinned label when grid geometry changes', async t => {
  const validate = showcase(t, 'erd');
  const table = (id, row, col, width = 120) => ({
    id, label: id, row, col, width, attributes: [erColumn('id', { type: 'int', key: 'pk' })],
  });
  const diagram = {
    meta: { legend: { mode: 'hidden' } },
    layout: { mode: 'grid', gapX: 200, gapY: 180 },
    entities: [table('a', 0, 1), table('b', 1, 1, 100), table('c', 1, 2, 100), table('d', 2, 0, 140)],
    relationships: [
      erLink('b', 'c', { label: 'owns', labelDx: -413, labelDy: 213 }),
      erLink('a', 'c', { label: 'links', labelDx: 0 }),
    ],
  };
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/constraint');
  assert.match(issue.message, /overlaps entity "d"/);
  assert.ok(issue.supportedFixes.some(fix => fix.includes('/labelDy')), issue.supportedFixes.join('\n'));
  assert.ok(issue.supportedFixes.every(fix => !fix.includes('/labelAt')), issue.supportedFixes.join('\n'));
  for (const fix of issue.supportedFixes) {
    assert.equal((await validate(applyExactFix(diagram, fix), 'standard')).ok, true, fix);
  }

  const unpinned = structuredClone(diagram);
  delete unpinned.relationships[1].labelDx;
  const control = failedDiagnostic(await validate(unpinned, 'standard'), 'layout/constraint');
  assert.ok(control.supportedFixes.some(fix => fix.includes('/labelAt')), control.supportedFixes.join('\n'));
});

test('ERD: label repairs give no coordinates beyond the scene probe budget', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    meta: { viewBox: [1000, 650], legend: { mode: 'hidden' } },
    entities: Array.from({ length: 25 }, (_, i) => labelTable(`t${i}`, 40 + 190 * (i % 5), 70 + 110 * Math.floor(i / 5))),
    relationships: [erLink('t0', 't1', { label: 'owns', labelAt: [100, 100] })],
  };
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/constraint');
  assert.match(issue.message, /overlaps entity "t0"/);
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /labelAt (?:to )?\[/);
});

test('ERD: an entity flush with a decimal canvas edge is not clipped, a real overflow still is', async t => {
  // 80.4 + 240.3 is 320.7 in decimal and 320.70000000000005 in binary, so an exact comparison
  // rejects an entity that ends exactly on the canvas edge.
  const validate = showcase(t, 'erd');
  const flush = {
    meta: { viewBox: [320.7, 240.2], legend: { mode: 'hidden' } },
    entities: [{ id: 'edge', label: 'Edge', pos: [80.4, 184.2], width: 240.3, attributes: [erColumn('id', { key: 'pk' })] }],
    relationships: [],
  };
  assert.equal((await validate(flush)).ok, true);
  const overflowing = { ...flush, entities: [{ ...flush.entities[0], width: 240.4 }] };
  const issue = failedDiagnostic(await validate(overflowing), 'erd/entity-outside-canvas');
  assert.ok(issue.evidence.overflow.right > 0.09);
});

test('ERD: fixed canvas growth covers clipped entities with one linked repair', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    meta: { viewBox: [960, 480], legend: { mode: 'hidden' } },
    entities: [{ id: 'account', label: 'Account', pos: [1020, 100], width: 240 }],
    relationships: [],
  };
  const code = 'erd/entity-outside-canvas';
  const issue = failedDiagnostic(await validate(diagram), code);
  failedDiagnostic(await validate(diagram, 'standard'), code);
  assert.deepEqual(issue.subject, { diagramType: 'erd', entityId: 'account', path: '/entities/0/pos' });
  assert.equal(issue.evidence.bounds.width, 240);
  assert.deepEqual(issue.evidence.overflow, { left: 0, top: 0, right: 300, bottom: 0 });
  const resized = applyVerifiedRepair(diagram, issue, 'erd', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [1261, 480] },
  ]);
  assert.equal((await validate(resized)).ok, true);

  diagram.entities.push({ id: 'audit', label: 'Audit', pos: [100, 480], width: 240 });
  const receipt = await validate(diagram);
  const primary = failedDiagnostic(receipt, code);
  const sibling = receipt.diagnostics.find(({ subject }) => subject.entityId === 'audit');
  assert.equal(sibling?.code, code);
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.equal(sibling.evidence.verifiedRepair, undefined);
  const changes = [{ op: 'replace', path: '/meta/viewBox', value: [1261, 481 + sibling.evidence.bounds.height] }];
  assert.equal((await validate(applyVerifiedRepair(diagram, primary, 'erd', 'optional-viewbox-size', changes))).ok, true);

  diagram.entities[0].pos[0] = -100;
  const negative = await validate(diagram);
  assert.equal(failedDiagnostic(negative, code).evidence.overflow.left, 100);
  assert.ok(negative.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));
});

test('ERD: Showcase clamps an off-canvas automatic position only when the destination is clear', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    entities: [{ id: 'account', label: 'Account', pos: [-64, 32], width: 120 }],
    relationships: [],
  };
  const code = 'erd/entity-outside-canvas';
  const issue = failedDiagnostic(await validate(diagram), code);
  assert.equal(issue.message, 'Entity "account" is clipped by the canvas.');
  assert.equal(issue.subject.path, '/entities/0/pos');
  assert.deepEqual(issue.evidence.overflow, { left: 64, top: 0, right: 0, bottom: 0 });
  const changes = [{ op: 'replace', path: '/entities/0/pos', value: [2, 32] }];
  assert.equal((await validate(applyVerifiedRepair(diagram, issue, 'erd', 'optional-position-clamp', changes))).ok, true);
  assert.equal((await validate(diagram, 'standard')).ok, true);

  diagram.entities.push({ id: 'audit', label: 'Audit', pos: [90, 32], width: 120 });
  const crowded = await validate(diagram);
  assert.equal(failedDiagnostic(crowded, code).evidence.verifiedRepair, undefined);
  assert.equal(crowded.diagnostics.filter(({ severity }) => severity === 'error').length, 1);
  assert.doesNotMatch(failedDiagnostic(crowded, code).supportedFixes.join(' '), /If the negative positions are flexible/);
});

test('ERD: Showcase automatic sizing fits readable domain pills and rejects unreadable ones truthfully', async t => {
  const validate = showcase(t, 'erd');
  const readableDiagram = {
    layout: { mode: 'grid' },
    entities: [{ id: 'account', label: 'Account', tag: '客戶帳務資料'.repeat(6), row: 0, col: 0, width: 120 }],
    relationships: [],
  };
  const html = await diagramCheck(t, 'erd')(readableDiagram);
  assert.match(html, /data-domain-band="客戶帳務資料/);

  const diagram = {
    layout: { mode: 'grid' },
    entities: [{ id: 'account', label: 'Account', tag: '客戶帳務資料'.repeat(30), row: 0, col: 0, width: 120 }],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn');
  assert.equal(issue.subject.path, '/entities/0/tag');
  assert.equal(issue.evidence.reason, 'off-canvas');
  const { band, captionBounds, viewBox: [width] } = issue.evidence;
  assert.ok(band.x + band.width <= width);
  assert.ok(captionBounds.x + captionBounds.width > width);
  assert.equal(issue.evidence.verifiedRepair, undefined);
  assert.deepEqual(issue.supportedFixes, [
    'Shorten the domain tag while preserving its meaning.',
    'Drop the tag to group nothing.',
  ]);
  assert.equal((await validate(diagram, 'standard')).ok, true);
});

test('ERD: canvas growth for a clipped grid entity includes its domain band', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    meta: { viewBox: [960, 480], legend: { mode: 'hidden' } },
    layout: { mode: 'grid', origin: [1020, 100] },
    entities: [{ id: 'account', label: 'Account', tag: 'Billing', row: 0, col: 0, width: 240 }],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'erd/entity-outside-canvas');
  assert.equal(issue.subject.path, '/entities/0');
  const resized = applyVerifiedRepair(diagram, issue, 'erd', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [1273, 480] },
  ]);
  const html = await diagramCheck(t, 'erd')(resized);
  assert.match(html, /data-domain-band="Billing"/);

  diagram.layout.origin[0] = 710;
  const bandOnly = failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn');
  assert.equal(bandOnly.evidence.reason, 'off-canvas');
  const bandResized = applyVerifiedRepair(diagram, bandOnly, 'erd', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [963, 480] },
  ]);
  assert.equal((await validate(bandResized)).ok, true);

  const withLegend = {
    meta: { viewBox: [1080, 480] },
    entities: [{ id: 'orders', label: 'Orders', pos: [40, 470], width: 160, attributes: [erColumn('id', { key: 'pk' })] }],
    relationships: [],
  };
  const legendClipped = failedDiagnostic(await validate(withLegend), 'erd/entity-outside-canvas');
  const grownWithLegend = applyVerifiedRepair(withLegend, legendClipped, 'erd', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [1080, 580] },
  ]);
  assert.equal((await validate(grownWithLegend)).ok, true);
});

for (const combined of [false, true]) {
  test(`ERD: ${combined ? 'header, attribute, and marker' : 'bottom-marker'} capacity uses a scene-verified width`, async t => {
    const validate = showcase(t, 'erd');
    const check = diagramCheck(t, 'erd');
    const attributes = [erColumn('id', { key: 'pk' })];
    if (combined) attributes.push(erColumn('external_reference_code', { key: 'uk', type: 'varchar(128)' }));
    const diagram = {
      entities: [
        { id: 'hub', label: combined ? 'Customer billing account' : 'hub', pos: [500, combined ? 520 : 100], width: 80, attributes },
        { id: 'leaf', label: 'leaf', pos: [500, combined ? 100 : 540], width: combined ? 290 : 112, attributes: [erColumn()] },
      ],
      relationships: Array.from({ length: 5 }, (_, index) => erLink('leaf', 'hub', {
        id: `link${index}`, fromSide: combined ? 'bottom' : 'top', toSide: combined ? 'top' : 'bottom',
      })),
    };
    const receipt = await validate(diagram);
    const marker = failedDiagnostic(receipt, 'layout/marker-capacity');
    assert.equal(marker.subject.path, '/entities/0');
    assert.equal(marker.evidence.requiredEntityWidth, Math.ceil(4 * marker.evidence.markerHeightPx + 32));
    const width = marker.evidence.verifiedEntityWidth;
    assert.ok(width >= marker.evidence.requiredEntityWidth);
    const primary = combined ? failedDiagnostic(receipt, 'erd/header-text-capacity') : marker;
    if (combined) {
      assert.equal(primary.subject.path, '/entities/0/label');
      const attribute = failedDiagnostic(receipt, 'erd/attribute-text-capacity');
      assert.equal(attribute.subject.path, '/entities/0/attributes/1');
      for (const code of ['erd/header-text-capacity', 'erd/attribute-text-capacity']) {
        const issue = failedDiagnostic(receipt, code);
        assert.equal(issue.evidence.verifiedEntityWidth, width);
        assert.ok(width >= issue.evidence.requiredEntityWidth);
      }
      for (const sibling of [marker, attribute]) {
        assert.equal(sibling.evidence.verifiedRepair, undefined);
        assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
      }
    }
    assert.doesNotMatch(marker.supportedFixes.join(' '), /add fields/);
    const exact = marker.supportedFixes.find(fix => fix.startsWith('set /entities/0/width'));
    assert.ok(exact);
    let repaired;
    if (combined) {
      repaired = applyVerifiedRepair(diagram, primary, 'erd', 'optional-entity-width', [
        { op: 'replace', path: '/entities/0/width', value: width },
      ]);
    } else {
      failedDiagnostic(receipt, 'composition/short-interior-segment');
      assert.equal(marker.evidence.verifiedRepair, undefined);
      repaired = applyExactFix(diagram, exact);
    }
    const html = await check(repaired, { legend: true });
    for (const { name } of attributes) assert.ok(html.includes(`data-er-column="${name}"`) || html.includes(`>${name}</text>`));
    for (const { id } of diagram.relationships) assert.ok(html.includes(`data-edge-id="${id}"`));
  });
}

for (const field of ['gapX', 'gapY', 'origin']) {
  test(`ERD: verified grid ${field} repair preserves domain memberships`, async t => {
    const validate = showcase(t, 'erd');
    const check = diagramCheck(t, 'erd');
    const entities = [{ id: 'alpha', label: 'Alpha', row: 0, col: 0, tag: 'Alpha domain' }];
    if (field !== 'origin') {
      entities.push({ id: 'beta', label: 'Beta', row: Number(field === 'gapY'), col: Number(field === 'gapX'), tag: 'Beta domain' });
    }
    const diagram = {
      entities, relationships: [],
      layout: { mode: 'grid', ...(field === 'origin' ? { origin: [2, 7] } : { [field]: 1 }) },
    };
    const receipt = await validate(diagram);
    const issue = failedDiagnostic(receipt, 'erd/domain-not-drawn');
    assert.equal(issue.subject.path, '/entities/0/tag');
    assert.deepEqual(Object.keys(issue.evidence.verifiedGridLayout ?? {}), [field]);
    const exact = issue.supportedFixes.find(fix => fix.startsWith(`set /layout/${field}`));
    assert.ok(exact);
    const repaired = applyVerifiedRepair(diagram, issue, 'erd', 'optional-domain-grid-layout', [
      { op: 'replace', path: `/layout/${field}`, value: issue.evidence.verifiedGridLayout[field] },
    ]);
    if (field !== 'origin') {
      const sibling = receipt.diagnostics.find(({ subject }) => subject.path === '/entities/1/tag');
      assert.equal(sibling.evidence.verifiedRepairAt, issue.subject.path);
    }
    const html = await check(repaired);
    for (const { tag } of entities) assert.ok(html.includes(`>${tag}</text>`));
    diagram.meta = { viewBox: [900, 700] };
    assert.equal(failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn').evidence.verifiedGridLayout, undefined);
  });
}

test('ERD: a verified gap clears both 80px domains and their captions', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    entities: [
      { id: 'alpha', label: 'A', row: 0, col: 0, width: 80, tag: 'Customer account ownership' },
      { id: 'beta', label: 'B', row: 0, col: 1, width: 80, tag: 'Beta domain' },
    ],
    relationships: [],
    layout: { mode: 'grid', gapX: 1 },
  };
  const issue = failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn');
  assert.ok(issue.evidence.verifiedGridLayout?.gapX);
  const exact = issue.supportedFixes.find(fix => fix.startsWith('set /layout/gapX'));
  assert.ok(exact);
  const repaired = applyVerifiedRepair(diagram, issue, 'erd', 'optional-domain-grid-layout', [
    { op: 'replace', path: '/layout/gapX', value: issue.evidence.verifiedGridLayout.gapX },
  ]);
  const html = await diagramCheck(t, 'erd')(repaired);
  const pills = [...html.matchAll(
    /data-domain-band="([^"]+)"[^>]*>\s*<rect[^>]*>\s*<rect x="(\d+(?:\.\d+)?)" y="[^"]+" width="(\d+(?:\.\d+)?)"[^>]*class="c-mask"/g,
  )].map(([, tag, x, width]) => ({ tag, x: Number(x), width: Number(width) }));
  assert.deepEqual(pills.map(({ tag }) => tag), diagram.entities.map(({ tag }) => tag));
  assert.ok(pills[0].x + pills[0].width + 4 <= pills[1].x, JSON.stringify(pills));

  diagram.entities[0].tag = diagram.entities[0].tag.repeat(12);
  const unreadable = failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn');
  assert.equal(unreadable.evidence.verifiedGridLayout, undefined);
  assert.equal(unreadable.evidence.verifiedRepair, undefined);
  assert.ok(unreadable.supportedFixes.every(fix => !fix.startsWith('set /layout')));

  const mixedDomain = failedDiagnostic(await validate({
    layout: { mode: 'grid' }, relationships: [],
    entities: [
      { id: 'account', label: 'Account', row: 0, col: 0, tag: 'Sales' },
      { id: 'invoice', label: 'Invoice', pos: [320, 90], tag: 'Sales' },
    ],
  }), 'erd/domain-not-drawn');
  assert.equal(mixedDomain.subject.entityId, 'invoice');
  assert.equal(mixedDomain.subject.path, '/entities/1/tag');
});

test('ERD: diagnostics on the same domain tag link to the primary by emitted index', async t => {
  const diagram = {
    entities: [
      { id: 'alpha', label: 'Alpha', row: 0, col: 0, tag: 'Alpha domain' },
      { id: 'beta', label: 'Beta', row: 0, col: 1, tag: 'Beta domain' },
    ],
    relationships: [], layout: { mode: 'grid', origin: [2, 7], gapX: 1, gapY: 80 },
  };
  const { diagnostics } = await showcase(t, 'erd')(diagram);
  const primary = diagnostics.find(({ evidence }) => evidence.verifiedRepair);
  const links = diagnostics.filter(({ evidence }) => evidence.verifiedRepairIndex !== undefined);
  assert.ok(links.some(({ subject }) => subject.path === primary.subject.path));
  for (const { evidence, supportedFixes } of links) {
    assert.equal(diagnostics[evidence.verifiedRepairIndex], primary);
    assert.ok(supportedFixes[0].includes(`diagnostics[${evidence.verifiedRepairIndex}]`));
  }
  const { origin, gapX } = primary.evidence.verifiedGridLayout;
  const repaired = applyVerifiedRepair(diagram, primary, 'erd', 'optional-domain-grid-layout', [
    { op: 'replace', path: '/layout/origin', value: origin },
    { op: 'replace', path: '/layout/gapX', value: gapX },
  ]);
  assert.deepEqual(repaired.layout, { ...diagram.layout, origin, gapX });
  await diagramCheck(t, 'erd')(repaired);
});

test('ERD: widening a grid gap must keep an authored label beside its relationship', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    layout: { mode: 'grid', gapY: 1, gapX: 140 },
    entities: [
      { id: 'alpha', label: 'alpha', row: 0, col: 0, tag: 'A' },
      { id: 'beta', label: 'beta', row: 1, col: 0, tag: 'B' },
      { id: 'c', label: 'c', row: 5, col: 0 },
      { id: 'd', label: 'd', row: 5, col: 1 },
    ],
    relationships: [erLink('c', 'd', { label: 'owner', labelAt: [342, 177] })],
  };
  // Widening gapY to 35 moves the route from y=185 to y=355.
  const issue = failedDiagnostic(await validate(diagram), 'erd/domain-not-drawn');
  assert.equal(issue.evidence.verifiedGridLayout, undefined);
  assert.ok(issue.supportedFixes.every(fix => !fix.startsWith('set /layout')));

  diagram.layout.gapY = 35;
  diagram.relationships[0].to = 'dx';
  const detached = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.deepEqual(detached.evidence.candidates, ['d']);
  assert.equal(detached.evidence.verifiedValue, undefined);
  assert.deepEqual(detached.supportedFixes, []);

  diagram.relationships[0].labelAt[1] = 347;
  const attached = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(attached.evidence.verifiedValue, 'd');
  await diagramCheck(t, 'erd')(applyVerifiedRepair(diagram, attached, 'erd', 'source-confirmed-reference', [
    { op: 'replace', path: '/relationships/0/to', value: 'd' },
  ]));
});

test('ERD: a table width that would cover a domain caption remains unverified', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    layout: { mode: 'grid', origin: [200, 100] },
    entities: [
      { id: 'wide', label: 'Wide', width: 80, pos: [40, 25],
        attributes: [erColumn('long_attribute_column_identifier')] },
      { id: 'tagged', label: 'Tagged', tag: 'Domain', row: 0, col: 0 },
    ],
    relationships: [],
  };
  // The 266px table overlaps the caption at [196, 75] above the domain band.
  const issue = failedDiagnostic(await validate(diagram), 'erd/attribute-text-capacity');
  assert.equal(issue.evidence.requiredEntityWidth, 266);
  assert.equal(issue.evidence.verifiedEntityWidth, undefined);
  assert.ok(issue.supportedFixes.every(fix => !fix.startsWith('set /')));
});

test('ERD: a unique typo repair is conditional on schema confirmation and survives replay', async t => {
  const validate = showcase(t, 'erd');
  const check = diagramCheck(t, 'erd');
  const diagram = {
    entities: [
      { id: 'invoice', label: 'Invoice', pos: [45, 90], width: 175, attributes: [erColumn()] },
      { id: 'customer', label: 'Customer', pos: [430, 90], width: 175, attributes: [erColumn('id', { key: 'pk' })] },
    ],
    relationships: [erLink('invoice', 'custome')],
  };
  const endpoint = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(endpoint.subject.path, '/relationships/0/to');
  assert.equal(endpoint.evidence.verifiedValue, 'customer');
  assert.match(endpoint.supportedFixes[0], /confirmed by the source schema/);
  assert.ok(endpoint.supportedFixes.includes('set /relationships/0/to to "customer" if confirmed by the source schema'));
  const endpointRepaired = applyVerifiedRepair(diagram, endpoint, 'erd', 'source-confirmed-reference', [
    { op: 'replace', path: '/relationships/0/to', value: 'customer' },
  ]);
  await check(endpointRepaired);

  const unrelatedError = structuredClone(diagram);
  unrelatedError.entities[0].attributes.push(erColumn('another_very_long_attribute_column_identifier'));
  const blocked = failedDiagnostic(await validate(unrelatedError), 'layout/constraint');
  assert.deepEqual(blocked.evidence.candidates, ['customer']);
  assert.equal(blocked.evidence.verifiedRepair, undefined);

  const columnDiagram = endpointRepaired;
  columnDiagram.entities[0].attributes.push(erColumn('customer_id', { key: 'fk', references: 'customer.i' }));
  const column = failedDiagnostic(await validate(columnDiagram), 'layout/constraint');
  assert.equal(column.subject.path, '/entities/0/attributes/1/references');
  assert.equal(column.evidence.verifiedValue, 'customer.id');
  await check(applyVerifiedRepair(columnDiagram, column, 'erd', 'source-confirmed-reference', [
    { op: 'replace', path: '/entities/0/attributes/1/references', value: 'customer.id' },
  ]));
  columnDiagram.entities[1].attributes.push(erColumn('ix'));
  const ambiguous = failedDiagnostic(await validate(columnDiagram), 'layout/constraint');
  assert.equal(ambiguous.evidence.candidates.length, 2);
  assert.deepEqual(ambiguous.supportedFixes, []);

  const crossTableAmbiguous = {
    entities: [
      { id: 'invoice', label: 'Invoice', pos: [45, 90], width: 175,
        attributes: [erColumn(), erColumn('store_id', { key: 'fk', references: 'store.id' })] },
      { id: 'store', label: 'Store', pos: [430, 90], width: 175, attributes: [erColumn('ix', { key: 'pk' })] },
      { id: 'stores', label: 'Stores', pos: [430, 220], width: 175, attributes: [erColumn('id', { key: 'pk' })] },
    ],
    relationships: [],
  };
  const bothParts = failedDiagnostic(await validate(crossTableAmbiguous), 'layout/constraint');
  assert.deepEqual(bothParts.evidence.candidates, ['store.ix', 'stores.id']);
  assert.equal(bothParts.evidence.verifiedValue, undefined);
  assert.deepEqual(bothParts.supportedFixes, []);

  diagram.meta = { viewBox: [600, 700] };
  const tallCanvas = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(tallCanvas.evidence.verifiedValue, undefined);
  assert.deepEqual(tallCanvas.supportedFixes, []);
});

test('ERD: a transposed table id can be repaired when its scene passes', async t => {
  const diagram = {
    entities: [
      { id: 'invoice', label: 'Invoice', pos: [45, 90], attributes: [erColumn()] },
      { id: 'order', label: 'Order', pos: [430, 90], attributes: [erColumn()] },
    ],
    relationships: [erLink('invoice', 'roder')],
  };
  const issue = failedDiagnostic(await showcase(t, 'erd')(diagram), 'layout/constraint');
  assert.equal(issue.subject.path, '/relationships/0/to');
  assert.deepEqual(issue.evidence.candidates, ['order']);
  assert.equal(issue.evidence.verifiedValue, 'order');
  await diagramCheck(t, 'erd')(applyVerifiedRepair(diagram, issue, 'erd', 'source-confirmed-reference', [
    { op: 'replace', path: '/relationships/0/to', value: 'order' },
  ]));
});

test('ERD: an endpoint repair must keep an offset label with its own relationship', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    entities: [
      { id: 'invoice', label: 'Invoice', pos: [45, 90], width: 175 },
      { id: 'customer', label: 'Customer', pos: [490, 90], width: 175 },
      { id: 'audit', label: 'Audit', pos: [45, 180], width: 175 },
      { id: 'archive', label: 'Archive', pos: [490, 180], width: 175 },
    ],
    relationships: [
      erLink('invoice', 'custome', { label: 'owner', labelDy: 78 }),
      erLink('audit', 'archive'),
    ],
  };
  // The repaired label would sit 58px from its own line and 18px from the parallel line.
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(issue.subject.path, '/relationships/0/to');
  assert.deepEqual(issue.evidence.candidates, ['customer']);
  assert.equal(issue.evidence.verifiedValue, undefined);
  assert.deepEqual(issue.supportedFixes, []);

  diagram.relationships[0].to = 'customer';
  diagram.relationships[1].to = 'archiv';
  const existingOffset = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(existingOffset.subject.path, '/relationships/1/to');
  assert.deepEqual(existingOffset.evidence.candidates, ['archive']);
  assert.equal(existingOffset.evidence.verifiedValue, undefined);
  assert.deepEqual(existingOffset.supportedFixes, []);

  diagram.relationships[0].labelDy = 0;
  const attached = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(attached.evidence.verifiedValue, 'archive');
});

test('ERD: an unrelated distant label permits a verified table width repair', async t => {
  const validate = showcase(t, 'erd');
  const diagram = {
    entities: [
      { id: 'history', label: 'Transaction history', pos: [40, 90], width: 80 },
      { id: 'invoice', label: 'Invoice', pos: [45, 190], width: 175 },
      { id: 'customer', label: 'Customer', pos: [490, 190], width: 175 },
    ],
    // The top of the label mask is 42px below the horizontal route at y=218.
    relationships: [erLink('invoice', 'customer', { label: 'owner', labelAt: [350, 270] })],
  };
  for (const profile of ['standard', 'showcase']) {
    const issue = failedDiagnostic(await validate(diagram, profile), 'erd/header-text-capacity');
    assert.equal(issue.evidence.verifiedEntityWidth, 156, profile);
    const fix = issue.supportedFixes.find(fix => fix === 'set /entities/0/width to 156');
    assert.ok(fix, profile);
    const receipt = await validate(applyExactFix(diagram, fix), profile);
    assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics));
  }

  const shiftedCompetitor = {
    entities: [
      { id: 'left_top', label: 'Left', pos: [168, 80], width: 80, attributes: [erColumn('long_attribute_identifier')] },
      { id: 'left_bottom', label: 'LeftBottom', pos: [168, 300], width: 160 },
      { id: 'right_top', label: 'Right', pos: [380, 80], width: 80 },
      { id: 'right_bottom', label: 'RightBottom', pos: [380, 300], width: 80 },
    ],
    relationships: [
      erLink('left_top', 'left_bottom', { fromSide: 'bottom', toSide: 'top' }),
      erLink('right_top', 'right_bottom', { fromSide: 'bottom', toSide: 'top', label: 'owner', labelAt: [335, 220] }),
    ],
  };
  const blockedWidth = failedDiagnostic(await validate(shiftedCompetitor), 'erd/attribute-text-capacity');
  assert.equal(blockedWidth.evidence.verifiedEntityWidth, undefined);
  assert.ok(blockedWidth.supportedFixes.every(fix => !fix.startsWith('set /')));

  const secondBrokenHeader = {
    entities: [
      { id: 'orders', label: 'Orders', pos: [40, 90], width: 80, attributes: [erColumn('external_reference_code')] },
      { id: 'history', label: 'Transaction history', pos: [340, 90], width: 80, attributes: [erColumn()] },
    ],
    relationships: [],
  };
  const tableOnly = failedDiagnostic(await validate(secondBrokenHeader), 'erd/attribute-text-capacity');
  assert.equal(tableOnly.evidence.verifiedEntityWidth, undefined);
  assert.ok(tableOnly.evidence.verifiedTableWidth > 80);
  assert.equal(tableOnly.evidence.verifiedRepair, undefined);
  assert.doesNotMatch(tableOnly.supportedFixes.join(' '), /passed the scene check/);
});

test('ERD: a height warning withholds the exact width while reporting the title width needed', async t => {
  const validate = showcase(t, 'erd');
  const check = diagramCheck(t, 'erd');
  const diagram = {
    meta: { viewBox: [600, 700] },
    entities: [{ id: 'history', label: 'Transaction history', pos: [40, 120], width: 80 }],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'erd/header-text-capacity');
  assert.equal(issue.evidence.requiredEntityWidth, 156);
  assert.equal(issue.evidence.verifiedEntityWidth, undefined);
  assert.equal(issue.evidence.verifiedRepair, undefined);
  assert.ok(issue.supportedFixes.every(fix => !fix.startsWith('set /')));
  const standard = failedDiagnostic(await validate(diagram, 'standard'), 'erd/header-text-capacity');
  const exact = standard.supportedFixes.find(fix => fix.startsWith('set /entities/0/width'));
  await check(applyExactFix(diagram, exact), { viewportHeightIssues: 1 });
});
