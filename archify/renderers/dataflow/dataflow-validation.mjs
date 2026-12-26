import { duplicateDeclarationDiagnostics, throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import { availableNodeTextWidth, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { measureBrandTopRailProblem } from '../shared/brand-marks.mjs';
import { DECLARED_WIDE_READER_RATIO, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import { textUnits } from '../shared/utils.mjs';
import { asArray, isFinitePoint, rectsOverlap, cleanEndpointSideProblems, cleanFlowProblems, cleanCrossingProblems, cleanAmbiguousCorridorProblems, cleanBorderRunProblems, cleanRouteRhythmProblems, cleanLabelRouteClearanceProblems, cleanLabelCanvasContainmentProblems, measureLabelObstacleFix, relationshipSubject, suggestLabelPairFix } from '../shared/geometry.mjs';
import { layout, stageX, stageWidth, maxReportedOverlapPairs, nodeGap, rowTops, diagramAreaTop } from './dataflow-layout.mjs';

const NODE_WIDTH_CODES = new Set([
  'dataflow/node-label-overflow', 'dataflow/node-sublabel-overflow', 'dataflow/node-tag-overflow', 'layout/brand-top-rail',
]);
const STAGE_WIDTH_CODE = 'dataflow/stage-canvas-width';
const HORIZONTAL_BOUNDS_CODE = 'layout/constraint';
const VERTICAL_BOUNDS_CODES = new Set(['dataflow/node-above-area', 'dataflow/node-below-area']);

function hasExplicitSelfLoopDetour(via) {
  if (!Array.isArray(via)) return false;
  const distinct = [];
  for (const point of via) {
    if (!Array.isArray(point) || point.length !== 2 || !isFinitePoint(point[0], point[1])) continue;
    if (!distinct.some(([x, y]) => Math.abs(point[0] - x) <= 0.0001 && Math.abs(point[1] - y) <= 0.0001)) {
      distinct.push(point);
      if (distinct.length >= 2) return true;
    }
  }
  return false;
}

export { NODE_WIDTH_CODES, STAGE_WIDTH_CODE, HORIZONTAL_BOUNDS_CODE, VERTICAL_BOUNDS_CODES };

export function createDataflowValidation({
  dataflow, nodes, viewBox, qualityProfile, contextFontMinimum, minimumNodeHeight,
  verifyNodeRowEdit, verifyLabelEdit, getNodeEditGeometry, measureStageHeader, pathFor, flowSides, resolvedCrossoverFlows,  getResolvedLabelRects, getCompositionFrames,
}) {
    function validateDataflow(referenceLabelGeometry, labelRects = getResolvedLabelRects()) {
      const gateProfile = { profile: qualityProfile, profileIsAuthoritative: true };
      const problems = [];
      const diagnostics = [];
      const duplicateNodeIds = new Set();
      if (nodes.size !== asArray(dataflow.nodes).length) {
        const duplicates = duplicateDeclarationDiagnostics('dataflow', 'nodes', dataflow.nodes, () => 'Node ids must be unique.');
        for (const { evidence } of duplicates) duplicateNodeIds.add(evidence.duplicateId);
        diagnostics.push(...duplicates);
        problems.push(...duplicates.map(({ message }) => message));
      }

      const stages = asArray(dataflow.stages);
      const stageCount = stages.length;
      if (qualityProfile === 'showcase') {
        stages.forEach((stage, index) => {
          const { text, font, stageWidthPx, available, lines, firstNodeY, lastLineBottom, fitsWrapped } = measureStageHeader(stage, index);
          if (fitsWrapped) return;
          const requiredSingleLineWidthPx = Math.ceil(minimumNodeTextWidth(text, font));
          const lastLineBottomY = Math.ceil(lastLineBottom);
          const path = `/stages/${index}/label`;
          const message = `Stage ${index + 1} heading "${text}" overflows its ${stageWidthPx}px stage header area: single-line text needs ~${requiredSingleLineWidthPx}px (${available}px available), and wrapping into ${lines.length} lines reaches y=${lastLineBottomY} into node area starting at y=${firstNodeY}.`;
          problems.push(message);
          diagnostics.push({
            code: 'dataflow/stage-header-overflow', severity: 'error', message,
            subject: { diagramType: 'dataflow', stageIndex: index, path },
            evidence: { text, fontSize: font, stageWidthPx, availableWidthPx: available,
              requiredSingleLineWidthPx, wrappedLines: lines.length, lastLineBottomY, firstNodeY },
            supportedFixes: [`Shorten ${path} while preserving its meaning, or leave vertical room above the topmost node in stage ${index + 1} so the wrapped heading fits.`],
          });
        });
      }
      const nodeIndices = new Map(dataflow.nodes.map(({ id }, index) => [id, index]));
      for (const node of nodes.values()) {
        const index = nodeIndices.get(node.id);
        if (typeof node.stage !== 'number' || node.stage < 0 || node.stage >= stageCount) {
          problems.push(`Node "${node.id}" uses invalid stage ${node.stage} — valid stages are 0..${stageCount - 1}.`);
        }
        if (typeof node.row !== 'number' || node.row < 0 || node.row >= rowTops.length) {
          problems.push(`Node "${node.id}" uses invalid row ${node.row} — valid rows are 0..${rowTops.length - 1}.`);
        }
        if (!isFinitePoint(node.x, node.y, node.cx, node.cy)) {
          problems.push(`Node "${node.id}" produced non-finite coordinates — check stage, row, width, height, and yOffset are numbers.`);
          continue;
        }
        if (node.x < 24 || node.x + node.width > viewBox[0] - 24) {
          const message = `Node "${node.id}" exceeds the horizontal bounds of the viewBox — reduce node.width or increase meta.viewBox[0].`;
          problems.push(message);
          diagnostics.push({
            code: HORIZONTAL_BOUNDS_CODE, severity: 'error', message,
            subject: { diagramType: 'dataflow', node: node.id, path: `/nodes/${index}/width` },
            evidence: node.x >= 24 ? { requiredViewBoxWidthPx: Math.ceil(node.x + node.width + 24) } : {},
            supportedFixes: [],
          });
        }
        const diagramAreaBottom = viewBox[1] - layout.stageBottomPad;
        // y is the node's top edge, so the top bound moves only with yOffset —
        // height cannot repair it. Both bounds are reported independently, because
        // a node tall enough to cross the whole area violates both at once.
        if (node.y < diagramAreaTop) {
          const message = `Node "${node.id}" starts above the readable diagram area — keep y at or above ${diagramAreaTop}.`;
          diagnostics.push({
            code: 'dataflow/node-above-area',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id,
              path: `/nodes/${index}${Object.hasOwn(dataflow.nodes[index], 'yOffset') ? '/yOffset' : ''}` },
            evidence: { y: node.y, areaTop: diagramAreaTop, yOffset: node.yOffset || 0 },
            supportedFixes: [
              `raise or remove the negative yOffset on node "${node.id}"`,
            ],
          });
          problems.push(message);
        }
        if (node.y + node.height > diagramAreaBottom) {
          const nodeBottom = node.y + node.height;
          const requiredViewBoxHeight = nodeBottom + layout.stageBottomPad;
          // Only offer a repair that can clear this bound on its own. Lowering
          // yOffset moves the whole node, which reaches the bound only while the
          // node is short enough to fit between them at all; reducing height moves
          // only the bottom edge, and only reaches the bound while a node short
          // enough to do it is still legal to author.
          const supportedFixes = [];
          const roomForNode = diagramAreaBottom - diagramAreaTop;
          // The height that clears the bound at the node's current y. The room
          // between the bounds is the cap only while the node can still move; once
          // it sits below the area, the cap is what remains below it.
          const heightCapAtY = Math.min(roomForNode, diagramAreaBottom - node.y);
          if (node.height <= roomForNode) {
            supportedFixes.push(`lower yOffset on node "${node.id}"`);
          }
          if (heightCapAtY >= minimumNodeHeight) {
            supportedFixes.push(`reduce node "${node.id}" height to at most ${heightCapAtY}`);
          }
          // A dataflow canvas with an authored meta.viewBox gets no readable-scroll
          // exception, so the raised canvas is offered as a standalone repair only
          // while the delivered page still fits the target viewport — the same
          // page-fit math the checker applies for composition/viewport-height. The
          // raise is bounded above too: growing the height lowers the canvas ratio,
          // and under the wide threshold the Reader can no longer narrow the page,
          // so advice that stopped at the minimum let an author overshoot into a
          // certain visual-check failure.
          const raisedOverflow = predictedFixedWidthOverflow({
            viewBoxWidth: viewBox[0],
            viewBoxHeight: requiredViewBoxHeight,
            readerFit: null,
            diagramType: null,
          });
          const raisedCanvasFits = raisedOverflow === null;
          let maximumViewBoxHeight = Math.floor(viewBox[0] / DECLARED_WIDE_READER_RATIO);
          // The ratio boundary can land between integers; step down until the same
          // predicate the checker uses accepts the height.
          while (maximumViewBoxHeight > 1 && predictedFixedWidthOverflow({
            viewBoxWidth: viewBox[0],
            viewBoxHeight: maximumViewBoxHeight,
            readerFit: null,
            diagramType: null,
          }) !== null) {
            maximumViewBoxHeight -= 1;
          }
          const raiseTarget = maximumViewBoxHeight > requiredViewBoxHeight
            ? `to at least ${requiredViewBoxHeight} and at most ${maximumViewBoxHeight}`
            : `to ${requiredViewBoxHeight}`;
          if (raisedCanvasFits) {
            supportedFixes.push(`raise meta.viewBox[1] ${raiseTarget}, then rerun deliver and visual-check`);
          }
          // The bound belongs to y + height, so name the y that satisfies it. The
          // unadjusted "keep y between 104 and areaBottom" let an author follow the
          // message exactly and still fail.
          const extent = node.height <= roomForNode
            ? `keep y within [${diagramAreaTop}, ${diagramAreaBottom - node.height}] so that y + height does not pass ${diagramAreaBottom}`
            : heightCapAtY >= minimumNodeHeight
              ? `it is taller than the area from y = ${diagramAreaTop} to y = ${diagramAreaBottom}, so no yOffset can fit it — reduce node height to at most ${heightCapAtY} and keep y within [${diagramAreaTop}, ${diagramAreaBottom - heightCapAtY}] so that y + height does not pass ${diagramAreaBottom}`
              : `it is taller than the area from y = ${diagramAreaTop} to y = ${diagramAreaBottom} and sits too low for any legal height, so no single change clears this bound — reduce node height to at most ${roomForNode} and move it up so that y + height does not pass ${diagramAreaBottom}`;
          const raiseClause = raisedCanvasFits
            ? ` Raising meta.viewBox[1] ${raiseTarget} also fits it and still fits the target viewport.`
            : ` Raising meta.viewBox[1] to ${requiredViewBoxHeight} would fit the node, but the page then reaches at least ~${raisedOverflow.pageHeightPx}px in the 1440x900 viewport, so the raise cannot stand on its own — compact the node instead.`;
          const message = `Node "${node.id}" exceeds the readable diagram area — ${extent}.${raiseClause}`;
          diagnostics.push({
            code: 'dataflow/node-below-area',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id,
              path: `/nodes/${index}${Object.hasOwn(dataflow.nodes[index], 'yOffset') ? '/yOffset' : ''}` },
            evidence: {
              y: node.y,
              height: node.height,
              areaBottom: diagramAreaBottom,
              requiredViewBoxHeight,
              requiredViewBoxFitsViewport: raisedCanvasFits,
              maximumViewBoxHeight,
              ...(raisedCanvasFits ? {} : { requiredViewBoxPageHeightPx: raisedOverflow.pageHeightPx }),
              viewBoxHeight: viewBox[1],
            },
            supportedFixes,
          });
          problems.push(message);
        }
        const estLabelW = textUnits(node.label) * 6.2;
        let ordinaryRequiredWidthPx = estLabelW - 6;
        const widthProblem = (field, message, requiredWidthPx) => {
          problems.push(message);
          diagnostics.push({
            code: `dataflow/node-${field}-overflow`, severity: 'error', message,
            subject: { diagramType: 'dataflow', node: node.id, path: `/nodes/${index}/${field}` },
            evidence: { widthPx: node.width, requiredWidthPx: Math.ceil(requiredWidthPx) }, supportedFixes: [],
          });
        };
        if (estLabelW > node.width + 6) {
          widthProblem('label', `Label "${node.label}" (~${Math.round(estLabelW)}px) is wider than component "${node.id}" (${node.width}px) — shorten the label or increase node.width.`, ordinaryRequiredWidthPx);
        }
        const rail = measureBrandTopRailProblem(node, node.width, 8);
        if (rail) problems.push(rail.message);
        // sublabel and tag render as single unwrapped <text> elements; shrink-to-fit
        // handles the ordinary case, this rejects what it cannot rescue.
        const availableTextW = availableNodeTextWidth(node.width);
        for (const [field, value, minimum] of [
          ['Sublabel', node.sublabel, contextFontMinimum],
          ['Tag', node.tag, contextFontMinimum],
        ]) {
          if (!value) continue;
          const minimumW = minimumNodeTextWidth(value, minimum);
          if (minimumW > availableTextW) {
            const required = minimumW + (node.width - availableTextW);
            ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, required);
            widthProblem(field.toLowerCase(), `${field} "${value}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px legible minimum, but node "${node.id}" provides ${availableTextW}px — shorten the ${field.toLowerCase()} or increase node.width.`, required);
          }
        }
        if (rail) {
          const { message, widthPx } = rail;
          const requiredWidthPx = Math.max(rail.minimumWidthPx, Math.ceil(ordinaryRequiredWidthPx));
          const path = `/nodes/${index}/width`;
          diagnostics.push({
            code: 'layout/brand-top-rail',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id, path },
            evidence: { widthPx, minimumWidthPx: requiredWidthPx },
            supportedFixes: [],
          });
        }
      }

      const nodeList = asArray(dataflow.nodes);
      const overlaps = [];
      let totalOverlaps = 0;
      let sharedCandidates = [];
      for (let i = 0; i < nodeList.length; i += 1) {
        const a = nodes.get(nodeList[i].id);
        for (let j = i + 1; j < nodeList.length; j += 1) {
          const b = nodes.get(nodeList[j].id);
          if (!rectsOverlap(a, b, nodeGap)) continue;
          // A single row edit must move a node shared by every overlapping pair.
          if (totalOverlaps === 0) sharedCandidates = [j, i];
          else if (sharedCandidates.length) sharedCandidates = sharedCandidates.filter(index => index === i || index === j);
          totalOverlaps += 1;
          if (totalOverlaps <= maxReportedOverlapPairs) overlaps.push({ a, b, secondIndex: j });
        }
      }
      let verifiedEdit;
      if (verifyNodeRowEdit) {
        for (const index of sharedCandidates) {
          const node = nodes.get(nodeList[index].id);
          const row = rowTops.map((_, row) => row)
            .filter(row => row !== node.row)
            .sort((left, right) => Math.abs(left - node.row) - Math.abs(right - node.row))
            .find(row => verifyNodeRowEdit(index, row, getNodeEditGeometry()));
          if (row === undefined) continue;
          verifiedEdit = { index, row };
          break;
        }
      }
      for (const { a, b, secondIndex } of overlaps) {
        const { index: targetIndex, row } = verifiedEdit ?? { index: secondIndex };
        const target = nodes.get(nodeList[targetIndex].id);
        const otherId = target === b ? a.id : b.id;
        const path = `/nodes/${targetIndex}/row`;
        const message = `Nodes "${a.id}" and "${b.id}" are less than ${nodeGap}px apart. `
          + (row === undefined
            ? 'Move one node in each overlapping pair to another stage/row or adjust yOffset, then revalidate.'
            : `Node "${target.id}" can move to row ${row} in its current stage.`);
        diagnostics.push({
          code: 'dataflow/node-overlap',
          severity: 'error',
          message,
          subject: { diagramType: 'dataflow', node: target.id, path },
          evidence: { otherId, minimumGapPx: nodeGap, stage: target.stage, row: target.row },
          supportedFixes: row === undefined ? [] : [`set ${path} to verified row ${row}`],
        });
        problems.push(message);
      }
      if (totalOverlaps > maxReportedOverlapPairs) {
        const omittedOverlapPairs = totalOverlaps - maxReportedOverlapPairs;
        const message = `${omittedOverlapPairs} additional node overlap pairs omitted. Separate the affected nodes and validate again.`;
        diagnostics.push({
          code: 'dataflow/node-overlap-summary', severity: 'error', message,
          subject: { diagramType: 'dataflow' }, evidence: { totalOverlaps, omittedOverlapPairs }, supportedFixes: [],
        });
        problems.push(message);
      }

      const flows = asArray(dataflow.flows);
      const selfLoopFlows = new Set();
      for (const [flowIndex, flow] of flows.entries()) {
        for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
          if (nodes.has(flow[field])) continue;
          const problem = `Flow "${flow.label || flow[field]}" references unknown ${endpoint} "${flow[field]}".`;
          diagnostics.push({
            code: 'dataflow/unknown-endpoint', severity: 'error', message: problem,
            subject: {
              diagramType: 'dataflow',
              flow: flow.id ?? null,
              path: `/flows/${flowIndex}/${field}`,
              from: flow.from,
              to: flow.to,
            },
            evidence: { endpoint, unknownNodeId: flow[field] },
          });
          problems.push(problem);
        }
        if (!flow.label) problems.push(`Flow "${flow.from}" -> "${flow.to}" must include a short data label.`);
        if (nodes.has(flow.from) && nodes.has(flow.to)) {
          if (flow.from === flow.to && !hasExplicitSelfLoopDetour(flow.via)) {
            selfLoopFlows.add(flow);
            const flowId = flow.id ? ` id "${flow.id}"` : '';
            const flowLabel = flow.label ? ` "${flow.label}"` : '';
            const message = `Flow ${flowIndex}${flowId}${flowLabel} connects node "${flow.from}" to itself without an explicit detour — automatic Dataflow routing cannot lay out a self-loop; connect two distinct nodes, provide explicit via waypoints with fromSide/toSide around the node, or describe the internal loop in a node sublabel; alternatively, move the loop description into a card.`;
            diagnostics.push({
              code: 'dataflow/self-loop',
              severity: 'error',
              message,
              subject: { ...relationshipSubject('dataflow', 'flows', flowIndex, flow), path: `/flows/${flowIndex}` },
              evidence: { node: flow.from },
              supportedFixes: [
                `Update /flows/${flowIndex}/from or /flows/${flowIndex}/to to connect two distinct nodes.`,
                `Add explicit via waypoints and fromSide/toSide on /flows/${flowIndex} that route outside node "${flow.from}".`,
                `Remove /flows/${flowIndex} and describe the internal loop in a node sublabel.`,
                `Remove /flows/${flowIndex} and describe the internal loop in a card.`,
              ],
            });
            problems.push(message);
            continue;
          }
          const routed = pathFor(flow);
          const [start, end] = [routed.points[0], routed.points[routed.points.length - 1]];
          const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
          if (distance < layout.minimumFlowLength) problems.push(`Flow "${flow.label}" is too short (${Math.round(distance)}px; minimum ${layout.minimumFlowLength}px) — route it through a channel or spread its nodes.`);
          if (Array.isArray(flow.via)) {
            let viaIndexByPoint;
            for (let segmentIndex = 0; segmentIndex < routed.points.length - 1; segmentIndex += 1) {
              const segmentStart = routed.points[segmentIndex];
              const segmentEnd = routed.points[segmentIndex + 1];
              const isDiagonal = Math.abs(segmentStart[0] - segmentEnd[0]) > 0.01
                && Math.abs(segmentStart[1] - segmentEnd[1]) > 0.01;
              if (!isDiagonal) continue;
              // Routed points omit consecutive duplicates. Find the authored waypoint by identity.
              viaIndexByPoint ??= new Map(flow.via.map((point, index) => [point, index]));
              const viaIndex = viaIndexByPoint.get(segmentEnd) ?? viaIndexByPoint.get(segmentStart)
                ?? (flow.via.length ? 0 : null);
              const viaPath = `/flows/${flowIndex}/via`;
              const ambiguous = duplicateNodeIds.has(flow.from) || duplicateNodeIds.has(flow.to);
              const guidance = viaIndex === null
                ? 'add a waypoint that makes both segments horizontal or vertical'
                : `align via[${viaIndex}] with its adjacent point by sharing the same x or y coordinate`;
              const message = `Flow "${flow.label}" has a diagonal segment from (${segmentStart.join(', ')}) to (${segmentEnd.join(', ')}) — ${ambiguous ? 'give every node a unique id first' : guidance}.`;
              const fix = ambiguous ? 'Give every node a unique id before adjusting route waypoints.'
                : viaIndex === null ? 'Add a waypoint in via that forms one horizontal segment and one vertical segment.'
                  : 'Align the waypoint in via with its adjacent route point so they share the same x or y coordinate.';
              diagnostics.push({
                code: 'dataflow/diagonal-via-segment', severity: 'error', message,
                subject: {
                  diagramType: 'dataflow', collection: 'flows', index: flowIndex,
                  path: viaIndex === null ? viaPath : `${viaPath}/${viaIndex}`,
                  ...(flow.id ? { id: flow.id } : {}), from: flow.from, to: flow.to,
                },
                evidence: { segmentIndex, viaIndex, start: segmentStart, end: segmentEnd },
                supportedFixes: [fix],
              });
              problems.push(message);
            }
          }
        }
      }

      // Report self-loops above instead of letting downstream route and label
      // geometry checks emit misleading port-direction or length errors.
      const routableFlows = selfLoopFlows.size ? flows.map((flow) => (selfLoopFlows.has(flow) ? null : flow)) : flows;
      const activeLabelRects = selfLoopFlows.size ? labelRects.filter((rect) => !selfLoopFlows.has(rect.relation)) : labelRects;

      problems.push(...cleanEndpointSideProblems({
        relations: routableFlows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        fromSideFor: (flow) => flowSides(flow).fromSide,
        toSideFor: (flow) => flowSides(flow).toSide,
        routeHint: 'keep automatic routing, or choose fromSide/toSide and via points whose first and final segments cross node borders perpendicularly',
      }));
      problems.push(...cleanFlowProblems({
        relations: routableFlows,
        obstacles: nodes.values(),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        obstacleKind: 'node',
        routeHint: 'adjust fromSide/toSide, set route/via or channelX/channelY, or move the node to another stage/row'
      }));
      problems.push(...cleanCrossingProblems({
        relations: routableFlows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
        mergeForwardCollinearWaypoints: true,
        crossingResolved: (left, right) => resolvedCrossoverFlows.has(left) && resolvedCrossoverFlows.has(right),
        routeHint: 'adjust route/via or channelX/channelY so the flows use separate stage corridors'
      }));
      problems.push(...cleanAmbiguousCorridorProblems({
        relations: routableFlows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
        routeHint: 'adjust route/via or channelX/channelY so unrelated flows do not visually merge'
      }));
      problems.push(...cleanBorderRunProblems({
        relations: routableFlows,
        endpointIds: new Set(nodes.keys()),
        frames: getCompositionFrames(),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
        routeHint: 'adjust route/via or channelX/channelY so the flow crosses the stage perpendicularly instead of following its border'
      }));
      problems.push(...cleanRouteRhythmProblems({
        relations: routableFlows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
        routeHint: 'adjust route/via or channelX/channelY so each turn uses a clear inter-stage corridor'
      }));

      let baseline;
      const measureBaseline = () => baseline ??= referenceLabelGeometry();
      for (const rect of activeLabelRects) {
        for (const node of nodes.values()) {
          if (!rectsOverlap(rect, node, -2)) continue;
          const index = rect.relationIndex;
          const path = `/flows/${index}`;
          const supportedFixes = [];
          const measured = verifyLabelEdit && measureLabelObstacleFix(rect, rect.lx, rect.ly, node, 'node', viewBox, nodes.values(), {
            repairFits(edit) {
              if (!verifyLabelEdit(index, edit, measureBaseline)) return false;
              supportedFixes.push(Object.entries(edit).map(([key, value]) =>
                `set ${path}/${key} to ${JSON.stringify(value)}`).join(' and '));
              return true;
            },
          });
          const hint = supportedFixes.length ? measured.message
            : 'Move the label to an open area beside its flow with labelAt or labelDx/labelDy, or move the node and revalidate.';
          const message = `Label "${rect.label}" overlaps node "${node.id}".\n${hint}`;
          diagnostics.push({
            code: 'layout/constraint', severity: 'error', message,
            subject: { ...relationshipSubject('dataflow', 'flows', index, rect.relation), path },
            evidence: { obstacleId: node.id }, supportedFixes,
          });
          problems.push(message);
        }
      }
      for (let i = 0; i < activeLabelRects.length; i += 1) {
        for (let j = i + 1; j < activeLabelRects.length; j += 1) {
          if (rectsOverlap(activeLabelRects[i], activeLabelRects[j], -2)) {
            problems.push(`Labels "${activeLabelRects[i].label}" and "${activeLabelRects[j].label}" overlap — adjust labelDx/labelDy.\n${suggestLabelPairFix(activeLabelRects[i], activeLabelRects[j])}`);
          }
        }
      }
      problems.push(...cleanLabelRouteClearanceProblems({
        relations: routableFlows,
        labels: activeLabelRects,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
        routeHint: 'adjust labelAt, labelDx, labelDy, or labelSegment; otherwise adjust the other flow route/via/channelX/channelY'
      }));
      problems.push(...cleanLabelCanvasContainmentProblems({
        labels: activeLabelRects,
        viewBox,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        ...gateProfile,
      }));

      const lastStageRight = stageX(stageCount - 1) + stageWidth(stageCount - 1) / 2;
      if (lastStageRight > viewBox[0] - 24) {
        const requiredWidthPx = Math.ceil(lastStageRight + 24);
        const message = `Stages exceed viewBox width — set meta.viewBox[0] to at least ${requiredWidthPx}.`;
        problems.push(message);
        diagnostics.push({
          code: STAGE_WIDTH_CODE, severity: 'error', message,
          subject: { diagramType: 'dataflow', path: '/meta/viewBox' },
          evidence: { widthPx: viewBox[0], requiredWidthPx }, supportedFixes: [],
        });
      }

      if (problems.length) {
        throwDiagnosticProblems('Data-flow layout validation failed', problems, {
          subject: { diagramType: 'dataflow' },
          diagnostics,
        });
      }
    }
  return validateDataflow;
}
