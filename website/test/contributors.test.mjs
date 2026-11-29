import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { buildContributors, pullRequestDomain } from '../scripts/refresh-contributors.mjs';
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
  assert.throws(() => validateContributors({ ...data, people: [person, { ...structuredClone(data.people[1]), no: person.no }] }), /duplicate number/);
  assert.throws(() => validateContributors({ ...data, people: [{ ...person, prs: person.prs + 1 }] }), /PR count/);
});

test('card faces escape contributor-supplied text and keep long titles inside the card', () => {
  const person = structuredClone(data.people[0]);
  const payload = '<img src=x onerror=alert(1)>';
  person.list[0].title = `${payload} ${'a very long pull request title '.repeat(6)}`;
  const back = backSvgBody(person, { lang: 'en', timeline: data.timeline, path: '/c/x' });
  assert.ok(!back.includes(payload), 'PR titles must be escaped');
  assert.ok(back.includes('&lt;img src=x onerror=alert(1)&gt;'));
  const fitted = fitText(person.list[0].title, 'inter', 15, 606);
  assert.ok(fitted.endsWith('…') && textWidth(fitted, 'inter', 15) <= 606);
  const front = frontSvgBody({ ...person, login: 'a"b<c' }, { lang: 'zh', avatar: 'https://example.com/a"b.png' });
  assert.ok(!front.includes('a"b<c') && !front.includes('a"b.png'));
});

test('built site publishes a card page in both languages, a social image and a sitemap entry for every contributor', () => {
  const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
  for (const route of contributorRoutes(data)) {
    const html = fs.readFileSync(path.join(dist, `${route.slice(1)}.html`), 'utf8');
    const all = nodes(parse(html));
    const canonical = all.filter(node => attr(node, 'rel') === 'canonical');
    assert.equal(canonical.length, 1, route);
    assert.equal(attr(canonical[0], 'href'), `https://archify.si${route}`);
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
