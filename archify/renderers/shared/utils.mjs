import {
  escapeHtml as esc,
  localizeTemplate,
  resolveLocale,
  translateMessage,
  viewerCatalog,
} from './i18n.mjs';

import { renderDefinitions, renderSemanticSigil, textUnits } from './utils-core.mjs';
export * from './utils-core.mjs';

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
const SUBTITLE_SLOT_RE = /^([ \t]*)<p class="subtitle">\[Subtitle description\]<\/p>[ \t]*(\r?\n)?/m;
const SOURCE_EVIDENCE_PLACEHOLDER = '    <!-- ARCHIFY:SOURCE_EVIDENCE_DATA -->';
const I18N_PLACEHOLDER = '    <!-- ARCHIFY:I18N_DATA -->';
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
  sourceEvidence = null,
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
  // Function replacers: a literal `$&`, `$'`, `$\`` or `$$` in titles, labels,
  // or rendered SVG must not be interpreted as a replacement pattern.
  const sourceEvidenceJson = serializeScriptJson(sourceEvidence);
  const explanationsJson = serializeScriptJson(hasExplanations ? explanations : null);
  const payloadsJson = serializeScriptJson(hasPayloads ? payloads : null);
  const resolvedLocale = resolveLocale(locale);
  const i18nJson = serializeScriptJson({ locale: resolvedLocale, messages: viewerCatalog(resolvedLocale) });
  const renderedSubtitle = typeof subtitle === 'string' && subtitle.trim()
    ? `<p class="subtitle">${esc(subtitle)}</p>`
    : '';
  const i18nData = `    <script id="archify-i18n-data" type="application/json">${i18nJson}</script>`;
  return localizeTemplate(template.replace(DIAGNOSIS_SECTION_RE, (_match, section) => diagramButton ? section : '').replace(FEEDBACK_SECTION_RE, (_match, section) => feedbackLinks ? section : ''), resolvedLocale)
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
