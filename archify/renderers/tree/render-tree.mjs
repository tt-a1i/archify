import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, textUnits } from '../shared/utils.mjs';
import { measureGlyphs } from '../shared/glyph-fit.mjs';
import { identifierLines } from '../shared/wrapped-lines.mjs';
import { loadDiagram, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { bestComposition, compositionCost } from '../shared/composition-choice.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { throwDiagnosticError, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { legendFootprint, measureLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { nodeTextFit } from '../shared/text-fit.mjs';
import { DESKTOP_FIXED_VERTICAL_CHROME_PX, DESKTOP_READABILITY_VIEWPORT, meetsDesktopReadabilityFloor,
  MIN_PROJECTED_NODE_TEXT_PX, predictedFixedWidthOverflow, projectedNodeTextPx } from '../shared/desktop-readability.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeLegendEntries, changeNodeAttrs, changeReviewFor, isChangeMarked, nodeChangeBadgePos, renderChangeBadge, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { asArray, polylineSegments, rectsOverlap, routePointsValue, segmentIntersectsRect } from '../shared/geometry.mjs';
import { CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS, connectorJunctions, connectorPath, renderConnectorJunctions } from '../shared/connector-style.mjs';

import { sameEntry } from '../shared/path-semantics.mjs';
import { addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, parentCandidates,
  referenceProbe, referenceSceneSize } from '../shared/reference-repair.mjs';

let graphemeSegmenter;
const MAX_COMPARISON_NODES = 48;

function clearBranches({ nodes, edges }) {
  return !nodes.some((node, i) => nodes.slice(i + 1).some(other => rectsOverlap(node, other)))
    && edges.every(({ from, to, points }) => polylineSegments(points).every(segment =>
      nodes.every(node => node.id === from || node.id === to || !segmentIntersectsRect(segment, node))));
}

function checkTree(tree, { template, sourceEvidence }, svg) {
  return checkRenderOutputHtml(template ? renderDiagramHtml({
    template, diagramType: 'tree', diagram: tree, meta: tree.meta, cards: tree.cards, sourceEvidence, svg,
  }) : svg);
}

export function compileTree(tree, {
  template, sourceEvidence, qualityProfile = tree.meta?.quality_profile, discoverFixes = true,
  stackLeafPairs = false, splitLeafRun, measureText = textUnits,
} = {}) {
  const verifyReference = referenceProbe(tree, 'nodes', compileTree,
    { template, sourceEvidence, qualityProfile, discoverFixes, measureText });
  const locale = tree.meta.locale;
  const direction = tree.layout?.direction === 'right' ? 'right' : 'down';
  const down = direction === 'down';
  const authoredCanvas = Array.isArray(tree.meta?.viewBox);
  const READER_MIN_TEXT = 10;

  const layout = {
    margin: 32,
    top: 64,
    // Sibling gap and generation gap. A downward tree needs room under each
    // parent for its toggle and the elbow; a rightward one needs room beside it.
    gapX: tree.layout?.gapX ?? (direction === 'down' ? 28 : 48),
    gapY: tree.layout?.gapY ?? (direction === 'down' ? 56 : 18),
    nodeW: tree.layout?.nodeW ?? 140,
    nodeMaxW: tree.layout?.nodeMaxW ?? (direction === 'down' ? 220 : 200),
    padX: 14,
    padY: 12,
    labelFont: 13,
    labelLine: 17,
    sublabelFont: 11,
    sublabelLine: 14,
    rootLabelFont: 14.5,
    toggleR: 7.5,
  };

  // ---- Structure -----------------------------------------------------------------
  // The hierarchy is exactly what the author declared: one root, and every other
  // node names its parent. Nothing is inferred, so a missing parent, a cycle, or
  // a second root is refused rather than silently attached somewhere.
  function validateStructure() {
    const problems = [];
    const details = [];
    const fail = (code, message, subject, evidence, supportedFixes) => {
      problems.push(message);
      details.push({ code, severity: 'error', message, subject: { diagramType: 'tree', ...subject }, evidence, supportedFixes });
    };
    const nodes = asArray(tree.nodes);
    const byId = new Map();
    const duplicateIds = new Set();
    const nodeIndex = new Map(nodes.map((node, index) => [node, index]));
    for (const [index, node] of nodes.entries()) {
      if (byId.has(node.id)) {
        duplicateIds.add(node.id);
        fail('tree/duplicate-id', `Node id "${node.id}" is declared twice.`, { path: `/nodes/${index}/id` }, { id: node.id }, ['Give every node a unique id.']);
      }
      byId.set(node.id, node);
    }
    const findParentCandidates = parentCandidates(byId, duplicateIds, referenceSceneSize(tree));
    for (const [index, node] of nodes.entries()) {
      if (node.parent !== undefined && !byId.has(node.parent)) {
        const candidates = findParentCandidates(node);
        const evidence = { parent: node.parent, candidates };
        const supportedFixes = ['Check the source hierarchy and name its declared parent.'];
        fail('tree/missing-parent', `Node "${node.id}" names parent "${node.parent}", which is not declared.`,
          { path: `/nodes/${index}/parent`, nodeId: node.id }, evidence, supportedFixes);
      }
    }
    const roots = nodes.filter((node) => node.parent === undefined);
    if (roots.length !== 1) {
      fail('tree/root-count', roots.length
        ? `A tree has one root, but ${roots.length} nodes have no parent: ${roots.map((node) => `"${node.id}"`).join(', ')}.`
        : 'A tree has one root, but every node names a parent.',
      { path: '/nodes' }, { roots: roots.map((node) => node.id) },
      roots.length ? ['Give all but one of these nodes a parent.', 'Add a single root that the top-level nodes name as parent.'] : ['Remove parent from the root node.']);
    }
    // Walk each parent chain until it ends, repeats or reaches an ambiguous ID.
    const reported = new Set();
    const settled = new Set();
    for (const node of nodes) {
      const chain = [];
      const chainIndex = new Map();
      let current = node;
      while (current && current.parent !== undefined && !settled.has(current) && !chainIndex.has(current)
        && !duplicateIds.has(current.id) && !duplicateIds.has(current.parent)) {
        chainIndex.set(current, chain.length);
        chain.push(current);
        current = byId.get(current.parent);
      }
      for (const entry of chain) settled.add(entry);
      if (!chainIndex.has(current)) continue;
      const declarations = chain.slice(chainIndex.get(current));
      const key = declarations[0];
      if (reported.has(key)) continue;
      reported.add(key);
      const cycle = declarations.map(({ id }) => id);
      const parentPaths = declarations.map((entry) => `/nodes/${nodeIndex.get(entry)}/parent`);
      fail('tree/cycle', `Parent links form a cycle: ${[...cycle, cycle[0]].map((id) => `"${id}"`).join(' -> ')}.`,
        { path: parentPaths[0], nodeId: cycle[0] }, { cycle, parentPaths },
        ['Check the source hierarchy and correct the parent of the affected cycle member.']);
    }
    if (problems.length) {
      if (discoverFixes) {
        const missingParents = details.filter(({ code }) => code === 'tree/missing-parent');
        const repeated = addReferenceBundles(tree, 'nodes', missingParents, {
          role: 'parent', verifiedField: 'verifiedParentId', verifyReference,
          reference: ({ evidence }) => ({ id: evidence.parent }),
        });
        for (const diagnostic of missingParents) {
          if (repeated.has(diagnostic)) continue;
          const { subject: { path }, evidence } = diagnostic;
          const index = Number(path.split('/')[2]);
          if (verifyReference(evidence.candidates, index, 'parent')) {
            const [id] = evidence.candidates;
            evidence.verifiedParentId = id;
            addVerifiedSceneRepair(tree, [diagnostic], {
              kind: 'source-confirmed-reference',
              changes: [{ op: Object.hasOwn(tree.nodes[index], 'parent') ? 'replace' : 'add', path, value: id }],
              condition: `If ${JSON.stringify(id)} is the intended parent in the source hierarchy, `,
            });
          }
        }
      }
      throwDiagnosticProblems('Tree structure validation failed', problems, { code: 'tree/structure', subject: { diagramType: 'tree' }, diagnostics: details });
    }
    return { byId, root: roots[0] };
  }

  const { root: authoredRoot } = validateStructure();

  const childrenOf = new Map(asArray(tree.nodes).map((node) => [node.id, []]));
  for (const node of asArray(tree.nodes)) if (node.parent !== undefined) childrenOf.get(node.parent).push(node.id);

  // ---- Measurement ---------------------------------------------------------------
  // Labels wrap at word boundaries (CJK at any character) inside a bounded box,
  // so a long name grows the node downward instead of overflowing or being cut.
  const ADVANCE = nodeTextFit.widthFactor;

  const CJK_GRAPHEME_RE = /^[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u;

  function tokenizeTreeLabel(text) {
    graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const tokens = [];
    let word = '';
    let inTrailingSpace = false;
    for (const { segment } of graphemeSegmenter.segment(String(text))) {
      const isSpace = /^\s+$/u.test(segment);
      if (!isSpace && CJK_GRAPHEME_RE.test(segment)) {
        if (word) { tokens.push(word); word = ''; inTrailingSpace = false; }
        tokens.push(segment);
      } else if (isSpace) {
        if (word) { word += segment; inTrailingSpace = true; }
        else if (tokens.length && /^\s+$/u.test(tokens[tokens.length - 1])) tokens[tokens.length - 1] += segment;
        else tokens.push(segment);
      } else {
        if (inTrailingSpace) { tokens.push(word); word = ''; inTrailingSpace = false; }
        word += segment;
      }
    }
    if (word) tokens.push(word);
    return tokens.length ? tokens : [String(text)];
  }

  const lineLimit = (font, maxWidth) => Math.max(4, maxWidth / (font * ADVANCE));

  function wrapText(text, font, maxWidth) {
    const limit = lineLimit(font, maxWidth);
    if (measureText(text) <= limit) return [text];
    // Prefer whole words (including file extensions). Only open up path
    // separators when the token cannot fit on a line of its own.
    const tokens = tokenizeTreeLabel(text).flatMap(token => measureText(token.trimEnd()) <= limit
      ? [token] : token.split(/(?<=[/.·])(?=\S)/u));
    const lines = [];
    let current = '';
    for (const token of tokens) {
      if (measureText((current + token).trimEnd()) <= limit) {
        current += token;
        continue;
      }
      if (current.trim()) lines.push(current.trimEnd());
      current = token.trimStart();
      const trimmed = current.trimEnd();
      if (measureText(trimmed) > limit) {
        const trailing = current.slice(trimmed.length);
        graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        let piece = '';
        let pieceUnits = 0;
        for (const { segment } of graphemeSegmenter.segment(trimmed)) {
          const segUnits = measureText(segment);
          if (piece && pieceUnits + segUnits > limit) {
            lines.push(piece);
            piece = segment;
            pieceUnits = segUnits;
          } else {
            piece += segment;
            pieceUnits += segUnits;
          }
        }
        current = piece + trailing;
      }
    }
    if (current.trim()) lines.push(current.trimEnd());
    return lines;
  }

  const depthOf = new Map();
  (function assignDepth(id, depth) {
    depthOf.set(id, depth);
    for (const child of childrenOf.get(id)) assignDepth(child, depth + 1);
  }(authoredRoot.id, 0));

  // Compact leaf runs (going down only): three or more consecutive leaf
  // children of one parent are stacked as an indented list under it instead of
  // being spread across the row. A wide fan of leaves is what makes a real
  // hierarchy (a repository, a capability map) far wider than any screen; a list
  // keeps it readable at the same scale. The first layout keeps shorter runs
  // and branch nodes in horizontal rows.
  const STACK_GAP = 10;
  const stackOf = new Map();
  const groupsOf = new Map();
  // Keep the rightward outline available to automatic trees with mixed children.
  const allowMixedLeafPairs = qualityProfile === 'showcase' && tree.layout?.direction === 'down';
  let hasPureLeafPair = false;
  let hasMixedLeafPair = false;
  for (const [id, children] of childrenOf) {
    const groups = [];
    const purePair = children.length === 2;
    const allowLeafPair = purePair
      ? Boolean(stackLeafPairs)
      : stackLeafPairs === 'mixed' && allowMixedLeafPairs;
    const stackMinimum = allowLeafPair ? 2 : 3;
    let run = [];
    const flush = () => {
      if (run.length === 2) {
        if (purePair) hasPureLeafPair = true;
        else if (allowMixedLeafPairs) hasMixedLeafPair = true;
      }
      if (down && splitLeafRun && run[0] === splitLeafRun) {
        const middle = Math.ceil(run.length / 2);
        groups.push({ stack: run.slice(0, middle) }, { stack: run.slice(middle) });
      } else if (down && run.length >= stackMinimum) groups.push({ stack: run });
      else for (const child of run) groups.push({ single: child });
      run = [];
    };
    for (const child of children) {
      if (childrenOf.get(child).length) {
        flush();
        groups.push({ single: child });
      } else run.push(child);
    }
    flush();
    // A list that is a parent's only child group drops its spine from inside
    // the parent's box, clear of the rounded corner; one beside other children
    // hangs off the shared crossbar.
    for (const group of groups) {
      if (!group.stack) continue;
      group.spineOffset = groups.length === 1 ? 22 : 12;
      group.indent = group.spineOffset + 16;
    }
    groupsOf.set(id, groups);
    for (const group of groups) if (group.stack) for (const child of group.stack) stackOf.set(child, group);
  }

  // Width: a label wraps only when it must, and then at the narrowest width
  // that keeps the same number of lines, so a long name becomes a balanced
  // two-line box instead of one wide box beside narrow siblings.
  const measured = new Map(asArray(tree.nodes).map((node) => {
    const isRoot = node.id === authoredRoot.id;
    const labelFont = isRoot ? layout.rootLabelFont : layout.labelFont;
    const labelAdvance = labelFont * ADVANCE * 1.06;
    const stacked = stackOf.has(node.id);
    // Verified source badges occupy the top-right 18px of a card. Give sourced
    // nodes a separate header so centred and wrapped labels never sit under it;
    // diagrams without sources retain their existing geometry.
    const evidenceHeader = sourceEvidence?.nodes?.[node.id]?.length ? 18 : 0;
    const changeMinW = isChangeMarked(node) && down && node.parent !== undefined && !stacked
      ? (evidenceHeader ? 136 : 112)
      : 0;
    // Text wraps between words, never inside one: the longest single word may
    // widen a node past nodeMaxW (up to half again), and only a word longer
    // than that is split.
    const longestWord = Math.max(...String(node.label).split(/\s+/).map((word) => measureText(word) * labelAdvance));
    const floor = Math.max(layout.nodeW, changeMinW, Math.ceil(longestWord + layout.padX * 2 + 2));
    const cap = Math.ceil(Math.min(layout.nodeMaxW * 1.5, Math.max(floor, layout.nodeMaxW)));
    const linesAt = (width) => ({
      label: wrapText(node.label, labelFont * 1.06, width - layout.padX * 2),
      sublabel: node.sublabel ? wrapText(node.sublabel, layout.sublabelFont, width - layout.padX * 2) : [],
    });
    const natural = Math.ceil(Math.max(measureText(node.label) * labelAdvance, node.sublabel ? measureText(node.sublabel) * layout.sublabelFont * ADVANCE : 0) + layout.padX * 2 + 2);
    // A stacked list shares one width anyway, so its entries are not balanced.
    let width = Math.min(cap, Math.max(floor, natural));
    const target = linesAt(width);
    for (let candidate = floor; !stacked && candidate < width; candidate += 4) {
      const lines = linesAt(candidate);
      if (lines.label.length <= target.label.length && lines.sublabel.length <= target.sublabel.length) {
        width = candidate;
        break;
      }
    }
    const { label: labelLines, sublabel: sublabelLines } = linesAt(width);
    const contentHeight = labelLines.length * layout.labelLine + (sublabelLines.length ? 4 + sublabelLines.length * layout.sublabelLine : 0);
    return [node.id, { ...node, isRoot, labelFont, labelLines, sublabelLines, width, height: Math.ceil(layout.padY * 2 + evidenceHeader + contentHeight), contentHeight, evidenceHeader, depth: depthOf.get(node.id), stacked }];
  }));

  // A stacked run reads as one list: one width, one row height.
  for (const group of new Set(stackOf.values())) {
    const members = group.stack.map((id) => measured.get(id));
    group.width = Math.max(...members.map((node) => node.width));
    group.rowH = Math.max(...members.map((node) => node.height));
    for (const node of members) measured.set(node.id, { ...node, width: group.width, height: group.rowH });
  }

  // ---- Layout --------------------------------------------------------------------
  // Every generation shares one band (a row going down, a column going right),
  // sized by its largest node, so siblings and cousins line up. Positions never
  // depend on collapse state, so expanding or collapsing a branch leaves every
  // visible node where the reader last saw it.
  const breadthSize = (node) => (down ? node.width : node.height);
  const depthSize = (node) => (down ? node.height : node.width);
  const breadthGap = down ? layout.gapX : layout.gapY;
  const CENTER_SNAP = 24;

  const maxDepth = Math.max(...[...measured.values()].map((node) => node.depth));
  const bandSize = Array.from({ length: maxDepth + 1 }, () => 0);
  for (const node of measured.values()) if (!node.stacked) bandSize[node.depth] = Math.max(bandSize[node.depth], depthSize(node));

  // Nodes of one generation share their band's size along the depth axis (the
  // same height going down, the same width going right), so a generation reads
  // as one even row or column instead of a ragged one.
  for (const [id, node] of measured) {
    if (node.stacked) continue;
    measured.set(id, down ? { ...node, height: bandSize[node.depth] } : { ...node, width: bandSize[node.depth] });
  }

  function balanceLines(text, lines, limit) {
    if (lines.length < 2 || !/\s/u.test(text)) return lines;
    // Keep the allocated line count. A wider shared column may otherwise
    // collapse a caption into a single long line or split a file extension.
    const balanced = identifierLines(text, Math.min(limit, textUnits(text) - 1), lines.length)
      .map(line => line.trim());
    if (balanced.length !== lines.length || balanced.some(line => !line || measureText(line) > limit)) return lines;
    if (balanced.join(' ') === text && lines.join(' ') !== text) return balanced;
    const longest = parts => Math.max(...parts.map(measureText));
    return longest(balanced) < longest(lines) ? balanced : lines;
  }

  // Shared columns and stacks may now have room to keep a token together.
  for (const node of measured.values()) {
    const available = node.width - layout.padX * 2;
    node.labelLines = balanceLines(node.label, node.labelLines, lineLimit(node.labelFont * 1.06, available));
    node.sublabelLines = balanceLines(node.sublabel, node.sublabelLines, lineLimit(layout.sublabelFont, available));
  }

  const groupSpan = (group) => (group.stack ? group.indent + group.width : span.get(group.single));
  const groupsSpan = (groups) => groups.reduce((sum, group, index) => sum + groupSpan(group) + (index ? breadthGap : 0), 0);
  const span = new Map();
  function measureSpan(id) {
    for (const child of childrenOf.get(id)) measureSpan(child);
    span.set(id, Math.max(breadthSize(measured.get(id)), groupsSpan(groupsOf.get(id))));
  }

  // For a downward tree without stacked lists, adjacent subtrees can
  // share horizontal space at different depths. Preserve declaration order in
  // every shared row and reserve each row's full span between its outer nodes.
  const rowCenter = new Map();
  function measureRows(id) {
    const children = groupsOf.get(id);
    const rows = [];
    const childCenters = [];
    for (const group of children) {
      const child = measureRows(group.single);
      let offset = rows.length ? rows[0][1] + breadthGap - child.rows[0][0] : 0;
      for (let row = 1; row < Math.min(rows.length, child.rows.length); row++) {
        offset = Math.max(offset, rows[row][1] + breadthGap - child.rows[row][0]);
      }
      group.offset = offset;
      childCenters.push(offset + child.center);
      child.rows.forEach(([left, right], row) => {
        const other = rows[row];
        rows[row] = other ? [other[0], right + offset] : [left + offset, right + offset];
      });
    }
    const half = breadthSize(measured.get(id)) / 2;
    const midpoint = childCenters.length ? (childCenters[0] + childCenters.at(-1)) / 2 : half;
    // Align with a near-centred child to keep its stem straight.
    const center = childCenters.slice(1, -1).find((child) => Math.abs(child - midpoint) < CENTER_SNAP) ?? midpoint;
    rows.unshift([center - half, center + half]);
    const left = Math.min(...rows.map(([start]) => start));
    for (const group of children) group.offset -= left;
    const result = { center: center - left, rows: rows.map(([start, end]) => [start - left, end - left]) };
    rowCenter.set(id, result.center);
    return result;
  }
  const edges = asArray(tree.nodes).filter((node) => node.parent !== undefined).map((node, index) => ({
    from: node.parent,
    to: node.id,
    index,
    ...(node.change === 'added' || node.change === 'removed' ? { change: node.change } : {}),
  }));
  const changeReview = changeReviewFor({ nodes: asArray(tree.nodes), edges });
  const legendEntries = changeLegendEntries(changeReview, tree.meta?.legend, locale);

  function automaticCanvasHeight(contentBottom, width) {
    const legendHeight = legendEntries.length
      ? 34 + legendFootprint(legendEntries, { width: Math.max(1, width - layout.margin * 2), fontSize: 11 }).extraHeight
      : 0;
    return Math.max(240, Math.ceil(contentBottom + layout.margin + legendHeight));
  }

  function placeTree(depthGap, fixedViewBox, compactRows) {
    const bandStart = [];
    bandSize.reduce((offset, size, depth) => {
      bandStart[depth] = offset;
      return offset + size + depthGap;
    }, down ? layout.top : layout.margin);

    function centerOf(id) {
      const node = placed.get(id);
      return down ? node.x + node.width / 2 : node.y + node.height / 2;
    }

    // A tall rightward tree reads as an outline. Starting each branch at its
    // first child keeps the root and first path near the start of page scroll.
    const rightWidth = bandStart.at(-1) + bandSize.at(-1) + layout.margin + layout.toggleR + 4;
    const topAligned = !down && !fixedViewBox
      && layout.top + span.get(authoredRoot.id) + layout.margin > rightWidth;

    const placed = new Map();
    // Where a group meets its parent's crossbar: a single child at its centre, a
    // stacked run at its spine.
    const attachOf = (group) => (group.stack ? group.spine : centerOf(group.single));
    function place(id, start) {
      const node = measured.get(id);
      const groups = groupsOf.get(id);
      if (compactRows) {
        for (const group of groups) place(group.single, start + group.offset);
        const x = start + rowCenter.get(id) - node.width / 2;
        placed.set(id, { ...node, x: Math.round(x), y: Math.round(bandStart[node.depth]), toggleAt: null });
        return;
      }
      // A parent whose only children are one stacked run sits at the run's left
      // edge, with the spine dropping straight out of it.
      const onlyStack = groups.length === 1 && groups[0].stack;
      let cursor = onlyStack ? start : start + (span.get(id) - groupsSpan(groups)) / 2;
      for (const group of groups) {
        if (group.stack) {
          group.spine = cursor + group.spineOffset;
          let y = bandStart[node.depth + 1];
          for (const child of group.stack) {
            const leaf = measured.get(child);
            placed.set(child, { ...leaf, x: Math.round(cursor + group.indent), y: Math.round(y) });
            y += leaf.height + STACK_GAP;
          }
        } else place(group.single, cursor);
        cursor += groupSpan(group) + breadthGap;
      }
      let center = groups.length ? (attachOf(groups[0]) + attachOf(groups.at(-1))) / 2 : start + span.get(id) / 2;
      // A middle child a few px off the midpoint would put a small jog in the
      // stem; the parent sits exactly over it instead.
      const half = breadthSize(node) / 2;
      const middle = groups.slice(1, -1).map(attachOf)
        .find((attach) => Math.abs(attach - center) < CENTER_SNAP && attach - half >= start && attach + half <= start + span.get(id));
      if (middle !== undefined) center = middle;
      if (topAligned && groups.length) center = attachOf(groups[0]);
      // A mixed leaf stack attaches at its spine, to the left of the cards. Its
      // midpoint can pull a wide parent into the preceding sibling's span.
      if (topAligned || down && !fixedViewBox) {
        center = Math.max(start + half, Math.min(start + span.get(id) - half, center));
      }
      const breadth = onlyStack ? start : center - breadthSize(node) / 2;
      // A row going down centres each node in its band; a column going right
      // left-aligns them so every link into the column has the same stub.
      const depth = bandStart[node.depth] + (down ? (bandSize[node.depth] - depthSize(node)) / 2 : 0);
      const [x, y] = down ? [breadth, depth] : [depth, breadth];
      placed.set(id, { ...node, x: Math.round(x), y: Math.round(y), toggleAt: onlyStack ? Math.round(groups[0].spine) : null });
    }
    place(authoredRoot.id, down ? layout.margin : layout.top);

    const all = asArray(tree.nodes).map((node) => placed.get(node.id));
    const toggleSpace = layout.toggleR + 4;
    const contentBottom = Math.ceil(Math.max(...all.map((node) => node.y + node.height)) + (down ? toggleSpace : 0));
    const width = Math.max(320, Math.ceil(Math.max(...all.map((node) => node.x + node.width)) + layout.margin + (down ? 0 : toggleSpace)));
    const height = automaticCanvasHeight(contentBottom, width);
    return { depthGap, bandStart, placed, all, contentBottom, viewBox: fixedViewBox ?? [width, height] };
  }

  function chooseTreePlacement(fixedViewBox) {
    // Stacked lists extend across depths and need the full subtree span.
    const compactRows = down && !stackOf.size && !fixedViewBox;
    if (compactRows) measureRows(authoredRoot.id);
    else measureSpan(authoredRoot.id);

    const initial = placeTree(down ? layout.gapY : layout.gapX, fixedViewBox, compactRows);
    if (down || fixedViewBox || tree.layout?.gapX !== undefined || maxDepth === 0) return initial;

    if (meetsDesktopReadabilityFloor(initial.viewBox, minimumFont, READER_MIN_TEXT)) return initial;
    // Leave enough room for the toggle and elbow. Recheck the aspect ratio at
    // each gap because narrowing can switch the canvas to the legacy budget.
    for (let gap = layout.gapX - 1; gap >= 24; gap -= 1) {
      const candidate = placeTree(gap, fixedViewBox, compactRows);
      if (meetsDesktopReadabilityFloor(candidate.viewBox, minimumFont, READER_MIN_TEXT)) return candidate;
    }
    return initial;
  }

  const minimumFont = Math.min(...[...measured.values()].map(node => node.sublabelLines.length ? layout.sublabelFont : node.labelFont));
  const { depthGap, bandStart, placed, all, contentBottom, viewBox } = chooseTreePlacement(tree.meta?.viewBox);
  const readable = meetsDesktopReadabilityFloor(viewBox, minimumFont, READER_MIN_TEXT);

  const automaticDown = qualityProfile === 'showcase' && down && !authoredCanvas && !stackLeafPairs && !splitLeafRun
    && !Object.keys(tree.layout ?? {}).some(key => key !== 'direction');
  function balancedLeafStacks() {
    const chrome = Object.values(DESKTOP_FIXED_VERTICAL_CHROME_PX).reduce((sum, px) => sum + px, 0);
    if (all.length > MAX_COMPARISON_NODES || viewBox[1] * READER_MIN_TEXT / minimumFont <= DESKTOP_READABILITY_VIEWPORT.height - chrome) return;
    // Only the stack reaching the bottom can shorten this drawing. Try it
    // once, preserving two contiguous lists of at least three siblings each.
    const last = all.reduce((a, b) => a.y + a.height >= b.y + b.height ? a : b);
    const group = stackOf.get(last.id);
    if (!group || group.stack.length < 6) return;
    try {
      return withIsolatedDiagnosticRecording(() => {
        const candidate = compileTree(tree, { template, sourceEvidence, qualityProfile, measureText,
          discoverFixes: false, splitLeafRun: group.stack[0] });
        const report = candidate.buildLayoutReport();
        const [width, height] = report.viewBox;
        if (!candidate.readable || height + group.rowH > viewBox[1]
            || projectedNodeTextPx(minimumFont, width) < MIN_PROJECTED_NODE_TEXT_PX || !clearBranches(report)) return;
        const checked = checkTree(tree, { template, sourceEvidence }, candidate.renderSvg());
        if (checked.ok && !checked.composition.issues.length) return candidate;
      });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
    }
  }
  if (automaticDown && readable) {
    const balanced = balancedLeafStacks();
    if (balanced) return balanced;
  }
  if (automaticDown && !readable) {
    const legend = legendFootprint(legendEntries, { width: Infinity, fontSize: 11 });
    function fitsNarrower(candidate) {
      const { viewBox: frame } = candidate.buildLayoutReport();
      return frame[0] < viewBox[0]
        && meetsDesktopReadabilityFloor(frame, minimumFont, READER_MIN_TEXT)
        && legend.minWidth <= frame[0] - 2 * layout.margin;
    }

    // Compact leaf-only pairs first so trees that already fit keep their
    // wide-layout aspect ratio; stack mixed pairs only if still unreadable.
    if (hasPureLeafPair) {
      const candidate = compileTree(tree, { template, sourceEvidence, qualityProfile, discoverFixes, measureText, stackLeafPairs: true });
      if (fitsNarrower(candidate)) return candidate;
    }
    if (hasMixedLeafPair) {
      const candidate = compileTree(tree, { template, sourceEvidence, qualityProfile, discoverFixes, measureText, stackLeafPairs: 'mixed' });
      if (fitsNarrower(candidate)) return candidate;
    }

    // A fan of wide subtrees may have no more leaf lists to compact. An
    // automatic tree can use the same hierarchy as a scrollable outline.
    if (tree.layout?.direction === undefined) {
      try {
        const candidate = compileTree({ ...tree, layout: { direction: 'right' } },
          { template, sourceEvidence, qualityProfile, discoverFixes, measureText });
        if (fitsNarrower(candidate)) return candidate;
      } catch {
        // A failed optional placement leaves the original layout in place.
      }
    }
  }

  function legendLayout([width, height]) {
    return {
      x: layout.margin, baselineY: height - 16, width: width - layout.margin * 2,
      fontSize: 11, minTitleY: contentBottom + 8, diagramType: 'tree',
    };
  }

  // ---- Edges ---------------------------------------------------------------------
  // One elbow per parent-child link: out of the parent's toggle side, across at
  // the midpoint of the generation gap, and into the child. Siblings share the
  // stem and the crossbar, which is how a containment tree is read. A stacked
  // child is reached along its run's spine and enters from the left.
  // Round-off can put the centre of the child just off the parent's.
  // Align the entire stem (including the toggle) with that child's centre.
  const stemX = new Map();
  if (down) for (const { from, to } of edges) {
    const parent = placed.get(from);
    const child = placed.get(to);
    if (child.stacked) continue;
    const x = child.x + child.width / 2;
    if (Math.abs(parent.x + parent.width / 2 - x) < 2) stemX.set(from, x);
  }
  function edgeStart(parent) {
    if (!down) return [parent.x + parent.width, parent.y + parent.height / 2];
    return [parent.toggleAt ?? stemX.get(parent.id) ?? parent.x + parent.width / 2, parent.y + parent.height];
  }
  function edgePoints(parent, child) {
    const start = edgeStart(parent);
    if (down && child.stacked) {
      const spine = stackOf.get(child.id).spine;
      const end = [child.x, child.y + child.height / 2];
      if (parent.toggleAt !== null) return [start, [start[0], end[1]], end];
      const midY = bandStart[child.depth] - depthGap / 2;
      return [start, [start[0], midY], [spine, midY], [spine, end[1]], end];
    }
    if (down) {
      const end = [child.x + child.width / 2, child.y];
      const midY = bandStart[child.depth] - depthGap / 2;
      if (start[0] === end[0]) return [start, end];
      return [start, [start[0], midY], [end[0], midY], end];
    }
    const end = [child.x, child.y + child.height / 2];
    const midX = bandStart[child.depth] - depthGap / 2;
    // Rounding just the straight branch would cut across the crossbar.
    if (Math.abs(start[1] - end[1]) < 2) return [start, [end[0], start[1]]];
    return [start, [midX, start[1]], [midX, end[1]], end];
  }

  for (const edge of edges) {
    edge.points = edgePoints(placed.get(edge.from), placed.get(edge.to));
  }

  function ancestorsOf(id) {
    const chain = [];
    for (let current = placed.get(id); current?.parent !== undefined; current = placed.get(current.parent)) chain.push(current.parent);
    return chain;
  }

  function descendantCount(id) {
    return childrenOf.get(id).reduce((sum, child) => sum + 1 + descendantCount(child), 0);
  }

  // ---- Canvas checks -------------------------------------------------------------
  if (authoredCanvas) {
    const [width, height] = viewBox;
    const inset = layout.margin / 2;
    const fitsWidth = (node, w) => node.x >= 0 && node.x + node.width + inset <= w;
    const fitsCanvas = (node, [w, h]) => fitsWidth(node, w) && node.y >= 0 && node.y + node.height <= h - inset;
    const outside = all.filter(node => !fitsCanvas(node, viewBox));
    if (outside.length) {
      const legend = legendFootprint(legendEntries, { width: Infinity, fontSize: 11 });
      const minLegendWidth = legend.minWidth + layout.margin * 2;
      const requiredNodeWidth = Math.ceil(Math.max(0, ...all.map(node => node.x + node.width + inset)));
      const newWidth = width >= minLegendWidth && all.every(node => fitsWidth(node, width))
        ? width : Math.max(width, requiredNodeWidth, minLegendWidth);
      let newHeight = all.every(node => fitsCanvas(node, [newWidth, height]))
        ? height : Math.max(height, Math.ceil(contentBottom + inset));
      if (legendEntries.length) {
        const { extraHeight } = legendFootprint(legendEntries, legendLayout([newWidth, newHeight]));
        // The legend's top is 46px plus its extra rows above the canvas bottom.
        // Leave another 8px between the content and the legend.
        newHeight = Math.max(newHeight, Math.ceil(contentBottom + 54 + extraHeight));
      }
      const candidate = [newWidth, newHeight];
      const fitsResize = candidate.every(Number.isFinite)
        && all.every(node => fitsCanvas(node, candidate))
        && measureLegend(legendEntries, { ...legendLayout(candidate), unfit: 'hide' }) !== null;
      const showcase = qualityProfile === 'showcase';
      const fixes = fitsResize && (!showcase || (projectedNodeTextPx(minimumFont, newWidth) >= MIN_PROJECTED_NODE_TEXT_PX
        && !predictedFixedWidthOverflow({ viewBoxWidth: newWidth, viewBoxHeight: newHeight })))
        ? [`Set /meta/viewBox to ${JSON.stringify(candidate)} if the canvas can grow. This keeps the authored layout and fits every node.`]
        : [];
      const autoPlacement = chooseTreePlacement();
      const fitsAuto = autoPlacement.viewBox.every(Number.isFinite)
        && autoPlacement.all.every(node => fitsCanvas(node, autoPlacement.viewBox));
      if (fitsAuto
          && (!showcase || meetsDesktopReadabilityFloor(autoPlacement.viewBox, minimumFont, READER_MIN_TEXT))
          && autoPlacement.viewBox[0] - layout.margin * 2 >= legend.minWidth) {
        fixes.push('Remove /meta/viewBox to let the renderer fit the tree if the canvas dimensions may change.');
      }
      const message = `Tree nodes ${outside.map((node) => `"${node.id}"`).join(', ')} lie outside the authored meta.viewBox ${viewBox.join('x')}.`
        + (fixes.length ? '' : ' Review layout.gapX and layout.gapY alongside /meta/viewBox to fit the tree at a readable size.');
      const diagnostics = [{
        code: 'tree/canvas-overflow', severity: 'error', message,
        subject: { diagramType: 'tree', path: '/meta/viewBox' },
        evidence: { nodes: outside.map((node) => node.id), viewBox, ...(fitsResize ? { containingViewBox: candidate } : {}) },
        supportedFixes: fixes,
      }];
      if (discoverFixes) {
        const probe = referenceProbe(tree, 'nodes', compileTree, {
          template, sourceEvidence, qualityProfile, discoverFixes, measureText, hasVisibleLegend: legendEntries.length > 0,
        });
        const resize = [{ op: 'replace', path: '/meta/viewBox', value: candidate }];
        const remove = [{ op: 'remove', path: '/meta/viewBox' }];
        if (fitsResize && probe(resize, applyRepairChanges)) {
          addVerifiedSceneRepair(tree, diagnostics, { kind: 'optional-viewbox-size', changes: resize, condition: 'If the canvas can grow, ' });
        } else if (fitsAuto && probe(remove, applyRepairChanges)) {
          addVerifiedSceneRepair(tree, diagnostics, { kind: 'optional-viewbox-removal', changes: remove, condition: 'If the canvas dimensions can change, ' });
        }
      }
      throwDiagnosticError(message, diagnostics);
    }
  }

  function buildLayoutReport() {
    return {
      ok: true,
      diagram_type: 'tree',
      direction,
      viewBox,
      nodes: all.map((node) => ({ id: node.id, parent: node.parent ?? null, depth: node.depth, x: node.x, y: node.y, width: node.width, height: node.height, lines: node.labelLines.length, stacked: node.stacked })),
      edges: edges.map((edge) => ({ from: edge.from, to: edge.to, points: edge.points })),
    };
  }

  // ---- Rendering -----------------------------------------------------------------
  function treeAttrs(id) {
    const ancestors = ancestorsOf(id);
    return ancestors.length ? ` data-tree-ancestors="${esc(ancestors.join(' '))}"` : '';
  }

  // Each top-level branch owns one hue that its whole subtree inherits, so a
  // reader can tell which capability a deep leaf belongs to without tracing
  // lines. Hue is paint only: role (root, branch, leaf) stays in the passport.
  const SUBTREE_HUES = ['backend', 'database', 'cloud', 'frontend', 'messagebus', 'external'];
  const hueOf = new Map();
  childrenOf.get(authoredRoot.id).forEach((id, index) => {
    const hue = SUBTREE_HUES[index % SUBTREE_HUES.length];
    (function paint(current) {
      hueOf.set(current, hue);
      for (const child of childrenOf.get(current)) paint(child);
    }(id));
  });
  const hueClass = (id) => (hueOf.has(id) ? `tree-hue-${hueOf.get(id)}` : 'tree-hue-root');
  const edgePaint = new Map(edges.map((edge) => [edge.to, edge.from === authoredRoot.id
    ? 'tree-edge-trunk'
    : `tree-edge-hued ${hueClass(edge.to)}`]));
  const junctionPaint = new Map(edges.map((edge) => [edge.to, edge.from === authoredRoot.id
    ? 'tree-junction-trunk'
    : `tree-junction-hued ${hueClass(edge.to)}`]));

  function renderNode(node) {
    const leaf = !childrenOf.get(node.id).length;
    const tone = node.isRoot ? 'frontend' : leaf ? 'external' : 'backend';
    const role = node.isRoot ? 'tree-root' : leaf ? 'tree-leaf' : 'tree-branch';
    const context = i18nText(locale, node.isRoot ? 'node.context.tree.root' : childrenOf.get(node.id).length ? 'node.context.tree.branch' : 'node.context.tree.leaf');
    const passport = { kind: tone, sublabel: node.sublabel, context };
    // A stacked list reads left-aligned, like a directory listing; a node in a
    // row is centred under its link.
    const cx = node.stacked ? node.x + layout.padX + 2 : node.x + node.width / 2;
    const anchor = node.stacked ? 'start' : 'middle';
    let y = node.y + node.evidenceHeader + (node.height - node.evidenceHeader - node.contentHeight) / 2;
    const label = node.labelLines.map((line) => {
      y += layout.labelLine;
      return `<tspan x="${cx}" y="${y - 4.5}">${esc(line)}</tspan>`;
    }).join('');
    y += node.sublabelLines.length ? 4 : 0;
    const sublabel = node.sublabelLines.map((line) => {
      y += layout.sublabelLine;
      return `<tspan x="${cx}" y="${y - 3.5}">${esc(line)}</tspan>`;
    }).join('');
    // A collapsed branch shows a stacked card behind it, so the hidden subtree
    // stays visible as "there is more here" even before the badge is read.
    const stack = childrenOf.get(node.id).length
      ? `<rect data-tree-stack="" x="${node.x + 5}" y="${node.y + 5}" width="${node.width}" height="${node.height}" rx="10" class="tree-stack-${tone}" stroke-width="1.2"/>`
      : '';
    // A listed entry carries its subtree hue as a spine; every other node shows
    // it where its link lands, as a socket on the edge it is entered from.
    const accent = leaf && node.stacked
      ? `<path class="tree-accent" d="M ${node.x + 4.5} ${node.y + 9} V ${node.y + node.height - 9}" stroke-width="3" stroke-linecap="round" fill="none"/>`
      : '';
    const [sx, sy] = node.stacked || !down ? [node.x, node.y + node.height / 2] : [node.x + node.width / 2, node.y];
    const socket = node.isRoot ? '' : `<circle cx="${sx}" cy="${sy}" r="2.6" class="tree-socket" stroke-width="1.4"/>`;
    const changeBadge = renderChangeBadge(node, nodeChangeBadgePos(node, { rx: 10, rightInset: node.evidenceHeader ? 30 : 0 }));
    return `        <g ${focusNodeAttrs(node.id, node.label, passport, locale)}${changeNodeAttrs(changeReview, node)} data-tree-depth="${node.depth}"${treeAttrs(node.id)} class="${hueClass(node.id)}">
          ${focusNodeTitle(node.label, passport)}
          ${stack}
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="10" class="c-mask"/>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="10" class="c-${tone} ${role}"${animateAttr(tree.meta, 'node', node.depth)} stroke-width="${node.isRoot ? 0 : leaf ? 1 : 1.2}"/>
          ${accent}
          ${socket}
          <text data-node-label="" x="${cx}" class="t-primary tree-label" font-size="${node.labelFont}" font-weight="${node.isRoot ? 750 : leaf ? 560 : 700}" text-anchor="${anchor}">${label}</text>
          ${sublabel ? `<text data-detail="context" x="${cx}" class="t-muted tree-sublabel" font-size="${layout.sublabelFont}" text-anchor="${anchor}">${sublabel}</text>` : ''}${changeBadge ? `\n          ${changeBadge}` : ''}
        </g>`.replace(/[ \t]+$/gm, '');
  }

  // The toggle is a separate control after its node, not nested inside it, so a
  // keyboard reader meets "node, then its branch control" and each has one role.
  function renderToggle(node) {
    const children = childrenOf.get(node.id);
    if (!children.length) return '';
    const [cx, cy] = edgeStart(node);
    const hidden = descendantCount(node.id);
    const collapse = i18nText(locale, 'tree.toggle.collapse', { label: node.label, count: hidden });
    const expand = i18nText(locale, 'tree.toggle.expand', { label: node.label, count: hidden });
    const r = layout.toggleR;
    const arm = r * 0.42;
    return `        <g data-tree-toggle="${esc(node.id)}" data-tree-count="${hidden}"${treeAttrs(node.id)}${node.collapsed ? ' data-tree-initially-collapsed=""' : ''} data-tree-label-collapse="${esc(collapse)}" data-tree-label-expand="${esc(expand)}" role="button" tabindex="0" aria-expanded="true" aria-label="${esc(collapse)}" class="${hueClass(node.id)}">
          <circle cx="${cx}" cy="${cy}" r="${r + 7}" class="tree-toggle-hit"/>
          <circle cx="${cx}" cy="${cy}" r="${r}" class="tree-toggle-disc" stroke-width="1.2"/>
          <path class="tree-toggle-glyph" d="M ${cx - arm} ${cy} H ${cx + arm}" stroke-width="1.5" stroke-linecap="round"/>
          <path class="tree-toggle-glyph tree-toggle-plus" d="M ${cx} ${cy - arm} V ${cy + arm}" stroke-width="1.5" stroke-linecap="round"/>
          <g class="tree-toggle-count">
            <rect x="${cx + r + 3}" y="${cy - 7.5}" width="${String(hidden).length * 6.2 + 11}" height="15" rx="7.5" class="tree-count-pill"/>
            <text x="${cx + r + 3 + (String(hidden).length * 6.2 + 11) / 2}" y="${cy + 3.6}" class="t-primary" font-size="10" font-weight="700" text-anchor="middle">${hidden}</text>
          </g>
        </g>`.replace(/[ \t]+$/gm, '');
  }

  const TREE_CONNECTOR_CLAMP = { segment: CONNECTOR_CORNER_CLAMP.segment };

  function renderEdge(edge) {
    const subtreeLink = edge.from !== authoredRoot.id;
    const d = connectorPath(edge.points, CONNECTOR_CORNER_RADIUS, TREE_CONNECTOR_CLAMP);
    return `        <path ${focusEdgeAttrs(edge.from, edge.to, undefined, edge.index)}${changeEdgeAttrs(changeReview, edge)}${treeAttrs(edge.to)} data-composition-points="${routePointsValue(edge.points)}" d="${d}" class="a-default tree-edge ${edgePaint.get(edge.to)}"${animateAttr(tree.meta, 'edge', placed.get(edge.to).depth)} stroke-width="${subtreeLink ? 1.5 : 1.8}"/>`;
  }

  function isStackedLeafJunction(members) {
    return members.length > 0 && members.every((edge) => placed.get(edge.to)?.stacked === true);
  }

  function renderJunctions() {
    const edgeByKey = new Map(edges.map((edge) => [String(edge.index), edge]));
    const siblingsByParent = new Map();
    for (const edge of edges) {
      if (!siblingsByParent.has(edge.from)) siblingsByParent.set(edge.from, []);
      siblingsByParent.get(edge.from).push(edge);
    }
    // A parent whose children are one stacked leaf list draws no branch dots,
    // so skip junction discovery for it instead of filtering afterwards.
    // Mixed groups keep their stacked edges for junctions they share.
    const junctionEdges = edges.filter((edge) => !isStackedLeafJunction(siblingsByParent.get(edge.from)));
    const painted = connectorJunctions(junctionEdges.map((edge) => ({
      key: String(edge.index),
      points: edge.points,
      tone: 'default',
      clamp: TREE_CONNECTOR_CLAMP,
    }))).flatMap((junction) => {
      const members = [...junction.keys].map((key) => edgeByKey.get(String(key)));
      if (isStackedLeafJunction(members)) return [];
      const names = members.map((edge) => junctionPaint.get(edge.to));
      const className = names.length && names.every((name) => name && name === names[0]) ? names[0] : 'tree-junction-trunk';
      const chains = members.map((edge) => ancestorsOf(edge.to));
      const shared = (chains[0] ?? []).filter((id) => chains.every((chain) => chain.includes(id)));
      const attrs = shared.length ? `data-tree-ancestors="${esc(shared.join(' '))}"` : '';
      return [{ ...junction, className, ...(attrs ? { attrs } : {}) }];
    });
    return renderConnectorJunctions(painted);
  }

  function renderSvg() {
    const junctions = renderJunctions();
    const readerFit = authoredCanvas ? '' : ` data-reader-fit="intrinsic-height" data-reader-min-text="${READER_MIN_TEXT}"`;
    const expandAll = esc(i18nText(locale, 'tree.expandAll'));
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(tree.meta, qualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-tree-ui="" data-tree-direction="${direction}"${readerFit}>
${svgAccessibleText(tree.meta, 'tree')}
${renderDefinitions()}
        <style>
${['root', ...SUBTREE_HUES].map((hue) => hue === 'root'
      ? '          svg[data-tree-ui] .tree-hue-root { --tree-hue: var(--text-muted); --tree-wash: transparent; }'
      : `          svg[data-tree-ui] .tree-hue-${hue} { --tree-hue: var(--${hue}-stroke); --tree-wash: var(--${hue}-fill); }`).join('\n')}
          svg[data-tree-ui] .tree-edge { stroke-linejoin: round; stroke-linecap: round; }
          svg[data-tree-ui] .tree-edge-trunk { stroke: color-mix(in srgb, var(--text) 18%, var(--arrow)); }
          svg[data-tree-ui] .tree-edge-hued { stroke: color-mix(in srgb, var(--tree-hue) 42%, var(--arrow)); }
          svg[data-tree-ui] [data-connector-junction].tree-junction-trunk { fill: color-mix(in srgb, var(--text) 18%, var(--arrow)); }
          svg[data-tree-ui] [data-connector-junction].tree-junction-hued { fill: color-mix(in srgb, var(--tree-hue) 42%, var(--arrow)); }
          svg[data-tree-ui] .tree-root { fill: var(--text); stroke: none; }
          svg[data-tree-ui] [data-tree-depth="0"] .tree-label { fill: var(--mask); }
          svg[data-tree-ui] [data-tree-depth="0"] .tree-sublabel { fill: var(--mask); opacity: 0.68; }
          svg[data-tree-ui] .tree-branch { fill: var(--tree-wash); stroke: color-mix(in srgb, var(--tree-hue) 48%, var(--lane-stroke)); }
          svg[data-tree-ui] .tree-leaf { fill: var(--mask); stroke: color-mix(in srgb, var(--tree-hue) 22%, var(--lane-stroke)); }
          svg[data-tree-ui] .tree-socket { fill: var(--mask); stroke: var(--tree-hue); pointer-events: none; }
          svg[data-tree-ui] .tree-accent { stroke: var(--tree-hue); pointer-events: none; }
          svg[data-tree-ui] [data-tree-stack] { display: none; fill: var(--mask); stroke: color-mix(in srgb, var(--tree-hue) 70%, var(--lane-stroke)); }
          svg[data-tree-ui] [data-tree-collapsed] [data-tree-stack] { display: inline; }
          svg[data-tree-ui] [data-tree-hidden] { display: none; }
          svg[data-tree-ui] .tree-toggle-hit { fill: transparent; }
          svg[data-tree-ui] .tree-toggle-disc { fill: var(--mask); stroke: color-mix(in srgb, var(--tree-hue) 55%, var(--lane-stroke)); transition: stroke 0.15s ease, fill 0.15s ease; }
          svg[data-tree-ui] .tree-toggle-glyph { stroke: var(--text-muted); fill: none; transition: stroke 0.15s ease; }
          svg[data-tree-ui] .tree-toggle-count { display: none; }
          svg[data-tree-ui] .tree-count-pill { fill: var(--tree-hue); stroke: none; }
          svg[data-tree-ui] .tree-toggle-count text { fill: var(--mask); }
          svg[data-tree-ui] [data-tree-toggle] { cursor: pointer; outline: none; }
          svg[data-tree-ui] [data-tree-toggle][aria-expanded="true"] .tree-toggle-plus { display: none; }
          svg[data-tree-ui] [data-tree-toggle][aria-expanded="false"] .tree-toggle-count { display: inline; }
          svg[data-tree-ui] [data-tree-toggle][aria-expanded="false"] .tree-toggle-disc { fill: var(--tree-hue); stroke: var(--tree-hue); }
          svg[data-tree-ui] [data-tree-toggle][aria-expanded="false"] .tree-toggle-glyph { stroke: var(--mask); }
          svg[data-tree-ui] [data-tree-toggle]:hover .tree-toggle-disc,
          svg[data-tree-ui] [data-tree-toggle]:focus-visible .tree-toggle-disc { stroke: var(--tree-hue); stroke-width: 2; }
          svg[data-tree-ui] [data-tree-toggle]:hover .tree-toggle-glyph,
          svg[data-tree-ui] [data-tree-toggle]:focus-visible .tree-toggle-glyph { stroke: var(--text); }
          svg[data-tree-ui] [data-tree-expand-all] { cursor: pointer; outline: none; }
          svg[data-tree-ui] [data-tree-expand-all] rect { fill: var(--mask); stroke: var(--lane-stroke); }
          svg[data-tree-ui] [data-tree-expand-all]:is(:hover, :focus-visible) rect { stroke: var(--arrow-emphasis); stroke-width: 2; }
          svg[data-tree-ui]:not([data-tree-any-collapsed]) [data-tree-expand-all] { display: none; }${changeReview.active ? `
          svg[data-tree-ui] [class*="tree-hue-"] { --tree-hue: var(--text-dim); --tree-wash: color-mix(in srgb, var(--text-dim) 6%, transparent); }
          svg[data-tree-ui] [data-node-id][data-change="added"] { --tree-hue: var(--backend-stroke); --tree-wash: color-mix(in srgb, var(--backend-stroke) 11%, var(--mask)); }
          svg[data-tree-ui] [data-node-id][data-change="modified"] { --tree-hue: var(--cloud-stroke); --tree-wash: color-mix(in srgb, var(--cloud-stroke) 12%, var(--mask)); }
          svg[data-tree-ui] [data-node-id][data-change="removed"] { --tree-hue: var(--security-stroke); --tree-wash: color-mix(in srgb, var(--security-stroke) 7%, var(--mask)); }
          svg[data-tree-ui] [data-node-id][data-change] > :is(.tree-root, .tree-branch, .tree-leaf) { fill: var(--tree-wash); }
          svg[data-tree-ui] [data-tree-depth="0"][data-change] .tree-label { fill: var(--text); }
          svg[data-tree-ui] [data-tree-depth="0"][data-change] .tree-sublabel { fill: var(--text-muted); opacity: 1; }
          svg[data-tree-ui] [data-node-id][data-change="added"] > :is(.tree-root, .tree-branch, .tree-leaf) { stroke: var(--backend-stroke); stroke-width: 1.75; }
          svg[data-tree-ui] [data-node-id][data-change="modified"] > :is(.tree-root, .tree-branch, .tree-leaf) { stroke: var(--cloud-stroke); stroke-width: 1.75; }
          svg[data-tree-ui] [data-node-id][data-change="removed"] > :is(.tree-root, .tree-branch, .tree-leaf) { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-tree-ui] path.tree-edge[data-edge-from][data-change="added"] { stroke: var(--backend-stroke); stroke-width: 1.75; }
          svg[data-tree-ui] path.tree-edge[data-edge-from][data-change="modified"] { stroke: var(--cloud-stroke); stroke-width: 1.75; }
          svg[data-tree-ui] path.tree-edge[data-edge-from][data-change="removed"] { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }` : ''}
          svg[data-tree-ui] [data-node-id][data-emphasis] > :is(.tree-root, .tree-branch, .tree-leaf) { stroke-width: 2.4; }
        </style>

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Containment links -->
${edges.map(renderEdge).join('\n')}${junctions ? `\n${junctions}` : ''}

        <!-- Nodes -->
${all.map(renderNode).join('\n')}

        <!-- Branch toggles -->
${all.map(renderToggle).filter(Boolean).join('\n')}

        <!-- Expand all (shown only while a branch is collapsed) -->
        <g data-tree-expand-all="" role="button" tabindex="0" aria-label="${expandAll}">
          <rect x="${layout.margin}" y="18" width="${Math.ceil(textUnits(expandAll) * 10.5 * ADVANCE + 24)}" height="24" rx="12" stroke-width="1.2"/>
          <text x="${layout.margin + 12}" y="34" class="t-primary" font-size="10.5" font-weight="650">${expandAll}</text>
        </g>${legendEntries.length ? `\n\n        <!-- Legend -->\n${renderResolvedLegend({ entries: legendEntries, locale, layout: legendLayout(viewBox), renderSwatch: renderChangeLegendSwatch })}` : ''}
      </svg>`;
  }

  return { renderSvg, buildLayoutReport, readable, hasVisibleLegend: legendEntries.length > 0 && tree.meta?.legend?.mode !== 'hidden' };
}

// Compare the normal downward layout with two outlines only for fully
// automatic Showcase trees. Use the same winning scene for HTML and JSON.
function chooseTreeLayout(tree, options) {
  const initial = compileTree(tree, options);
  if (options.qualityProfile !== 'showcase' || rendererEnv().ARCHIFY_AUTOMATIC_REFLOW !== '1'
      || tree.meta.viewBox || Object.keys(tree.layout ?? {}).length || tree.nodes.length > MAX_COMPARISON_NODES) return initial;
  const passing = [];
  for (const layout of [null, { direction: 'right' }, { direction: 'right', gapX: 32, gapY: 14 }]) {
    try {
      withIsolatedDiagnosticRecording(() => {
        const scene = layout ? compileTree({ ...tree, layout }, options) : initial;
        if (!scene.readable) return;
        const svg = scene.renderSvg();
        const checked = checkTree(tree, options, svg);
        if (!checked.ok || checked.composition.issues.length) return;
        const cost = compositionCost(svg, tree, checked.composition.metrics, { layout: scene.buildLayoutReport() });
        passing.push({ scene, ...cost });
      });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
    }
  }
  return bestComposition(passing)?.scene ?? initial;
}

// Both inline and standalone delivery enter here. Retry only the layout,
// before publishing anything, and keep the original diagnostic if Chrome
// is unavailable or the measured labels still do not fit.
async function compileForDelivery(tree, options) {
  let initial, overflow;
  try {
    initial = chooseTreeLayout(tree, options);
    if (initial.readable || tree.meta.viewBox || options.qualityProfile !== 'showcase') return initial;
  } catch (error) {
    if (error.archifyDiagnostics?.[0]?.code !== 'tree/canvas-overflow') throw error;
    overflow = error;
  }
  const labels = tree.nodes.flatMap(node => [node.label, node.sublabel]);
  const measureText = await measureGlyphs(labels, options.template, rendererEnv()).catch(() => null);
  if (measureText) {
    try {
      const measured = withIsolatedDiagnosticRecording(() => chooseTreeLayout(tree, { ...options, measureText }));
      if (overflow || measured.readable) return measured;
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
    }
  }
  if (overflow) throw overflow;
  return initial;
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: tree, template, outPath, sourceEvidence, sourceWarnings } = loadDiagram({
    rendererDir: path.dirname(fileURLToPath(import.meta.url)),
    diagramType: 'tree',
    defaultExample: 'payment-platform.tree.json',
    argv: cliArgs,
  });
  const { renderSvg, buildLayoutReport } = await compileForDelivery(tree, {
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || tree.meta?.quality_profile,
  });
  if (layoutJsonMode) {
    // No process.exit() here: let the write drain first, since exit would
    // discard the part of the report still buffered for a pipe.
    runtime.stdout.write(`${JSON.stringify(buildLayoutReport(), null, 2)}\n`);
  } else {
    writeDiagram({
      warnings: sourceWarnings,
      outPath,
      template,
      diagramType: 'tree',
      meta: tree.meta,
      svg: renderSvg(),
      cards: tree.cards,
      sourceEvidence,
      diagram: tree,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
