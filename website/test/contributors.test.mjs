import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { buildContributors, pullRequestDomain, releaseEras } from '../scripts/refresh-contributors.mjs';
import { backSvgBody, contributorRoutes, fitText, frontSvgBody, textWidth, validateContributors } from '../src/data/contributor-card.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = JSON.parse(fs.readFileSync(path.join(root, 'src/data/contributors.json'), 'utf8'));
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const dist = path.join(root, cloudflare ? 'dist-cloudflare' : 'dist');
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;

const pull = (login, number, mergedAt, extra = {}) => ({ login, number, title: `PR ${number}`, mergedAt, release: 'v3.0.0', domain: 'docs', ...extra });

test('contributor numbers stay stable across refreshes and newcomers follow first-merge order', () => {
  const first = buildContributors([pull('Ada', 1, '2026-08-02T00:00:00Z'), pull('bob', 2, '2026-08-01T00:00:00Z')]);
  assert.deepEqual(first.map(person => [person.slug, person.no]), [['bob', 1], ['ada', 2]]);
  // Carol merged earliest of all but arrives after the first numbering: she is appended, nobody is renumbered.
  const second = buildContributors([
    pull('Ada', 1, '2026-08-02T00:00:00Z'), pull('bob', 2, '2026-08-01T00:00:00Z'),
    pull('carol', 3, '2026-07-01T00:00:00Z'), pull('ada', 4, '2026-09-01T00:00:00Z', { release: 'v3.1.0', domain: 'renderers' }),
  ], first);
  assert.deepEqual(second.map(person => [person.slug, person.no]), [['bob', 1], ['ada', 2], ['carol', 3]]);
  const ada = second.find(person => person.slug === 'ada');
  assert.equal(ada.prs, 2);
  assert.equal(ada.releases, 2);
  assert.equal(ada.since, 'v3.0.0');
  assert.deepEqual(ada.list.map(item => item.number), [4, 1], 'newest PR first');
  assert.deepEqual(ada.domains, { docs: 1, renderers: 1 });
});

test('a renamed account keeps its number and card URL, and a newcomer cannot take a published slug', () => {
  const first = buildContributors([pull('ada', 1, '2026-08-01T00:00:00Z', { id: 'U_1' }), pull('bob', 2, '2026-08-02T00:00:00Z', { id: 'U_2' })]);
  const renamed = buildContributors([
    pull('ada', 1, '2026-08-01T00:00:00Z', { id: 'U_1' }), pull('ada-dev', 3, '2026-09-01T00:00:00Z', { id: 'U_1' }),
    pull('bob', 2, '2026-08-02T00:00:00Z', { id: 'U_2' }),
  ], first);
  const ada = renamed.find(person => person.id === 'U_1');
  assert.deepEqual([ada.no, ada.slug, ada.login, ada.prs], [1, 'ada', 'ada-dev', 2]);
  // Records written before ids were stored are matched by login once, then carry the id.
  const legacy = first.map(({ id, ...person }) => person);
  assert.deepEqual(buildContributors([pull('bob', 2, '2026-08-02T00:00:00Z', { id: 'U_2' })], legacy).map(person => [person.no, person.id]), [[2, 'U_2']]);
  assert.throws(() => buildContributors([pull('ada-dev', 3, '2026-09-01T00:00:00Z', { id: 'U_1' }), pull('ada', 9, '2026-10-01T00:00:00Z', { id: 'U_9' })], renamed), /published card slug/);
});

test('release eras split the current major by minor release and collapse older majors', () => {
  const tags = [['v2.9.0', '2026-07-01'], ['v2.16.0', '2026-08-30'], ['v3.0.0', '2026-09-28'], ['v3.0.1', '2026-09-29'], ['v3.1.0', '2026-10-14']]
    .map(([tag, date]) => ({ tag, date }));
  assert.deepEqual(releaseEras(tags, '2026-11-29'), [
    { label: 'v2.x', end: '2026-08-30' }, { label: 'v3.0', end: '2026-09-28' }, { label: 'v3.1', end: '2026-10-14' }, { label: 'next', end: '2026-11-30' },
  ]);
  assert.throws(() => validateContributors({ ...data, eras: [{ label: 'v3.1', end: '2026-10-14' }, { label: 'v3.0', end: '2026-09-28' }] }), /ascending/);
});

test('a PR is classified by its authored files, not generated proofs or its tests', () => {
  assert.equal(pullRequestDomain(['archify/renderers/sequence/layout.mjs', 'test/sequence.test.mjs', 'test/geometry.test.mjs']), 'renderers');
  assert.equal(pullRequestDomain(['archify/modules/code-analysis/src/a.mjs', 'docs/gallery/artifacts/a.html', 'docs/gallery/artifacts/b.html', 'archify.zip']), 'analysis');
  assert.equal(pullRequestDomain(['test/cli.test.mjs']), 'quality');
  assert.equal(pullRequestDomain([]), 'cli');
});

test('committed card data is valid and refuses unsafe or inconsistent records', () => {
  validateContributors(data);
  assert.equal(new Set(data.people.map(person => person.no)).size, data.people.length);
  const person = structuredClone(data.people[0]);
  assert.throws(() => validateContributors({ ...data, people: [{ ...person, slug: '../index', login: '../index' }] }), /invalid slug/);
  // RegExp.test(undefined) tests the string "undefined", so a missing slug must be rejected explicitly.
  assert.throws(() => validateContributors({ ...data, people: [{ ...person, slug: undefined }] }), /invalid slug/);
  assert.throws(() => validateContributors({ ...data, people: [person, { ...structuredClone(data.people[1]), no: person.no }] }), /duplicate number/);
  assert.throws(() => validateContributors({ ...data, people: [{ ...person, prs: person.prs + 1 }] }), /PR count/);
  assert.throws(() => validateContributors({ ...data, people: [person, { ...structuredClone(data.people[1]), id: person.id }] }), /duplicate account id/);
});

test('card faces escape contributor-supplied text and keep long titles inside the card', () => {
  const person = structuredClone(data.people[0]);
  const payload = '<img src=x onerror=alert(1)>';
  person.list[0].title = `${payload} ${'a very long pull request title '.repeat(6)}`;
  const back = backSvgBody(person, { lang: 'en', timeline: data.timeline, eras: data.eras, path: '/c/x' });
  assert.ok(!back.includes(payload), 'PR titles must be escaped');
  assert.ok(back.includes('&lt;img src=x onerror=alert(1)&gt;'));
  const fitted = fitText(person.list[0].title, 'inter', 15, 606);
  assert.ok(fitted.endsWith('…') && textWidth(fitted, 'inter', 15) <= 606);
  const front = frontSvgBody({ ...person, login: 'a"b<c' }, { lang: 'zh', avatar: 'https://example.com/a"b.png' });
  assert.ok(!front.includes('a"b<c') && !front.includes('a"b.png'));
  // GitHub's longest login, in the widest glyph, is truncated instead of running into the contribution map.
  const longest = frontSvgBody({ ...person, login: 'w'.repeat(39) }, { lang: 'en' });
  assert.ok(!longest.includes('W'.repeat(39)) && longest.includes('…'));
});

test('built site publishes a card page in both languages, a social image and a sitemap entry for every contributor', () => {
  const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
  for (const route of contributorRoutes(data)) {
    const html = fs.readFileSync(path.join(dist, `${route.slice(1)}.html`), 'utf8');
    const all = nodes(parse(html));
    const canonical = all.filter(node => attr(node, 'rel') === 'canonical');
    assert.equal(canonical.length, 1, route);
    assert.equal(attr(canonical[0], 'href'), `https://archify.si${route}`);
    const ogTypes = all.filter(node => attr(node, 'property') === 'og:type');
    assert.deepEqual(ogTypes.map(node => attr(node, 'content')), [route.endsWith('/contributors') ? 'website' : 'profile'], route);
    assert.ok(sitemap.includes(`<loc>https://archify.si${route}</loc>`), `${route} missing from sitemap`);
    const base = attr(all.find(node => node.tagName === 'base'), 'href');
    assert.equal(base, '../'.repeat(route.split('/').length - 2) || './', route);
  }
  for (const person of data.people) {
    const html = fs.readFileSync(path.join(dist, 'c', `${person.slug}.html`), 'utf8');
    const image = nodes(parse(html)).find(node => attr(node, 'property') === 'og:image');
    assert.equal(attr(image, 'content'), `https://archify.si/assets/contributors/${person.slug}.jpg`);
    assert.ok(fs.statSync(path.join(dist, 'assets/contributors', `${person.slug}.jpg`)).size > 10000, `${person.slug}: social image missing`);
  }
});
