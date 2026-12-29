import { brandMetadataFor, renderBrandMark } from './brand-marks.mjs';
import {
  changeNodeAttrs, isChangeMarked, NODE_BADGE_CLEARANCE, nodeChangeBadgePos, renderChangeBadge,
} from './change-marks.mjs';
import { componentFill, componentText, nodeVisualKind } from './geometry.mjs';
import {
  animateAttr, focusNodeAttrs, focusNodeTitle, renderDrilldownMark, wrapSingleChildAnchor,
} from './svg-semantics.mjs';
import { esc, renderSemanticSigil } from './utils.mjs';

export const NODE_CARD_RADIUS = 8;

// Keep each row and the semantic glyph as direct children of the node so
// Viewer editing, selection, animation and offline exports share one scene.
export function renderNodeCard(node, layout, {
  meta, context, changeReview, animationStep, changeFontSize, rx = NODE_CARD_RADIUS, extra = '',
  stepDetail = layout.sigil.icon === 'none' ? 'context' : 'fine',
  fill, accent,
}) {
  const visualKind = nodeVisualKind(node);
  const resolvedFill = fill ?? (componentFill[visualKind] || 'c-external');
  const resolvedAccent = accent ?? (componentText[visualKind] || 't-muted');
  const { x, y, width, height } = node;
  const { rows, sigil, lines, drilldowns, drilldownOffset, topInset } = layout;
  const passport = {
    kind: node.type, sublabel: node.sublabel, tag: node.tag, context, drilldowns,
    href: node.href, ...brandMetadataFor(node),
  };
  const bounds = `x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}"`;
  const brand = renderBrandMark(node, { x: x + width - 22, y: y + Math.min(6, (height - 16) / 2) });
  const icon = renderSemanticSigil(node.type, {
    ...sigil, x: x + sigil.x, y: y + sigil.y,
    ...(visualKind !== node.type ? { tone: visualKind } : {}),
  });
  const mark = drilldowns.length ? renderDrilldownMark({ ...node, x: x - drilldownOffset }) : '';

  const extraHeight = row => (row.leading || 0) * ((row.parts?.length ?? 1) - 1);
  const avoid = row => ({
    x: x + row.x, y: y + row.y - row.font * 1.1 - extraHeight(row) / 2,
    width: row.advance, height: row.font * 1.45 + extraHeight(row),
  });
  // Leave the corner free for an inside change badge. On very short cards
  // even the top edge cuts into the first line, so move it just above.
  const gap = NODE_BADGE_CLEARANCE;
  const box = avoid(rows.title).y < y + gap.y ? { ...node, y: y - gap.y } : node;
  const change = isChangeMarked(node) && nodeChangeBadgePos(box, {
    rx, rightInset: topInset, avoid: Object.values(rows).map(avoid),
  });

  function text(row, role, cls, weight) {
    if (!row) return '';
    // An edited or relabeled value must respect the same corner clearance.
    const limit = change && avoid(row).y < change.y + gap.y && x + row.x < change.x + gap.x
      ? Math.max(1, Math.min(row.limit, change.x - gap.x - x - row.x)) : row.limit;
    const fit = row.length || row.advance > limit ? ` textLength="${limit}" lengthAdjust="spacingAndGlyphs"` : '';
    const bold = weight ? ` font-weight="${weight}"` : '';
    const content = row.parts ? row.parts.map((part, i) =>
      `<tspan x="${x + row.x}" dy="${i ? row.leading : -extraHeight(row) / 2}">${esc(part)}</tspan>`).join('') : esc(row.text);
    return `<text ${role} x="${x + row.x}" y="${y + row.y}" class="${cls}" font-size="${row.font}"${bold} text-anchor="start" data-card-width="${limit}"${fit}>${content}</text>`;
  }

  const anchor = lines === 3 ? ' data-detail-anchor="stack"'
    : rows.sublabel ? ' data-detail-anchor=""' : rows.tag ? ' data-detail-anchor="tag"' : '';
  const contents = [
    focusNodeTitle(node.label, passport),
    `<rect ${bounds} class="c-mask"/>`,
    `<rect ${bounds} class="${resolvedFill}"${animateAttr(meta, 'node', animationStep)} stroke-width="1.5"/>${extra}`,
    sigil.titleAnchor ? `<g data-sigil-anchor=""${anchor}>${icon}</g>` : icon, brand,
    text(rows.step, `data-node-step="" data-detail="${stepDetail}"`, resolvedAccent, 700),
    text(rows.title, 'data-node-label=""' + anchor, 't-primary', 600),
    text(rows.sublabel, 'data-detail="context"' + (lines === 3 ? anchor : ''), 't-muted'),
    text(rows.tag, 'data-detail="fine"', resolvedAccent),
    mark, change && renderChangeBadge(node, { ...change, fontSize: changeFontSize ?? change.fontSize }),
  ].filter(Boolean).join('\n          ');
  return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(node.id, node.label, passport, meta.locale)}${changeNodeAttrs(changeReview, node)} data-node-card="">
          ${contents}
        </g>`, drilldowns);
}
