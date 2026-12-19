import { escapeXml } from './component-stage.mjs';
import { fitPortraitText, portraitLines } from './portrait-text.mjs';

export const PORTRAIT_FRAME = Object.freeze({ width: 1080, height: 1920 });
const INSET = 56;
const WIDTH = PORTRAIT_FRAME.width - 2 * INSET;
const END = PORTRAIT_FRAME.height - 64;

// One clip for the entire timeline keeps even a moving shared node inside
// the diagram. Shots without a source excerpt can use the full caption area.
export function portraitLayout(plan) {
  // Reserve a heading and up to 42px per source line. Preserve at least
  // 382px for narration and a 512px-tall diagram even on code-heavy shots.
  const longest = Math.max(0, ...plan.details.map(detail => detail.lines.length));
  const codeTop = END - Math.min(592, Math.max(320, 152 + longest * 42));
  const viewport = { x: INSET, y: 308, width: WIDTH, height: 900 };
  if (longest) viewport.height = Math.min(760, codeTop - viewport.y - 36 - 382 - 26);
  return {
    ...PORTRAIT_FRAME,
    viewport,
    plot: { x: INSET + 24, y: viewport.y + 24, w: WIDTH - 48, h: viewport.height - 48 },
    overviewScale: 3.5,
    focusScale: 4,
    captionY: viewport.y + viewport.height + 36,
    codeTop,
    bottom: END,
  };
}

function linesMarkup(layout, x, top, className, fill, weight = 400) {
  return `<text class="${className}" font-size="${layout.size}" font-weight="${weight}" fill="${fill}">`
    + layout.lines.map((line, i) => `<tspan x="${x}" y="${top + layout.size + i * layout.gap}">${escapeXml(line)}</tspan>`).join('')
    + '</text>';
}

export function portraitHeader(plan, layout, palette) {
  const title = fitPortraitText(plan.title || 'Archify Story', WIDTH, 162, 62, 1.24);
  const { viewport } = layout;
  const label = fitPortraitText(plan.badge || 'ARCHIFY  /  STORY', 420, 60, 28);
  return linesMarkup(label, INSET, 76 - label.height / 2, 'story-series', palette.code.comment, 600)
    + linesMarkup(title, INSET, 112 + Math.floor((162 - title.height) / 2), 'story-title', palette.text, 700)
    + `<rect x="${INSET}" y="${viewport.y}" width="${WIDTH}" height="${viewport.height}" rx="30" fill="none" stroke="${palette.line}" stroke-width="3"/>`;
}

export function portraitBadge(step, index, total, palette) {
  const number = value => String(value).padStart(2, '0');
  const label = `${number(index + 1)} / ${number(total)}`;
  const badge = step.badge && fitPortraitText(step.badge, 320, 60, 27);
  const right = INSET + WIDTH;
  const pitch = (WIDTH + 10) / total;
  let markup = `<g id="story-badge-${index}" class="story-badge" style="opacity:${step.at === 0 ? 1 : 0}">`
    + (badge ? linesMarkup(badge, INSET + 444, 76 - badge.height / 2, 'shot-label', palette.text, 600) : '')
    + `<rect x="${right - 182}" y="44" width="182" height="62" rx="31" fill="${palette.accent}" fill-opacity=".1"/>`
    + `<text x="${right - 91}" y="85" text-anchor="middle" font-weight="650" font-size="31" fill="${palette.code.string}">${label}</text>`;
  for (let i = 0; i < total; i++) {
    markup += `<rect x="${INSET + pitch * i}" y="286" width="${pitch - 10}" height="7" rx="3.5" fill="${i <= index ? palette.accent : palette.line}"/>`;
  }
  return markup + '</g>';
}

export function portraitCaption(plan, step, layout, palette) {
  const code = plan.details.some(detail => detail.start < step.tEnd && detail.end > step.at);
  const top = layout.captionY;
  const height = (code ? layout.codeTop - 26 : END) - top;
  const width = WIDTH - 88;
  const color = step.tone === 'removed' ? palette.removed : step.tone === 'modified' ? palette.amber : palette.accent;
  // Size title and body together so a short heading gives the narration more room.
  let title, body;
  for (let size = 46; size > 0; size--) {
    const heading = Math.round(size * 1.27);
    const titleLines = portraitLines(step.title, width, heading);
    const bodyLines = portraitLines(step.body, width, size);
    title = { lines: titleLines, gap: Math.ceil(heading * 1.24), size: heading };
    body = { lines: bodyLines, gap: Math.ceil(size * 1.4), size };
    if (title.gap * title.lines.length + body.gap * body.lines.length + 96 <= height) break;
  }
  const textHeight = title.gap * title.lines.length + body.gap * body.lines.length + 24;
  const y = top + Math.floor((height - textHeight) / 2);
  return `<rect class="caption-card" x="${INSET}" y="${top}" width="${WIDTH}" height="${height}" rx="30" fill="${color}" fill-opacity=".065" stroke="${color}" stroke-opacity=".32" stroke-width="2"/>`
    + linesMarkup(title, INSET + 44, y, 'caption-title', palette.text, 700)
    + linesMarkup(body, INSET + 44, y + title.lines.length * title.gap + 24, 'caption-body', palette.text);
}

export function portraitCode(detail, { codeTop }, palette) {
  const x = INSET + 32;
  const width = WIDTH - 64;
  const title = fitPortraitText(detail.title, width, 66, 32);
  const note = detail.note && fitPortraitText(detail.note, width, 78, 25);
  const start = codeTop + 26;
  const heading = `<rect x="${INSET}" y="${codeTop}" width="${WIDTH}" height="${END - codeTop}" rx="30" fill="${palette.bg}" stroke="${palette.line}" stroke-width="3"/>`
    + linesMarkup(title, x, start, 'source-title', palette.text, 650)
    + (note ? linesMarkup(note, x, start + title.height + 6, 'source-note', palette.code.comment) : '');
  const top = start + title.height + (note ? note.height + 6 : 0) + 20;
  const gutter = Math.max(66, String(Math.max(...detail.lines)).length * 14 + 16);
  const available = END - top - 28;
  // Source token offsets refer to tab-expanded UTF-16 text. Split only at
  // grapheme boundaries and retain the offsets for multiline highlighting.
  const rows = [];
  let font = 32;
  while (true) {
    rows.length = 0;
    for (const sourceLine of detail.lines) {
      const raw = detail.fileLines[sourceLine - 1].replace(/\t/g, '  ');
      let start = 0;
      for (const text of portraitLines(raw, width - gutter, font, { literal: true })) {
        rows.push({ sourceLine, text, start, prefix: '', line: start ? '' : sourceLine });
        start += text.length;
      }
    }
    const fit = available / (rows.length * 1.4);
    if (font <= fit || font <= 10) {
      font = Math.min(font, fit);
      break;
    }
    font = Math.max(10, Math.floor(Math.sqrt(font * fit)));
  }
  const gap = Math.min(48, available / rows.length);
  return { rows, heading, x, width, gap, font, rowStartY: top + font, gutter, numberSize: Math.min(22, font) };
}
