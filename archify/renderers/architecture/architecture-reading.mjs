import {
  ARCHITECTURE_TEXT_FLOOR, DESKTOP_READABILITY_VIEWPORT,
  DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX, DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
} from '../shared/desktop-readability.mjs';
import { fitCardText, twoLineText } from '../shared/text-fit.mjs';

// Convert the desktop display budget back into SVG units. Reserve a little
// height for the reader's title and controls before using document scroll.
export function readingFonts([width, height], { fixed, hasCards }) {
  const available = DESKTOP_READABILITY_VIEWPORT.width
    - DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX - DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX;
  const contentHeight = DESKTOP_READABILITY_VIEWPORT.height - 160;
  const fitsAt = size => {
    const scale = ARCHITECTURE_TEXT_FLOOR.detail / size;
    return width * scale <= available && height * scale <= contentHeight;
  };
  // Keep compact authored SVGs at their native scale when even 7px
  // tags have room to enlarge. Oversized fixed canvases must still
  // fail the original projection checks, including during repairs.
  if (fixed && (fitsAt(7) || width > available)) return null;
  const factor = Math.max(1, width / available, Math.min(1.08, height / contentHeight));
  const source = size => Math.ceil(factor * size * 10) / 10;
  const detail = source(ARCHITECTURE_TEXT_FLOOR.detail);
  const ratio = ARCHITECTURE_TEXT_FLOOR.title / ARCHITECTURE_TEXT_FLOOR.detail;
  // On compact diagrams the reader can enlarge even the native 8px
  // edge fallback without sacrificing any page content or glyph width.
  return {
    title: Math.ceil(detail * ratio * 10) / 10, detail,
    edge: !hasCards && fitsAt(8) ? 0 : detail,
    region: fitsAt(9) ? 9 : detail,
  };
}

export function readingCard(card, layout, fonts) {
  const { rows, sigil } = layout;
  let extra = 0;
  for (const [key, row] of Object.entries(rows)) {
    const floor = key === 'title' ? fonts.title : fonts.detail;
    if (row.font >= floor) continue;
    // Stacked cards already reserve one baseline per line. Re-fitting a
    // whole row as one string destroys those offsets when the reader font
    // grows by a fraction of a pixel after the final bounds are known.
    if (card.channelRows && row.leading >= floor * 1.3 && row.parts) {
      row.font = floor;
      continue;
    }
    const fitted = fitCardText(row.text, row.limit, floor, floor);
    const next = { ...row, ...fitted, parts: undefined };
    rows[key] = next;
    if (!next.length || extra || sigil.titleAnchor === undefined || key === 'title') continue;
    const leading = Math.ceil(floor * 1.3);
    if (card.height < (layout.lines + 1) * leading + 8) continue;
    const wrapped = twoLineText(next, floor, floor, floor, /[，。、；：]\s*|\s+/gu);
    if (!wrapped) continue;
    extra = leading;
    rows[key] = { ...wrapped, leading };
  }
  if (!extra) {
    if (layout.lines === 3) {
      // Short fixed cards have less than an em between the last two baselines.
      const bottom = card.height - rows.tag.font * 0.35;
      rows.tag.y = Math.max(rows.tag.y, Math.min(bottom, rows.sublabel.y + rows.tag.font + 1));
    }
    if (rows.sublabel && !rows.tag && !rows.sublabel.parts) {
      const clearance = Math.max(rows.title.font * 0.35, sigil.titleAnchor === '' ? sigil.badgeSize / 2 - 4 : 0);
      const separation = rows.sublabel.font + clearance + 1;
      const shift = Math.max(0, separation - (rows.sublabel.y - rows.title.y)) / 2;
      sigil.y -= shift;
      rows.title.y -= shift;
      rows.sublabel.y += shift;
    }
    return layout;
  }

  // Keep the full-width second line below the title's 18px badge.
  // The badge centre sits four pixels above the title baseline.
  const gap = Math.max(extra, sigil.badgeSize / 2 - 4 + fonts.detail + 1);
  const titleY = card.height / 2 + 4 - (gap + extra * (layout.lines - 1)) / 2;
  sigil.y += titleY - rows.title.y;
  rows.title.y = titleY;
  let y = titleY + gap;
  for (const row of [rows.sublabel, rows.tag].filter(Boolean)) {
    row.y = y + (row.parts ? extra / 2 : 0);
    y += row.parts ? 2 * extra : extra;
  }
  return layout;
}
