import { nodeTextFit } from '../../renderers/shared/text-fit.mjs';

// Usable line widths exclude padding and icon rails. Lifecycle v3 also
// imposes a single-line input limit before rendering its larger reader cards.
function budget(width, lines, floor) {
  return lines * Math.floor(width / (floor * nodeTextFit.widthFactor));
}

export const detailGuidance = 'Optional node or relationship string for the full condition. Cite label and detail together.';

export function textBudgets(type) {
  const title = type === 'architecture' ? budget(340 - nodeTextFit.horizontalPadding, 2, 12)
    : type === 'lifecycle' ? budget(212, 1, 12) : budget(144, 2, 12);
  return {
    title, sublabel: type === 'lifecycle' ? budget(212, 1, 10) : budget(144, 2, 10),
    tag: budget(96, 1, 10), edgeLabel: budget(108, 2, 10),
    note: budget(192, 3, 10), heading: budget(180, 1, 10),
    member: budget(240, 1, 10),
  };
}
