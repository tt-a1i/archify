import {
  DESKTOP_READABILITY_VIEWPORT,
  DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX, DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
} from '../shared/desktop-readability.mjs';
import { fitCardText } from '../shared/text-fit.mjs';

export const ARCHITECTURE_TEXT_FLOOR = Object.freeze({ title: 12, detail: 10 });

// Convert the desktop display budget back into SVG units. Reserve a little
// height for the reader's title and controls before using document scroll.
export function readingFonts([width, height], { fixed } = {}) {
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
  return {
    title: Math.ceil(detail * ratio * 10) / 10, detail,
    region: fitsAt(9) ? 9 : detail,
  };
}

// Keep existing line breaks, anchors and badge clearances. The tier
// planner already reserves its display sizes before assigning routes.
export function readingCard(card, layout, fonts) {
  if (card.channelRows || card.size) return layout;
  for (const [key, row] of Object.entries(layout.rows)) {
    const floor = key === 'title' ? fonts.title : fonts.detail;
    if (!row.parts && row.font < floor) Object.assign(row, fitCardText(row.text, row.limit, floor, floor));
  }
  return layout;
}
