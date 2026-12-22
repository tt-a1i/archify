import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';

const root = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = path.resolve(root, '..');
const registryDir = path.join(repoRoot, 'community', 'packages');
const dist = path.join(root, 'dist');

const registry = fs.readdirSync(registryDir).filter((entry) => entry.endsWith('.json')).sort()
  .map((file) => JSON.parse(fs.readFileSync(path.join(registryDir, file), 'utf8')));

function elements(node, tag) {
  return [...(node.tagName === tag ? [node] : []), ...(node.childNodes || []).flatMap((child) => elements(child, tag))];
}
function attr(node, name) {
  return node?.attrs?.find((attribute) => attribute.name === name)?.value;
}
function hasClass(node, name) {
  return (attr(node, 'class') || '').split(/\s+/).includes(name);
}

function communityDom() {
  const file = path.join(dist, 'community.html');
  assert.ok(fs.existsSync(file), 'dist/community.html must exist — run npm run build first');
  return parse(fs.readFileSync(file, 'utf8'));
}

test('community catalog: renders one card per registry package, derived not hand-pasted', () => {
  const dom = communityDom();
  const cards = elements(dom, 'article').filter((node) => hasClass(node, 'package-card'));
  assert.equal(cards.length, registry.length, 'card count must match community/packages/*.json');

  const names = cards.map((card) => {
    const nameNode = elements(card, 'span').find((node) => hasClass(node, 'package-name'));
    return nameNode.childNodes.map((child) => child.value || '').join('').trim();
  }).sort();
  assert.deepEqual(names, registry.map((entry) => entry.name).sort());

  for (const card of cards) {
    const type = attr(card, 'data-type');
    assert.ok(['skill', 'recipe', 'brand-marks', 'locale', 'wrapper'].includes(type), `card type ${type}`);
    const summary = elements(card, 'p').find((node) => hasClass(node, 'package-summary'));
    assert.ok(attr(summary, 'data-en') && attr(summary, 'data-zh'), 'summary must carry both locales');
    const link = elements(card, 'a').find((node) => hasClass(node, 'card-link'));
    assert.ok((attr(link, 'href') || '').startsWith('https://'), 'card must link to the package repository');
  }
});

test('community catalog: filter buttons cover the types present in the registry', () => {
  const dom = communityDom();
  const pillButtons = elements(dom, 'button').filter((node) => attr(node, 'data-filter') && hasClass(node, 'filter-button'));
  const filters = pillButtons.map((node) => attr(node, 'data-filter'));
  assert.ok(filters.includes('all'));
  for (const type of new Set(registry.map((entry) => entry.type))) {
    assert.ok(filters.includes(type), `missing filter for type ${type}`);
  }
  assert.ok(pillButtons.every((node) => attr(node, 'data-en') && attr(node, 'data-zh')), 'filter buttons must be bilingual');

  const ledgerButtons = elements(dom, 'button').filter((node) => attr(node, 'data-filter') && hasClass(node, 'ledger-cell'));
  assert.deepEqual(
    ledgerButtons.map((node) => attr(node, 'data-filter')),
    ['skill', 'recipe', 'brand-marks', 'locale', 'wrapper'],
    'type ledger must offer every package type as a filter',
  );
});

test('community catalog: navigation, language toggle and disclaimer are present', () => {
  const dom = communityDom();
  const bases = elements(dom, 'base');
  assert.equal(bases.length, 1);
  assert.equal(attr(bases[0], 'href'), './');
  const baseUri = new URL(attr(bases[0], 'href'), 'https://tt-a1i.github.io/archify/community.html');
  const links = elements(dom, 'a').map(node => new URL(attr(node, 'href'), baseUri).pathname);
  assert.ok(links.includes('/archify/community.html'), 'primary navigation must link to the catalog under the Pages base');
  const languageButton = elements(dom, 'a').find((node) => attr(node, 'id') === 'language');
  assert.ok(languageButton, 'language route link must be present');
  assert.equal(new URL(attr(languageButton, 'href'), baseUri).href, 'https://tt-a1i.github.io/archify/zh/community.html');
  assert.equal(attr(languageButton, 'hreflang'), 'zh-Hans');
  const html = fs.readFileSync(path.join(dist, 'community.html'), 'utf8');
  assert.match(html, /Listing is not endorsement/, 'must carry the no-endorsement disclaimer');
  const submission = elements(dom, 'a').find((node) => (attr(node, 'href') || '').includes('github.com/tt-a1i/archify/tree/main/community'));
  assert.ok(submission, 'must link to the submission guide');
});


test('community catalog: every evidence link preserves its registry label and URL', () => {
  const cards = elements(communityDom(), 'article').filter(node => hasClass(node, 'package-card'));
  assert.ok(registry.some(entry => entry.evidence?.length > 1), 'exercise a multi-evidence entry');
  for (const entry of registry) {
    const card = cards.find(node => elements(node, 'span').some(span => hasClass(span, 'package-name') && span.childNodes.some(child => child.value === entry.name)));
    const evidence = elements(card, 'a').filter(node => hasClass(node, 'evidence-link'));
    assert.deepEqual(evidence.map(node => ({ label: attr(node, 'data-en'), url: attr(node, 'href') })),
      (entry.evidence || []).map(item => ({ label: `${item.label} ↗`, url: item.url })));
  }
});


test('community sponsors: homepage strip anchor resolves and sponsor links disclose sponsorship', () => {
  const dom = communityDom();
  const section = elements(dom, 'section').find((node) => attr(node, 'id') === 'sponsors');
  assert.ok(section, 'community.html must carry the #sponsors anchor that the homepage strip links to');

  const outbound = elements(section, 'a').filter((node) => (attr(node, 'href') || '').startsWith('https://'));
  const ambassador = outbound.filter((node) => (attr(node, 'href') || '').startsWith('https://devin.ai'));
  const paid = outbound.filter((node) => !(attr(node, 'href') || '').startsWith('https://devin.ai'));
  assert.ok(paid.length >= 2, 'the paid sponsor cards must render outbound links');
  for (const link of paid) {
    assert.equal(attr(link, 'target'), '_blank', 'sponsor links must open externally');
    assert.ok((attr(link, 'rel') || '').split(/\s+/).includes('sponsored'), 'sponsor links must disclose rel="sponsored"');
  }
  assert.equal(ambassador.length, 1, 'sponsors section must include the unpaid Devin Ambassador mark');
  assert.equal(attr(ambassador[0], 'href'), 'https://devin.ai', 'Devin Ambassador mark must link to https://devin.ai');
  assert.equal(attr(ambassador[0], 'target'), '_blank', 'Devin Ambassador mark must open externally');
  const ambassadorRel = (attr(ambassador[0], 'rel') || '').split(/\s+/).filter(Boolean);
  assert.ok(ambassadorRel.includes('noopener'), 'Devin Ambassador mark must use rel="noopener"');
  assert.ok(!ambassadorRel.includes('sponsored'), 'Devin Ambassador mark must not imply paid sponsorship');

  const communityPaidHrefs = [...new Set(paid.map((link) => attr(link, 'href')))];
  for (const [file, expectedMoreHref, expectedLang] of [
    ['index.html', 'community.html#sponsors', 'en'],
    ['zh.html', 'zh/community.html#sponsors', 'zh'],
  ]) {
    const homeDom = parse(fs.readFileSync(path.join(dist, file), 'utf8'));
    const strip = elements(homeDom, 'section').find((node) => hasClass(node, 'sponsors-strip'));
    assert.ok(strip, `${file}: homepage must render the compact sponsors strip`);
    assert.equal(
      attr(strip, 'aria-label'),
      expectedLang === 'zh' ? '合作伙伴与赞助' : 'Partners and sponsors',
      `${file}: strip aria-label must match locale`,
    );

    const more = elements(strip, 'a').find((node) => hasClass(node, 'strip-more'));
    assert.ok(more, `${file}: strip must retain the .strip-more link`);
    assert.equal(attr(more, 'href'), expectedMoreHref, `${file}: .strip-more must route to ${expectedMoreHref}`);

    const brandLinks = elements(strip, 'a').filter((node) => hasClass(node, 'strip-item'));
    assert.equal(brandLinks.length, 1 + communityPaidHrefs.length, `${file}: strip must link Devin and every paid sponsor`);

    const [stripAmbassador, ...stripPaid] = brandLinks;
    assert.equal(attr(stripAmbassador, 'href'), 'https://devin.ai', `${file}: Devin strip item must link directly to https://devin.ai`);
    assert.equal(attr(stripAmbassador, 'target'), '_blank', `${file}: Devin strip item must open externally`);
    const stripAmbassadorRel = (attr(stripAmbassador, 'rel') || '').split(/\s+/).filter(Boolean);
    assert.ok(stripAmbassadorRel.includes('noopener'), `${file}: Devin strip item must include rel="noopener"`);
    assert.ok(stripAmbassadorRel.includes('noreferrer'), `${file}: Devin strip item must include rel="noreferrer"`);
    assert.ok(!stripAmbassadorRel.includes('sponsored'), `${file}: Devin strip item must not imply paid sponsorship`);

    assert.deepEqual(
      stripPaid.map((link) => attr(link, 'href')),
      communityPaidHrefs,
      `${file}: paid strip items must link directly to the exact outbound sponsor URLs in community.html#sponsors`,
    );
    for (const link of stripPaid) {
      assert.equal(attr(link, 'target'), '_blank', `${file}: paid strip item must open externally`);
      const rel = (attr(link, 'rel') || '').split(/\s+/).filter(Boolean);
      assert.ok(rel.includes('noopener'), `${file}: paid strip item must include rel="noopener"`);
      assert.ok(rel.includes('noreferrer'), `${file}: paid strip item must include rel="noreferrer"`);
      assert.ok(rel.includes('sponsored'), `${file}: paid strip item must include rel="sponsored"`);
    }
    const yuzuLink = stripPaid.find((link) => (attr(link, 'href') || '').includes('yuzuapi.com'));
    assert.ok(yuzuLink, `${file}: paid strip items must include Yuzuapi`);
    const yuzuLabel = expectedLang === 'zh' ? '柚子API（Yuzuapi）' : 'Yuzuapi';
    assert.equal(
      attr(yuzuLink, 'aria-label'),
      expectedLang === 'zh' ? `${yuzuLabel}（在新标签页打开）` : `${yuzuLabel} (opens in new tab)`,
      `${file}: Yuzuapi aria-label must match locale`,
    );
    const yuzuText = elements(yuzuLink, 'span').map((span) => (span.childNodes || []).map((c) => c.value || '').join('')).join('').trim();
    assert.equal(yuzuText, yuzuLabel, `${file}: Yuzuapi visible label must match locale`);
  }
});
