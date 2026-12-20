import { escapeAttr, escapeHtml, renderImage, sha256 } from '../shared/markdown.mjs';
import { renderPackMetadata } from './metadata.mjs';

export { escapeHtml, renderImage, sha256, themedPicture } from '../shared/markdown.mjs';

export const PACK_START = '<!-- archify-pr-pack:start -->';
export const PR_URL_PLACEHOLDER = '{{archify:pr-url}}';
export const PACK_END = '<!-- archify-pr-pack:end -->';
export const RISK_VERDICTS = ['SAFE', 'LOW RISK', 'MERGEABLE', 'NO IMPACT', 'VERIFIED PR'];
const CHANGE_GLYPH = { added: '+ added', modified: '~ modified', removed: '− removed', unchanged: '· unchanged' };

export function assetPlaceholder(assetId) {
  return `{{archify:asset:${assetId}}}`;
}

// Risk verdicts are never produced by Archify; refuse to repeat authored ones.
export function findRiskVerdict(text) {
  const haystack = String(text ?? '');
  for (const verdict of RISK_VERDICTS) {
    const pattern = new RegExp(`(?<![A-Za-z])${verdict.replace(' ', '[\\s_-]+')}(?![A-Za-z])`, 'i');
    if (pattern.test(haystack)) return verdict;
  }
  return null;
}

export function assertNoRiskVerdict(text, subject) {
  const verdict = findRiskVerdict(text);
  if (verdict) {
    const error = new Error(`${subject} contains the risk verdict "${verdict}"; Archify reports evidence, not verdicts.`);
    error.code = 'pr-pack/risk-verdict';
    error.verdict = verdict;
    throw error;
  }
}

const RESERVED_MARKER_RE = /\{\{archify:(?:asset|pr-url)|<!--\s*\/?archify-view-slot:|<!--\s*archify-pr-pack:/i;
const PAYLOAD_SCRIPT_RE = /<script\b[^>]*\bid\s*=\s*(?:"archify-payloads-data"|'archify-payloads-data'|archify-payloads-data(?=[\s/>]))/i;
const VIEW_SLOT_TOKEN_RE = /<!--\s*(\/?)archify-view-slot:([A-Za-z0-9_.-]+)\s*-->/g;
const VIEW_SLOT_MARKER_RE = /^<!-- \/?archify-view-slot:[A-Za-z0-9_.-]+ -->\n?/gm;

export function htmlHasPayloads(html) {
  return PAYLOAD_SCRIPT_RE.test(String(html ?? ''));
}

export function isArchifyViewerHtml(html) {
  const text = String(html ?? '');
  return /<svg\b/i.test(text)
    && /\bid="btn-theme"/i.test(text)
    && /\bid="btn-export"/i.test(text)
    && /\bid="diagram-guide"/i.test(text);
}

export function assertNoReservedPlaceholder(text, subject) {
  if (RESERVED_MARKER_RE.test(String(text ?? ''))) {
    const error = new Error(`${subject} contains a reserved Archify placeholder or anchor marker.`);
    error.code = 'pr-pack/reserved-placeholder';
    throw error;
  }
}

export function assertNoReservedMarkersInValue(value, subject = 'manifest') {
  if (typeof value === 'string') {
    assertNoReservedPlaceholder(value, subject);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoReservedMarkersInValue(value[i], `${subject}/${i}`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      assertNoReservedMarkersInValue(entry, `${subject}/${key}`);
    }
  }
}

// Parses and validates unique, non-nested, properly paired view slot markers.
// Shared single source of truth for both Markdown rewriting and SVG suppression.
export function parseViewSlots(markdown, views = []) {
  const source = String(markdown ?? '');
  const declared = new Set((Array.isArray(views) ? views : []).filter((v) => v && !v.storyOnly && typeof v.id === 'string').map((v) => v.id));
  const slots = new Map();
  let open = null;
  for (const match of source.matchAll(VIEW_SLOT_TOKEN_RE)) {
    const isClose = match[1] === '/';
    const id = match[2];
    const start = match.index;
    const end = start + match[0].length;
    if (!declared.has(id)) {
      const error = new Error(`Unexpected view slot marker for undeclared view "${id}".`);
      error.code = 'pr-attach/invalid-view-slot';
      throw error;
    }
    if (!isClose) {
      if (open) {
        const error = new Error(`Nested view slot marker "${id}" inside "${open.id}".`);
        error.code = 'pr-attach/invalid-view-slot';
        throw error;
      }
      if (slots.has(id)) {
        const error = new Error(`Duplicate view slot marker for view "${id}".`);
        error.code = 'pr-attach/invalid-view-slot';
        throw error;
      }
      open = { id, start, innerStart: end };
      continue;
    }
    if (!open || open.id !== id) {
      const error = new Error(`Unmatched closing view slot marker for view "${id}".`);
      error.code = 'pr-attach/invalid-view-slot';
      throw error;
    }
    slots.set(id, {
      id,
      start: open.start,
      end,
      innerStart: open.innerStart,
      innerEnd: start,
      inner: source.slice(open.innerStart, start).replace(/^\n|\n$/g, ''),
    });
    open = null;
  }
  if (open) {
    const error = new Error(`Unclosed view slot marker for view "${open.id}".`);
    error.code = 'pr-attach/invalid-view-slot';
    throw error;
  }
  return slots;
}

function escapeMarkdownLabel(value) {
  return escapeHtml(value).replace(/[\[\]()]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function viewSlotStart(viewId) {
  return `<!-- archify-view-slot:${viewId} -->`;
}

function viewSlotEnd(viewId) {
  return `<!-- /archify-view-slot:${viewId} -->`;
}

export function stripViewSlotMarkers(markdown) {
  return String(markdown ?? '').replace(VIEW_SLOT_MARKER_RE, '');
}

// Single source of truth for logical primary view selection (before filtering HTML availability).
export function resolveLogicalPrimaryView(views = []) {
  const visible = (Array.isArray(views) ? views : []).filter((view) => view && !view.storyOnly && typeof view.id === 'string');
  return visible.find((view) => !view.collapsed) || visible[0] || null;
}

export function renderArtifactLink({ name, title, htmlUrl }) {
  const label = title || name;
  assertNoRiskVerdict(label, 'pr-artifact/title');
  assertNoRiskVerdict(name, 'pr-artifact/name');
  assertNoReservedPlaceholder(label, 'pr-artifact/title');
  const line = `Interactive view: <a href="${escapeAttr(htmlUrl)}">Open ${escapeMarkdownLabel(label)}</a> (<code>${escapeMarkdownLabel(name)}</code> · GitHub PR Artifact; if unavailable, PR Artifacts Preview may not be enabled).`;
  assertNoRiskVerdict(`Interactive view: Open ${label} (${name})`, 'pr-artifact/link');
  return line;
}

// Rewrites only validated <!-- archify-view-slot:<id> --> regions from a single
// `parseViewSlots` pass. Views in `preserveStaticViewIds` (or non-collapsed views)
// keep their 0-click <picture> entry and gain an interactive link below it.
export function applyPrArtifactLinks(markdown, { views = [], artifactsByView = new Map(), preserveStaticViewIds = new Set(), slots } = {}) {
  if (!artifactsByView || artifactsByView.size === 0) return markdown;
  const source = String(markdown);
  const parsedSlots = slots || parseViewSlots(source, views);
  const viewById = new Map((Array.isArray(views) ? views : []).filter((v) => v?.id).map((v) => [v.id, v]));
  const replacements = [];
  for (const [viewId, slot] of parsedSlots.entries()) {
    const view = viewById.get(viewId);
    if (!view || view.storyOnly) continue;
    const artifact = artifactsByView.get(viewId);
    if (!artifact?.htmlUrl) continue;
    const linkLine = renderArtifactLink({ name: artifact.name, title: view.title, htmlUrl: artifact.htmlUrl });
    const dropStatic = Boolean(view.collapsed) && !preserveStaticViewIds.has(viewId);
    const text = dropStatic ? linkLine : `${slot.inner}\n\n${linkLine}`;
    replacements.push({ start: slot.start, end: slot.end, text });
  }
  replacements.sort((a, b) => b.start - a.start);
  let result = source;
  for (const rep of replacements) {
    result = result.slice(0, rep.start) + rep.text + result.slice(rep.end);
  }
  return result;
}

function renderStats(stats) {
  const entries = Object.entries(stats || {});
  if (!entries.length) return '';
  return entries.map(([key, value]) => `<code>${escapeHtml(key)}: ${value}</code>`).join(' · ');
}

function renderRevisions(pack) {
  const { baseSha, headSha, baseRef, headRef } = pack;
  const refs = baseRef && headRef ? `<code>${escapeHtml(baseRef)}...${escapeHtml(headRef)}</code>` : '';
  const shas = baseSha && headSha ? `<code>${baseSha.slice(0, 7)}</code> → <code>${headSha.slice(0, 7)}</code>` : '';
  if (!refs && !shas) return '';
  return `Diff: ${[refs, shas].filter(Boolean).join(' · ')} (three-dot, merge-base)`;
}

function sourceAnchorLocation(row) {
  const side = row.change === 'removed' || (row.line === undefined && row.baseLine !== undefined) ? 'L' : 'R';
  const line = side === 'L' ? (row.baseLine ?? row.line) : row.line;
  const lookupPath = side === 'L' ? (row.basePath || row.path) : row.path;
  return { side, line, lookupPath };
}

// GitHub hashes the current diff path, including for the left side of renames.
export function sourceAnchorHref(row, diffPaths) {
  const { side, line, lookupPath } = sourceAnchorLocation(row);
  const diffPath = diffPaths?.get(`${side}:${lookupPath}`) || row.path;
  const lineAnchor = line === undefined ? '' : `${side}${line}`;
  return `${PR_URL_PLACEHOLDER}/files#diff-${sha256(diffPath)}${lineAnchor}`;
}

function sourceAnchor(row, platform, label, diffPaths) {
  const { line, lookupPath } = sourceAnchorLocation(row);
  const location = `${lookupPath}${line === undefined ? '' : `:${line}`}`;
  const text = label ? `${label} (${location})` : location;
  const code = `<code>${escapeHtml(text)}</code>`;
  return platform === 'github' ? `<a href="${escapeAttr(sourceAnchorHref(row, diffPaths))}">${code} ↗</a>` : code;
}

function changeRow(row, platform, diffPaths) {
  const cells = [
    `<td style="white-space: nowrap"><code>${escapeHtml(row.subject)}</code>${row.path ? `<br>${sourceAnchor(row, platform, undefined, diffPaths)}` : ''}</td>`,
    `<td style="white-space: nowrap">${escapeHtml(row.kind || '')}</td>`,
    `<td style="white-space: nowrap">${CHANGE_GLYPH[row.change]}</td>`,
    `<td>${escapeHtml(row.detail || '')}</td>`,
    `<td style="white-space: nowrap">${row.view ? `<code>${escapeHtml(row.view)}</code>` : ''}</td>`,
  ];
  return `<tr>${cells.join('')}</tr>`;
}

function changeTable(rows, platform, diffPaths) {
  return [
    '<table>',
    '<thead><tr><th>Subject</th><th>Kind</th><th>Change</th><th>Detail</th><th>View</th></tr></thead>',
    `<tbody>${rows.map((row) => changeRow(row, platform, diffPaths)).join('')}</tbody>`,
    '</table>',
  ].join('\n');
}

export function renderChangeTable(changes, limit, platform = 'github', diffPaths) {
  if (!changes?.length) return '';
  const visible = changes.slice(0, limit);
  const folded = changes.slice(limit);
  const parts = [`### Changes (${changes.length})`, '', changeTable(visible, platform, diffPaths)];
  if (folded.length) {
    parts.push('', `<details><summary>More changes <kbd>+${folded.length}</kbd></summary>`, '', changeTable(folded, platform, diffPaths), '', '</details>');
  }
  return parts.join('\n');
}

function viewAssets(view, assets) {
  const light = assets[`${view.id}-light`];
  const dark = assets[`${view.id}-dark`];
  return { light, dark };
}

function storyAssetsFor(story, assets, manifestTheme = 'both') {
  const storyId = story.id || 'walkthrough';
  const single = assets[storyId];
  const light = assets[`${storyId}-light`] || (manifestTheme === 'light' ? single : undefined);
  const dark = assets[`${storyId}-dark`] || (manifestTheme === 'dark' ? single : undefined);
  return { light: light || single, dark };
}

// A single view can opt the shared Story and Markdown out of generator links.
export function packHasFeedbackLinks(pack) {
  return pack.views.every(view => view.diagram?.meta?.feedback_links !== false);
}

// Renders the anchored pack block. `assets` maps "<view>-<theme>" to a URL or
// placeholder; the same composer runs before and after upload.
export function renderPackMarkdown(pack, assets) {
  const { manifest, platform } = pack;
  const story = pack.story ?? manifest.story ?? null;
  const checked = [
    ['title', manifest.title],
    ['summary', manifest.summary],
    ...(story ? [
      ['story/title', story.title],
      ['story/caption', story.caption],
      ...(story.steps || []).flatMap((step, index) => [[`story/steps/${index}/title`, step.title], [`story/steps/${index}/body`, step.body]]),
      ...(story.detail ? [['story/detail/title', story.detail.title], ['story/detail/note', story.detail.note]] : []),
    ] : []),
    ...pack.views.flatMap((view) => [[`views/${view.id}/title`, view.title], [`views/${view.id}/caption`, view.caption]]),
    ...(manifest.changes || []).flatMap((row, index) => [[`changes/${index}/subject`, row.subject], [`changes/${index}/detail`, row.detail]]),
  ];
  for (const [field, text] of checked) assertNoRiskVerdict(text, `manifest ${field}`);
  assertNoReservedMarkersInValue(manifest, 'manifest');
  assertNoReservedMarkersInValue(pack.views, 'views');
  if (story) assertNoReservedMarkersInValue(story, 'story');
  const lines = [PACK_START, renderPackMetadata({ baseSha: pack.baseSha, headSha: pack.headSha }), `## ${manifest.title}`, ''];
  if (manifest.summary) lines.push(manifest.summary, '');
  const stats = renderStats(manifest.stats);
  if (stats) lines.push(stats, '');
  const revisions = renderRevisions(pack);
  if (revisions) lines.push(revisions, '');
  if (story) {
    const { light, dark } = storyAssetsFor(story, assets, pack.storyTheme || manifest.theme || 'both');
    const storyAlt = `${story.title || manifest.title} (animated walkthrough)`;
    if (story.caption) lines.push(story.caption, '');
    lines.push(renderImage({ platform, light, dark, alt: storyAlt }), '');
    const navigation = (story.steps || []).flatMap((step, index) => step.path ? [sourceAnchor(step, platform, `${index + 1}. ${step.title}`, pack.sourceAnchorPaths)] : []);
    if (navigation.length) lines.push(navigation.join(' · '), '');
  }
  for (const view of pack.views) {
    if (view.storyOnly) continue;
    const { light, dark } = viewAssets(view, assets);
    const image = renderImage({ platform, light, dark, alt: `${view.title} (${view.type} diagram)` });
    const slottedImage = [viewSlotStart(view.id), image, viewSlotEnd(view.id)].join('\n');
    if (view.collapsed) {
      lines.push(`<details><summary><b>${escapeHtml(view.title)}</b></summary>`, '');
      if (view.caption) lines.push(view.caption, '');
      lines.push(slottedImage, '', '</details>', '');
    } else {
      lines.push(`### ${view.title}`, '');
      if (view.caption) lines.push(view.caption, '');
      lines.push(slottedImage, '');
    }
  }
  const table = renderChangeTable(manifest.changes, pack.changeTableLimit, platform, pack.sourceAnchorPaths);
  if (table) lines.push(table, '');
  const generator = packHasFeedbackLinks(pack)
    ? ' by <a href="https://archify.si">Archify</a> (<a href="https://github.com/tt-a1i/archify">GitHub</a>)' : '';
  lines.push(`<sub>Diagrams generated${generator} from change-marked JSON; removed items stay in place as ghosts. Counts are objective evidence, not a review verdict.</sub>`, PACK_END);
  return lines.join('\n');
}

export function packPlaceholderAssets(pack) {
  const assets = {};
  const story = pack.story ?? pack.manifest?.story ?? null;
  const platform = pack.platform || 'github';
  if (story) {
    const storyId = story.id || 'walkthrough';
    const rawTheme = pack.storyTheme || pack.manifest?.theme || 'both';
    const effective = platform === 'github' ? rawTheme : (rawTheme === 'both' ? 'light' : rawTheme);
    const themes = effective === 'both' ? ['light', 'dark'] : [effective];
    for (const theme of themes) assets[`${storyId}-${theme}`] = assetPlaceholder(`${storyId}-${theme}`);
  }
  for (const view of pack.views) {
    if (view.storyOnly) continue;
    const themes = view.theme === 'both' ? ['light', 'dark'] : [view.theme];
    for (const theme of themes) assets[`${view.id}-${theme}`] = assetPlaceholder(`${view.id}-${theme}`);
  }
  return assets;
}

export function fillAssets(markdown, urls) {
  const missing = new Set();
  const filled = markdown.replace(/\{\{archify:asset:([A-Za-z0-9_.-]+)\}\}/g, (match, assetId) => {
    if (urls[assetId]) return urls[assetId];
    missing.add(assetId);
    return match;
  });
  return { markdown: filled, missing: [...missing] };
}

export function locatePackBlock(body) {
  const text = String(body ?? '');
  const start = text.indexOf(PACK_START);
  if (start === -1) return null;
  const end = text.indexOf(PACK_END, start + PACK_START.length);
  if (end === -1) return null;
  return { start, end: end + PACK_END.length };
}

// Replaces only the anchored region so hand-written context, checklists and
// review replies around it survive every re-run.
export function replacePackBlock(body, block) {
  const text = String(body ?? '');
  const region = locatePackBlock(text);
  if (region) return `${text.slice(0, region.start)}${block}${text.slice(region.end)}`;
  const trimmed = text.replace(/\s+$/, '');
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}
