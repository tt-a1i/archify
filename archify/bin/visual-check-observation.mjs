import path from 'node:path';
import { softwareNoticesHtml } from '../renderers/shared/software-notices.mjs';
import { MIN_PROJECTED_NODE_TEXT_PX } from '../renderers/shared/desktop-readability.mjs';
import { publishedBrowserEvidenceReceipts } from './visual-check-state.mjs';
import { failureDiagnostic, viewportSubject } from './visual-check-diagnostics.mjs';
import { CANVAS_MIN_FONT_PX, canvasObservationDiagnostics } from './visual-check-canvas.mjs';

function htmlEscape(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function observation({ width, height, theme, metrics }) {
  const innerWidth = Number(metrics.innerWidth);
  const innerHeight = Number(metrics.innerHeight);
  const scrollWidth = Number(metrics.scrollWidth);
  const scrollHeight = Number(metrics.scrollHeight);
  const overflowX = scrollWidth > innerWidth;
  const overflowY = scrollHeight > innerHeight;
  const minimumProjectedNodeTextPx = metrics.minimumProjectedNodeTextPx == null
    ? null
    : Number(metrics.minimumProjectedNodeTextPx);
  const minimumProjectedNonEdgeTextPx = metrics.minimumProjectedNonEdgeTextPx == null
    ? null
    : Number(metrics.minimumProjectedNonEdgeTextPx);
  const minimumProjectedEdgeTextPx = metrics.minimumProjectedEdgeTextPx == null
    ? null
    : Number(metrics.minimumProjectedEdgeTextPx);
  const { qualityProfile, primaryLabelCollisions = [], canvasGeometry } = metrics;
  const showcase = qualityProfile === 'showcase';
  const isCanvas = metrics.diagramType === 'canvas';
  const requiredFontFloor = isCanvas
    ? (showcase ? CANVAS_MIN_FONT_PX.showcase : CANVAS_MIN_FONT_PX.standard)
    : MIN_PROJECTED_NODE_TEXT_PX;
  const canvasChecks = canvasGeometry?.checks;
  const canvasChecksPass = Boolean(
    canvasGeometry
    && (canvasGeometry.status === 'checked' || canvasGeometry.status === 'not-applicable')
    && canvasGeometry.unverifiedRequiredTextCount === 0
    && canvasChecks
    && ['clipping', 'overlap', 'bounds', 'readability', 'contrast']
      .every((key) => canvasChecks[key] === 'pass' || canvasChecks[key] === 'not-applicable')
    && (canvasGeometry.issues || []).length === 0,
  );
  const projectedReadabilityOk = isCanvas
    ? (canvasGeometry?.status === 'not-applicable'
      || (Number.isFinite(minimumProjectedNodeTextPx) && minimumProjectedNodeTextPx >= requiredFontFloor))
    : (minimumProjectedNodeTextPx == null || minimumProjectedNodeTextPx >= MIN_PROJECTED_NODE_TEXT_PX);
  const readabilityOk = isCanvas
    ? (canvasChecksPass && projectedReadabilityOk)
    : (projectedReadabilityOk && (!showcase || primaryLabelCollisions.length === 0));
  const readerLayout = metrics.readerLayout || null;
  const readerOverflow = metrics.readerOverflow || null;
  const readerFit = metrics.readerFit || null;
  const verticalScrollAccepted = Boolean(
    overflowY
    && !overflowX
    && projectedReadabilityOk
    && (isCanvas
      ? (readerLayout === 'adaptive' && readerOverflow === 'authored'
        && (canvasGeometry?.status === 'not-applicable' || Number.isFinite(minimumProjectedNodeTextPx)))
      : (Number.isFinite(minimumProjectedNodeTextPx)
        && ((readerLayout === 'adaptive' && readerOverflow === 'authored' && (readerFit === 'intrinsic-height' || readerFit === 'width-first'))
          || (readerFit === 'authored-height' && metrics.diagramType === 'architecture'
            && metrics.documentScrollUnclipped === true)))),
  );
  const authoredClipped = readerFit === 'authored-height' && metrics.diagramType === 'architecture'
    && metrics.documentScrollUnclipped !== true;
  const containmentOk = !authoredClipped && !overflowX && (!overflowY || verticalScrollAccepted);
  const legendDockIntersectionArea = Number(metrics.legendDockIntersectionArea) || 0;
  const dockStageIntersectionArea = Number(metrics.dockStageIntersectionArea) || 0;
  const dockStageGap = metrics.dockStageGap == null ? null : Number(metrics.dockStageGap);
  const receiptDockStageGap = metrics.viewerChromeRequiredGap == null
    ? null
    : Number(metrics.viewerChromeRequiredGap);
  const requiredDockStageGap = Number.isFinite(receiptDockStageGap) ? receiptDockStageGap : 0;
  const viewerChromeStageOk = !metrics.hasNavigationDock || (
    Number.isFinite(dockStageGap)
    && dockStageIntersectionArea <= 0.5
    && dockStageGap >= requiredDockStageGap - 1
  );
  const viewerChromeOk = legendDockIntersectionArea <= 0.5 && viewerChromeStageOk;
  return {
    width,
    height,
    theme,
    innerWidth,
    innerHeight,
    scrollWidth,
    scrollHeight,
    overflowX,
    overflowY,
    verticalScrollAccepted,
    overflowDisposition: authoredClipped || overflowX || (overflowY && !verticalScrollAccepted)
      ? 'unexpected-overflow'
      : verticalScrollAccepted ? 'readable-vertical-scroll' : 'contained',
    readerLayout,
    readerOverflow,
    readerFit,
    ...(readerFit === 'authored-height' ? { diagramType: metrics.diagramType, documentScrollUnclipped: metrics.documentScrollUnclipped === true } : {}),
    ...(showcase ? {
      diagramType: metrics.diagramType, qualityProfile, primaryLabelCollisions,
      primaryLabelCheckStatus: metrics.primaryLabelCheckStatus,
    } : {}),
    ...(isCanvas ? {
      diagramType: 'canvas',
      qualityProfile: qualityProfile || 'standard',
      canvasGeometry: canvasGeometry || {
        version: 1,
        status: 'unavailable',
        textCount: 0,
        measuredTextCount: 0,
        unverifiedRequiredTextCount: 1,
        checks: { clipping: 'unavailable', overlap: 'unavailable', bounds: 'unavailable', readability: 'unavailable', contrast: 'unavailable' },
        issues: [],
      },
    } : {}),
    ...(metrics.workflowGroupCaptionAdvisories?.length ? {
      workflowGroupCaptionAdvisories: metrics.workflowGroupCaptionAdvisories,
    } : {}),
    ok: containmentOk,
    readerWidth: Number(metrics.readerWidth) || null,
    diagramWidth: Number(metrics.diagramWidth) || null,
    ...(metrics.pageComposition ? { pageComposition: metrics.pageComposition } : {}),
    viewBoxWidth: Number(metrics.viewBoxWidth) || null,
    ...(metrics.workflowLanes?.length ? { workflowLanes: metrics.workflowLanes } : {}),
    minimumProjectedNodeTextPx,
    minimumProjectedNonEdgeTextPx,
    minimumProjectedEdgeTextPx,
    minimumProjectedNodeText: metrics.minimumProjectedNodeText || null,
    minimumProjectedNodeTextDetail: metrics.minimumProjectedNodeTextDetail || null,
    minimumProjectedNodeTextOwner: metrics.minimumProjectedNodeTextOwner || null,
    minimumRequiredNodeTextPx: requiredFontFloor,
    readabilityOk,
    hasLegend: Boolean(metrics.hasLegend),
    hasNavigationDock: Boolean(metrics.hasNavigationDock),
    legendDockIntersectionArea,
    dockStageIntersectionArea,
    dockStageGap,
    requiredDockStageGap,
    viewerChromeStageOk,
    viewerChromeReserve: Number(metrics.viewerChromeReserve) || 0,
    viewerChromeActive: Boolean(metrics.viewerChromeActive),
    viewerChromeOk,
    resolvedTheme: metrics.resolvedTheme || theme,
  };
}

export function contactSheetHtml({ artifactPath, receipt, screenshots }) {
  const cards = screenshots.map((entry) => `
      <figure>
        <img src="${htmlEscape(entry.file)}" alt="${htmlEscape(`${entry.theme} ${entry.width} by ${entry.height}`)}">
        <figcaption><strong>${htmlEscape(entry.theme.toUpperCase())}</strong> · ${entry.width}×${entry.height} · containment ${entry.ok ? 'pass' : 'fail'}${entry.verticalScrollAccepted ? ' · readable vertical scroll' : ''}</figcaption>
      </figure>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">${softwareNoticesHtml}
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Archify automated browser evidence · ${htmlEscape(path.basename(artifactPath))}</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:24px;background:#e9eef5;color:#172033;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}header{max-width:1500px;margin:0 auto 18px}h1{margin:0 0 6px;font-size:20px}p{margin:0;color:#526176}.grid{max-width:1500px;margin:auto;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}figure{margin:0;padding:10px;background:white;border:1px solid #c9d4e3;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.08)}img{display:block;width:100%;height:auto;border:1px solid #e2e8f0}figcaption{padding:9px 4px 2px;color:#526176}@media(max-width:900px){.grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<header><h1>Automated browser evidence</h1><p>${htmlEscape(path.basename(artifactPath))} · visual-check containment ${htmlEscape(receipt.containment.status)} · perceptual visual review pending</p></header>
<main class="grid">${cards}
</main>
</body>
</html>
`;
}

export function summarizeBrowserEvidence(receipt) {
  const directory = receipt.sidecars?.directory || path.dirname(receipt.artifact.path);
  const evidencePath = (file) => file ? path.resolve(directory, file) : undefined;
  const published = publishedBrowserEvidenceReceipts.has(receipt);
  return {
    schemaVersion: receipt.schemaVersion,
    command: receipt.command,
    ok: receipt.ok,
    status: receipt.status,
    evidenceKind: receipt.evidenceKind,
    visualReview: receipt.visualReview,
    artifact: receipt.artifact,
    provenance: receipt.provenance,
    deliveryReceiptId: receipt.deliveryReceiptId,
    state: receipt.state,
    chrome: receipt.chrome,
    checks: Object.fromEntries(['containment', 'readability', 'viewerChrome', 'themeStates', 'captures']
      .filter((key) => receipt[key])
      .map((key) => [key, receipt[key].status])),
    error: receipt.error,
    publication: receipt.publication,
    diagnostics: receipt.diagnostics || [],
    evidence: {
      receipt: published ? evidencePath(receipt.sidecars?.receipt) : undefined,
      contactSheet: published ? evidencePath(receipt.captures?.contactSheet) : undefined,
      screenshots: (published ? receipt.captures?.screenshots || [] : []).map((entry) => ({
        path: evidencePath(entry.file),
        width: entry.width,
        height: entry.height,
        theme: entry.theme,
        resolvedTheme: entry.resolvedTheme,
      })),
    },
  };
}

// Turn a measured vertical overflow into the pixel budget an author can act on:
// which stacked block holds the height, and what the SVG or cards must shrink to.
export function verticalBudgetFixes(entry) {
  const page = entry.pageComposition;
  if (!entry.overflowY || !page) return [];
  const excess = entry.scrollHeight - entry.innerHeight;
  const fixes = [];
  const stacked = `${page.bodyPaddingPx}px body padding + ${page.headerPx}px header + ${page.diagramChromePx}px diagram chrome + ${page.svgPx}px SVG + ${page.cardsPx}px cards = ${entry.scrollHeight}px against ${entry.innerHeight}px`;
  if (page.svgPx > 0 && page.viewBoxHeight > 0) {
    const targetSvg = page.svgPx - excess;
    const targetViewBoxHeight = Math.floor(page.viewBoxHeight * targetSvg / page.svgPx);
    if (entry.readerLayout === 'adaptive') {
      fixes.push(targetSvg > 0
        ? `the page is ${excess}px too tall (${stacked}); the Reader already narrowed the stage to its ${entry.diagramWidth}px minimum, so the SVG height only follows meta.viewBox: keep every node and relationship and reduce the viewBox height to at most ${targetViewBoxHeight} (from ${page.viewBoxHeight}) by tightening vertical gaps and empty rows`
        : `the page is ${excess}px too tall (${stacked}) and the SVG alone exceeds the viewport at the minimum reader width; split the diagram into two`);
    } else {
      fixes.push(`the page is ${excess}px too tall (${stacked}); the SVG spans the full ${entry.diagramWidth}px reader width because its viewBox ratio is below 1.55 and it declares no automatic Reader fit, so the Reader can neither narrow it nor accept readable vertical scroll: either remove meta.viewBox so the renderer sizes the canvas and declares the fit, or make the viewBox at least 1.55x wider than tall`);
    }
  }
  if (page.cardsPx >= excess) {
    fixes.push(`alternatively, conclusion cards occupy ${page.cardsPx}px below the diagram; shortening card copy or dropping a card row so cards take at most ${page.cardsPx - excess}px also fits`);
  }
  return fixes;
}

function primaryLabelFix(type, role, owner) {
  const id = JSON.stringify(owner);
  return {
    'architecture-boundary': 'shorten the boundary caption or adjust boundary membership and spacing to clear the component cards',
    'workflow-lane': 'shorten the lane caption or adjust lane placement to reserve space above its steps',
    'workflow-phase': 'shorten the phase caption or broaden its fromCol/toCol range',
    'workflow-group': 'shorten the group caption or broaden its fromCol/toCol range to fit the group frame and clear its badge',
    'dataflow-stage': 'shorten the stage caption or adjust the stage span and node placement to make room for its rows',
    'sequence-segment': 'shorten the segment caption or adjust its range so the title clears the participant cards',
    'sequence-note': 'shorten the message note or adjust the message row to clear the participant cards',
    'timeline-lane': 'shorten the lane label or increase layout.width to clear event cards and the lane badge',
  }[role] || {
    architecture: `increase the size of component ${id} (or layout.cellW/layout.cellH) or shorten its label, sublabel, or tag to clear other rows and marks`,
    workflow: `increase the width of step ${id} or shorten its label, sublabel, or tag to clear other rows and marks`,
    dataflow: `increase the width of node ${id} or shorten its label, sublabel, or tag to clear other rows and marks`,
    sequence: `set meta.column_fit to "content", widen meta.viewBox, or shorten the label or sublabel of participant ${id} (or move secondary copy into explanation or cards) to clear other rows and marks`,
    lifecycle: `shorten the label or sublabel of state ${id} (or move secondary copy into explanation or cards) to clear other rows and marks`,
    tree: `increase layout.nodeW or layout.nodeMaxW, or shorten the label or sublabel of node ${id} to clear its markers`,
    timeline: `increase layout.width or shorten the title or detail of event ${id} to clear the time and accent`,
    waterfall: `increase layout.width or shorten the primary name of span ${id} so it clears the timing bar`,
    erd: `increase width on entity ${id} (or layout.entityW) or shorten its primary label`,
    class: `increase width on type ${id} (or layout.typeW/layout.typeMaxW) or shorten its primary label`,
  }[type];
}

export function observationDiagnostics({ artifact, allObservations, readabilityObservations, command }) {
  const diagnostics = [];
  for (const entry of allObservations) {
    if (entry.resolvedTheme !== entry.theme) {
      diagnostics.push(failureDiagnostic({
        code: 'viewer/theme-state',
        message: `The rendered artifact resolved ${entry.resolvedTheme || 'no theme'} instead of the requested ${entry.theme} theme at ${entry.width}x${entry.height}.`,
        subject: viewportSubject(artifact, entry),
        evidence: {
          requestedTheme: entry.theme,
          resolvedTheme: entry.resolvedTheme,
        },
        supportedFixes: [
          `restore deterministic ${entry.theme} theme resolution, then rerun ${command}`,
        ],
      }));
    }
    if (!entry.ok) {
      const authoredClipped = entry.readerFit === 'authored-height' && entry.diagramType === 'architecture'
        && !entry.documentScrollUnclipped;
      const budgetFixes = authoredClipped
        ? ['restore the full SVG inside the diagram panel and allow normal document scrolling; remove internal scrollers and clipping without changing authored geometry']
        : verticalBudgetFixes(entry);
      diagnostics.push(failureDiagnostic({
        code: authoredClipped ? 'viewer/diagram-clipped' : 'viewer/viewport-overflow',
        message: authoredClipped
          ? `The authored Architecture canvas is clipped or cannot scroll in the document at ${entry.width}x${entry.height} (${entry.theme}).`
          : `The rendered artifact overflows the ${entry.width}x${entry.height} ${entry.theme} viewport.`,
        subject: viewportSubject(artifact, entry),
        evidence: {
          innerWidth: entry.innerWidth,
          innerHeight: entry.innerHeight,
          scrollWidth: entry.scrollWidth,
          scrollHeight: entry.scrollHeight,
          overflowX: entry.overflowX,
          overflowY: entry.overflowY,
          overflowDisposition: entry.overflowDisposition,
          readerLayout: entry.readerLayout,
          readerOverflow: entry.readerOverflow,
          readerFit: entry.readerFit,
          ...(authoredClipped ? { documentScrollUnclipped: false } : {}),
          ...(entry.overflowY && entry.pageComposition ? {
            pageComposition: entry.pageComposition,
            pageCompositionMeasurement: 'CSS pixels at this viewport; body padding, header, diagram chrome, SVG and cards stack vertically and sum to scrollHeight',
          } : {}),
          ...(entry.overflowY && entry.workflowLanes?.length ? {
            workflowLanes: entry.workflowLanes,
            measurement: 'CSS pixels; rendered node boxes geometrically contained in each lane frame; spaces include headers and routing, not guaranteed removable space',
          } : {}),
        },
        supportedFixes: [
          ...budgetFixes,
          ...(entry.overflowY && entry.workflowLanes?.length ? [
            'run validate workflow <source.json> --layout-json and compare the tallest rendered lane frames with source lanes, col and yOffset; frame IDs are rendered indices, not source lane IDs',
            'where ownership and explicit geometry permit, distribute stacked steps across logical columns and meaningful lanes before increasing yOffset; preserve nodes, branches, labels and hard pins',
            `read references/authoring-contract.md#workflow-viewport-repair, then validate and deliver the changed source before rerunning ${command} on the new artifact; this is inspection guidance, not a verified coordinate fix`,
          ] : budgetFixes.length ? [] : [`contain the rendered layout within ${entry.width}x${entry.height}, then rerun ${command}`]),
        ],
      }));
    }
    if (entry.legendDockIntersectionArea > 0.5) {
      diagnostics.push(failureDiagnostic({
        code: 'viewer/chrome-legend-clearance',
        message: `The navigation Dock obscures the SVG Legend at ${entry.width}x${entry.height} (${entry.theme}).`,
        subject: viewportSubject(artifact, entry),
        evidence: { legendDockIntersectionArea: entry.legendDockIntersectionArea },
        supportedFixes: [
          `move the SVG Legend or Viewer Dock until legendDockIntersectionArea is 0, then rerun ${command}`,
        ],
      }));
    }
    if (!entry.viewerChromeStageOk) {
      const stageOverlapsDock = entry.dockStageIntersectionArea > 0.5;
      diagnostics.push(failureDiagnostic({
        code: 'viewer/chrome-stage-clearance',
        message: stageOverlapsDock
          ? `Navigation Dock enters the protected SVG stage at ${entry.width}x${entry.height} (${entry.theme}).`
          : `Navigation Dock clearance from the protected SVG stage is below the required gap at ${entry.width}x${entry.height} (${entry.theme}).`,
        subject: viewportSubject(artifact, entry),
        evidence: {
          dockStageIntersectionArea: entry.dockStageIntersectionArea,
          dockStageGap: entry.dockStageGap,
          requiredDockStageGap: entry.requiredDockStageGap,
        },
        supportedFixes: [
          `adjust Viewer stage reservation or clipping until dockStageGap is at least ${entry.requiredDockStageGap} and dockStageIntersectionArea is 0, then rerun ${command}`,
        ],
      }));
    }
  }
  for (const entry of allObservations) {
    for (const { label, role, owner, collisions } of entry.workflowGroupCaptionAdvisories ?? []) {
      diagnostics.push(failureDiagnostic({
        code: 'viewer/workflow-group-caption-obscured',
        severity: 'warning',
        message: `Workflow group caption ${JSON.stringify(label)} is obscured by a node card painted over it.`,
        subject: { ...viewportSubject(artifact, entry), diagramType: 'workflow' },
        evidence: { label, role, owner, collisions },
        supportedFixes: [
          `if the group and its steps allow it, shift the group's fromCol/toCol or adjust lane or column placement, deliver the updated source, and rerun ${command}`,
        ],
      }));
    }
    if (entry.qualityProfile !== 'showcase') continue;
    for (const { nodeId, label, role = 'node-title', owner = nodeId, collisions } of entry.primaryLabelCollisions) {
      const edit = primaryLabelFix(entry.diagramType, role, owner);
      diagnostics.push(failureDiagnostic({
        code: 'viewer/primary-label-collision',
        message: `Label ${JSON.stringify(label)} spills outside its bounds or overlaps other rendered content.`,
        subject: {
          ...viewportSubject(artifact, entry), diagramType: entry.diagramType,
          ...(nodeId === undefined ? {} : { nodeId }),
        },
        evidence: {
          label, role, owner, qualityProfile: entry.qualityProfile,
          collisions: collisions.map(collision => collision.coordinateUnit ? collision : {
            ...collision, line: 1, coordinateUnit: 'css-px', competitor: collision.selector || 'own-card',
          }),
        },
        supportedFixes: [`${edit}, deliver the updated source, and rerun ${command}`],
      }));
    }
  }
  const isCanvas = allObservations.some((entry) => entry.diagramType === 'canvas');
  if (isCanvas) {
    diagnostics.push(...canvasObservationDiagnostics({ artifact, allObservations, command }));
  }
  for (const entry of readabilityObservations) {
    if (entry.diagramType === 'canvas') continue;
    if (entry.minimumProjectedNodeTextPx == null || entry.minimumProjectedNodeTextPx >= entry.minimumRequiredNodeTextPx) continue;
    diagnostics.push(failureDiagnostic({
      code: 'viewer/projected-text-readability',
      message: `Projected ${entry.minimumProjectedNodeTextDetail || 'node'} text is below the readability floor at ${entry.width}x${entry.height}.`,
      subject: viewportSubject(artifact, entry),
      evidence: {
        text: entry.minimumProjectedNodeText,
        detail: entry.minimumProjectedNodeTextDetail,
        owner: entry.minimumProjectedNodeTextOwner,
        minimumProjectedNodeTextPx: entry.minimumProjectedNodeTextPx,
        minimumRequiredNodeTextPx: entry.minimumRequiredNodeTextPx,
      },
      supportedFixes: [
        `increase projected ${entry.minimumProjectedNodeTextOwner?.kind === 'edge' ? 'relationship label' : entry.minimumProjectedNodeTextOwner?.kind === 'boundary' ? 'boundary label' : 'node text'} to at least ${entry.minimumRequiredNodeTextPx}px at ${entry.width}x${entry.height}, then rerun ${command}`,
      ],
    }));
  }
  return diagnostics;
}
