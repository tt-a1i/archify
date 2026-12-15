import { textUnits } from './utils.mjs';
import { nodeTextFit } from './text-fit.mjs';
import { NODE_COLLECTIONS } from './node-collections.mjs';
import { isLayoutDiagnostic } from './automatic-layout.mjs';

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

const relations = ['connections', 'messages', 'edges', 'transitions', 'relationships', 'flows'];
const headings = ['boundaries', 'segments', 'lanes', 'stages', 'domains', 'phases', 'groups'];

export function overBudgetText(diagram) {
  const type = diagram.diagram_type;
  const limits = textBudgets(type);
  const result = [];
  function inspect(collection, item, index, field, role, value = item[field]) {
    if (typeof value !== 'string') return;
    const units = textUnits(value), maxUnits = limits[role];
    if (units <= maxUnits) return;
    const id = item.id ?? (item.from != null ? `${item.from} → ${item.to}` : `${collection}[${index}]`);
    const action = (relations.includes(collection) || collection === NODE_COLLECTIONS[type] && role !== 'member')
      ? `Choose a short form yourself. Keep ≤${maxUnits} units on canvas, move the rest to /${collection}/${index}/detail. Preserve the full condition and any existing detail. Edit text only.`
      : 'Shorten the wording or move detail to explanation or cards where supported. Preserve every fact and condition. Edit text only.';
    result.push({
      code: 'text/over-budget', severity: 'error',
      message: `${role} on "${id}" uses ${units} text units (maximum ${maxUnits}). ${action}`,
      subject: { diagramType: type, collection, index, id, path: `/${collection}/${index}/${field}` },
      evidence: { role, units, maxUnits }, supportedFixes: [action],
    });
  }
  for (const collection of [NODE_COLLECTIONS[type], ...relations, ...headings]) {
    if (!Array.isArray(diagram[collection])) continue;
    diagram[collection].forEach((item, i) => {
      if (!item || typeof item !== 'object') return;
      if (relations.includes(collection)) {
        inspect(collection, item, i, 'label', 'edgeLabel');
        inspect(collection, item, i, 'condition', 'edgeLabel');
        inspect(collection, item, i, 'note', 'note');
      } else if (headings.includes(collection)) {
        inspect(collection, item, i, 'label', 'heading');
      } else {
        inspect(collection, item, i, type === 'timeline' ? 'title' : type === 'waterfall' ? 'name' : 'label', 'title');
        inspect(collection, item, i, 'sublabel', 'sublabel');
        inspect(collection, item, i, 'tag', 'tag');
        for (const key of ['attributes', 'methods']) {
          if (Array.isArray(item[key])) item[key].forEach((row, j) =>
            inspect(collection, item, i, `${key}/${j}/name`, 'member', row?.name));
        }
      }
    });
  }
  return result;
}

// Only attribute text-related failures. A long caption elsewhere must
// never turn a crossing, exhausted solver or broken reference into copy work.
export function textRepairs(diagram, diagnostics) {
  const errors = diagnostics.filter(d => d.severity !== 'warning');
  const relevant = errors.filter(d => (isLayoutDiagnostic(d) || d.code === 'lifecycle/state-text-too-long')
    && (/label|text|too-wide|note|title|header|caption|attribute|brand-top-rail/.test(d.code)
      || (d.code === 'layout/constraint' && /brand top rail leaves|^Label ".*" overlaps entity /.test(d.message))));
  if (!relevant.length) return [];
  return overBudgetText(diagram).filter(({ subject, evidence }) => relevant.some(({ code, message, subject: hit = {}, evidence: cause }) => {
    if (code === 'layout/constraint' && hit.collection === 'relationships') {
      return evidence.role === 'edgeLabel' && subject.collection === hit.collection && subject.index === hit.index;
    }
    if (code === 'layout/brand-top-rail' || code === 'layout/constraint') {
      const id = hit.node ?? hit.nodeId ?? message?.match(/^(?:Participant|Component|Node) "([^"]+)" brand top rail/)?.[1];
      return evidence.role === 'title' && subject.id === id;
    }
    if (code.startsWith('viewer/')) {
      const role = ({
        nodeTitle: 'title', 'node-title': 'title', 'node-sublabel': 'sublabel',
        'sequence-note': 'note', 'edge-label': 'edgeLabel',
      })[cause?.role] ?? cause?.role;
      if (cause?.owner && cause.owner !== subject.id) return false;
      if (!role || role !== evidence.role) return false;
    }
    if (hit.path?.startsWith('/')) {
      // path-contract-allow: portable-logical-path -- Both values are JSON pointers into the same input.
      if (hit.path === subject.path) return true;
      if (/^\/\w+\/\d+\//.test(hit.path)) return false;
    }
    if (hit.nodeId && hit.nodeId !== subject.id) return false;
    if (code === 'lifecycle/too-wide') return ['edgeLabel', 'note', 'title', 'sublabel'].includes(evidence.role);
    if (hit.collection && hit.collection !== subject.collection) return false;
    if (hit.id && hit.id !== subject.id) return false;
    if (Number.isInteger(hit.index) && hit.index !== subject.index) return false;
    if (code.includes('sublabel')) return evidence.role === 'sublabel';
    if (code.includes('note')) return evidence.role === 'note';
    if (code.includes('attribute')) return evidence.role === 'member';
    if (/component-label|participant-label|node-label|title/.test(code)) return evidence.role === 'title';
    if (/connection-label|label-unplaced|composition\/label/.test(code)) return ['edgeLabel', 'note'].includes(evidence.role);
    return true;
  }));
}
