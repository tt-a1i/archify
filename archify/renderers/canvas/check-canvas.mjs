import { createHash } from 'node:crypto';
import { parse } from '../../shared/vendor/html-parser.mjs';
import { extractCanonicalSvg } from '../shared/svg-bake.mjs';
import { inspectCompiledCanvasSvg } from './sanitize.mjs';

function countTopLevelSvgs(html) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  let count = 0;
  let allClosed = true;
  const stack = [doc];
  while (stack.length) {
    const node = stack.pop();
    if (node.tagName === 'svg') {
      count += 1;
      if (!node.sourceCodeLocation?.endTag) allClosed = false;
      continue;
    }
    if (node.childNodes) {
      for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
    }
  }
  return { count, allClosed };
}

export function checkCanvasOutputHtml(html, { file = '<memory>', artifact } = {}) {
  const checks = [];
  const diagnostics = [];
  const addCheck = (name, ok, details = []) => {
    checks.push({ name, ok, details });
  };

  let svgBlock = null;
  let singleSvgOk = false;
  const { count: svgCount, allClosed } = countTopLevelSvgs(html);
  if (svgCount !== 1 || !allClosed) {
    diagnostics.push({
      code: 'canvas/single-svg',
      severity: 'error',
      message: svgCount === 1 && !allClosed
        ? 'Found 1 <svg> block(s); root <svg> is not closed.'
        : `Expected exactly 1 top-level <svg> block in canvas HTML, found ${svgCount}.`,
      subject: { diagramType: 'canvas', file },
      evidence: { svgCount, allClosed },
      supportedFixes: ['render the canvas artifact through archify render/deliver/finalize with a single <svg> root'],
    });
  } else {
    try {
      svgBlock = extractCanonicalSvg(html);
      singleSvgOk = Boolean(svgBlock);
    } catch (error) {
      diagnostics.push({
        code: 'canvas/missing-svg',
        severity: 'error',
        message: error.message,
        subject: { diagramType: 'canvas', file },
        supportedFixes: ['render the canvas artifact through archify render/deliver/finalize'],
      });
    }
  }
  addCheck('single_svg', singleSvgOk, [
    singleSvgOk
      ? 'found 1 canonical <svg> block'
      : (svgCount === 1 && !allClosed ? 'found 1 <svg> block(s); root <svg> is not closed' : `found ${svgCount} <svg> block(s)`),
  ]);

  let profile = 'standard';
  let metrics = {
    viewBoxWidth: null,
    viewBoxHeight: null,
    elementCount: 0,
    totalTextChars: 0,
    totalPathCommands: 0,
    semanticNodes: 0,
    semanticEdges: 0,
  };

  if (singleSvgOk) {
    try {
      const inspected = inspectCompiledCanvasSvg(svgBlock);
      profile = inspected.qualityProfile;
      metrics = {
        viewBoxWidth: inspected.viewBox.width,
        viewBoxHeight: inspected.viewBox.height,
        ...inspected.stats,
      };
      addCheck('canvas_security_and_semantics', true, [
        `${metrics.elementCount} elements, ${metrics.semanticNodes} semantic node(s), ${metrics.semanticEdges} semantic edge(s)`,
      ]);
      addCheck('canvas_budgets', true, [
        `${metrics.totalPathCommands} path commands, ${metrics.totalTextChars} text chars, viewBox ${metrics.viewBoxWidth}x${metrics.viewBoxHeight}`,
      ]);
    } catch (error) {
      const entries = error.archifyDiagnostics?.length
        ? error.archifyDiagnostics
        : [{
          code: 'canvas/static-check-failed',
          severity: 'error',
          message: error.message,
          subject: { diagramType: 'canvas', file },
          supportedFixes: ['repair the reported canvas SVG issue and re-render'],
        }];
      diagnostics.push(...entries);
      addCheck('canvas_security_and_semantics', false, entries.map((d) => `[${d.code}] ${d.message}`));
    }
  }

  const errors = diagnostics.filter((d) => d.severity !== 'warning').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  const ok = checks.every((c) => c.ok) && errors === 0;

  const computedArtifact = artifact || {
    path: file,
    sha256: createHash('sha256').update(html).digest('hex'),
    bytes: Buffer.byteLength(html),
  };

  return {
    schemaVersion: 1,
    ok,
    family: 'canvas',
    file,
    artifact: computedArtifact,
    checks,
    composition: {
      schemaVersion: 1,
      profile,
      status: errors === 0 ? 'pass' : 'fail',
      summary: { errors, warnings },
      metrics,
      issues: [],
    },
    ...(diagnostics.length ? { diagnostics } : {}),
  };
}
