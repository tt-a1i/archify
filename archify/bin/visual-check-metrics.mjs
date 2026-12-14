export function visibleInDiagram(element, container) {
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
    const css = getComputedStyle(ancestor);
    if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) < 0.01) return false;
    if (ancestor === container) break;
  }
  return true;
}

// Serialized into the Chromium evaluation below. Use the rendered DOM so
// published artifacts can be checked without new Viewer or renderer markup.
export function inspectNativePrimaryLabels(svg, container, showcase, visible) {
  const signatures = {
    architecture: {
      root: '[data-node-ui][data-reader-primary-text]',
      child: '[data-graph-role="structural-frame-label"] > text[data-boundary-label]',
    },
    workflow: {
      root: '[data-layout-contract="readable-v2"]',
      child: '[data-graph-role="structural-frame"][data-composition-frame-kind="lane"]',
    },
    dataflow: {
      root: '[data-motion-choreography="stream"]',
      child: '[data-graph-role="structural-frame"][data-composition-frame-kind="stage"]',
    },
    sequence: {
      root: '[data-sequence-column-fit]',
      child: '[data-graph-role="structural-frame"][data-composition-frame-kind="segment"]',
    },
    lifecycle: { root: '[data-lifecycle-layout]', child: 'g[data-node-id] > [data-lifecycle-initial-marker]' },
    tree: { root: '[data-tree-ui]', child: 'g[data-node-id][data-tree-depth]' },
    timeline: { root: '[data-timeline-ui]', child: 'g[data-node-id][data-timeline-at]' },
  };
  const explicit = svg?.getAttribute('data-diagram-type');
  const unavailable = { primaryLabelCheckStatus: 'unavailable' };
  if (!svg || ['erd', 'class', 'waterfall'].some(type => svg.hasAttribute('data-' + type + '-ui'))
    || (explicit !== null && !Object.hasOwn(signatures, explicit))) return unavailable;

  const direct = (element, selector) => element.querySelector(':scope > ' + selector);
  const nodes = Array.from(svg.querySelectorAll('g[data-node-id]'));
  if (!nodes.some(node => direct(node, 'rect.c-mask') && direct(node, 'text[data-node-label]'))) return unavailable;
  const families = Object.entries(signatures).filter(([type, { root, child }]) =>
    explicit === type || svg.matches(root) || svg.querySelector(child));
  if (families.length !== 1) return unavailable;
  const [[diagramType]] = families;
  if (!showcase && diagramType !== 'workflow') return { diagramType };

  const rootMatrix = svg.getScreenCTM()?.inverse();
  const view = svg.viewBox.baseVal;
  if (!rootMatrix || !Number.isFinite(rootMatrix.a) || view.width <= 0 || view.height <= 0) {
    return { diagramType, ...unavailable };
  }
  const canvas = { left: view.x, top: view.y, right: view.x + view.width, bottom: view.y + view.height };
  const primaryLabelCollisions = [];
  const workflowGroupCaptionAdvisories = [];
  let measuredLabels = 0;
  const tolerance = 2;
  const round = value => Math.round(value * 100) / 100;
  const roundBox = box => Object.fromEntries(Object.entries(box).map(([side, value]) => [side, round(value)]));

  function project(box, matrix) {
    const x2 = box.x + box.width;
    const y2 = box.y + box.height;
    const corners = [
      new DOMPoint(box.x, box.y), new DOMPoint(x2, box.y),
      new DOMPoint(box.x, y2), new DOMPoint(x2, y2),
    ].map(point => point.matrixTransform(matrix));
    return {
      left: Math.min(...corners.map(({ x }) => x)),
      top: Math.min(...corners.map(({ y }) => y)),
      right: Math.max(...corners.map(({ x }) => x)),
      bottom: Math.max(...corners.map(({ y }) => y)),
    };
  }

  function obstacle(element, competitor, horizontal = false) {
    if (!element || !visible(element, container)) return null;
    const matrix = element.getScreenCTM();
    if (!matrix) return null;
    let box = element.getBBox();
    if (!box.width || !box.height) {
      if (!box.width && !box.height) return null;
      const css = getComputedStyle(element);
      const inset = css.stroke === 'none' ? 0 : parseFloat(css.strokeWidth) / 2;
      if (!inset) return null;
      box = { x: box.x - inset, y: box.y - inset, width: box.width + inset * 2, height: box.height + inset * 2 };
    }
    return { competitor, horizontal, box: project(box, rootMatrix.multiply(matrix)) };
  }

  function measureText(element) {
    if (!element || !visible(element, container)) return [];
    const children = Array.from(element.children);
    // Renderers use one positioned tspan per wrapped row. Keep these runs
    // distinct even if two rows have been moved onto the same baseline.
    const wrapped = children.length > 1
      && children.every(child => child.matches('tspan[x][y], tspan[x][dy]'))
      && Array.from(element.childNodes).every(child => child.nodeType !== Node.TEXT_NODE || !child.textContent.trim());
    const lines = (wrapped ? children : [element]).flatMap(measureRun);
    if (lines.length) measuredLabels++;
    return lines;
  }

  function measureRun(element) {
    if (!visible(element, container)) return [];
    const screenMatrix = element.getScreenCTM();
    if (!screenMatrix) return [];
    const matrix = rootMatrix.multiply(screenMatrix);
    const horizontal = getComputedStyle(element).writingMode === 'horizontal-tb';
    const baselines = new Map();
    const count = element.getNumberOfChars();
    for (let i = 0; i < count; i++) {
      const extent = element.getExtentOfChar(i);
      if (!extent.width || !extent.height) continue;
      const start = element.getStartPositionOfChar(i);
      const baseline = Math.round((horizontal ? start.y : start.x) * 4) / 4;
      const box = project(extent, matrix);
      const line = baselines.get(baseline);
      if (line) {
        line.left = Math.min(line.left, box.left);
        line.top = Math.min(line.top, box.top);
        line.right = Math.max(line.right, box.right);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else baselines.set(baseline, box);
    }
    return [...baselines.values()];
  }

  function findCollisions(lines, bounds, obstacles, label) {
    const collisions = [];
    for (const [index, rect] of lines.entries()) {
      const evidence = { line: index + 1, coordinateUnit: 'svg', rect: roundBox(rect) };
      for (const { competitor, box, horizontal } of bounds) {
        const spill = {
          left: Math.max(0, box.left - rect.left),
          top: horizontal ? 0 : Math.max(0, box.top - rect.top),
          right: Math.max(0, rect.right - box.right),
          bottom: horizontal ? 0 : Math.max(0, rect.bottom - box.bottom),
        };
        if (Math.max(...Object.values(spill)) > tolerance) {
          collisions.push({ ...evidence, kind: 'spill', competitor, box: roundBox(box), spill: roundBox(spill) });
        }
      }
      const earlierLines = label === undefined ? [] : lines.slice(0, index).map((box, prior) => ({
        box, competitor: 'own-line', competitorLabel: label, competitorLine: prior + 1,
      }));
      for (const { competitor, box, competitorLabel, competitorLine } of [...obstacles, ...earlierLines]) {
        const width = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
        const height = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
        if (width > tolerance && height > tolerance) {
          collisions.push({
            ...evidence, kind: 'overlap', competitor, box: roundBox(box),
            overlapWidth: round(width), overlapHeight: round(height),
            ...(competitorLine === undefined ? {} : { competitorLabel, competitorLine }),
          });
        }
      }
    }
    return collisions;
  }

  function record(target, text, collisions) {
    if (!collisions.length) return;
    const { role, owner, nodeId, label } = text;
    target.push({ role, owner, ...(nodeId === undefined ? {} : { nodeId }), label, collisions });
  }

  const labelOf = element => element.textContent.trim().replace(/\s+/g, ' ');
  const decorations = [
    '[data-semantic-sigil]', '[data-brand-mark]', '[data-change-badge]', '.archify-drilldown-mark',
    '.tree-accent', '.tree-socket', '.tl-accent',
  ];
  const badgeSelector = '[data-change-badge]';
  const canvasBounds = { competitor: 'canvas', box: canvas };
  const cards = [];
  for (const node of nodes) {
    const nodeId = node.getAttribute('data-node-id');
    const card = obstacle(direct(node, 'rect.c-mask'), 'own-card');
    if (!card) continue;
    cards.push({ ...card, competitor: 'node:' + nodeId, element: node });
    if (!showcase) continue;

    const marks = Array.from(node.children).flatMap(element => {
      const selector = decorations.find(selector => element.matches(selector));
      return selector ? [obstacle(element, selector)].filter(Boolean) : [];
    });
    const siblings = [];
    for (const element of node.querySelectorAll(':scope > text')) {
      const lines = measureText(element);
      if (!lines.length) continue;
      const role = element.matches('[data-node-label]') ? 'node-title'
        : element.matches('.tl-time') ? 'timeline-time'
        : element.matches('[data-detail="context"]') ? 'node-context' : 'node-detail';
      const label = labelOf(element);
      record(primaryLabelCollisions, { role, owner: nodeId, nodeId, label },
        findCollisions(lines, [canvasBounds, card], [...marks, ...siblings], label));
      siblings.push(...lines.map((box, index) => ({ competitor: role, competitorLabel: label, competitorLine: index + 1, box })));
    }
  }

  function nextCaption(frame) {
    let label = frame.nextElementSibling;
    if (label?.matches('[data-composition-frame-kind="exception-lane"]')) label = label.nextElementSibling;
    return label?.matches('text') ? label : null;
  }

  const laterCards = label => cards.filter(card =>
    label && (label.compareDocumentPosition(card.element) & Node.DOCUMENT_POSITION_FOLLOWING));

  function checkCaption(element, role, owner, bounds, obstacles, badges = []) {
    const lines = measureText(element);
    if (!lines.length) return;
    const text = { label: labelOf(element), role, owner };
    if (showcase) {
      const marks = badges.map(badge => obstacle(badge, badgeSelector)).filter(Boolean);
      record(primaryLabelCollisions, text,
        findCollisions(lines, [canvasBounds, ...bounds.filter(Boolean)], [...obstacles, ...marks], text.label));
    }
    if (role === 'workflow-group') {
      // Native Workflow node masks paint in document order, after the group
      // captions. An intersection with an earlier card leaves the text visible.
      record(workflowGroupCaptionAdvisories, text, findCollisions(lines, [], laterCards(element)));
    }
  }

  const frameId = element => element.getAttribute('data-composition-frame-id');
  const frames = Array.from(svg.querySelectorAll('[data-graph-role="structural-frame"]'));
  const frameById = new Map(frames.map(element => [frameId(element), element]));
  const ownBadges = group => Array.from(group.querySelectorAll(':scope > ' + badgeSelector));
  if (showcase && diagramType === 'architecture') {
    for (const group of svg.querySelectorAll('[data-graph-role="structural-frame-label"]')) {
      const id = frameId(group);
      checkCaption(direct(group, 'text[data-boundary-label]'), 'architecture-boundary', id, [
        obstacle(frameById.get(id), 'own-frame', true), obstacle(direct(group, 'rect.c-mask'), 'own-label-mask'),
      ], cards, ownBadges(group));
    }
  }
  if (diagramType === 'workflow' || (showcase && diagramType === 'dataflow')) {
    const kinds = diagramType === 'workflow' ? (showcase ? ['lane', 'group'] : ['group']) : ['stage'];
    for (const frame of frames) {
      const kind = frame.getAttribute('data-composition-frame-kind');
      if (!kinds.includes(kind)) continue;
      const label = nextCaption(frame);
      const badge = label?.nextElementSibling;
      checkCaption(label, diagramType + '-' + kind, frameId(frame), [obstacle(frame, 'own-frame', kind === 'group')],
        kind === 'group' ? [] : cards, badge?.matches(badgeSelector) ? [badge] : []);
    }
    if (showcase && diagramType === 'workflow') {
      for (const [index, chip] of Array.from(svg.querySelectorAll('rect.phase-chip')).entries()) {
        const label = nextCaption(chip);
        const badge = label?.nextElementSibling;
        checkCaption(label, 'workflow-phase', String(index), [obstacle(chip, 'phase-chip')],
          cards, badge?.matches(badgeSelector) ? [badge] : []);
      }
    }
  }
  if (showcase && diagramType === 'sequence') {
    for (const group of svg.querySelectorAll('[data-graph-role="segment-label"]')) {
      const id = group.getAttribute('data-segment-id');
      checkCaption(direct(group, 'text'), 'sequence-segment', id, [
        obstacle(frameById.get(id), 'own-frame', true), obstacle(direct(group, 'rect.c-mask'), 'own-label-mask'),
      ], cards, ownBadges(group));
    }
    for (const group of svg.querySelectorAll('g[data-edge-from][data-edge-to]')) {
      const id = group.getAttribute('data-edge-id')
        ?? [group.getAttribute('data-edge-from'), group.getAttribute('data-edge-to')].join('>');
      checkCaption(direct(group, 'text[data-detail="context"]'), 'sequence-note', id, [
        obstacle(direct(group, '[data-graph-role="message-note-background"]'), 'note-mask'),
      ], cards);
    }
  }
  if (showcase && diagramType === 'timeline') {
    for (const group of svg.querySelectorAll('g[data-timeline-lane]')) {
      const label = direct(group, 'text');
      checkCaption(label, 'timeline-lane', group.getAttribute('data-timeline-lane'), [
        obstacle(direct(group, 'rect.tl-lane'), 'own-frame'),
      ], laterCards(label), ownBadges(group));
    }
  }

  return {
    diagramType,
    primaryLabelCheckStatus: showcase ? (measuredLabels > 0 ? 'checked' : 'unavailable') : undefined,
    primaryLabelCollisions,
    workflowGroupCaptionAdvisories,
  };
}

// Serialized into Chromium. Include visible fine text and nested font changes
// independently of the projected-text gate.
export function displayedTextByRole(svg, visible) {
  const minima = { nodeTitle: null, sublabel: null, tag: null, edgeLabel: null, region: null, legend: null };
  const region = [
    '[data-boundary-label]', '[data-domain-label]', '[data-graph-role="structural-frame-label"]',
    '[data-graph-role="segment-label"]', '[data-timeline-lane] > text', '[data-graph-role="structural-frame"] + text',
  ].join(', ');
  for (const run of svg.querySelectorAll('text, tspan')) {
    if (![...run.childNodes].some(child => child.nodeType === 3 && child.nodeValue.trim())) continue;
    const text = run.closest('text');
    if (!text || text.matches('[data-node-step]') || !visible(run, svg)) continue;
    const role = text.closest('[data-legend]') ? 'legend'
      : text.closest('[data-edge-from][data-edge-to]') ? 'edgeLabel'
      : text.matches('[data-node-label]') ? 'nodeTitle'
      : text.closest(region) ? 'region'
      : text.closest('[data-node-id]') ? (text.closest('[data-detail="fine"]') ? 'tag' : 'sublabel')
      : null;
    if (!role) continue;
    const matrix = run.getScreenCTM();
    if (!matrix) continue;
    const px = parseFloat(getComputedStyle(run).fontSize) * Math.hypot(matrix.c, matrix.d);
    if (px > 0 && Number.isFinite(px)) minima[role] = Math.min(minima[role] ?? Infinity, px);
  }
  return minima;
}
