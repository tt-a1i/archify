import { failureDiagnostic, viewportSubject } from './visual-check-diagnostics.mjs';

export const CANVAS_MIN_FONT_PX = Object.freeze({
  standard: 6,
  showcase: 10,
});

// Serialized into Chromium by visual-check-browser.mjs. Keep self-contained
// with no module-scope references so `(${inspectCanvasGeometry})` works cleanly.
export function inspectCanvasGeometry(svg, container, showcase, visible) {
  const unavailable = (reason) => ({
    version: 1,
    status: 'unavailable',
    reason,
    textCount: 0,
    measuredTextCount: 0,
    unverifiedRequiredTextCount: 1,
    minimumProjectedTextPx: null,
    minimumProjectedText: null,
    checks: {
      clipping: 'unavailable',
      overlap: 'unavailable',
      bounds: 'unavailable',
      readability: 'unavailable',
      contrast: 'unavailable',
    },
    issues: [],
  });

  if (!svg || svg.getAttribute('data-diagram-type') !== 'canvas') {
    return unavailable('missing-canvas-svg');
  }

  const rootScreenCtm = svg.getScreenCTM();
  const rootMatrix = rootScreenCtm && typeof rootScreenCtm.inverse === 'function' ? rootScreenCtm.inverse() : null;
  const view = svg.viewBox && svg.viewBox.baseVal;
  if (!rootMatrix || !Number.isFinite(rootMatrix.a) || !view || view.width <= 0 || view.height <= 0) {
    return unavailable('invalid-svg-ctm-or-viewbox');
  }

  let sourceMap = null;
  try {
    const script = document.getElementById('archify-canvas-source-map');
    if (script && script.textContent) sourceMap = JSON.parse(script.textContent);
  } catch (_) {
    sourceMap = null;
  }

  const round = (v) => Math.round(v * 100) / 100;
  const minFontFloor = showcase ? 10 : 6;
  const tolerance = 2;
  const canvasBox = { left: view.x, top: view.y, right: view.x + view.width, bottom: view.y + view.height };

  function projectBox(box, matrix) {
    const x2 = box.x + box.width;
    const y2 = box.y + box.height;
    const pts = [
      new DOMPoint(box.x, box.y), new DOMPoint(x2, box.y),
      new DOMPoint(box.x, y2), new DOMPoint(x2, y2),
    ].map((pt) => pt.matrixTransform(matrix));
    return {
      left: Math.min(pts[0].x, pts[1].x, pts[2].x, pts[3].x),
      top: Math.min(pts[0].y, pts[1].y, pts[2].y, pts[3].y),
      right: Math.max(pts[0].x, pts[1].x, pts[2].x, pts[3].x),
      bottom: Math.max(pts[0].y, pts[1].y, pts[2].y, pts[3].y),
    };
  }

  function parseRgba(cssColor) {
    if (!cssColor || cssColor === 'none' || cssColor === 'transparent') return [0, 0, 0, 0];
    const m = String(cssColor).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/i);
    if (!m) return null;
    const r = Math.max(0, Math.min(255, parseFloat(m[1])));
    const g = Math.max(0, Math.min(255, parseFloat(m[2])));
    const b = Math.max(0, Math.min(255, parseFloat(m[3])));
    let a = 1;
    if (m[4] !== undefined) {
      a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      a = Math.max(0, Math.min(1, a));
    }
    return [r, g, b, a];
  }

  function compositeOver(fg, bg) {
    const fa = fg[3];
    const ba = bg[3];
    const outA = fa + ba * (1 - fa);
    if (outA <= 0) return [0, 0, 0, 0];
    return [
      (fg[0] * fa + bg[0] * ba * (1 - fa)) / outA,
      (fg[1] * fa + bg[1] * ba * (1 - fa)) / outA,
      (fg[2] * fa + bg[2] * ba * (1 - fa)) / outA,
      outA,
    ];
  }

  function relativeLuminance([r, g, b]) {
    const lin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  function contrastRatio(c1, c2) {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function formatRgb([r, g, b]) {
    return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  }

  function effectiveGroupOpacity(el) {
    let opacity = 1;
    for (let cur = el; cur && cur !== container; cur = cur.parentElement) {
      const op = parseFloat(getComputedStyle(cur).opacity);
      if (Number.isFinite(op)) opacity *= Math.max(0, Math.min(1, op));
      if (cur === svg) break;
    }
    return opacity;
  }

  function parseUrlId(paint) {
    const m = String(paint || '').match(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/);
    return m ? m[1] : null;
  }

  function parseCoord(val, fallback, span) {
    if (val == null || val === '') return fallback;
    const s = String(val).trim();
    if (s.endsWith('%')) return (parseFloat(s) / 100) * span;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : fallback;
  }

  function interpolateStops(grad, t) {
    const stops = Array.from(grad.querySelectorAll('stop')).map((stop) => {
      const rawOff = String(stop.getAttribute('offset') || '0').trim();
      const offset = rawOff.endsWith('%') ? parseFloat(rawOff) / 100 : parseFloat(rawOff);
      const css = getComputedStyle(stop);
      const rgb = parseRgba(css.stopColor) || [0, 0, 0, 1];
      const op = parseFloat(css.stopOpacity);
      rgb[3] *= Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1;
      return { offset: Math.max(0, Math.min(1, Number.isFinite(offset) ? offset : 0)), color: rgb };
    }).sort((a, b) => a.offset - b.offset);
    if (!stops.length) return null;
    const clamped = Math.max(0, Math.min(1, t));
    if (clamped <= stops[0].offset) return stops[0].color.slice();
    if (clamped >= stops[stops.length - 1].offset) return stops[stops.length - 1].color.slice();
    for (let i = 1; i < stops.length; i += 1) {
      if (clamped <= stops[i].offset) {
        const a = stops[i - 1];
        const b = stops[i];
        const span = b.offset - a.offset;
        const f = span > 0 ? (clamped - a.offset) / span : 0;
        return [
          a.color[0] + (b.color[0] - a.color[0]) * f,
          a.color[1] + (b.color[1] - a.color[1]) * f,
          a.color[2] + (b.color[2] - a.color[2]) * f,
          a.color[3] + (b.color[3] - a.color[3]) * f,
        ];
      }
    }
    return stops[stops.length - 1].color.slice();
  }

  function sampleGradientPaint(grad, shape, localPoint) {
    const units = grad.getAttribute('gradientUnits') || 'objectBoundingBox';
    let px = localPoint.x;
    let py = localPoint.y;
    const isBbox = units === 'objectBoundingBox';
    if (isBbox) {
      const host = typeof shape.getBBox === 'function' ? shape : shape.closest('text');
      const bb = host ? host.getBBox() : { x: 0, y: 0, width: 0, height: 0 };
      if (!(bb.width > 0 && bb.height > 0)) return interpolateStops(grad, 0.5);
      px = (localPoint.x - bb.x) / bb.width;
      py = (localPoint.y - bb.y) / bb.height;
    }
    const spanX = isBbox ? 1 : view.width;
    const spanY = isBbox ? 1 : view.height;
    const spanR = isBbox ? 1 : Math.hypot(view.width, view.height) / Math.SQRT2;
    const tag = grad.tagName.toLowerCase();
    if (tag === 'lineargradient') {
      const x1 = parseCoord(grad.getAttribute('x1'), isBbox ? 0 : view.x, spanX);
      const y1 = parseCoord(grad.getAttribute('y1'), isBbox ? 0 : view.y, spanY);
      const x2 = parseCoord(grad.getAttribute('x2'), isBbox ? 1 : view.x + view.width, spanX);
      const y2 = parseCoord(grad.getAttribute('y2'), isBbox ? 0 : view.y, spanY);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 1e-9 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0.5;
      return interpolateStops(grad, t);
    }
    if (tag === 'radialgradient') {
      const cx = parseCoord(grad.getAttribute('cx'), isBbox ? 0.5 : view.x + view.width * 0.5, spanX);
      const cy = parseCoord(grad.getAttribute('cy'), isBbox ? 0.5 : view.y + view.height * 0.5, spanY);
      const r = parseCoord(grad.getAttribute('r'), isBbox ? 0.5 : spanR * 0.5, spanR);
      const dist = Math.hypot(px - cx, py - cy);
      const t = r > 1e-9 ? dist / r : 1;
      return interpolateStops(grad, t);
    }
    return null;
  }

  function resolveBaseBackground() {
    const bodyBg = parseRgba(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1];
    const solidBody = compositeOver(bodyBg, [255, 255, 255, 1]);
    if (!container) return solidBody;
    const panelBg = parseRgba(getComputedStyle(container).backgroundColor);
    return panelBg ? compositeOver(panelBg, solidBody) : solidBody;
  }
  const baseBackground = resolveBaseBackground();

  // Index all drawable shapes in document order for contrast & occlusion checks.
  const shapeSelector = 'rect, circle, ellipse, polygon, path, line, polyline';
  const allShapes = Array.from(svg.querySelectorAll(shapeSelector)).filter((el) => {
    if (el.closest('defs')) return false;
    return visible(el, container);
  });

  const shapeRecords = [];
  for (let i = 0; i < allShapes.length; i += 1) {
    const el = allShapes[i];
    const ctm = el.getScreenCTM();
    if (!ctm) continue;
    let invCtm = null;
    try { invCtm = ctm.inverse(); } catch (_) { invCtm = null; }
    if (!invCtm) continue;
    let bbox;
    try { bbox = el.getBBox(); } catch (_) { continue; }
    const css = getComputedStyle(el);
    const toRoot = rootMatrix.multiply(ctm);
    const rootBox = projectBox(bbox, toRoot);
    const fillStr = css.fill;
    const fillOpacity = Number.isFinite(parseFloat(css.fillOpacity)) ? parseFloat(css.fillOpacity) : 1;
    const groupOpacity = effectiveGroupOpacity(el);
    const effectiveFillAlpha = fillStr === 'none' ? 0 : fillOpacity * groupOpacity;
    const strokeStr = css.stroke;
    const strokeWidth = parseFloat(css.strokeWidth) || 0;
    const isDecorative = el.getAttribute('data-decoration') === 'true' || Boolean(el.closest('[data-decoration="true"]'));
    const gradId = parseUrlId(fillStr);
    const gradEl = gradId ? svg.getElementById(gradId) : null;
    const solidFill = gradEl ? null : parseRgba(fillStr);
    shapeRecords.push({
      el,
      tag: el.tagName.toLowerCase(),
      ctm,
      invCtm,
      toRoot,
      rootBox,
      fillStr,
      solidFill,
      gradEl,
      effectiveFillAlpha,
      strokeStr,
      strokeWidth,
      groupOpacity,
      isDecorative,
      ownerNode: el.closest('g[data-node-id]'),
    });
  }

  function pointInShapeLocal(el, localPt) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'rect') {
      const x = parseFloat(el.getAttribute('x') || '0');
      const y = parseFloat(el.getAttribute('y') || '0');
      const w = parseFloat(el.getAttribute('width') || '0');
      const h = parseFloat(el.getAttribute('height') || '0');
      return localPt.x >= x && localPt.x <= x + w && localPt.y >= y && localPt.y <= y + h;
    }
    if (tag === 'circle') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const r = parseFloat(el.getAttribute('r') || '0');
      return Math.hypot(localPt.x - cx, localPt.y - cy) <= r;
    }
    if (tag === 'ellipse') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const rx = parseFloat(el.getAttribute('rx') || '0');
      const ry = parseFloat(el.getAttribute('ry') || '0');
      if (rx <= 0 || ry <= 0) return false;
      const dx = (localPt.x - cx) / rx;
      const dy = (localPt.y - cy) / ry;
      return dx * dx + dy * dy <= 1;
    }
    if (typeof el.isPointInFill === 'function') {
      try { return el.isPointInFill(new DOMPoint(localPt.x, localPt.y)); } catch (_) { return false; }
    }
    return false;
  }

  function pointInsideBoundaryWithTolerance(boundaryEl, rootPt, tol) {
    const ctm = boundaryEl.getScreenCTM();
    if (!ctm) return { inside: true, overflow: 0, method: 'unavailable' };
    let inv;
    try { inv = ctm.inverse(); } catch (_) { return { inside: true, overflow: 0, method: 'unavailable' }; }
    const screenPt = rootPt.matrixTransform(rootScreenCtm);
    const localPt = screenPt.matrixTransform(inv);
    const scale = Math.max(1e-6, Math.min(Math.hypot(ctm.a, ctm.b), Math.hypot(ctm.c, ctm.d)) /
      Math.max(1e-6, Math.min(Math.hypot(rootScreenCtm.a, rootScreenCtm.b), Math.hypot(rootScreenCtm.c, rootScreenCtm.d))));
    const localTol = tol / scale;
    const tag = boundaryEl.tagName.toLowerCase();

    if (tag === 'circle') {
      const cx = parseFloat(boundaryEl.getAttribute('cx') || '0');
      const cy = parseFloat(boundaryEl.getAttribute('cy') || '0');
      const r = parseFloat(boundaryEl.getAttribute('r') || '0');
      const dist = Math.hypot(localPt.x - cx, localPt.y - cy);
      const overflow = Math.max(0, (dist - r) * scale);
      return { inside: dist <= r + localTol, overflow, method: 'analytic-circle' };
    }
    if (tag === 'ellipse') {
      const cx = parseFloat(boundaryEl.getAttribute('cx') || '0');
      const cy = parseFloat(boundaryEl.getAttribute('cy') || '0');
      const rx = parseFloat(boundaryEl.getAttribute('rx') || '0');
      const ry = parseFloat(boundaryEl.getAttribute('ry') || '0');
      if (rx <= 0 || ry <= 0) return { inside: false, overflow: tol + 1, method: 'analytic-ellipse' };
      const nx = (localPt.x - cx) / (rx + localTol);
      const ny = (localPt.y - cy) / (ry + localTol);
      const norm = Math.hypot((localPt.x - cx) / rx, (localPt.y - cy) / ry);
      const overflow = norm > 1 ? Math.max(0, (norm - 1) * Math.min(rx, ry) * scale) : 0;
      return { inside: nx * nx + ny * ny <= 1, overflow, method: 'analytic-ellipse' };
    }
    if (tag === 'rect') {
      const x = parseFloat(boundaryEl.getAttribute('x') || '0');
      const y = parseFloat(boundaryEl.getAttribute('y') || '0');
      const w = parseFloat(boundaryEl.getAttribute('width') || '0');
      const h = parseFloat(boundaryEl.getAttribute('height') || '0');
      const ox = Math.max(0, x - localPt.x, localPt.x - (x + w));
      const oy = Math.max(0, y - localPt.y, localPt.y - (y + h));
      const overflow = Math.hypot(ox, oy) * scale;
      return { inside: overflow <= tol, overflow, method: 'analytic-rect' };
    }
    // Polygon / Path: use local inverse matrix + SVGGeometryElement.isPointInFill
    if (typeof boundaryEl.isPointInFill === 'function') {
      try {
        if (boundaryEl.isPointInFill(new DOMPoint(localPt.x, localPt.y))) {
          return { inside: true, overflow: 0, method: 'isPointInFill' };
        }
        // Check tolerance ring around point so touching the exact border doesn't false-positive.
        const offsets = [[localTol, 0], [-localTol, 0], [0, localTol], [0, -localTol]];
        for (let k = 0; k < offsets.length; k += 1) {
          if (boundaryEl.isPointInFill(new DOMPoint(localPt.x + offsets[k][0], localPt.y + offsets[k][1]))) {
            return { inside: true, overflow: 0, method: 'isPointInFill' };
          }
        }
        const bb = boundaryEl.getBBox();
        const ox = Math.max(0, bb.x - localPt.x, localPt.x - (bb.x + bb.width));
        const oy = Math.max(0, bb.y - localPt.y, localPt.y - (bb.y + bb.height));
        const approx = Math.max(tol + 0.5, Math.hypot(ox, oy) * scale);
        return { inside: false, overflow: approx, method: 'isPointInFill' };
      } catch (_) {
        return { inside: true, overflow: 0, method: 'unavailable' };
      }
    }
    return { inside: true, overflow: 0, method: 'unavailable' };
  }

  function boundaryDescriptor(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'circle') {
      return { type: 'circle', cx: parseFloat(el.getAttribute('cx') || '0'), cy: parseFloat(el.getAttribute('cy') || '0'), r: parseFloat(el.getAttribute('r') || '0') };
    }
    if (tag === 'ellipse') {
      return { type: 'ellipse', cx: parseFloat(el.getAttribute('cx') || '0'), cy: parseFloat(el.getAttribute('cy') || '0'), rx: parseFloat(el.getAttribute('rx') || '0'), ry: parseFloat(el.getAttribute('ry') || '0') };
    }
    if (tag === 'rect') {
      return { type: 'rect', x: parseFloat(el.getAttribute('x') || '0'), y: parseFloat(el.getAttribute('y') || '0'), width: parseFloat(el.getAttribute('width') || '0'), height: parseFloat(el.getAttribute('height') || '0') };
    }
    return { type: tag };
  }

  function sampleShapePaintAtLocalPoint(rec, localPt) {
    if (rec.effectiveFillAlpha <= 0.005) return null;
    if (rec.gradEl) {
      const paint = sampleGradientPaint(rec.gradEl, rec.el, localPt);
      if (!paint) return null;
      return [paint[0], paint[1], paint[2], paint[3] * rec.effectiveFillAlpha];
    }
    if (rec.solidFill) {
      return [rec.solidFill[0], rec.solidFill[1], rec.solidFill[2], rec.solidFill[3] * rec.effectiveFillAlpha];
    }
    return null;
  }

  function sampleBackgroundAtRootPoint(rootPt, beforeElement) {
    let color = baseBackground.slice();
    const screenPt = rootPt.matrixTransform(rootScreenCtm);
    for (let i = 0; i < shapeRecords.length; i += 1) {
      const rec = shapeRecords[i];
      if (rec.effectiveFillAlpha <= 0.005) continue;
      if (!(rec.el.compareDocumentPosition(beforeElement) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (rootPt.x < rec.rootBox.left - 1 || rootPt.x > rec.rootBox.right + 1
        || rootPt.y < rec.rootBox.top - 1 || rootPt.y > rec.rootBox.bottom + 1) continue;
      const localPt = screenPt.matrixTransform(rec.invCtm);
      if (!pointInShapeLocal(rec.el, localPt)) continue;
      const paint = sampleShapePaintAtLocalPoint(rec, localPt);
      if (paint && paint[3] > 0.005) {
        color = compositeOver(paint, color);
      }
    }
    return color;
  }

  function hasOpaqueBackdropBetween(edgeEl, textEl, rootPt) {
    const screenPt = rootPt.matrixTransform(rootScreenCtm);
    for (let i = 0; i < shapeRecords.length; i += 1) {
      const rec = shapeRecords[i];
      if (rec.el === edgeEl || rec.effectiveFillAlpha < 0.75) continue;
      const afterEdge = Boolean(edgeEl.compareDocumentPosition(rec.el) & Node.DOCUMENT_POSITION_FOLLOWING);
      const beforeText = Boolean(rec.el.compareDocumentPosition(textEl) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!afterEdge || !beforeText) continue;
      if (rootPt.x < rec.rootBox.left - 1 || rootPt.x > rec.rootBox.right + 1
        || rootPt.y < rec.rootBox.top - 1 || rootPt.y > rec.rootBox.bottom + 1) continue;
      const localPt = screenPt.matrixTransform(rec.invCtm);
      if (!pointInShapeLocal(rec.el, localPt)) continue;
      const paint = sampleShapePaintAtLocalPoint(rec, localPt);
      if (paint && paint[3] >= 0.75) return true;
    }
    return false;
  }

  function measureRunLines(runEl) {
    if (!visible(runEl, container)) return [];
    const screenMatrix = runEl.getScreenCTM();
    if (!screenMatrix) return [];
    const matrix = rootMatrix.multiply(screenMatrix);
    const horizontal = getComputedStyle(runEl).writingMode === 'horizontal-tb';
    const baselines = new Map();
    const count = typeof runEl.getNumberOfChars === 'function' ? runEl.getNumberOfChars() : 0;
    for (let i = 0; i < count; i += 1) {
      let extent;
      let start;
      try {
        extent = runEl.getExtentOfChar(i);
        start = runEl.getStartPositionOfChar(i);
      } catch (_) {
        continue;
      }
      if (!extent || !extent.width || !extent.height) continue;
      const baseline = Math.round((horizontal ? start.y : start.x) * 4) / 4;
      const box = projectBox(extent, matrix);
      const line = baselines.get(baseline);
      if (line) {
        line.left = Math.min(line.left, box.left);
        line.top = Math.min(line.top, box.top);
        line.right = Math.max(line.right, box.right);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else {
        baselines.set(baseline, box);
      }
    }
    return [...baselines.values()];
  }

  function collectTextRuns(textEl) {
    const runs = [];
    (function walkRuns(el) {
      if (!visible(el, container)) return;
      let directText = '';
      for (let child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) directText += child.nodeValue || '';
        else if (child.nodeType === 1 && child.tagName && child.tagName.toLowerCase() === 'tspan') walkRuns(child);
      }
      if (directText.trim().length > 0) {
        const css = getComputedStyle(el);
        const fontSize = parseFloat(css.fontSize);
        const ctm = el.getScreenCTM();
        if (Number.isFinite(fontSize) && fontSize > 0 && ctm) {
          const scaleX = Math.hypot(ctm.a, ctm.b);
          const scaleY = Math.hypot(ctm.c, ctm.d);
          const scale = Math.min(scaleX, scaleY);
          if (Number.isFinite(scale) && scale > 0) {
            let invCtm = null;
            try { invCtm = ctm.inverse(); } catch (_) { invCtm = null; }
            runs.push({
              el,
              ctm,
              invCtm,
              text: directText.trim().replace(/\s+/g, ' '),
              projectedFontPx: fontSize * scale,
              fontWeight: css.fontWeight,
              fill: css.fill,
              fillOpacity: parseFloat(css.fillOpacity),
              groupOpacity: effectiveGroupOpacity(el),
            });
          }
        }
      }
    })(textEl);
    return runs;
  }

  function sampleTextFillAtRootPoint(run, rootPt) {
    const gradId = parseUrlId(run.fill);
    const alphaScale = (Number.isFinite(run.fillOpacity) ? run.fillOpacity : 1) * run.groupOpacity;
    if (gradId) {
      const gradEl = svg.getElementById(gradId);
      if (!gradEl) return null;
      const localPt = run.invCtm ? rootPt.matrixTransform(rootScreenCtm).matrixTransform(run.invCtm) : rootPt;
      const paint = sampleGradientPaint(gradEl, run.el, localPt);
      if (!paint) return null;
      return [paint[0], paint[1], paint[2], paint[3] * alphaScale];
    }
    const solid = parseRgba(run.fill);
    if (!solid) return null;
    return [solid[0], solid[1], solid[2], solid[3] * alphaScale];
  }

  const allTextElements = Array.from(svg.querySelectorAll('text'));
  const visibleTexts = [];
  for (let i = 0; i < allTextElements.length; i += 1) {
    const el = allTextElements[i];
    if (el.closest('defs')) continue;
    if (!visible(el, container)) continue;
    const label = (el.textContent || '').trim().replace(/\s+/g, ' ');
    if (!label) continue;
    const loc = sourceMap && Array.isArray(sourceMap.texts) && Array.isArray(sourceMap.texts[i])
      ? { svgLine: sourceMap.texts[i][0], svgColumn: sourceMap.texts[i][1] }
      : {};
    const nodeEl = el.closest('g[data-node-id]');
    const edgeEl = el.closest('[data-edge-from][data-edge-to]');
    const ownerId = nodeEl ? nodeEl.getAttribute('data-node-id')
      : edgeEl ? (edgeEl.getAttribute('data-edge-id') || edgeEl.getAttribute('data-edge-key'))
      : null;
    const role = el.hasAttribute('data-node-label') ? 'node-title'
      : nodeEl ? 'node-text'
      : edgeEl ? 'edge-label'
      : 'canvas-text';
    visibleTexts.push({ index: i, el, label, loc, nodeEl, edgeEl, ownerId, role });
  }

  if (visibleTexts.length === 0) {
    return {
      version: 1,
      status: 'not-applicable',
      textCount: 0,
      measuredTextCount: 0,
      unverifiedRequiredTextCount: 0,
      minimumProjectedTextPx: null,
      minimumProjectedText: null,
      checks: {
        clipping: 'not-applicable',
        overlap: 'not-applicable',
        bounds: 'not-applicable',
        readability: 'not-applicable',
        contrast: 'not-applicable',
      },
      issues: [],
    };
  }

  const issues = [];
  const allMeasuredLines = [];
  let measuredTextCount = 0;
  let unverifiedRequiredTextCount = 0;
  let minProjected = null;
  let clippingFailed = false;
  let boundsFailed = false;
  let overlapFailed = false;
  let readabilityFailed = false;
  let contrastFailed = false;

  for (let t = 0; t < visibleTexts.length; t += 1) {
    const item = visibleTexts[t];
    const children = Array.from(item.el.children);
    const wrapped = children.length > 1
      && children.every((c) => c.tagName && c.tagName.toLowerCase() === 'tspan')
      && Array.from(item.el.childNodes).every((c) => c.nodeType !== 3 || !c.textContent.trim());
    const lines = (wrapped ? children : [item.el]).flatMap(measureRunLines);
    const runs = collectTextRuns(item.el);
    const fontInfo = runs.length ? runs.reduce((min, cur) => (cur.projectedFontPx < min.projectedFontPx ? cur : min), runs[0]) : null;

    if (!lines.length || !fontInfo) {
      unverifiedRequiredTextCount += 1;
      continue;
    }
    measuredTextCount += 1;

    // 1. Readability (projected font size via real CTM)
    if (!minProjected || fontInfo.projectedFontPx < minProjected.projectedFontPx) {
      minProjected = {
        projectedFontPx: fontInfo.projectedFontPx,
        text: item.label,
        ownerId: item.ownerId,
        role: item.role,
        loc: item.loc,
      };
    }
    if (fontInfo.projectedFontPx < minFontFloor) {
      readabilityFailed = true;
      issues.push({
        code: 'canvas/text-too-small',
        severity: 'error',
        message: `Text ${JSON.stringify(item.label)} projects to ${round(fontInfo.projectedFontPx)}px, below the ${minFontFloor}px floor.`,
        subject: { diagramType: 'canvas', ...(item.ownerId ? { id: item.ownerId } : {}), element: 'text', role: item.role },
        evidence: {
          label: item.label,
          ...item.loc,
          projectedFontPx: round(fontInfo.projectedFontPx),
          minimumRequiredPx: minFontFloor,
          confidence: 'high',
          method: 'ctm-projected-font',
        },
        supportedFixes: [`increase font-size on ${JSON.stringify(item.label)} or widen the stage so projected text is at least ${minFontFloor}px`],
      });
    }

    // Check ancestor clipPath(s)
    const ancestorClipShapes = [];
    for (let anc = item.el; anc && anc !== svg; anc = anc.parentElement) {
      const clipAttr = anc.getAttribute('clip-path') || getComputedStyle(anc).clipPath;
      const clipId = parseUrlId(clipAttr);
      if (!clipId) continue;
      const clipEl = svg.getElementById(clipId);
      if (clipEl) {
        const shapes = Array.from(clipEl.querySelectorAll('rect, circle, ellipse, polygon, path'));
        if (shapes.length) ancestorClipShapes.push(shapes);
      }
    }

    // Explicit data-label-boundary inside enclosing node
    const explicitBoundaries = item.nodeEl
      ? Array.from(item.nodeEl.querySelectorAll('[data-label-boundary]')).filter((b) => visible(b, container))
      : [];

    for (let li = 0; li < lines.length; li += 1) {
      const box = lines[li];
      const textBox = [round(box.left), round(box.top), round(box.right - box.left), round(box.bottom - box.top)];

      // 2a. ViewBox overflow
      const vbSpill = Math.max(
        0,
        canvasBox.left - box.left,
        canvasBox.top - box.top,
        box.right - canvasBox.right,
        box.bottom - canvasBox.bottom,
      );
      if (vbSpill > tolerance) {
        clippingFailed = true;
        issues.push({
          code: 'canvas/text-clipped',
          severity: 'error',
          message: `Text ${JSON.stringify(item.label)} overflows the SVG viewBox by ${round(vbSpill)} SVG units.`,
          subject: { diagramType: 'canvas', ...(item.ownerId ? { id: item.ownerId } : {}), element: 'text', role: item.role },
          evidence: {
            label: item.label,
            ...item.loc,
            coordinateUnit: 'svg',
            textBox,
            overflowPx: round(vbSpill),
            projectedFontPx: round(fontInfo.projectedFontPx),
            confidence: 'high',
            method: 'viewbox-bounds',
          },
          supportedFixes: ['expand the root viewBox or move the text inward with at least 8 SVG units of margin'],
        });
      }

      // 2b. ClipPath clipping
      for (let ci = 0; ci < ancestorClipShapes.length; ci += 1) {
        const shapes = ancestorClipShapes[ci];
        const samplePts = [
          new DOMPoint(box.left, box.top),
          new DOMPoint(box.right, box.top),
          new DOMPoint(box.left, box.bottom),
          new DOMPoint(box.right, box.bottom),
          new DOMPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2),
        ];
        let maxClipOverflow = 0;
        for (let pi = 0; pi < samplePts.length; pi += 1) {
          let insideAny = false;
          let minOut = Infinity;
          for (let si = 0; si < shapes.length; si += 1) {
            const res = pointInsideBoundaryWithTolerance(shapes[si], samplePts[pi], tolerance);
            if (res.inside) { insideAny = true; break; }
            minOut = Math.min(minOut, res.overflow);
          }
          if (!insideAny && Number.isFinite(minOut)) maxClipOverflow = Math.max(maxClipOverflow, minOut);
        }
        if (maxClipOverflow > tolerance) {
          clippingFailed = true;
          issues.push({
            code: 'canvas/text-clipped',
            severity: 'error',
            message: `Text ${JSON.stringify(item.label)} is clipped by an ancestor <clipPath>.`,
            subject: { diagramType: 'canvas', ...(item.ownerId ? { id: item.ownerId } : {}), element: 'text', role: item.role },
            evidence: {
              label: item.label,
              ...item.loc,
              coordinateUnit: 'svg',
              textBox,
              overflowPx: round(maxClipOverflow),
              projectedFontPx: round(fontInfo.projectedFontPx),
              confidence: 'high',
              method: 'clip-path-geometry',
            },
            supportedFixes: ['enlarge the <clipPath> region or shorten/reposition the label inside the clip area'],
          });
        }
      }

      // 2c. Explicit data-label-boundary containment
      for (let bi = 0; bi < explicitBoundaries.length; bi += 1) {
        const boundary = explicitBoundaries[bi];
        const midX = (box.left + box.right) / 2;
        const midY = (box.top + box.bottom) / 2;
        const q1X = box.left + (box.right - box.left) * 0.25;
        const q3X = box.left + (box.right - box.left) * 0.75;
        const perimeter = [
          new DOMPoint(box.left, box.top), new DOMPoint(q1X, box.top), new DOMPoint(midX, box.top),
          new DOMPoint(q3X, box.top), new DOMPoint(box.right, box.top),
          new DOMPoint(box.right, midY),
          new DOMPoint(box.right, box.bottom), new DOMPoint(q3X, box.bottom), new DOMPoint(midX, box.bottom),
          new DOMPoint(q1X, box.bottom), new DOMPoint(box.left, box.bottom),
          new DOMPoint(box.left, midY),
        ];
        let worstOverflow = 0;
        let usedMethod = 'glyph-cell-and-shape';
        for (let pi = 0; pi < perimeter.length; pi += 1) {
          const res = pointInsideBoundaryWithTolerance(boundary, perimeter[pi], tolerance);
          if (!res.inside && res.overflow > worstOverflow) {
            worstOverflow = res.overflow;
            usedMethod = res.method;
          }
        }
        if (worstOverflow > tolerance) {
          boundsFailed = true;
          issues.push({
            code: 'canvas/label-outside-shape',
            severity: 'error',
            message: `Label ${JSON.stringify(item.label)} extends outside its declared data-label-boundary shape by ${round(worstOverflow)} SVG units.`,
            subject: { diagramType: 'canvas', ...(item.ownerId ? { id: item.ownerId } : {}), element: 'text', role: item.role },
            evidence: {
              label: item.label,
              ...item.loc,
              coordinateUnit: 'svg',
              textBox,
              boundary: boundaryDescriptor(boundary),
              overflowPx: round(worstOverflow),
              projectedFontPx: round(fontInfo.projectedFontPx),
              confidence: 'high',
              method: usedMethod,
            },
            supportedFixes: [
              `enlarge the ${boundary.tagName.toLowerCase()} boundary by at least ${Math.ceil(worstOverflow + 2)} SVG units`,
              'or wrap the label onto two lines / shorten the text',
            ],
          });
        }
      }

      allMeasuredLines.push({
        textIndex: t,
        lineIndex: li,
        item,
        box,
        textBox,
        projectedFontPx: fontInfo.projectedFontPx,
      });
    }

    // 3. Per-run WCAG contrast check (covers every <tspan> and gradient-filled text)
    for (let ri = 0; ri < runs.length; ri += 1) {
      const run = runs[ri];
      const runLines = measureRunLines(run.el);
      const boxesToCheck = runLines.length ? runLines : lines;
      const weightNum = run.fontWeight === 'bold' ? 700 : parseInt(run.fontWeight, 10) || 400;
      const isLargeText = run.projectedFontPx >= 24 || (run.projectedFontPx >= 18.66 && weightNum >= 700);
      const requiredRatio = isLargeText ? 3.0 : 4.5;
      let runFailed = false;
      for (let bi = 0; bi < boxesToCheck.length && !runFailed; bi += 1) {
        const box = boxesToCheck[bi];
        const textBox = [round(box.left), round(box.top), round(box.right - box.left), round(box.bottom - box.top)];
        const sampleY = (box.top + box.bottom) / 2;
        const sampleXs = [
          box.left + (box.right - box.left) * 0.25,
          (box.left + box.right) / 2,
          box.left + (box.right - box.left) * 0.75,
        ];
        let worstContrast = Infinity;
        let worstBg = baseBackground;
        let worstFg = null;
        for (let sx = 0; sx < sampleXs.length; sx += 1) {
          const pt = new DOMPoint(sampleXs[sx], sampleY);
          const bg = sampleBackgroundAtRootPoint(pt, item.el);
          const fgSample = sampleTextFillAtRootPoint(run, pt);
          if (!fgSample) continue;
          const fgComposite = compositeOver(fgSample, bg);
          const ratio = contrastRatio(fgComposite, bg);
          if (ratio < worstContrast) {
            worstContrast = ratio;
            worstBg = bg;
            worstFg = fgComposite;
          }
        }
        if (worstFg && worstContrast < requiredRatio) {
          contrastFailed = true;
          runFailed = true;
          issues.push({
            code: 'canvas/low-contrast',
            severity: 'error',
            message: `Text ${JSON.stringify(run.text || item.label)} has contrast ${round(worstContrast)}:1 (requires at least ${requiredRatio}:1).`,
            subject: { diagramType: 'canvas', ...(item.ownerId ? { id: item.ownerId } : {}), element: 'text', role: item.role },
            evidence: {
              label: run.text || item.label,
              ...item.loc,
              coordinateUnit: 'svg',
              textBox,
              contrastRatio: round(worstContrast),
              requiredRatio,
              foreground: formatRgb(worstFg),
              background: formatRgb(worstBg),
              projectedFontPx: round(run.projectedFontPx),
              confidence: 'high',
              method: parseUrlId(run.fill) ? 'gradient-wcag-contrast' : 'composited-wcag-contrast',
            },
            supportedFixes: [
              'use theme-aware text tokens (var(--text) or class="t-primary") or add an opaque var(--mask) / var(--panel) backdrop behind the label',
            ],
          });
        }
      }
    }
  }

  // 4. Line-level Text Overlap via bounded spatial grid (prevents OOM on extreme scales)
  const cellSize = 64;
  const maxCellsPerLine = 4096;
  const grid = new Map();
  const oversizedIndices = [];
  const seenPairs = new Set();

  function checkLinePair(i, otherIndex) {
    const pairKey = otherIndex < i ? `${otherIndex}:${i}` : `${i}:${otherIndex}`;
    if (seenPairs.has(pairKey)) return;
    seenPairs.add(pairKey);
    const entry = allMeasuredLines[i];
    const other = allMeasuredLines[otherIndex];
    const ow = Math.min(entry.box.right, other.box.right) - Math.max(entry.box.left, other.box.left);
    const oh = Math.min(entry.box.bottom, other.box.bottom) - Math.max(entry.box.top, other.box.top);
    if (ow > tolerance && oh > tolerance) {
      overlapFailed = true;
      issues.push({
        code: 'canvas/text-overlap',
        severity: 'error',
        message: `Text ${JSON.stringify(entry.item.label)} overlaps ${JSON.stringify(other.item.label)} (${round(ow)}x${round(oh)} SVG units).`,
        subject: { diagramType: 'canvas', ...(entry.item.ownerId ? { id: entry.item.ownerId } : {}), element: 'text', role: entry.item.role },
        evidence: {
          label: entry.item.label,
          otherLabel: other.item.label,
          ...entry.item.loc,
          coordinateUnit: 'svg',
          textBox: entry.textBox,
          otherTextBox: other.textBox,
          overlapWidth: round(ow),
          overlapHeight: round(oh),
          confidence: 'high',
          method: 'glyph-line-grid',
        },
        supportedFixes: ['increase line spacing or separate the overlapping labels so text boxes do not intersect'],
      });
    }
  }

  for (let i = 0; i < allMeasuredLines.length; i += 1) {
    const entry = allMeasuredLines[i];
    const x0 = Math.floor(entry.box.left / cellSize);
    const x1 = Math.floor(entry.box.right / cellSize);
    const y0 = Math.floor(entry.box.top / cellSize);
    const y1 = Math.floor(entry.box.bottom / cellSize);
    const cellSpan = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (!Number.isFinite(cellSpan) || cellSpan > maxCellsPerLine) {
      for (let prev = 0; prev < i; prev += 1) checkLinePair(i, prev);
      oversizedIndices.push(i);
      continue;
    }
    for (let oi = 0; oi < oversizedIndices.length; oi += 1) checkLinePair(i, oversizedIndices[oi]);
    for (let gx = x0; gx <= x1; gx += 1) {
      for (let gy = y0; gy <= y1; gy += 1) {
        const key = `${gx},${gy}`;
        const bucket = grid.get(key);
        if (bucket) {
          for (let bi = 0; bi < bucket.length; bi += 1) checkLinePair(i, bucket[bi]);
          bucket.push(i);
        } else {
          grid.set(key, [i]);
        }
      }
    }
  }

  // 5a. Edge crossing through text (穿字线)
  const edgeDrawables = Array.from(svg.querySelectorAll('[data-edge-from][data-edge-to]'))
    .flatMap((el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'path' || tag === 'line' || tag === 'polyline') return [el];
      return Array.from(el.querySelectorAll('path, line, polyline'));
    })
    .filter((el) => visible(el, container) && typeof el.getTotalLength === 'function');

  for (let ei = 0; ei < edgeDrawables.length; ei += 1) {
    const edgeEl = edgeDrawables[ei];
    const edgeCtm = edgeEl.getScreenCTM();
    if (!edgeCtm) continue;
    let totalLen;
    try { totalLen = edgeEl.getTotalLength(); } catch (_) { continue; }
    if (!Number.isFinite(totalLen) || totalLen <= 1) continue;
    const toRoot = rootMatrix.multiply(edgeCtm);
    const steps = Math.min(200, Math.max(8, Math.ceil(totalLen / 5)));
    const samples = [];
    for (let s = 1; s < steps; s += 1) {
      try {
        const pt = edgeEl.getPointAtLength((totalLen * s) / steps);
        samples.push(new DOMPoint(pt.x, pt.y).matrixTransform(toRoot));
      } catch (_) {}
    }
    const edgeOwner = edgeEl.closest('[data-edge-from][data-edge-to]') || edgeEl;
    const edgeId = edgeOwner.getAttribute('data-edge-id') || edgeOwner.getAttribute('data-edge-key');
    const flaggedTextForEdge = new Set();

    for (let li = 0; li < allMeasuredLines.length; li += 1) {
      const line = allMeasuredLines[li];
      if (flaggedTextForEdge.has(line.textIndex)) continue;
      // Slightly inset text box by 1.5 SVG units so grazing the outer descender edge doesn't false-positive.
      const left = line.box.left + 1.5;
      const right = line.box.right - 1.5;
      const top = line.box.top + 1.5;
      const bottom = line.box.bottom - 1.5;
      if (right <= left || bottom <= top) continue;
      const edgeAfterText = Boolean(line.item.el.compareDocumentPosition(edgeEl) & Node.DOCUMENT_POSITION_FOLLOWING);
      for (let si = 0; si < samples.length; si += 1) {
        const pt = samples[si];
        if (pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom) {
          // If the edge paints BEFORE the text and an opaque backdrop covers the text, the edge is cleanly masked.
          if (!edgeAfterText && hasOpaqueBackdropBetween(edgeEl, line.item.el, pt)) continue;
          flaggedTextForEdge.add(line.textIndex);
          overlapFailed = true;
          issues.push({
            code: 'canvas/text-obscured',
            severity: 'error',
            message: `Edge ${JSON.stringify(edgeId)} crosses through text ${JSON.stringify(line.item.label)}.`,
            subject: { diagramType: 'canvas', ...(line.item.ownerId ? { id: line.item.ownerId } : {}), element: 'text', role: line.item.role },
            evidence: {
              label: line.item.label,
              edgeId,
              ...line.item.loc,
              coordinateUnit: 'svg',
              textBox: line.textBox,
              hitPoint: [round(pt.x), round(pt.y)],
              confidence: 'high',
              method: 'edge-sample-text-hit',
            },
            supportedFixes: ['reroute the edge clear of the label or place an opaque var(--mask) pill behind the label'],
          });
          break;
        }
      }
    }
  }

  // 5b. Later opaque shapes painting over text (including opaque decorative shapes!)
  for (let si = 0; si < shapeRecords.length; si += 1) {
    const rec = shapeRecords[si];
    if (rec.effectiveFillAlpha < 0.25) continue;
    for (let li = 0; li < allMeasuredLines.length; li += 1) {
      const line = allMeasuredLines[li];
      if (!(line.item.el.compareDocumentPosition(rec.el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const ow = Math.min(line.box.right, rec.rootBox.right) - Math.max(line.box.left, rec.rootBox.left);
      const oh = Math.min(line.box.bottom, rec.rootBox.bottom) - Math.max(line.box.top, rec.rootBox.top);
      if (ow <= tolerance || oh <= tolerance) continue;
      const lineArea = Math.max(1, (line.box.right - line.box.left) * (line.box.bottom - line.box.top));
      if ((ow * oh) / lineArea < 0.2) continue;
      const cx = (Math.max(line.box.left, rec.rootBox.left) + Math.min(line.box.right, rec.rootBox.right)) / 2;
      const cy = (Math.max(line.box.top, rec.rootBox.top) + Math.min(line.box.bottom, rec.rootBox.bottom)) / 2;
      const localPt = new DOMPoint(cx, cy).matrixTransform(rootScreenCtm).matrixTransform(rec.invCtm);
      if (!pointInShapeLocal(rec.el, localPt)) continue;
      const sampled = sampleShapePaintAtLocalPoint(rec, localPt);
      if (!sampled || sampled[3] < 0.25) continue;
      overlapFailed = true;
      issues.push({
        code: 'canvas/text-obscured',
        severity: 'error',
        message: `A later <${rec.tag}> shape paints over text ${JSON.stringify(line.item.label)}.`,
        subject: { diagramType: 'canvas', ...(line.item.ownerId ? { id: line.item.ownerId } : {}), element: 'text', role: line.item.role },
        evidence: {
          label: line.item.label,
          obscuringTag: rec.tag,
          ...line.item.loc,
          coordinateUnit: 'svg',
          textBox: line.textBox,
          overlapWidth: round(ow),
          overlapHeight: round(oh),
          confidence: 'high',
          method: 'paint-order-shape-occlusion',
        },
        supportedFixes: ['move the <text> element after the covering shape in SVG document order or separate them spatially'],
      });
    }
  }

  const status = unverifiedRequiredTextCount > 0 ? 'unavailable' : 'checked';
  return {
    version: 1,
    status,
    textCount: visibleTexts.length,
    measuredTextCount,
    unverifiedRequiredTextCount,
    minimumProjectedTextPx: minProjected ? round(minProjected.projectedFontPx) : null,
    minimumProjectedText: minProjected ? minProjected.text : null,
    minimumRequiredTextPx: minFontFloor,
    checks: {
      clipping: status === 'unavailable' ? 'unavailable' : (clippingFailed ? 'fail' : 'pass'),
      overlap: status === 'unavailable' ? 'unavailable' : (overlapFailed ? 'fail' : 'pass'),
      bounds: status === 'unavailable' ? 'unavailable' : (boundsFailed ? 'fail' : 'pass'),
      readability: status === 'unavailable' ? 'unavailable' : (readabilityFailed ? 'fail' : 'pass'),
      contrast: status === 'unavailable' ? 'unavailable' : (contrastFailed ? 'fail' : 'pass'),
    },
    issues,
  };
}

export function canvasObservationDiagnostics({ artifact, allObservations, command }) {
  const grouped = new Map();
  const ordered = [];

  for (const entry of allObservations) {
    const geom = entry.canvasGeometry;
    const viewport = { width: entry.width, height: entry.height, theme: entry.theme };
    if (!geom || geom.status === 'unavailable' || geom.unverifiedRequiredTextCount > 0) {
      const key = `canvas/geometry-unavailable`;
      if (!grouped.has(key)) {
        const diag = failureDiagnostic({
          code: 'canvas/geometry-unavailable',
          message: `Canvas geometry verification could not measure all required text elements (${geom?.unverifiedRequiredTextCount ?? 1} unverified).`,
          subject: { ...viewportSubject(artifact, entry), diagramType: 'canvas', viewports: [viewport] },
          evidence: {
            status: geom?.status || 'missing',
            reason: geom?.reason || 'unverified-required-text',
            textCount: geom?.textCount ?? 0,
            measuredTextCount: geom?.measuredTextCount ?? 0,
            unverifiedRequiredTextCount: geom?.unverifiedRequiredTextCount ?? 1,
          },
          supportedFixes: [`ensure canvas SVG has a finite viewBox and visible text elements, then rerun ${command}`],
        });
        grouped.set(key, diag);
        ordered.push(diag);
      } else {
        grouped.get(key).subject.viewports.push(viewport);
      }
      continue;
    }

    for (const issue of geom.issues || []) {
      const key = [
        issue.code,
        issue.subject?.id || '',
        issue.evidence?.label || '',
        issue.evidence?.svgLine ?? '',
        issue.evidence?.svgColumn ?? '',
        issue.code === 'canvas/low-contrast' ? entry.theme : '',
      ].join('|');
      if (!grouped.has(key)) {
        const diag = failureDiagnostic({
          code: issue.code,
          severity: issue.severity || 'error',
          message: issue.message,
          subject: {
            diagramType: 'canvas',
            ...issue.subject,
            viewports: [viewport],
          },
          evidence: issue.evidence || {},
          supportedFixes: issue.supportedFixes || [`repair the SVG at the reported line/column and rerun ${command}`],
        });
        grouped.set(key, diag);
        ordered.push(diag);
      } else {
        grouped.get(key).subject.viewports.push(viewport);
      }
    }
  }

  return ordered;
}
