import { asArray, collectAmbiguousCorridors, collectBorderRuns, collectRouteRhythmIssues, anchor, automaticPortSpread, alignAutomaticFacingPorts, automaticPortRhythmBridge, segmentIntersectsRect, routeHonorsEndpointSides, normalizeRoutePoints, polylineSegments as segmentsOf, legacyDefaultFromSide as defaultFromSide, legacyDefaultToSide as defaultToSide, chosenSide, polylinePath, properSegmentIntersection } from '../shared/geometry.mjs';

import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { alignReturnTracks, bypassRail, elbow, fanDiagonal, inletShaftClearance, reserveBypasses, separateChannelEnds, separateElbows, spansSibling } from './dataflow-tracks.mjs';
import { forwardStageLimit, hasPinnedFlowGeometry } from './joint-label-routing.mjs';
import { splitVerticalReturns } from './return-routing.mjs';
import { centerFanStages, reserveVerticalGaps, spreadIncoming } from './incoming-fans.mjs';
import { alignLanePorts, laneVia } from './ordered-lanes.mjs';
import { flowStrokeWidth, layout, stageGap, captionRail, hasLabelGutters, diagramAreaTop, nodeGap, rowTops, portPitch, portSpan } from './dataflow-layout.mjs';

const ENDPOINT_STUB = 24;
const RETURN_GAP = 20;

export function createDataflowRouting({
  dataflow, nodes, viewBox, automaticShowcase, automaticTracks, probe, outside, skipBypasses, compareTies, verticalPairs,
  automaticSourceSides, stageFrame, trackMode, channels, lanes, splitCorners, exchanges, turn, returns, fans, wideSplits, wideInlet,
}) {
    const refitting = hasLabelGutters();
    // A bypass leaves the card inset before it reaches the stage border.
    const gutterReach = refitting ? layout.cardInset + layout.trackGap : ENDPOINT_STUB;
    const trackSides = new Map(lanes ?? channels);
    const fanSides = automaticTracks && !trackSides.size
      && dataflow.nodes.every(node => node.height === undefined && node.yOffset === undefined)
      ? centerFanStages(nodes, dataflow.flows) : undefined;
    const separateTracks = trackMode === 'separate' || trackMode === 'compact';
    if (separateTracks) reserveBypasses(dataflow.flows, nodes, trackSides, flow => flowSides(flow, null));
    if (outside?.over) trackSides.set(outside.over, { fromSide: 'top', toSide: 'top' });
    // The other diagonal now has the gutter to itself. Release its row
    // channel so an in-stage transfer can keep both centre ports.
    if (outside?.inner) trackSides.delete(outside.inner);
    if (outside?.onward) automaticSourceSides.set(outside.onward, outside.sides.toSide);
    if (turn) {
      trackSides.delete(turn.out);
      trackSides.delete(turn.back);
    }
    // A straight read/write caption starts 5px from its shaft. Leave
    // another 4px beyond its mask for a branch on the same face.
    const captionSpace = 5 + layout.labelH + 4;
    const portSpacing = 18;
    // A row channel frees one receiver. The other still has two incoming
    // chevrons, so reserve their full pitch on both sides of the inlet.
    const inletPitch = wideInlet && Math.max(...wideInlet.map(f => portPitch(flowStrokeWidth(f), true)));
    const inletSpacing = id => wideInlet?.some(f => f.from === id || f.to === id) ? inletPitch : 0;
    const returnHeight = 2 * (16 + captionSpace + (returns ? portSpacing / 2 : 0));
    const returnFaces = [];
    const denseFans = new Map();
    const bypassEnds = new Set();
    let hasDenseSplit = false;
    // Seven incoming arrows cannot fit on a 58px box after the corner gutters.
    // Use spare row space around its centre, so clear same-row outputs stay
    // straight. Explicit geometry and incident route/label pins stay authoritative.
    if (automaticShowcase) {
      const flows = asArray(dataflow.flows);
      const originalBoxes = [...nodes.values()].map(node => ({ ...node }));
      const rowBudget = Math.min(...rowTops.slice(1).map((y, index) => y - rowTops[index])) - nodeGap;
      for (const authored of asArray(dataflow.nodes)) {
        if (authored.height !== undefined || authored.yOffset !== undefined) continue;
        const node = nodes.get(authored.id);
        const incident = flows.filter(flow => flow.from === node.id || flow.to === node.id);
        if (incident.some(hasPinnedFlowGeometry)) continue;
        const sides = { left: [], right: [] };
        for (const flow of incident) {
          if (!nodes.has(flow.from) || !nodes.has(flow.to)) continue;
          if (automaticTracks && spansSibling(nodes.get(flow.from), nodes.get(flow.to), nodes)) bypassEnds.add(node.id);
          // A finished-route bypass may redistribute ports on these boxes.
          // Use the original sides when measuring the boxes themselves.
          const { fromSide, toSide } = flowSides(flow, null);
          if (flow.from === node.id) sides[fromSide]?.push({ flow, incoming: false, width: flowStrokeWidth(flow) });
          if (flow.to === node.id) sides[toSide]?.push({ flow, incoming: true, width: flowStrokeWidth(flow) });
        }
        // Four ports leave less than 10px between centres on a standard card.
        const face = sides.left.length > sides.right.length ? sides.left : sides.right;
        const isDenseFan = refitting && automaticTracks && face.length >= 4 && face.every(item => item.incoming === face[0].incoming);
        // Each outside branch on a read/write face needs a caption and two
        // clearances between its port and the nearer of the paired ports.
        const crowded = exchanges?.size ? Object.values(sides).filter(items => {
          if (items.length !== 3 && !(returns && items.length === 4)) return false;
          const pair = items.filter(item => exchanges.has(item.flow));
          return pair.length === 2 && exchanges.get(pair[0].flow) === pair[1].flow;
        }) : [];
        // Five departures leave only 6.5px per interval. Expand outgoing-only
        // splits only inside a verified refit candidate so shared-worker grids
        // keep their passing baseline if shifted ports introduce a crossing.
        const splitHeight = Math.max(0, ...Object.values(sides).map(items =>
          !items.some(item => item.incoming) && items.length >= 5 ? portSpan(items, layout.trackGap) : 0));
        const desired = Math.max(node.height, 2 * layout.portInset + inletSpacing(node.id), wideSplits ? splitHeight : 0,
          ...Object.values(sides).map(items => items.some(item => item.incoming) ? portSpan(items) : 0));
        const neighbours = originalBoxes.filter(other => other.id !== node.id
          && other.x < node.x + node.width + nodeGap && other.x + other.width + nodeGap > node.x);
        const limit = Math.min(rowBudget,
          2 * (node.cy - diagramAreaTop),
          ...neighbours.map(other => {
            const distance = Math.abs(other.cy - node.cy);
            // Split spare space with another growing box, and also respect a
            // taller authored neighbour. Use original bounds for stable ordering.
            return Math.min(distance - nodeGap, 2 * distance - other.height - 2 * nodeGap);
          }));
        if (Math.min(splitHeight, limit) > node.height) hasDenseSplit = true;
        const height = Math.min(crowded.length ? Math.max(desired, returnHeight) : desired, limit);
        if (height >= returnHeight) {
          for (const items of crowded) returnFaces.push({ items, node, pitch: (node.height - 32) / 2 });
        }
        if (height > node.height) {
          node.autoHeightInset = (height - node.height) / 2;
          node.y -= node.autoHeightInset;
          node.height = height;
        }
        if (isDenseFan) {
          if (!denseFans.has(face.length)) denseFans.set(face.length, []);
          denseFans.get(face.length).push({ node, limit });
        }
      }
    }
    // Share small increases across the grid. For taller cards, match the
    // spacing of equally busy splits and joins without growing other cards.
    if (refitting) {
      const cards = [...nodes.values()];
      if (cards.every(node => node.height <= 64)) {
        const height = Math.max(...cards.map(node => node.height));
        for (const node of cards) {
          node.height = height;
          node.y = node.cy - height / 2;
        }
      } else {
        for (const group of denseFans.values()) {
          const target = Math.max(...group.map(item => item.node.height));
          for (const { node, limit } of group) {
            const next = Math.min(target, limit);
            if (next > node.height) {
              node.height = next;
              node.y = node.cy - next / 2;
            }
          }
        }
      }
    }
    if (fans) reserveVerticalGaps(nodes, dataflow.flows);
    function supportsAutomaticCrossover(flow) {
      return automaticShowcase && !flow.via && (!flow.route || flow.route === 'auto')
        && flow.channelX === undefined && flow.channelY === undefined;
    }

    function outerApproach(start, end, { fromSide, toSide }, gap) {
      const x = end[0] + (toSide === 'right' ? gutterReach : -gutterReach);
      const y = start[1] + (fromSide === 'top' ? -gap : gap);
      return [[start[0], y], [x, y], [x, end[1]]];
    }

    function routeVia(flow, from, to, start, end) {
      if (flow.via) return flow.via;
      if (lanes?.has(flow)) return laneVia(lanes.get(flow), start, end, nodes, RETURN_GAP);
      if (!probe && skipBypasses?.has(flow)) {
        const { channelY } = skipBypasses.get(flow);
        return [[start[0], channelY], [end[0], channelY]];
      }
      if (!probe && outside?.flow === flow) {
        if (outside.inner) {
          const { fromSide, toSide } = outside.sides;
          return fromSide === 'left'
            ? outerApproach(end, start, { fromSide: toSide, toSide: fromSide }, RETURN_GAP).reverse()
            : outerApproach(start, end, outside.sides, RETURN_GAP);
        }
        if (outside.sides) {
          const y = Math.max(...[...nodes.values()].filter(node => (from.stage - node.stage) * (to.stage - node.stage) <= 0)
            .map(node => node.y + node.height)) + RETURN_GAP;
          // Keep perimeter skips compact. Only an interior skip has two gutters.
          const direction = Math.sign(to.stage - from.stage);
          const interior = dataflow.stages[from.stage - direction] && dataflow.stages[to.stage + direction];
          const reach = (interior ? gutterReach : ENDPOINT_STUB) * direction;
          return [[start[0] - reach, start[1]], [start[0] - reach, y], [end[0] + reach, y], [end[0] + reach, end[1]]];
        }
        const reach = !refitting ? portSpacing : outside.internal ? layout.portInset : ENDPOINT_STUB;
        const rail = outside.side === 'left' ? Math.min(start[0], end[0]) - reach
          : Math.max(start[0], end[0]) + reach;
        return [[rail, start[1]], [rail, end[1]]];
      }
      const track = trackSides.get(flow);
      if (track) {
        const { fromSide, toSide } = track;
        if (toSide === 'left' || toSide === 'right') {
          return outerApproach(start, end, track, ENDPOINT_STUB);
        }
        const y = outside?.over === flow ? Math.min(start[1], end[1]) - 18
          : channels?.has(flow) ? (start[1] + end[1]) / 2
          : fromSide === toSide ? bypassRail(start, end, fromSide)
            : end[1] - Math.sign(end[1] - start[1]) * 16;
        return [[start[0], y], [end[0], y]];
      }
      if (earlyTurns.has(flow)) {
        const x = start[0] + Math.sign(end[0] - start[0]) * 16;
        return [[x, start[1]], [x, end[1]]];
      }
      switch (flow.route || 'auto') {
        case 'straight':
          return [];
        case 'vertical-channel': {
          const x = flow.channelX ?? start[0] + (end[0] > start[0] ? 44 : -44);
          return [[x, start[1]], [x, end[1]]];
        }
        case 'bottom-channel': {
          const y = flow.channelY ?? Math.max(from.y + from.height, to.y + to.height) + 26;
          return [[start[0], y], [end[0], y]];
        }
        case 'top-channel': {
          const y = flow.channelY ?? Math.min(from.y, to.y) - 24;
          return [[start[0], y], [end[0], y]];
        }
        case 'auto':
        default: {
          const { fromSide, toSide } = flowSides(flow);
          const fromVertical = fromSide === 'top' || fromSide === 'bottom';
          const toVertical = toSide === 'top' || toSide === 'bottom';
          const acrossDelta = fromVertical && toVertical
            ? Math.abs(start[0] - end[0]) : Math.abs(start[1] - end[1]);
          if (automaticShowcase && acrossDelta > 0.0001 && acrossDelta < 16) {
            // Spread ports can differ by only 7px/14px. Reuse the bounded bridge
            // rather than emit a midpoint turn below our own rhythm floor.
            const bridge = automaticPortRhythmBridge(start, end, fromSide, toSide, {
              accept: points => ![...nodes.values()].some(node => (
                node.id !== from.id && node.id !== to.id && points.slice(1).some((point, index) =>
                  segmentIntersectsRect({ start: points[index], end: point }, node, 2))
              )),
            });
            if (bridge) return bridge.slice(1, -1);
          }
          if (fromVertical !== toVertical) {
            // Perpendicular sides meet at one corner when both endpoints face it;
            // otherwise each leaves through a short stub before the corner.
            const outward = { left: [-24, 0], right: [24, 0], top: [0, -24], bottom: [0, 24] };
            const stub = (point, side) => [point[0] + outward[side][0], point[1] + outward[side][1]];
            const startStub = stub(start, fromSide);
            const endStub = stub(end, toSide);
            const route = [
              [fromVertical ? [start[0], end[1]] : [end[0], start[1]]],
              [startStub, [startStub[0], endStub[1]], endStub],
              [startStub, [endStub[0], startStub[1]], endStub],
            ].find(candidate => {
              const points = normalizeRoutePoints([start, ...candidate, end]);
              return routeHonorsEndpointSides(points, fromSide, toSide)
                && ![...nodes.values()].some(node => points.slice(1).some((point, index) => (
                  segmentIntersectsRect({ start: points[index], end: point }, node, 2)
                  && !((node.id === from.id && index === 0) || (node.id === to.id && index === points.length - 2)))));
            });
            if (route) return route;
          }
          if (automaticShowcase && fromVertical && toVertical) {
            if (Math.abs(start[0] - end[0]) < 0.0001) return [];
            let midY = (start[1] + end[1]) / 2;
            if (turn?.parallel && (flow === turn.out || flow === turn.back)) {
              // The two port pairs have the same left-to-right order.
              // Turn the inside track first, mirrored on a rising pair.
              const diagonal = Math.sign((end[1] - start[1]) * (end[0] - start[0]));
              midY -= diagonal * Math.sign(start[0] - from.cx) * (layout.labelH / 2 + 2);
            }
            return [[start[0], midY], [end[0], midY]];
          }
          if (Math.abs(start[1] - end[1]) < 4) return [];
          const rail = captionRail(flow, Math.min(from.stage, to.stage));
          if (rail > Math.min(start[0], end[0]) + 16 && rail < Math.max(start[0], end[0]) - 16) {
            return [[rail, start[1]], [rail, end[1]]];
          }
          const midX = start[0] + (end[0] - start[0]) / 2;
          // Across several stages the midpoint can fall inside a middle stage's
          // node; then turn in the clear inter-stage gap nearest to it.
          const gapXs = asArray(dataflow.stages).slice(1).map((_, index) => stageGap(index).center)
            .filter((x) => x > Math.min(start[0], end[0]) && x < Math.max(start[0], end[0]))
            .sort((left, right) => Math.abs(left - midX) - Math.abs(right - midX));
          const turnX = [midX, ...gapXs].find((x) => {
            const points = [start, [x, start[1]], [x, end[1]], end];
            return ![...nodes.values()].some((node) => node.id !== from.id && node.id !== to.id
              && points.slice(1).some((point, index) => segmentIntersectsRect({ start: points[index], end: point }, node, 2)));
          }) ?? midX;
          return [[turnX, start[1]], [turnX, end[1]]];
        }
      }
    }

    // A free side can be tried against the finished diagram. Preserve other
    // port slots and labels so an alternative cannot restart crowded routing.
    const pathCache = new Map(probe ? [...probe.baseline.routes].map(([flow, route]) => {
      const points = flow === probe.flow ? probe.points : probe.moves?.get(flow) ?? route.points;
      return [flow, { points, d: polylinePath(points) }];
    }) : []);

    function flowSides(flow, bypass = probe) {
      const from = nodes.get(flow.from);
      const to = nodes.get(flow.to);
      if (bypass?.flow === flow) return bypass.sides ?? { fromSide: bypass.side, toSide: bypass.side };
      if (bypass?.baseline.routes.has(flow)) return bypass.baseline.routes.get(flow).sides;
      if (outside?.flow === flow) return outside.sides ?? { fromSide: outside.side, toSide: outside.side };
      if (skipBypasses?.has(flow)) {
        const { fromSide, toSide } = skipBypasses.get(flow);
        return { fromSide, toSide };
      }
      if (turn?.out === flow) return { fromSide: turn.hubSide, toSide: turn.peerSide };
      if (turn?.back === flow) return { fromSide: turn.peerSide, toSide: turn.hubSide };
      if (trackSides.has(flow)) return trackSides.get(flow);
      if (fanSides?.has(flow)) return fanSides.get(flow);
      return {
        fromSide: chosenSide(flow.fromSide, automaticSourceSides.get(flow) || defaultFromSide(from, to)),
        toSide: chosenSide(flow.toSide, defaultToSide(from, to)),
      };
    }

    // A branch passing a sibling needs the outer slot. Keep the main
    // branch inside at a tied port, mirroring the fork at the inlet.
    function stackOrder(a, b) {
      const hub = a.from === b.from ? a.from : a.to === b.to ? a.to : undefined;
      if (!bypassEnds.has(hub)) return 0;
      const main = Number(b.variant === 'emphasis') - Number(a.variant === 'emphasis');
      const inlet = nodes.get(hub).stage === 0 && [a, b].every(f => nodes.get(f.from).stage === nodes.get(f.to).stage);
      return inlet ? -main : main;
    }

    // The shared default of 14px packs two 10px arrowheads on top of each other.
    // Raise the ceiling so a side that has room spreads them; a short side still
    // clamps to usable/(n-1) and keeps the previous layout.
    const automaticPorts = automaticPortSpread(dataflow.flows, nodes, {
      sideFor: (flow, endpoint) => flowSides(flow)[endpoint === 'source' ? 'fromSide' : 'toSide'],
      maxSpacing: portSpacing,
      compareTies: compareTies ?? stackOrder,
      // A returning branch can share a side with an incoming arrow.
      // Separate their dot and arrowhead without moving unrelated ports.
      spacingFor: (outside || wideInlet) && ((a, b) => Math.max(
        a === outside?.flow || b === outside?.flow ? captionSpace : portSpacing,
        inletSpacing(a.from === b.from || a.from === b.to ? a.from : a.to))),
      orderFor(flow, end, side) {
        if (lanes?.has(flow)) return lanes.get(flow)[end];
        if (outside?.flow === flow && outside.sides && !outside.inner) return Infinity;
        if (!separateTracks || (side !== 'left' && side !== 'right')) return;
        const [node, other] = end === 'source' ? [nodes.get(flow.from), nodes.get(flow.to)]
          : [nodes.get(flow.to), nodes.get(flow.from)];
        // On a tie the nearer destination turns first. With default
        // rows, at most four stage steps cannot reverse the row order.
        return other.cy + Math.sign(node.cy - other.cy) * Math.abs(node.stage - other.stage);
      },
    });

    // The default port order is by peer and then flow id on both faces.
    // Mirror one face on the two diagonals where this would cross the pair.
    if (turn?.reverse) {
      const a = automaticPorts.get(turn.out)?.from, b = automaticPorts.get(turn.back)?.to;
      if (a && b) [a[0], b[0]] = [b[0], a[0]];
    }
    const routable = asArray(dataflow.flows).filter(flow => nodes.has(flow.from) && nodes.has(flow.to));
    const groups = new Map();
    if (automaticShowcase && !probe) for (const flow of routable) for (const field of ['from', 'to']) {
      const side = flowSides(flow)[field === 'from' ? 'fromSide' : 'toSide'];
      const key = `${flow[field]}\0${side}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ flow, field, side });
    }
    if (lanes) alignLanePorts(lanes, dataflow.flows, nodes, automaticPorts, portSpacing, trackMode === 'centered' && groups);
    if (channels?.size > 1) separateChannelEnds(channels, nodes, automaticPorts, portSpacing);
    // Keep the pair within reach of the opposite face before mirroring it.
    // Only the outside branch needs the full caption gap.
    for (const { items, node, pitch } of returnFaces) {
      if (returns) {
        // Align the paired ports even when both faces have extra branches.
        // Reserve at most one outside slot above and one below.
        const point = item => automaticPorts.get(item.flow)?.[item.incoming ? 'to' : 'from'];
        if (!items.every(point)) continue;
        const pair = items.filter(item => exchanges.has(item.flow)).map(point).sort((a, b) => a[1] - b[1]);
        const branches = items.filter(item => !exchanges.has(item.flow)).map(point);
        if (branches.length === 2 && (branches[0][1] - node.cy) * (branches[1][1] - node.cy) >= 0) continue;
        for (const branch of branches) branch[1] = node.cy + (branch[1] < node.cy ? -1 : 1) * (captionSpace + portSpacing / 2);
        pair[0][1] = node.cy - portSpacing / 2;
        pair[1][1] = node.cy + portSpacing / 2;
        continue;
      }
      for (const { flow, incoming } of items) {
        const point = automaticPorts.get(flow)?.[incoming ? 'to' : 'from'];
        if (point) point[1] = node.cy + Math.sign(point[1] - node.cy)
          * (exchanges.has(flow) ? Math.min(portSpacing, pitch) : captionSpace);
      }
    }
    const earlyTurns = !probe && (separateTracks || verticalPairs)
      ? alignReturnTracks(dataflow.flows, nodes, automaticPorts, flowSides, { horizontal: separateTracks, verticalPairs })
      : new Set();

    function pathFor(flow) {
      if (pathCache.has(flow)) return pathCache.get(flow);
      const from = nodes.get(flow.from);
      const to = nodes.get(flow.to);
      const ports = automaticPorts.get(flow);
      const { fromSide, toSide } = flowSides(flow);
      let start = ports?.from || anchor(from, fromSide);
      let end = ports?.to || anchor(to, toSide);
      if (automaticShowcase && flow.labelDx === undefined && flow.labelDy === undefined && flow.labelSegment === undefined) {
        // Keep a long transfer in its sorted slot. Requiring 18px at
        // the unchanged end can force a bridge across its neighbours.
        const sortedSkip = separateTracks && Math.abs(from.stage - to.stage) > 1 && !hasPinnedFlowGeometry(flow);
        const slotGap = sortedSkip ? 10 : refitting ? layout.trackGap : portSpacing;
        const aligned = alignAutomaticFacingPorts(flow, from, to, start, end, fromSide, toSide, ports, {
          // A wider receiving slot may sit beyond the usual bridge limit.
          // Let its free source align, keeping both corner and port checks.
          maxDelta: ports?.to && from.row === to.row && inletSpacing(to.id) > portSpacing ? inletPitch : undefined,
          accept: points => {
            if ([...nodes.values()].some(node => node.id !== from.id && node.id !== to.id
                && segmentIntersectsRect({ start: points[0], end: points[1] }, node, 2))) return false;
            // A pinned route still occupies its endpoint. Check both ends: on a
            // short crowded side, keeping the bridge also preserves space for
            // labels between neighbouring branches.
            for (const [rect, side, point] of [
              [from, fromSide, points[0]], [to, toSide, points[1]],
            ]) {
              for (const other of asArray(dataflow.flows)) {
                if (other === flow || !nodes.has(other.from) || !nodes.has(other.to)) continue;
                for (const field of ['from', 'to']) {
                  if (other[field] !== rect.id || flowSides(other)[field === 'from' ? 'fromSide' : 'toSide'] !== side) continue;
                  const occupied = automaticPorts.get(other)?.[field] || anchor(rect, side);
                  const unchanged = point === ports?.from || point === ports?.to;
                  const spacing = unchanged && !hasPinnedFlowGeometry(other) ? slotGap : portSpacing;
                  if (Math.hypot(point[0] - occupied[0], point[1] - occupied[1]) < spacing - 0.0001) return false;
                }
              }
            }
            return true;
          },
        });
        start = aligned.start;
        end = aligned.end;
      }
      // Drop consecutive duplicate points so a purely vertical (or horizontal)
      // auto-route never emits a zero-length final segment — SVG derives
      // marker-end orientation from the last segment, and a degenerate segment
      // leaves the arrowhead angle undefined (see #169).
      const rawPoints = [start, ...routeVia(flow, from, to, start, end), end];
      const points = [];
      for (const p of rawPoints) {
        const prev = points.at(-1);
        if (!prev || Math.abs(p[0] - prev[0]) > 0.0001 || Math.abs(p[1] - prev[1]) > 0.0001) {
          points.push(p);
        }
      }
      // Guard against an all-degenerate route (e.g. start === end): keep both
      // endpoints so the path is still well-formed even if the marker is hidden.
      if (points.length < 2) points.push(end);
      const routed = { d: polylinePath(points), points };
      pathCache.set(flow, routed);
      return routed;
    }

    const resolvedCrossoverFlows = new Set();
    const related = (left, right) => [left.from, left.to].some(id => id === right.from || id === right.to);
    // A forward-collinear via is interior to the drawn line. Keep the original
    // points for rendering and labelSegment, and merge only for route analysis.
    const crossingSegments = points => segmentsOf(normalizeRoutePoints(points));
    const intersectionCount = (points, otherPoints) => {
      const pts = normalizeRoutePoints(points);
      const otherPts = normalizeRoutePoints(otherPoints);
      let count = 0;
      for (let i = 0; i < pts.length - 1; i += 1) {
        for (let j = 0; j < otherPts.length - 1; j += 1) {
          if (properSegmentIntersection(pts[i], pts[i + 1], otherPts[j], otherPts[j + 1])) count += 1;
        }
      }
      return count;
    };
    const crosses = (left, right) => intersectionCount(pathFor(left).points, pathFor(right).points) > 0;
    const unrelated = flow => routable.filter(other => other !== flow && !related(flow, other));
    const length = points => {
      let sum = 0;
      for (let i = 0; i < points.length - 1; i += 1) {
        sum += Math.abs(points[i + 1][0] - points[i][0]);
        sum += Math.abs(points[i + 1][1] - points[i][1]);
      }
      return sum;
    };
    // The grid adds 2px clearance and tries tracks 1px outside it.
    // Match its outer tracks to the handoff and return distances.
    const detourX = refitting ? gutterReach - 3 : 12;
    const detourY = refitting ? RETURN_GAP - 3 : 12;
    function intrudesNode(flow, points, movingTrack = false) {
      const trackGap = refitting || (automaticTracks && movingTrack) ? layout.trackGap - 0.0001 : 2;
      return [...nodes.values()].some(node => segmentsOf(points).some((segment, index) => (
        segmentIntersectsRect(segment, node, node.id === flow.from || node.id === flow.to ? 2 : trackGap)
        && !((node.id === flow.from && index === 0) || (node.id === flow.to && index === points.length - 2))
      )));
    }
    function sharesCorridor(flow, points, deferred = new Set()) {
      return unrelated(flow).some(other => {
        const occupied = deferred.has(other)
          ? endpointStubs(other).map(({ start, end }) => [start, end])
          : [pathFor(other).points];
        return occupied.some(otherPoints => collectAmbiguousCorridors({
          routedRelations: [{ relation: flow, points }, { relation: other, points: otherPoints }],
        }).length > 0);
      });
    }
    function endpointStubs(flow) {
      const points = pathFor(flow).points;
      const { fromSide, toSide } = flowSides(flow);
      const directions = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
      return [[points[0], fromSide], [points.at(-1), toSide]].map(([start, side]) => ({
        start, end: start.map((value, axis) => value + directions[side][axis] * ENDPOINT_STUB),
      }));
    }
    function crossingFlows(flow, points) {
      return unrelated(flow).filter(other => intersectionCount(points, pathFor(other).points) > 0);
    }
    function readingCost(flow, points) {
      return length(points) + Math.max(0, points.length - 2) * 48 + crossingFlows(flow, points).length * 160;
    }

    // Check nearby simple corridors before accepting a grid detour. Coordinate
    // thinning can discard an open two-bend corridor beside an occupied one.
    // Bound these candidates; the grid still handles routes around obstacles.
    function compactCorridors(flow, frames, { railBounds, occupiedRails = [], end = pathFor(flow).points.at(-1) } = {}) {
      const { fromSide, toSide } = flowSides(flow);
      const axis = fromSide === 'right' && toSide === 'left' ? 0
        : fromSide === 'left' && toSide === 'right' ? 0
        : fromSide === 'bottom' && toSide === 'top' ? 1
        : fromSide === 'top' && toSide === 'bottom' ? 1 : -1;
      if (axis < 0) return [];
      const start = pathFor(flow).points[0];
      const low = Math.min(start[axis], end[axis]) + ENDPOINT_STUB;
      const high = Math.max(start[axis], end[axis]) - ENDPOINT_STUB;
      if (low > high) return [];
      const middle = (low + high) / 2;
      const coordinates = new Set([low, middle, high, ...(railBounds ?? [])]);
      for (const { points: [[x]], clearance } of occupiedRails) {
        coordinates.add(x - Math.ceil(clearance));
        coordinates.add(x + Math.ceil(clearance));
      }
      const others = routable.filter(other => other !== flow);
      for (const other of others) {
        for (const segment of segmentsOf(pathFor(other).points)) {
          if (segment.start[axis] === segment.end[axis]) {
            coordinates.add(segment.start[axis] - 8);
            coordinates.add(segment.start[axis] + 8);
            if (railBounds) {
              coordinates.add(segment.start[axis] - 24);
              coordinates.add(segment.start[axis] + 24);
            }
          }
        }
      }
      return [...coordinates].filter(value => value >= low && value <= high
        && (!railBounds || (value >= railBounds[0] && value <= railBounds[1]))
        && occupiedRails.every(({ points: [[x]], clearance }) => Math.abs(value - x) >= clearance))
        .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || (railBounds ? a - b : 0)).slice(0, 16)
        .map(value => {
          const a = [...start], b = [...end];
          a[axis] = b[axis] = value;
          return normalizeRoutePoints([start, a, b, end]);
        }).filter(points => routeHonorsEndpointSides(points, fromSide, toSide)
          && !intrudesNode(flow, points)
          && !collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
          && !collectBorderRuns({ routedRelations: [{ points }], frames })
            .some(hit => railBounds !== undefined || hit.side !== 'bottom')
          && crossingFlows(flow, points).every(supportsAutomaticCrossover)
          && !others.some(other => collectAmbiguousCorridors({
            routedRelations: [{ relation: flow, points }, { relation: other, points: pathFor(other).points }],
            includeSharedEndpoints: () => true,
          }).length));
    }

    // Only the final caption retry compares label ownership as well as
    // crossings. Wait for that check before reusing disjoint tracks.
    if (separateTracks && !probe) separateElbows(routable, nodes, pathFor, pathCache, {
      clearance: splitCorners ? 4 : 0, splitBands: Boolean(exchanges), compact: Boolean(fans) || trackMode === 'compact',
    });

    // Preset paths can cross unrelated flows. Prefer a short clear detour, but
    // give resolved crossings the same finite reading cost as Architecture rather
    // than forcing a perimeter excursion. Crossings with authored routes still
    // need a clear detour; only actual automatic/automatic crosses get halos.
    if (automaticShowcase && !probe) {
      // The stage bottoms are fitted below the final routes and labels later.
      // Reserve the fixed tops/sides now, extending sides past the search area.
      const routingBottom = Math.max(viewBox[1], ...[...nodes.values()].map(node => node.y + node.height),
        ...routable.flatMap(flow => pathFor(flow).points.map(point => point[1]))) + detourY + ENDPOINT_STUB;
      const routingFrames = asArray(dataflow.stages).map((stage, index) => ({
        ...stageFrame(stage, index), height: routingBottom - layout.stageY,
      }));
      const stageBorders = routingFrames.flatMap(frame => frameBorderSegments(frame).filter(border => border.side !== 'bottom'));
      function gridDetour(flow, allowAvoidedCrossings = false, deferred = new Set()) {
        const { points } = pathFor(flow);
        const { fromSide, toSide } = flowSides(flow);
        const others = unrelated(flow);
        const right = forwardStageLimit(flow, nodes, routingFrames);
        const options = {
          start: points[0],
          end: points.at(-1),
          accept: path => path.every(([x]) => x <= right),
          points: [points[0], points.at(-1)],
          // Keep a detour a readable gap away from the nodes it passes; only its
          // own endpoints are held to the grid's 2-unit clearance.
          obstacles: [...nodes.values()].map(node => (node.id === flow.from || node.id === flow.to ? node : {
            x: node.x - detourX, y: node.y - detourY,
            width: node.width + detourX * 2, height: node.height + detourY * 2,
          })),
          fromSide,
          toSide,
          clearance: 2,
          maximumObstacleCount: 80,
          endpointStubPx: fromSide === 'left' || fromSide === 'right' ? gutterReach : ENDPOINT_STUB,
          maximumGridNodes: 4096,
          avoidedSegments: others.flatMap(other => deferred.has(other) ? endpointStubs(other) : crossingSegments(pathFor(other).points)),
          allowAvoidedCrossings,
          minimumAvoidedOverlapPx: 8,
          routeSeparationPx: 8,
          minimumSegmentPx: 16,
          bendPenaltyPx: 48,
        };
        let detour = shortestOrthogonalGridRoute(options);
        // Frame constraints add coordinates to the grid. Keep an already-clear
        // route stable; only retry if this route actually borrows a frame side.
        if (detour && collectBorderRuns({ routedRelations: [{ points: detour.points }], frames: routingFrames })
          .some(hit => hit.side !== 'bottom')) {
          detour = shortestOrthogonalGridRoute({ ...options, borderSegments: stageBorders });
        }
        // The grid preserves both endpoint coordinates, even when their axes
        // are closer than its coalescing distance. Check the resulting route
        // before a cheaper micro jog can replace a readable port bridge.
        const normalized = detour && normalizeRoutePoints(detour.points);
        return normalized && !collectRouteRhythmIssues({ routedRelations: [{ points: normalized }] }).length
          ? normalized : null;
      }
      function detourFor(flow) {
        const { points } = pathFor(flow);
        const normalized = gridDetour(flow);
        if (!normalized) return null;
        // Reuse Architecture's finite reading cost: 48px per bend, 160px per
        // resolved crossing. A small clear detour still wins over a crossover.
        const currentCost = readingCost(flow, points);
        const detourCost = length(normalized) + Math.max(0, normalized.length - 2) * 48;
        // A halo resolves an edge/edge crossing, never an edge through a node.
        // Keep the clear detour even when the obstructed preset costs less.
        const canResolve = supportsAutomaticCrossover(flow) && crossingFlows(flow, points).every(supportsAutomaticCrossover)
          && !sharesCorridor(flow, points) && !intrudesNode(flow, points);
        if (canResolve && detourCost >= currentCost) return null;
        return { flow, routed: { d: polylinePath(normalized), points: normalized }, cost: detourCost - currentCost };
      }
      // A skipped stage/row or shared corridor can obstruct a preset without a
      // proper crossing. Repair those routes first; otherwise the crossing pass either
      // misses them or treats every neighbouring edge as an impenetrable wall.
      // Both bounded searches keep node clearance and separate corridors. Only
      // automatic/automatic crosses can use the shorter, halo-resolved option.
      // Repairing a later preset can free a corridor for an earlier one. An
      // already-obstructed automatic preset is not a settled corridor: two such
      // presets can cover each other's endpoint stubs. Defer those presets while
      // repairing one route, but reserve their endpoint stubs so they can still
      // leave and enter their nodes. Plan the others around that repaired route.
      // Supplied routes and routes already clear of nodes remain obstacles.
      // Node intrusions only decrease; stop as soon as no route improves. Final
      // validation still checks every route, including any unrepaired preset.
      for (let pass = 0; pass < routable.length; pass += 1) {
        let repaired = false;
        for (const flow of routable) {
          if (!supportsAutomaticCrossover(flow)) continue;
          const current = pathFor(flow).points;
          if (!intrudesNode(flow, current) && !sharesCorridor(flow, current)) continue;
          const { fromSide, toSide } = flowSides(flow);
          const candidatesFor = deferred => [gridDetour(flow, false, deferred), gridDetour(flow, true, deferred)].filter(points => points
            && routeHonorsEndpointSides(points, fromSide, toSide) && !intrudesNode(flow, points)
            && !sharesCorridor(flow, points, deferred) && crossingFlows(flow, points).every(supportsAutomaticCrossover));
          let candidates = candidatesFor(new Set());
          if (!candidates.length) {
            const deferred = new Set(unrelated(flow).filter(other => supportsAutomaticCrossover(other)
              && intrudesNode(other, pathFor(other).points)));
            if (deferred.size) candidates = candidatesFor(deferred);
          }
          candidates.push(...compactCorridors(flow, routingFrames));
          candidates.sort((left, right) => readingCost(flow, left) - readingCost(flow, right));
          if (candidates.length && JSON.stringify(candidates[0]) !== JSON.stringify(current)) {
            pathCache.set(flow, { d: polylinePath(candidates[0]), points: candidates[0] });
            repaired = true;
          }
        }
        if (!repaired) break;
      }
      if (returns) splitVerticalReturns(returns, {
        nodes, pathFor, pathCache, length, intrudesNode, sharesCorridor, crossingFlows, supportsAutomaticCrossover,
      });
      // Resolve the most useful clear detour first. Remaining automatic crosses
      // get explicit halos; supplied geometry retains its crossing diagnostic.
      for (let pass = 0; pass < routable.length; pass += 1) {
        const crossing = routable.filter(flow => supportsAutomaticCrossover(flow) && unrelated(flow).some(other => crosses(flow, other)));
        const options = crossing.map(detourFor).filter(Boolean).sort((left, right) => left.cost - right.cost);
        const before = routable.filter(flow => unrelated(flow).some(other => crosses(flow, other))).length;
        const chosen = options.find(({ flow, routed }) => {
          const previous = pathCache.get(flow);
          pathCache.set(flow, routed);
          const after = routable.filter(other => unrelated(other).some(next => crosses(other, next))).length;
          if (after < before) return true;
          pathCache.set(flow, previous);
          return false;
        });
        if (!chosen) break;
      }
    }

    const foldsBack = points => {
      const segments = segmentsOf(points);
      return segments.some((segment, index) => segments.slice(index + 2).some(other => segmentIntersectsRect(segment, {
        x: Math.min(other.start[0], other.end[0]), y: Math.min(other.start[1], other.end[1]),
        width: Math.abs(other.end[0] - other.start[0]), height: Math.abs(other.end[1] - other.start[1]),
      })));
    };

    // Route detours can reverse the direction used to sort a shared node's ports.
    // Reorder the existing slots by the first turn of the settled route, only when
    // the whole automatic group becomes shorter without adding any intersection.
    if (automaticShowcase && !probe) {
      const portFrames = asArray(dataflow.stages).map(stageFrame);
      const pinned = flow => !supportsAutomaticCrossover(flow)
        || ['fromSide', 'toSide', 'labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined);
      let probes = 0;
      for (const group of groups.values()) {
        if (probes >= 16) break;
        if (group.length < 2 || group.length > 8
          || group.some(({ flow, field }) => pinned(flow) || !automaticPorts.get(flow)?.[field])) continue;
        const axis = ['left', 'right'].includes(group[0].side) ? 1 : 0;
        const currentRoutes = group.map(item => ({ ...item, current: normalizeRoutePoints(pathFor(item.flow).points) }));
        if (currentRoutes.some(({ current }) => current.length < 2
          || current.some(point => !point.every(Number.isFinite)))) continue;
        const items = currentRoutes.map(({ current, ...item }) => {
          const outward = item.field === 'from' ? current : [...current].reverse();
          return { ...item, current, outward, coordinate: outward[0][axis],
            turn: outward.find(point => Math.abs(point[axis] - outward[0][axis]) > 0.0001)?.[axis] ?? outward[0][axis] };
        });
        const slots = items.map(item => item.coordinate).sort((a, b) => a - b);
        const ordered = [...items].sort((a, b) => a.turn - b.turn || a.coordinate - b.coordinate);
        if (ordered.every((item, index) => item.coordinate === slots[index])) continue;
        probes++;
        const proposal = new Map();
        let straightened = false;
        for (const [index, item] of ordered.entries()) {
          const outward = item.outward.map(point => [...point]);
          outward[0][axis] = slots[index];
          if (outward.length > 2) outward[1][axis] = slots[index];
          let points = item.field === 'from' ? outward : outward.reverse();
          const { fromSide, toSide } = flowSides(item.flow);
          const direct = [points[0], points.at(-1)];
          if (routeHonorsEndpointSides(direct, fromSide, toSide)
            && (direct[0][0] === direct[1][0] || direct[0][1] === direct[1][1])) points = direct;
          points = normalizeRoutePoints(points);
          if (points.length === 2 && item.current.length > 2) straightened = true;
          proposal.set(item.flow, points);
        }
        if (!straightened || items.some(({ flow, current }) => {
          const points = proposal.get(flow), { fromSide, toSide } = flowSides(flow);
          return points.length > current.length || length(points) > length(current) + 0.0001 || foldsBack(points)
            || !routeHonorsEndpointSides(points, fromSide, toSide) || intrudesNode(flow, points)
            || collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
            || collectBorderRuns({ routedRelations: [{ points }], frames: portFrames }).length
            || points.some(([x, y]) => x < 0 || y < 0 || x > viewBox[0] || y > viewBox[1] - layout.stageBottomPad)
            || routable.some(other => other !== flow && (
              intersectionCount(points, proposal.get(other) || pathFor(other).points)
                > intersectionCount(current, pathFor(other).points)
              || collectAmbiguousCorridors({
                routedRelations: [{ relation: flow, points }, { relation: other, points: proposal.get(other) || pathFor(other).points }],
                includeSharedEndpoints: () => true,
              }).length));
        })) continue;
        for (const { flow, field } of items) {
          const points = proposal.get(flow);
          pathCache.set(flow, { points, d: polylinePath(points) });
          automaticPorts.get(flow)[field] = field === 'from' ? points[0] : points.at(-1);
        }
      }

      function shaftBounds(stage) {
        const gap = stageGap(stage);
        return [gap.left + layout.labelInset, gap.right - layout.labelInset];
      }

      function outerTip(flow, end, direction) {
        const target = nodes.get(flow.to);
        const y = target.cy + direction * Math.min(portSpacing, target.height / 2 - layout.portInset);
        const group = groups.get(`${flow.to}\0${flowSides(flow).toSide}`);
        if (group.some(item => item.flow !== flow
          && Math.abs(pathFor(item.flow).points.at(item.field === 'from' ? 0 : -1)[1] - y) < 10)) return;
        return [end[0], y];
      }

      function separateShaft(flow, current, options, opposite) {
        const x = current[1][0];
        // The same inlet crossing may move from a rounded corner to a
        // straight segment. Every other pair keeps its crossing budget.
        const points = compactCorridors(flow, portFrames, options)
          .sort((a, b) => Math.abs(b[1][0] - x) - Math.abs(a[1][0] - x))
          .find(path => routable.every(other => {
            if (other === flow) return true;
            const peer = pathFor(other).points;
            return intersectionCount(path, peer) <= (other === opposite ? 1 : intersectionCount(current, peer));
          }));
        if (points) pathCache.set(flow, { points, d: polylinePath(points) });
      }

      // Opposing inlet diagonals enter different cards. Separate their
      // vertical shafts in the gutter before positioning the captions.
      if (automaticTracks) for (const flow of routable) {
        const current = pathFor(flow).points;
        if (nodes.get(flow.from).stage !== 0 || !elbow(current)) continue;
        const other = fanDiagonal(flow, routable, nodes, routable);
        if (!other) continue;
        const peer = pathFor(other).points;
        const clearance = inletShaftClearance(flow, current, other, peer);
        if (!clearance) continue;
        // Move only as far as needed, preserving the caption order.
        // If this side is blocked, the other elbow gets the same chance.
        const [left, right] = shaftBounds(0);
        const direction = Math.sign(current[1][0] - peer[1][0]) || Math.sign(current[1][1] - current[2][1]);
        const x = peer[1][0] + direction * clearance;
        if (x < left || x > right) continue;
        let end = current.at(-1);
        // Wide strokes can trade the shared shaft for a horizontal run
        // at the turn. Spread the free tip before that run reaches 8px.
        if (clearance >= 8 && end[1] === peer[0][1]) {
          end = outerTip(flow, end, Math.sign(end[1] - nodes.get(flow.to).cy));
          if (!end) continue;
        }
        separateShaft(flow, current, { railBounds: [x, x], end }, other);
      }

      // The adjacent elbow pass can miss a bypass or a constrained
      // inlet. Check the settled shafts before captions take the gap.
      const fixedBounds = new Set(asArray(dataflow.nodes).filter(node => node.height !== undefined || node.yOffset !== undefined)
        .map(node => node.id));
      for (const group of groups.values()) {
        const { side } = group[0];
        if (group.length < 2 || (side !== 'left' && side !== 'right')) continue;
        const inputs = group.filter(item => item.field === 'to').map(item => item.flow);
        if (inputs.length < 2) continue;
        const target = nodes.get(inputs[0].to);
        const unbundled = inputs.filter(flow => pinned(flow) || fixedBounds.has(flow.from) || fixedBounds.has(flow.to)
          || Math.abs(nodes.get(flow.from).stage - target.stage) !== 1);
        if (!unbundled.length) continue;
        const railBounds = shaftBounds(side === 'left' ? target.stage - 1 : target.stage);
        for (const flow of inputs) {
          const current = pathFor(flow).points;
          if (!elbow(current) || pinned(flow)) continue;
          const [, [x, y1], [, y2]] = current;
          const occupiedRails = inputs.flatMap(other => other === flow ? [] : segmentsOf(pathFor(other).points)
            .filter(({ start, end }) => start[0] === end[0] && Math.min(start[1], end[1]) < Math.max(y1, y2)
              && Math.max(start[1], end[1]) > Math.min(y1, y2))
            .map(({ start, end }) => ({ other, points: [start, end], clearance: 10 })));
          if (!occupiedRails.some(rail => (unbundled.includes(flow) || unbundled.includes(rail.other))
            && Math.abs(x - rail.points[0][0]) < rail.clearance)) continue;
          // A supplied channel keeps the midpoint and skips port spread.
          // Move only the free tip, respecting the same 16px corner gutter.
          let end = current.at(-1);
          const fixed = inputs.find(other => pinned(other) && pathFor(other).points.at(-1)[1] === end[1]);
          if (fixed) {
            const direction = Math.sign(y1 - pathFor(fixed).points[0][1]);
            end = outerTip(flow, end, direction);
            if (!end) continue;
          }
          separateShaft(flow, current, { railBounds, occupiedRails, end });
        }
      }
    }
    if (fans && !probe) spreadIncoming(fans, { routable, nodes, pathFor, pathCache, flowSides, intrudesNode, viewBox, length });
  return {
    pathFor, flowSides, automaticPorts, pathCache, routable, related,
    crossingSegments, intersectionCount, crosses, length, foldsBack,
    supportsAutomaticCrossover, compactCorridors, intrudesNode, sharesCorridor,
    crossingFlows, readingCost, unrelated, resolvedCrossoverFlows, hasDenseSplit,
  };
}

import { frameBorderSegments } from '../shared/geometry.mjs';
