import {
  DESKTOP_READABILITY_VIEWPORT,
  DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX, DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
} from '../shared/desktop-readability.mjs';
import { fitCardText } from '../shared/text-fit.mjs';

export const ARCHITECTURE_TEXT_FLOOR = Object.freeze({ title: 12, detail: 10 });

// Reserve the reader margins, title and controls before using document scroll.
export const readingArea = Object.freeze({
  width: DESKTOP_READABILITY_VIEWPORT.width
    - DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX - DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
  height: DESKTOP_READABILITY_VIEWPORT.height - 160,
});

// Convert the desktop display budget back into SVG units.
export function readingFonts([width, height], { fixed } = {}) {
  const { width: available, height: contentHeight } = readingArea;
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
  return {
    title: Math.ceil(detail * ratio * 10) / 10, detail,
    region: fitsAt(9) ? 9 : detail,
  };
}

// Keep existing line breaks, anchors and badge clearances. The tier
// planner already reserves its display sizes before assigning routes.
// Never enlarge a fixed-baseline row past its card border or adjacent row.
export function readingCard(card, layout, fonts) {
  if (card.channelRows || card.size) return layout;
  const rows = Object.entries(layout.rows)
    .filter(([, row]) => !row.parts && Number.isFinite(row.y))
    .sort((a, b) => a[1].y - b[1].y);
  const ascent = 0.92;
  const descent = 0.30;
  const pad = 2;
  const chosen = new Map();
  for (let i = 0; i < rows.length; i++) {
    const [key, row] = rows[i];
    const floor = key === 'title' ? fonts.title : fonts.detail;
    let cap = floor;
    if (Number.isFinite(card.height)) {
      cap = Math.min(cap, (row.y - pad) / ascent, (card.height - pad - row.y) / descent);
    }
    if (i > 0) {
      const prev = rows[i - 1][1];
      const prevFont = chosen.get(rows[i - 1][0]) ?? prev.font;
      cap = Math.min(cap, (row.y - prev.y - 1 - prevFont * descent) / ascent);
    }
    if (i + 1 < rows.length) {
      const next = rows[i + 1][1];
      const nextFloor = rows[i + 1][0] === 'title' ? fonts.title : fonts.detail;
      const ratio = nextFloor / floor;
      cap = Math.min(cap, (next.y - row.y - 1) / (descent + ascent * ratio));
    }
    const target = Math.max(row.font, Math.floor(cap * 10) / 10);
    chosen.set(key, target);
    if (target > row.font) Object.assign(row, fitCardText(row.text, row.limit, target, target));
  }
  return layout;
}
