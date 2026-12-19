import {
  escapeHtml as esc,
  localizeTemplate,
  resolveLocale,
  translateMessage,
  viewerCatalog,
} from './i18n.mjs';

import { chevronMarkerShape, portMarkerDefinitions } from './connector-style.mjs';

export { esc };

// `extra` appends type-owned definitions (the entity renderer's cardinality
// markers) inside the same <defs>. Callers that pass nothing keep the exact
// bytes the five longer-standing renderers already emit.
// `connector: true` draws the open chevron arrowheads and departure port
// markers used by the architecture, dataflow, workflow, lifecycle and sequence families.
// `fixedMarkerSize: [width, height]` pins base arrowheads in user-space units
// so thicker emphasis strokes do not inflate the chevron beyond standard calls.
export function renderDefinitions(extra = '', { connector = false, fixedMarkerSize = null } = {}) {
  const shape = tone => connector ? chevronMarkerShape(tone) : `<polygon points="0 0, 10 3.5, 0 7" class="m-${tone}" />`;
  const markerAttrs = fixedMarkerSize
    ? `markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="${fixedMarkerSize[0]}" markerHeight="${fixedMarkerSize[1]}" refX="9" refY="3.5" orient="auto"`
    : 'markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto"';
  return `        <!-- Definitions -->
        <defs>
          <marker id="arrowhead" ${markerAttrs}>
            ${shape('default')}
          </marker>
          <marker id="arrowhead-emphasis" ${markerAttrs}>
            ${shape('emphasis')}
          </marker>
          <marker id="arrowhead-security" ${markerAttrs}>
            ${shape('security')}
          </marker>
          <marker id="arrowhead-dashed" ${markerAttrs}>
            ${shape('dashed')}
          </marker>${connector ? portMarkerDefinitions() : ''}
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" class="c-grid" stroke-width="0.5"/>
          </pattern>${extra}
        </defs>`;
}

const SIGIL_TONE = {
  frontend: 'frontend',
  start: 'frontend',
  backend: 'backend',
  active: 'frontend',
  database: 'database',
  success: 'backend',
  cloud: 'cloud',
  waiting: 'cloud',
  security: 'security',
  decision: 'database',
  failure: 'security',
  messagebus: 'messagebus',
  external: 'external',
  neutral: 'external',
};

const SIGIL_SHAPE = {
  calendar: `<rect x="2" y="3.5" width="12" height="10.5" rx="2"/><path d="M5 2v3M11 2v3M2 7h12M5 10h2M9 10h2"/>`,
  clock: `<circle cx="8" cy="8" r="6"/><path d="M8 4v4l3 2"/>`,
  person: `<circle cx="8" cy="4.5" r="2.5"/><path d="M3 14v-2a5 5 0 0 1 10 0v2"/>`,
  briefcase: `<rect x="2" y="5" width="12" height="9" rx="2"/><path d="M5 5V2h6v3M2 9h12M7 9v2h2V9"/>`,
  flag: `<path d="M3 14V2h10l-2 3 2 3H3"/>`,
  moon: `<path d="M13.5 10A6 6 0 0 1 6 2.5 6 6 0 1 0 13.5 10Z"/>`,
  ai: `<path d="M6.5 3.5C7.1 7.1 8.4 8.4 12 9c-3.6.6-4.9 1.9-5.5 5.5C5.9 10.9 4.6 9.6 1 9c3.6-.6 4.9-1.9 5.5-5.5ZM12.5 1.5v4m-2-2h4"/>`,
  bot: `<rect x="2.5" y="5" width="11" height="8.5" rx="2.5"/><path d="M8 5V2H6M1 8.5v2m14-2v2M6 8.5v1.6m4-1.6v1.6"/>`,
  terminal: `<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="m4.4 5.8 2.3 2.3-2.3 2.3m4.4 0h2.8"/>`,
  tool: `<path d="M9.1 9.6 4.7 14a1.9 1.9 0 0 1-2.7-2.7l4.4-4.4a4.2 4.2 0 0 1 5-5.3L8.8 4.2l3 3 2.6-2.6a4.2 4.2 0 0 1-5.3 5Z"/>`,
  brain: `<path d="M8 4a2.3 2.3 0 0 0-4.6 0 2.8 2.8 0 0 0-1 4.7 3.1 3.1 0 0 0 1.5 4.4A2.2 2.2 0 0 0 8 12V4a2.3 2.3 0 0 1 4.6 0 2.8 2.8 0 0 1 1 4.7 3.1 3.1 0 0 1-1.5 4.4A2.2 2.2 0 0 1 8 12M3.4 4q0 1.5 1.5 2M12.6 4q0 1.5-1.5 2M4 10q2 0 2-2m6 2q-2 0-2-2"/>`,
  gateway: `<path d="M2 14V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10M5 14V5h6v9M1 14h5m4 0h5"/>`,
  cache: `<path d="m9.5 1-7 8h5L6.5 15l7-8h-5Z"/>`,
  queue: `<rect x="1.5" y="4" width="3" height="8" rx="1"/><rect x="7" y="4" width="3" height="8" rx="1"/><path d="m12.6 5.5 2 2.5-2 2.5"/>`,
  search: `<circle cx="6.8" cy="6.8" r="5.1"/><path d="m10.5 10.5 3.8 3.8"/>`,
  filter: `<path d="M1.5 2.5h13l-5 6v4l-3 1.5V8.5Z"/>`,
  bucket: `<path d="M1.5 5h13l-1.7 8a1.5 1.5 0 0 1-1.5 1.2H4.7A1.5 1.5 0 0 1 3.2 13ZM4 5a4 3.5 0 0 1 8 0M6 8.5h4"/>`,
  key: `<path d="M7.1 7.4a3.9 3.9 0 1 1 2.1 2.1l-1.6 1.6H5.5v2.1L4.3 14.4H1.6v-2.7Z"/><circle cx="11.1" cy="4.8" r=".9" class="sigil-fill"/>`,
  lock: `<rect x="2.5" y="7" width="11" height="7.5" rx="1.8"/><path d="M5 7V4.5a3 3 0 0 1 6 0V7m-3 3v1.6"/>`,
  sync: `<path d="M2 6a6.3 6.3 0 0 1 10.4-2.5L14 5m0-3.5V5h-3.5M14 10a6.3 6.3 0 0 1-10.4 2.5L2 11m0 3.5V11h3.5"/>`,
  webhook: `<path d="M10.6 4a2.6 2.6 0 1 0-4.3 2L3.9 11m-2.5-1a2.7 2.7 0 1 0 5.2 1h5.5m-1.4 2.3a2.7 2.7 0 1 0 .7-4.9L8 4"/>`,
  server: `<rect x="1.5" y="2" width="13" height="5" rx="1.5"/><rect x="1.5" y="9" width="13" height="5" rx="1.5"/><path d="M4.3 4.5h.6m-.6 7h.6"/>`,
  globe: `<circle cx="8" cy="8" r="6.5"/><ellipse cx="8" cy="8" rx="2.7" ry="6.5"/><path d="M1.5 8h13"/>`,
  star: `<path d="m8 1.5 2 4.1 4.6.7-3.3 3.2.8 4.5L8 11.9 3.9 14l.8-4.5-3.3-3.2L6 5.6Z"/>`,
  bookmark: `<path d="M3.3 14.4V3.5a1.8 1.8 0 0 1 1.8-1.8h5.8a1.8 1.8 0 0 1 1.8 1.8v10.9L8 11.3Z"/>`,
  edit: `<path d="m2 14 1-4 7.9-7.9a1.5 1.5 0 0 1 2.1 0l.9.9a1.5 1.5 0 0 1 0 2.1L6 13Zm7.3-10.3 3 3M9 14h5"/>`,
  doc: `<path d="M9.5 1.5H4.3A1.3 1.3 0 0 0 3 2.8v10.4a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V5ZM9 1.5v4h4M5.8 8.5h4.4m-4.4 2.8h3.1"/>`,
  download: `<path d="M8 1.5V10m-3.5-3.5L8 10l3.5-3.5M2 10.5v2A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-2"/>`,
  upload: `<path d="M8 10V1.5M4.5 5 8 1.5 11.5 5M2 10.5v2A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-2"/>`,
  mobile: `<rect x="3.7" y="1.4" width="8.6" height="13.2" rx="1.9"/><path d="M7.2 11.8h1.6"/>`,
  mail: `<rect x="1.5" y="3" width="13" height="10" rx="1.8"/><path d="m2 4 6 4.5L14 4"/>`,
  bell: `<path d="M8 1.5v1M2.2 11.5c1.3-1.4 1.6-2.6 1.6-4.7a4.2 4.2 0 1 1 8.4 0c0 2.1.3 3.3 1.6 4.7ZM6.5 14a2.5 2.5 0 0 0 3 0"/>`,
  chart: `<path d="M2 2v11a1 1 0 0 0 1 1h11M5.5 11V8m3.6 3V3m3.6 8V6"/>`,
  eye: `<path d="M1 8s2.6-4.8 7-4.8S15 8 15 8s-2.6 4.8-7 4.8S1 8 1 8Z"/><circle cx="8" cy="8" r="2"/>`,
  frontend: `<rect x="2" y="3" width="12" height="10" rx="2"/>
            <path d="M2 6.5h12"/>
            <circle cx="4.1" cy="4.8" r=".7" class="sigil-fill"/>
            <circle cx="6.3" cy="4.8" r=".7" class="sigil-fill"/>`,
  backend: `<path d="M6 3 3 8l3 5M10 3l3 5-3 5"/>`,
  database: `<ellipse cx="8" cy="4" rx="5" ry="2"/>
            <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>`,
  cloud: `<path d="M4.3 12.5h7.3a2.4 2.4 0 0 0 .2-4.8 4 4 0 0 0-7.5-1.3A3.1 3.1 0 0 0 4.3 12.5Z"/>`,
  security: `<path d="M8 2.2 13 4v3.5c0 3.1-1.8 5.4-5 6.5-3.2-1.1-5-3.4-5-6.5V4Z"/>
            <path d="m5.8 8 1.5 1.5 3-3"/>`,
  messagebus: `<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>
            <circle cx="5" cy="4.5" r="1" class="sigil-fill"/>
            <circle cx="10.5" cy="8" r="1" class="sigil-fill"/>
            <circle cx="7" cy="11.5" r="1" class="sigil-fill"/>`,
  external: `<rect x="2.5" y="5" width="8.5" height="8" rx="1.5"/>
            <path d="M8 2.5h5.5V8M13.5 2.5 7.5 8.5"/>`,
  start: `<circle cx="8" cy="8" r="5"/>
            <path d="m7 5.4 3.6 2.6L7 10.6Z" class="sigil-fill"/>`,
  active: `<path d="M2 8h3l1.5-3.5L9 12l1.6-4H14"/>`,
  waiting: `<path d="M4 2.5h8M4 13.5h8M5 3c0 2.8 2 3.2 3 5-1 1.8-3 2.2-3 5M11 3c0 2.8-2 3.2-3 5 1 1.8 3 2.2 3 5"/>`,
  decision: `<path d="M8 2.2 13.8 8 8 13.8 2.2 8Z"/>`,
  success: `<circle cx="8" cy="8" r="5.3"/>
            <path d="m5.2 8 1.8 1.8 3.8-4"/>`,
  failure: `<circle cx="8" cy="8" r="5.3"/>
            <path d="m5.7 5.7 4.6 4.6m0-4.6-4.6 4.6"/>`,
  stop: `<circle cx="8" cy="8" r="5.3"/>
            <rect x="6.1" y="6.1" width="3.8" height="3.8" rx=".5" class="sigil-fill"/>`,
  neutral: `<rect x="3" y="3" width="10" height="10" rx="2"/>
            <circle cx="8" cy="8" r="1.2" class="sigil-fill"/>`,
};

// Sequence headers and ER tables use the bare glyph. Node cards place the
// same 16-unit artwork on a 24-unit tile and scale the pair together.
export const SEMANTIC_SIGIL_SIZE = 11;
export const SIGIL_BADGE_SIZE = 24;

export function renderSemanticSigil(kind, { x, y, size = SEMANTIC_SIGIL_SIZE, icon, badgeSize } = {}) {
  if (icon === 'none') return '';
  const selected = icon ?? kind;
  const normalized = Object.hasOwn(SIGIL_SHAPE, selected) ? selected : 'neutral';
  const tone = SIGIL_TONE[kind] || 'external';
  const scale = badgeSize ? badgeSize / SIGIL_BADGE_SIZE : size / 16;
  const tile = badgeSize ? '<rect class="sigil-badge" x="-4" y="-4" width="24" height="24" rx="6.5"/>' : '';
  return `<g aria-hidden="true" data-semantic-sigil="${esc(normalized)}" class="semantic-sigil s-${tone}" transform="translate(${x} ${y}) scale(${scale})">${tile}
            ${SIGIL_SHAPE[normalized]}
          </g>`;
}

export function renderCards(cards) {
  const list = Array.isArray(cards) ? cards : [];
  return `    <!-- Info Cards -->
    <div class="cards">
${list.map((card) => `      <div class="card">
        <div class="card-header">
          <div class="card-dot ${esc(card.dot)}"></div>
          <h3>${esc(card.title)}</h3>
        </div>
        <ul>
${card.items.map((item) => `          <li>${esc(item)}</li>`).join('\n')}
        </ul>
      </div>`).join('\n\n')}
    </div>`;
}

const SVG_SLOT_RE = /      <!-- ARCHIFY:SVG_SLOT_START -->[\s\S]*?      <!-- ARCHIFY:SVG_SLOT_END -->/;
const CARDS_SLOT_RE = /    <!-- ARCHIFY:CARDS_SLOT_START -->[\s\S]*?    <!-- ARCHIFY:CARDS_SLOT_END -->/;
const FEEDBACK_SECTION_RE = /^ *<!-- ARCHIFY:FEEDBACK_START -->\r?\n([\s\S]*?)^ *<!-- ARCHIFY:FEEDBACK_END -->\r?\n/gm;
const DIAGNOSIS_SECTION_RE = /^ *<!-- ARCHIFY:DIAGNOSIS_START -->\r?\n([\s\S]*?)^ *<!-- ARCHIFY:DIAGNOSIS_END -->\r?\n/gm;
const RETURN_SECTION_START = '<!-- ARCHIFY:RETURN_START -->';
const RETURN_SECTION_RE = /^ *<!-- ARCHIFY:RETURN_START -->\r?\n([\s\S]*?)^ *<!-- ARCHIFY:RETURN_END -->\r?\n/gm;
const RETURN_HREF_PLACEHOLDER = '[RETURN HREF]';
const RETURN_LABEL_PLACEHOLDER = '[RETURN LABEL]';
const SUBTITLE_SLOT_RE = /^([ \t]*)<p class="subtitle">\[Subtitle description\]<\/p>[ \t]*(\r?\n)?/m;
const SOURCE_EVIDENCE_PLACEHOLDER = '    <!-- ARCHIFY:SOURCE_EVIDENCE_DATA -->';
const I18N_PLACEHOLDER = '    <!-- ARCHIFY:I18N_DATA -->';
const MOTION_DATA_PLACEHOLDER = '    <!-- ARCHIFY:MOTION_DATA -->';
const EXPLANATIONS_PLACEHOLDER = '    <!-- ARCHIFY:EXPLANATIONS_DATA -->';
const PAYLOADS_PLACEHOLDER = '    <!-- ARCHIFY:PAYLOADS_DATA -->';

function serializeScriptJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

const TEMPLATE_PLACEHOLDERS = [
  '<html lang="en" data-theme="dark" data-preset="[VISUAL PRESET]">',
  '<title>[PROJECT NAME] Architecture Diagram</title>',
  '<h1>[PROJECT NAME] Architecture</h1>',
  I18N_PLACEHOLDER,
];

export function applyTemplate(template, {
  title,
  subtitle,
  svg,
  cards,
  locale,
  visualPreset = 'classic',
  diagramButton = false,
  feedbackLinks = true,
  returnLink = null,
  sourceEvidence = null,
  motion = null,
  explanations = null,
  payloads = null,
}) {
  if (!SVG_SLOT_RE.test(template)) {
    throw new Error('applyTemplate: template missing ARCHIFY:SVG_SLOT sentinel');
  }
  if (!CARDS_SLOT_RE.test(template)) {
    throw new Error('applyTemplate: template missing ARCHIFY:CARDS_SLOT sentinel');
  }
  if (!SUBTITLE_SLOT_RE.test(template)) {
    throw new Error('applyTemplate: template missing subtitle placeholder');
  }
  for (const ph of TEMPLATE_PLACEHOLDERS) {
    if (!template.includes(ph)) {
      throw new Error(`applyTemplate: template missing placeholder ${JSON.stringify(ph)}`);
    }
  }
  // Keep existing custom templates compatible when evidence is not requested.
  // Silently dropping verified evidence would be misleading, so the new slot
  // becomes mandatory only for the opt-in evidence path.
  if (sourceEvidence && !template.includes(SOURCE_EVIDENCE_PLACEHOLDER)) {
    throw new Error(`applyTemplate: repository evidence requires placeholder ${JSON.stringify(SOURCE_EVIDENCE_PLACEHOLDER)}`);
  }
  // Authored playback pacing is likewise opt-in: the motion data slot is
  // required only when a diagram carries meta.motion.
  if (motion && !template.includes(MOTION_DATA_PLACEHOLDER)) {
    throw new Error(`applyTemplate: authored motion requires placeholder ${JSON.stringify(MOTION_DATA_PLACEHOLDER)}`);
  }
  // Authored explanations are prose for the Semantic Passport only. They ride
  // in a JSON block outside the SVG so canonical exports never carry them, and
  // silently dropping authored prose would mislead, so the slot is mandatory
  // only when a document actually authors one.
  const hasExplanations = explanations && Object.keys(explanations).length > 0;
  if (hasExplanations && !template.includes(EXPLANATIONS_PLACEHOLDER)) {
    throw new Error(`applyTemplate: node explanations require placeholder ${JSON.stringify(EXPLANATIONS_PLACEHOLDER)}`);
  }
  // Message/flow payloads follow the same reader-only contract: one JSON block
  // outside the SVG, emitted only when a document authors at least one payload.
  const hasPayloads = payloads && Object.keys(payloads).length > 0;
  if (hasPayloads && !template.includes(PAYLOADS_PLACEHOLDER)) {
    throw new Error(`applyTemplate: relationship payloads require placeholder ${JSON.stringify(PAYLOADS_PLACEHOLDER)}`);
  }
  // The close control is opt-in like the authored blocks above: a custom
  // template without a complete section must fail rather than drop it silently.
  if (returnLink) {
    const section = template.match(RETURN_SECTION_RE)?.[0] ?? '';
    if (!section.includes(RETURN_HREF_PLACEHOLDER) || !section.includes(RETURN_LABEL_PLACEHOLDER)) {
      throw new Error(`applyTemplate: meta.return requires a complete ${JSON.stringify(RETURN_SECTION_START)} section with ${RETURN_HREF_PLACEHOLDER} and ${RETURN_LABEL_PLACEHOLDER}`);
    }
  }
  // Function replacers: a literal `$&`, `$'`, `$\`` or `$$` in titles, labels,
  // or rendered SVG must not be interpreted as a replacement pattern.
  const sourceEvidenceJson = serializeScriptJson(sourceEvidence);
  const motionJson = serializeScriptJson(motion || {});
  const explanationsJson = serializeScriptJson(hasExplanations ? explanations : null);
  const payloadsJson = serializeScriptJson(hasPayloads ? payloads : null);
  const resolvedLocale = resolveLocale(locale);
  const i18nJson = serializeScriptJson({ locale: resolvedLocale, messages: viewerCatalog(resolvedLocale) });
  const renderedSubtitle = typeof subtitle === 'string' && subtitle.trim()
    ? `<p class="subtitle">${esc(subtitle)}</p>`
    : '';
  const i18nData = `    <script id="archify-i18n-data" type="application/json">${i18nJson}</script>`;
  const sections = template
    .replace(DIAGNOSIS_SECTION_RE, (_match, section) => diagramButton ? section : '')
    .replace(FEEDBACK_SECTION_RE, (_match, section) => feedbackLinks ? section : '')
    // Without an authored label, the default stays a catalog message for localizeTemplate.
    .replace(RETURN_SECTION_RE, (_match, section) => !returnLink ? ''
      : returnLink.label ? section : section.replace(RETURN_LABEL_PLACEHOLDER, '{{i18n:viewer.common.close}}'));
  return localizeTemplate(sections, resolvedLocale)
    // Authored values enter after localization so their text is never read as a catalog token.
    .replaceAll(RETURN_HREF_PLACEHOLDER, () => esc(returnLink.href))
    .replace(RETURN_LABEL_PLACEHOLDER, () => esc(returnLink.label))
    .replace(I18N_PLACEHOLDER, () => i18nData)
    .replace(TEMPLATE_PLACEHOLDERS[0], () => `<html lang="${esc(resolvedLocale)}" data-theme="dark" data-preset="${esc(visualPreset)}">`)
    .replace(TEMPLATE_PLACEHOLDERS[1], () => `<title>${esc(translateMessage(resolvedLocale, 'page.title', { title }))}</title>`)
    .replace(TEMPLATE_PLACEHOLDERS[2], () => `<h1>${esc(title)}</h1>`)
    .replace(SUBTITLE_SLOT_RE, (_match, indent, newline = '') => renderedSubtitle
      ? `${indent}${renderedSubtitle}${newline}`
      : '')
    .replace(SVG_SLOT_RE, () => svg)
    .replace(CARDS_SLOT_RE, () => cards)
    .replace(SOURCE_EVIDENCE_PLACEHOLDER, () => sourceEvidence
      ? `    <script id="archify-source-evidence-data" type="application/json">${sourceEvidenceJson}</script>`
      : '')
    .replace(MOTION_DATA_PLACEHOLDER, () => motion
      ? `    <script id="archify-motion-data" type="application/json">${motionJson}</script>`
      : '')
    .replace(EXPLANATIONS_PLACEHOLDER, () => hasExplanations
      ? `    <script id="archify-explanations-data" type="application/json">${explanationsJson}</script>`
      : '')
    .replace(PAYLOADS_PLACEHOLDER, () => hasPayloads
      ? `    <script id="archify-payloads-data" type="application/json">${payloadsJson}</script>`
      : '');
}

// CJK and other wide/fullwidth glyphs render at roughly twice the advance
// width of ASCII in the monospace stacks the template uses. Keep halfwidth
// forms (notably U+FF61–U+FF9F Katakana) out of this set. The explicit ranges
// also cover vertical punctuation and supplementary East Asian scripts that
// literal glyph ranges made difficult to audit.
// Code points that take two columns of advance width: East Asian Wide and
// Fullwidth per UAX #11, tracking Unicode 17.0. That takes in the BMP symbols
// carrying emoji presentation (U+2705, U+2B50, U+26A1, U+231B, ...), which
// render at the same square advance as the supplementary-plane emoji already
// listed here, and Hangul Jamo Extended-A. Two boundary calls worth naming:
// Unicode 16.0 reclassified the trigrams (U+2630-U+2637) and the monogram /
// digram symbols (U+268A-U+268F) from Neutral to Wide, so both are in; and
// Hangul Jamo Extended-A stops at U+A97C, its last assigned jamo, because
// U+A97D-U+A97F are unassigned, and unassigned code points outside the CJK
// ranges UAX #11 names default to Neutral rather than Wide. Spelled out as
// ranges because V8 has no \p{East_Asian_Width=W} property escape.
const FULLWIDTH_RE = /[\u1100-\u115F\u231A-\u231B\u2329-\u232A\u23E9-\u23EC\u23F0\u23F3\u25FD-\u25FE\u2614-\u2615\u2630-\u2637\u2648-\u2653\u267F\u268A-\u268F\u2693\u26A1\u26AA-\u26AB\u26BD-\u26BE\u26C4-\u26C5\u26CE\u26D4\u26EA\u26F2-\u26F3\u26F5\u26FA\u26FD\u2705\u270A-\u270B\u2728\u274C\u274E\u2753-\u2755\u2757\u2795-\u2797\u27B0\u27BF\u2B1B-\u2B1C\u2B50\u2B55\u2E80-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18DFF}\u{1AFF0}-\u{1AFFF}\u{1B000}-\u{1B2FF}\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

// Variation selectors contribute no separate unit. This is a conservative
// width estimate, not a measurement of the selected glyph: its actual advance
// depends on the font and presentation (Unicode UAX #11).
// VS16 requests emoji presentation, so reserve two units for the sequence.
// VS15 retains the base's width estimate; forcing every text-presentation
// sequence to one unit undercounts wide bases, including CJK characters whose
// font ignores that selector. Neutral bases remain one unit. Some selected
// text glyphs can be narrower than this estimate; prefer extra space to overflow.
const VARIATION_SELECTOR_FIRST = 0xfe00;
const VARIATION_SELECTOR_LAST = 0xfe0f;
const VARIATION_SELECTOR_EMOJI = 0xfe0f;

// Width measurement is pure and the same labels are measured many times per
// compile, so the unit count is memoized by its input string.
const TEXT_UNITS_CACHE = new Map();
const MAX_TEXT_UNITS_CACHE_ENTRIES = 4096;
const MAX_CACHED_TEXT_LENGTH = 1024;

export function textUnits(text) {
  const cacheKey = String(text ?? '');
  const cachedUnits = TEXT_UNITS_CACHE.get(cacheKey);
  if (cachedUnits !== undefined) return cachedUnits;
  const chars = Array.from(cacheKey);
  let units = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const codePoint = chars[i].codePointAt(0);
    if (codePoint >= VARIATION_SELECTOR_FIRST && codePoint <= VARIATION_SELECTOR_LAST) continue;
    const next = i + 1 < chars.length ? chars[i + 1].codePointAt(0) : -1;
    if (next === VARIATION_SELECTOR_EMOJI) units += 2;
    else units += FULLWIDTH_RE.test(chars[i]) ? 2 : 1;
  }
  // Keep repeated in-process compiles bounded, including unusually long labels.
  if (cacheKey.length <= MAX_CACHED_TEXT_LENGTH) {
    if (TEXT_UNITS_CACHE.size >= MAX_TEXT_UNITS_CACHE_ENTRIES) {
      TEXT_UNITS_CACHE.delete(TEXT_UNITS_CACHE.keys().next().value);
    }
    TEXT_UNITS_CACHE.set(cacheKey, units);
  }
  return units;
}
