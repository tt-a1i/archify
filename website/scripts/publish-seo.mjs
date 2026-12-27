import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canonicalOrigin, canonicalUrl, canonicalPath, sitePages } from '../src/data/site-urls.mjs';
import { CASES } from '../src/data/gallery-presentation.mjs';
import { PUBLISHED_CASES } from '../src/data/published-cases.mjs';
import { contributorRoutes, validateContributors } from '../src/data/contributor-card.mjs';
import { taskCases } from '../src/data/task-cases.mjs';
import { sourceCases, githubPermalink } from '../src/data/source-cases.mjs';
import { articleDates } from '../src/data/site-metadata.mjs';
import contributorsData from '../src/data/contributors.json' with { type: 'json' };

export const CANONICAL_ORIGIN = canonicalOrigin;
export const SOCIAL_IMAGE = `${CANONICAL_ORIGIN}/assets/archify-social-preview.png`;
export const SEO_BLOCK_START = '<!-- archify:published-artifact-metadata:start -->';
export const SEO_BLOCK_END = '<!-- archify:published-artifact-metadata:end -->';
export const SEO_NAV_START = '<!-- archify:published-artifact-nav:start -->';
export const SEO_NAV_END = '<!-- archify:published-artifact-nav:end -->';
const DEFAULT_LASTMOD = '2026-12-19';
const CONTRIBUTORS_LASTMOD = contributorsData.timeline?.end ?? DEFAULT_LASTMOD;
const PAGE_LASTMOD = Object.fromEntries(
  Object.entries(articleDates).map(([page, dates]) => [page, dates.dateModified]),
);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function stripMarkdownFormatting(value) {
  return String(value)
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g, '$1');
}

export function cleanDocumentDescriptionMeta(html) {
  const headClose = html.search(/<\/head>/i);
  if (headClose < 0) return html;
  const head = html.slice(0, headClose);
  const cleanedHead = head.replace(
    /(<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["'])([^"']*)(["'][^>]*>)/i,
    (_full, prefix, content, suffix) => `${prefix}${stripMarkdownFormatting(content)}${suffix}`,
  );
  return cleanedHead + html.slice(headClose);
}

// This narrowly scoped removal lets byte-parity checks retain the standalone
// renderer contract while allowing publication-only discovery metadata.
export function stripPublishedArtifactMetadata(html) {
  let out = html;
  if (out.includes(SEO_BLOCK_START)) {
    out = out.replace(/<!-- archify:published-artifact-metadata:start -->\n[\s\S]*?<!-- archify:published-artifact-metadata:end -->\n/g, '');
  }
  if (out.includes(SEO_NAV_START)) {
    out = out.replace(/<!-- archify:published-artifact-nav:start -->\n[\s\S]*?<!-- archify:published-artifact-nav:end -->\n/g, '');
  }
  return out;
}

export function artifactBacklinkNav(entry) {
  const isGallery = entry.artifact.startsWith('gallery/');
  const sectionUrl = isGallery ? `${CANONICAL_ORIGIN}/gallery` : `${CANONICAL_ORIGIN}/cases`;
  const sectionLabel = isGallery ? 'Gallery' : 'Cases';
  return `${SEO_NAV_START}\n<style>.archify-site-backlink{position:fixed;right:12px;bottom:10px;z-index:4;display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;background:rgba(15,18,22,.72);border:1px solid rgba(255,255,255,.14);color:#e6ebf2;font:500 11px/1 system-ui,-apple-system,sans-serif;letter-spacing:.01em;opacity:.7;transition:opacity .18s ease;backdrop-filter:blur(6px)}.archify-site-backlink:hover,.archify-site-backlink:focus-within{opacity:1}.archify-site-backlink a{color:inherit;text-decoration:none}.archify-site-backlink a:hover{text-decoration:underline;text-underline-offset:2px}.archify-site-backlink span[aria-hidden="true"]{opacity:.45}@media(prefers-color-scheme:light){.archify-site-backlink{background:rgba(255,255,255,.82);border-color:rgba(15,23,42,.12);color:#18202c}}html[data-embed="true"] .archify-site-backlink{display:none!important}@media print{.archify-site-backlink{display:none!important}}</style><nav class="archify-site-backlink" aria-label="Archify"><a href="${CANONICAL_ORIGIN}/">Archify</a><span aria-hidden="true">·</span><a href="${sectionUrl}">${sectionLabel}</a></nav>\n${SEO_NAV_END}\n`;
}

export function artifactMetadata(entry, presentation, { target = 'cloudflare' } = {}) {
  return publicationMetadata(entry, { title: presentation.titleEn, description: presentation.descriptionEn, lang: 'en', noindex: target === 'github' });
}

function publicationMetadata(entry, { title, description, lang, twitter = false, documentDescription = false, noindex = false }) {
  const url = `${CANONICAL_ORIGIN}/${entry.artifact.replace(/\.html$/, '')}`;
  const data = {
    '@context': 'https://schema.org', '@type': 'CreativeWork',
    name: title, description,
    url, ...(entry.input === null ? {} : { isBasedOn: `${CANONICAL_ORIGIN}/${entry.input}` }), inLanguage: lang,
    isPartOf: { '@id': `${CANONICAL_ORIGIN}/#website` },
  };
  const robotsMetadata = noindex ? '<meta name="robots" content="noindex, follow">\n' : '';
  const twitterMetadata = twitter ? `<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:title" content="${escape(title)}">\n<meta name="twitter:description" content="${escape(description)}">\n<meta name="twitter:image" content="${escape(SOCIAL_IMAGE)}">\n` : `<meta name="twitter:image" content="${escape(SOCIAL_IMAGE)}">\n`;
  // Some artifacts, such as Explainers, already ship a document <meta name="description">.
  // The publication block must not create a second one.
  const descriptionMetadata = documentDescription ? '' : `<meta name="description" content="${escape(description)}">\n`;
  return `${SEO_BLOCK_START}\n${robotsMetadata}<link rel="canonical" href="${escape(url)}">\n${descriptionMetadata}<meta property="og:type" content="article">\n<meta property="og:title" content="${escape(title)}">\n<meta property="og:description" content="${escape(description)}">\n<meta property="og:url" content="${escape(url)}">\n<meta property="og:image" content="${escape(SOCIAL_IMAGE)}">\n${twitterMetadata}<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>\n${SEO_BLOCK_END}\n`;
}

export function caseMetadata(entry, { target = 'cloudflare' } = {}) {
  return publicationMetadata(entry, { ...entry, twitter: true, documentDescription: entry.documentDescription === true, noindex: target === 'github' });
}

// Only gallery entries with passing artifact checks and unchanged proof hashes
// are advertised. The manifest remains a receipt for the original export bytes.
export function selectedArtifacts(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'gallery/manifest.json'), 'utf8'));
  return CASES.map(presentation => {
    const entry = manifest.entries.find(item => item.id === presentation.id);
    assert.ok(entry, `Missing gallery proof: ${presentation.id}`);
    assert.equal(entry.artifact, `gallery/artifacts/${presentation.output}`);
    assert.equal(entry.input, `gallery/sources/${presentation.input}`);
    assert.ok(entry.checks.length > 0 && entry.checks.every(check => check.ok === true), `Unproven artifact: ${entry.id}`);
    const raw = fs.readFileSync(path.join(root, entry.artifact));
    const artifactHash = raw.includes(SEO_BLOCK_START)
      ? sha256(stripPublishedArtifactMetadata(raw.toString('utf8')))
      : sha256(raw);
    assert.equal(artifactHash, entry.artifactSha256, `Artifact proof hash mismatch: ${entry.id}`);
    assert.equal(sha256(fs.readFileSync(path.join(root, entry.input))), entry.sourceSha256, `Source proof hash mismatch: ${entry.id}`);
    return { entry, presentation };
  });
}

export function validateTaskCases(records, selected, {
  root = fileURLToPath(new URL('../.public/', import.meta.url)),
  manifest = JSON.parse(fs.readFileSync(new URL('../.public/gallery/manifest.json', import.meta.url), 'utf8')),
} = {}) {
  const slugs = new Set();
  const pages = new Set();
  for (const item of records) {
    assert.ok(item.slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug), 'Task case requires a valid slug');
    assert.ok(!slugs.has(item.slug), `Duplicate task case slug: ${item.slug}`);
    slugs.add(item.slug);
    assert.notEqual(item.slug, 'mco-runtime', 'Task cases must not overlap the standalone MCO case');
    assert.notEqual(item.slug, 'git-architecture-review', 'Task cases must not overlap the standalone Git review case');
    assert.equal(item.page, `cases/${item.slug}`, `Task case page must match slug: ${item.slug}`);
    assert.ok(!pages.has(item.page), `Duplicate task case page: ${item.page}`);
    pages.add(item.page);
    assert.ok(item.galleryId, `Task case requires galleryId: ${item.slug}`);
    assert.ok(item.diagramType, `Task case requires diagramType: ${item.slug}`);
    for (const lang of ['en', 'zh']) {
      const copy = item[lang];
      assert.ok(copy && typeof copy === 'object', `Task case requires ${lang} metadata: ${item.slug}`);
      for (const field of ['title', 'description', 'question', 'starterPrompt']) {
        assert.ok(typeof copy[field] === 'string' && copy[field].trim(), `Task case requires ${lang} ${field}: ${item.slug}`);
      }
      assert.ok([...copy.title].length <= 68, `Task case ${lang} title exceeds 68 characters: ${item.slug}`);
      assert.ok(copy.title.includes('Archify'), `Task case ${lang} title must include Archify: ${item.slug}`);
      const length = [...copy.description].length;
      const [minimum, maximum] = lang === 'en' ? [135, 160] : [90, 160];
      assert.ok(length >= minimum && length <= maximum, `Task case ${lang} description must be ${minimum}–${maximum} characters: ${item.slug} (${length})`);
      assert.ok(Array.isArray(copy.shortAnswer) && copy.shortAnswer.length >= 2 && copy.shortAnswer.length <= 3 && copy.shortAnswer.every(value => typeof value === 'string' && value.trim()), `Task case requires a 2–3 sentence ${lang} conclusion: ${item.slug}`);
      assert.ok(Array.isArray(copy.path) && copy.path.length > 0 && copy.path.every(step => step && typeof step.heading === 'string' && step.heading.trim() && Array.isArray(step.paragraphs) && step.paragraphs.length > 0 && step.paragraphs.every(value => typeof value === 'string' && value.trim())), `Task case requires ${lang} path explanation: ${item.slug}`);
      assert.ok(Array.isArray(copy.limits) && copy.limits.length > 0 && copy.limits.every(value => typeof value === 'string' && value.trim()), `Task case requires ${lang} evidence boundaries: ${item.slug}`);
    }
    const proof = manifest.entries.find(entry => entry.id === item.galleryId);
    assert.ok(proof, `Task case galleryId is not in the Gallery manifest: ${item.slug}`);
    const verified = selected.find(candidate => candidate.entry?.id === item.galleryId);
    assert.ok(verified, `Task case galleryId is not a selected artifact: ${item.slug}`);
    assert.equal(verified.entry.artifact, proof.artifact, `Task case artifact receipt mismatch: ${item.slug}`);
    assert.equal(verified.entry.input, proof.input, `Task case source receipt mismatch: ${item.slug}`);
    assert.equal(verified.entry.artifactSha256, proof.artifactSha256, `Task case artifact hash mismatch: ${item.slug}`);
    assert.equal(verified.entry.sourceSha256, proof.sourceSha256, `Task case source hash mismatch: ${item.slug}`);
    assert.ok(proof.checks.length > 0 && proof.checks.every(check => check.ok === true), `Task case artifact checks did not pass: ${item.slug}`);
    assert.equal(proof.composition.status, 'pass', `Task case artifact composition did not pass: ${item.slug}`);
    assert.equal(sha256(stripPublishedArtifactMetadata(fs.readFileSync(path.join(root, proof.artifact), 'utf8'))), proof.artifactSha256, `Task case artifact proof hash mismatch: ${item.slug}`);
    assert.equal(sha256(fs.readFileSync(path.join(root, proof.input))), proof.sourceSha256, `Task case source proof hash mismatch: ${item.slug}`);
  }
}

export function validateSourceCases(records, { root = fileURLToPath(new URL('../.public/', import.meta.url)) } = {}) {
  const slugs = new Set(['mco-runtime', 'git-architecture-review', ...taskCases.map(item => item.slug)]);
  const pages = new Set(['cases/mco-runtime', 'cases/git-architecture-review', ...taskCases.map(item => item.page)]);
  const permalinkPattern = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/blob\/[0-9a-f]{40}\/[^#\s]+#L\d+(?:-L\d+)?$/;
  for (const item of records) {
    assert.ok(item.slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug), 'Source case requires a valid slug');
    assert.ok(!slugs.has(item.slug), `Duplicate or overlapping source case slug: ${item.slug}`);
    slugs.add(item.slug);
    assert.equal(item.page, `cases/${item.slug}`, `Source case page must match slug: ${item.slug}`);
    assert.ok(!pages.has(item.page), `Duplicate source case page: ${item.page}`);
    pages.add(item.page);
    assert.equal(item.artifact, `cases/${item.slug}.architecture.html`, `Source case artifact must match slug: ${item.slug}`);
    assert.equal(item.input, `cases/${item.slug}.architecture.json`, `Source case input must match slug: ${item.slug}`);
    assert.ok(item.repository && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(item.repository.url), `Source case requires a GitHub repository: ${item.slug}`);
    assert.match(item.repository.revision, /^[0-9a-f]{40}$/, `Source case requires a fixed 40-character commit SHA: ${item.slug}`);
    for (const file of [item.artifact, item.input]) {
      const fullPath = path.join(root, file);
      assert.ok(fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0, `Source case artifact is missing or empty: ${file}`);
    }
    const source = JSON.parse(fs.readFileSync(path.join(root, item.input), 'utf8'));
    assert.equal(source.meta?.repository?.revision, item.repository.revision, `Source case JSON revision mismatch: ${item.slug}`);
    for (const lang of ['en', 'zh']) {
      const copy = item[lang];
      assert.ok(copy && typeof copy === 'object', `Source case requires ${lang} metadata: ${item.slug}`);
      for (const field of ['title', 'description', 'question', 'starterPrompt']) {
        assert.ok(typeof copy[field] === 'string' && copy[field].trim(), `Source case requires ${lang} ${field}: ${item.slug}`);
      }
      assert.ok([...copy.title].length <= 68, `Source case ${lang} title exceeds 68 characters: ${item.slug}`);
      assert.ok(copy.title.includes('Archify'), `Source case ${lang} title must include Archify: ${item.slug}`);
      assert.ok(!copy.title.startsWith('Archify'), `Source case ${lang} title must lead with its subject: ${item.slug}`);
      const length = [...copy.description].length;
      const [minimum, maximum] = lang === 'en' ? [135, 160] : [90, 160];
      assert.ok(length >= minimum && length <= maximum, `Source case ${lang} description must be ${minimum}–${maximum} characters: ${item.slug} (${length})`);
      assert.ok(Array.isArray(copy.shortAnswer) && copy.shortAnswer.length >= 2 && copy.shortAnswer.length <= 3 && copy.shortAnswer.every(value => typeof value === 'string' && value.trim()), `Source case requires a 2–3 paragraph ${lang} conclusion: ${item.slug}`);
      assert.ok(Array.isArray(copy.path) && copy.path.length > 0 && copy.path.every(step => step && typeof step.heading === 'string' && step.heading.trim() && Array.isArray(step.paragraphs) && step.paragraphs.length > 0 && step.paragraphs.every(value => typeof value === 'string' && value.trim())), `Source case requires ${lang} path explanation: ${item.slug}`);
      assert.ok(Array.isArray(copy.evidence) && copy.evidence.length > 0, `Source case requires ${lang} evidence rows: ${item.slug}`);
      for (const row of copy.evidence) {
        for (const field of ['from', 'to', 'kind', 'summary']) assert.ok(typeof row[field] === 'string' && row[field].trim(), `Source case requires ${lang} evidence ${field}: ${item.slug}`);
        assert.ok(Array.isArray(row.sources) && row.sources.length > 0, `Source case requires ${lang} evidence permalinks: ${item.slug}`);
        for (const evidence of row.sources) {
          assert.ok(typeof evidence.path === 'string' && evidence.path && !evidence.path.startsWith('/') && !evidence.path.split('/').includes('..'), `Source case has an invalid evidence path: ${item.slug}`);
          assert.ok(Number.isInteger(evidence.line) && evidence.line > 0, `Source case evidence requires a positive line: ${item.slug}`);
          if (evidence.endLine !== undefined) assert.ok(Number.isInteger(evidence.endLine) && evidence.endLine >= evidence.line, `Source case evidence has an invalid line range: ${item.slug}`);
          assert.match(githubPermalink(item.repository, evidence), permalinkPattern, `Source case has an illegal GitHub Permalink: ${item.slug}`);
        }
      }
      assert.ok(Array.isArray(copy.boundaries) && copy.boundaries.length > 0 && copy.boundaries.every(boundary => boundary && typeof boundary.heading === 'string' && boundary.heading.trim() && Array.isArray(boundary.paragraphs) && boundary.paragraphs.length > 0 && boundary.paragraphs.every(value => typeof value === 'string' && value.trim()) && Array.isArray(boundary.sources) && boundary.sources.length > 0), `Source case requires complete ${lang} boundaries: ${item.slug}`);
      for (const boundary of copy.boundaries) for (const evidence of boundary.sources) {
        assert.ok(typeof evidence.path === 'string' && evidence.path && !evidence.path.startsWith('/') && !evidence.path.split('/').includes('..'), `Source case has an invalid boundary path: ${item.slug}`);
        assert.ok(Number.isInteger(evidence.line) && evidence.line > 0, `Source case boundary requires a positive line: ${item.slug}`);
        if (evidence.endLine !== undefined) assert.ok(Number.isInteger(evidence.endLine) && evidence.endLine >= evidence.line, `Source case boundary has an invalid line range: ${item.slug}`);
        assert.match(githubPermalink(item.repository, evidence), permalinkPattern, `Source case boundary has an illegal GitHub Permalink: ${item.slug}`);
      }
      assert.ok(Array.isArray(copy.limits) && copy.limits.length > 0 && copy.limits.every(value => typeof value === 'string' && value.trim()), `Source case requires ${lang} evidence boundaries: ${item.slug}`);
    }
  }
}

export function contributorPaths() {
  return contributorRoutes(validateContributors(JSON.parse(fs.readFileSync(new URL('../src/data/contributors.json', import.meta.url), 'utf8'))));
}

// Keep the bilingual contributor directory in discovery feeds while excluding
// individual /c/* card pages from sitemap.xml and IndexNow to avoid thin-page dilution.
export function sitemapContributorPaths() {
  return contributorPaths().filter(route => !/^\/(?:zh\/)?c\//.test(route));
}

export function publishSeo(root, target) {
  const contributors = contributorPaths();
  const paths = [...sitePages.flatMap(page => ['en', 'zh'].map(lang => canonicalPath(page, lang).slice(1))), ...contributors.map(route => route.slice(1))];
  for (const route of paths) {
    const file = route === '' || route.endsWith('/') ? `${route}index.html` : `${route}.html`;
    assert.ok(fs.existsSync(path.join(root, file)), `Missing indexable page: ${file}`);
  }
  for (const entry of PUBLISHED_CASES) {
    const files = entry.input === null ? [entry.artifact] : [entry.artifact, entry.input];
    for (const file of files) {
      assert.ok(fs.existsSync(path.join(root, file)), `Missing published case: ${file}`);
    }
  }
  const selected = selectedArtifacts(root);
  validateTaskCases(taskCases, selected, { root });
  // Check the explicit case inventory before writing any publication metadata.
  // These are existing authored examples, not new generation or proof receipts.
  const strippedCases = new Map();
  for (const entry of PUBLISHED_CASES) {
    const original = stripPublishedArtifactMetadata(fs.readFileSync(path.join(root, entry.artifact), 'utf8'));
    const headClose = original.search(/<\/head>/i);
    assert.ok(headClose >= 0, `Artifact missing head: ${entry.artifact}`);
    const hasDescription = /<meta\b[^>]*name=["']description["']/i.test(original.slice(0, headClose));
    assert.equal(hasDescription, entry.documentDescription === true, `${entry.artifact}: documentDescription must match the artifact <head>`);
    strippedCases.set(entry.artifact, original);
  }
  validateSourceCases(sourceCases, { root });
  const targetName = target?.name ?? 'cloudflare';
  const publications = [
    ...selected.map(({ entry, presentation }) => ({ entry, metadata: artifactMetadata(entry, presentation, { target: targetName }) })),
    ...PUBLISHED_CASES.map(entry => ({ entry, metadata: caseMetadata(entry, { target: targetName }) })),
  ];
  for (const { entry, metadata } of publications) {
    const file = path.join(root, entry.artifact);
    let original = strippedCases.get(entry.artifact) ?? stripPublishedArtifactMetadata(fs.readFileSync(file, 'utf8'));
    if (entry.documentDescription === true) original = cleanDocumentDescriptionMeta(original);
    assert.match(original, /<\/head>/i, `Artifact missing head: ${entry.artifact}`);
    // Callback insertion keeps authored $ replacement tokens literal (#826),
    // and retains the original closing tag bytes, including its letter case.
    let updated = original.replace(/<\/head>/i, closingTag => `${metadata}${closingTag}`);
    if (/<\/body>/i.test(updated)) {
      const nav = artifactBacklinkNav(entry);
      updated = updated.replace(/<\/body>/i, closingTag => `${nav}${closingTag}`);
    }
    fs.writeFileSync(file, updated);
  }
  const indexableContributors = sitemapContributorPaths();
  const urlEntries = [
    ...sitePages.flatMap(page => ['en', 'zh'].map(lang => ({ url: canonicalUrl(page, lang), lastmod: PAGE_LASTMOD[page] ?? DEFAULT_LASTMOD }))),
    ...selected.map(({ entry }) => ({ url: `${CANONICAL_ORIGIN}/${entry.artifact.replace(/\.html$/, '')}`, lastmod: DEFAULT_LASTMOD })),
    ...PUBLISHED_CASES.map(entry => ({ url: `${CANONICAL_ORIGIN}/${entry.artifact.replace(/\.html$/, '')}`, lastmod: DEFAULT_LASTMOD })),
    ...indexableContributors.map(route => ({ url: `${CANONICAL_ORIGIN}${route}`, lastmod: CONTRIBUTORS_LASTMOD })),
  ];
  const urls = urlEntries.map(item => item.url);
  fs.writeFileSync(path.join(root, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries.map(({ url, lastmod }) => `  <url><loc>${escape(url)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
  // Disallow synthetic RFC 6901 JSON Pointer prefixes (including bare /answer
  // and /meta root pointers) embedded in Explainer <script id="archify-explainer-prepared">
  // payloads while keeping /gallery/sources/ and /cases/ crawlable so X-Robots-Tag: noindex is read.
  // Also disallow Cloudflare's /cdn-cgi/ utility endpoints.
  fs.writeFileSync(
    path.join(root, 'robots.txt'),
    `User-agent: *\nAllow: /\nDisallow: /panels/\nDisallow: /answer/\nDisallow: /answer$\nDisallow: /meta/\nDisallow: /meta$\nDisallow: /sources/\nDisallow: /cdn-cgi/\n\nSitemap: ${CANONICAL_ORIGIN}/sitemap.xml\n`,
  );
  // Static Pages supports these response headers; GitHub Pages does not.
  if (target.name === 'cloudflare') {
    fs.writeFileSync(
      path.join(root, '_headers'),
      [
        '/*.json',
        '  X-Robots-Tag: noindex',
        '/*.archify.md',
        '  X-Robots-Tag: noindex',
        '',
        '/*',
        '  X-Frame-Options: SAMEORIGIN',
        '  X-Content-Type-Options: nosniff',
        '  Referrer-Policy: strict-origin-when-cross-origin',
        '  Strict-Transport-Security: max-age=31536000; includeSubDomains',
        '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        '  Cache-Control: public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
        '',
        '/_astro/*',
        '  ! Cache-Control',
        '  Cache-Control: public, max-age=31536000, immutable',
        '',
        '/fonts/*',
        '  ! Cache-Control',
        '  Cache-Control: public, max-age=604800, stale-while-revalidate=86400',
        '',
        '/assets/*',
        '  ! Cache-Control',
        '  Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
        '',
        '/skill-updates/*',
        '  ! Cache-Control',
        '  Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=600',
        '',
      ].join('\n'),
    );
  }
  return urls;
}
