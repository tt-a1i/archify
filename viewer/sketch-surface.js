    /* ============================================================
       Sketch Surface — deterministic, zero-dependency hand-drawn
       decoration layer for sketch, pastel, playbook, and notebook
       presets. Rewrites eligible edge paths in-place (preserving
       focus/reach/route/lens/Share Card isolation, change-review
       semantics, and WebM motion signals) and tears down losslessly
       when switching back to classic/signal-flow/blueprint/editorial.
       ============================================================ */
    Archify.sketchSurface = (function () {
      var NS = 'http://www.w3.org/2000/svg';
      var TONES = ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external'];
      var HACHURE_TONES = { backend: true, database: true, cloud: true, security: true };
      var MAX_HACHURE_LINES = 140;
      var CONFIGS = {
        sketch: {
          roughness: 1.05, edgeRoughness: 1.15, cornerRadius: 20,
          doublePass: true, edgeDoublePass: true, rx: 11,
          strokeW: 1.9, edgeW: 2.1, arrowStyle: 'open',
          hachure: true,
          softShadow: false, hardShadow: null, offsetFill: null, useInkOutline: false
        },
        pastel: {
          roughness: 0.6, edgeRoughness: 0.72, cornerRadius: 22,
          doublePass: false, edgeDoublePass: false, rx: 14,
          strokeW: 2.0, edgeW: 2.2, arrowStyle: 'open-thick',
          hachure: false,
          softShadow: true, hardShadow: null, offsetFill: null, useInkOutline: false
        },
        playbook: {
          roughness: 0.34, edgeRoughness: 0.3, cornerRadius: 18,
          doublePass: false, edgeDoublePass: false, rx: 10,
          strokeW: 2.0, edgeW: 2.25, arrowStyle: 'filled-bold',
          hachure: false,
          softShadow: false, hardShadow: { dx: 3.5, dy: 3.5 }, offsetFill: null, useInkOutline: true
        },
        notebook: {
          roughness: 1.08, edgeRoughness: 1.02, cornerRadius: 16,
          doublePass: true, edgeDoublePass: false, rx: 6,
          strokeW: 1.75, edgeW: 1.95, arrowStyle: 'open',
          hachure: false,
          softShadow: false, hardShadow: { dx: 3, dy: 3 },
          offsetFill: { dx: 1.6, dy: 1.6, opacity: 0.84 }, useInkOutline: true
        }
      };

      var markerBackups = typeof WeakMap === 'function' ? new WeakMap() : null;

      function isHandDrawn(preset) {
        return Object.prototype.hasOwnProperty.call(CONFIGS, preset);
      }

      function hashStr(str) {
        var h = 2166136261 >>> 0;
        for (var i = 0; i < str.length; i++) {
          h ^= str.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      }

      function createRng(seed) {
        var a = seed >>> 0;
        return function () {
          a = (a + 0x6D2B79F5) >>> 0;
          var t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      function svgEl(tag, attrs) {
        var n = document.createElementNS(NS, tag);
        if (attrs) {
          Object.keys(attrs).forEach(function (k) {
            if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, String(attrs[k]));
          });
        }
        return n;
      }

      function roughRectPath(x, y, w, h, rx, rand, r) {
        var rr = Math.min(rx, w / 3, h / 3);
        function j(k) { return (rand() - 0.5) * r * (k || 1); }
        return [
          'M ' + (x + rr + j(0.6)).toFixed(1) + ' ' + (y + j(0.6)).toFixed(1),
          'Q ' + (x + w * 0.5 + j(0.8)).toFixed(1) + ' ' + (y + j(1.1)).toFixed(1) + ', ' + (x + w - rr + j(0.6)).toFixed(1) + ' ' + (y + j(0.6)).toFixed(1),
          'Q ' + (x + w + j(0.5)).toFixed(1) + ' ' + (y + j(0.5)).toFixed(1) + ', ' + (x + w + j(0.6)).toFixed(1) + ' ' + (y + rr + j(0.6)).toFixed(1),
          'Q ' + (x + w + j(1.0)).toFixed(1) + ' ' + (y + h * 0.5 + j(0.7)).toFixed(1) + ', ' + (x + w + j(0.6)).toFixed(1) + ' ' + (y + h - rr + j(0.6)).toFixed(1),
          'Q ' + (x + w + j(0.5)).toFixed(1) + ' ' + (y + h + j(0.5)).toFixed(1) + ', ' + (x + w - rr + j(0.6)).toFixed(1) + ' ' + (y + h + j(0.6)).toFixed(1),
          'Q ' + (x + w * 0.5 + j(0.8)).toFixed(1) + ' ' + (y + h + j(1.1)).toFixed(1) + ', ' + (x + rr + j(0.6)).toFixed(1) + ' ' + (y + h + j(0.6)).toFixed(1),
          'Q ' + (x + j(0.5)).toFixed(1) + ' ' + (y + h + j(0.5)).toFixed(1) + ', ' + (x + j(0.6)).toFixed(1) + ' ' + (y + h - rr + j(0.6)).toFixed(1),
          'Q ' + (x + j(1.0)).toFixed(1) + ' ' + (y + h * 0.5 + j(0.7)).toFixed(1) + ', ' + (x + j(0.6)).toFixed(1) + ' ' + (y + rr + j(0.6)).toFixed(1),
          'Q ' + (x + j(0.5)).toFixed(1) + ' ' + (y + j(0.5)).toFixed(1) + ', ' + (x + rr + j(0.8)).toFixed(1) + ' ' + (y + j(0.8)).toFixed(1)
        ].join(' ');
      }

      function hachurePath(x, y, w, h, gap, rand) {
        var segs = [];
        var pad = 2.5, x0 = x + pad, y0 = y + pad, x1 = x + w - pad, y1 = y + h - pad;
        var span = (x1 - x0) + (y1 - y0);
        if (!Number.isFinite(span) || span <= gap) return '';
        var step = Math.max(gap, span / MAX_HACHURE_LINES);
        for (var d = step * 0.8; d < span && segs.length < MAX_HACHURE_LINES; d += step) {
          var c = x0 + y0 + d;
          var ax = x0, ay = c - x0;
          if (ay > y1) { ay = y1; ax = c - y1; }
          var bx = x1, by = c - x1;
          if (by < y0) { by = y0; bx = c - y0; }
          if (ax <= x1 && bx >= x0 && Math.hypot(bx - ax, by - ay) > 4) {
            var j1 = (rand() - 0.5) * 1.15, j2 = (rand() - 0.5) * 1.15;
            segs.push(
              'M ' + (ax + j1 * 0.35).toFixed(1) + ' ' + (ay + j2 * 0.35).toFixed(1) +
              ' Q ' + ((ax + bx) / 2 + j1).toFixed(1) + ' ' + ((ay + by) / 2 + j2).toFixed(1) + ', ' +
              (bx + j1 * 0.35).toFixed(1) + ' ' + (by + j2 * 0.35).toFixed(1)
            );
          }
        }
        return segs.join(' ');
      }

      function organicPolyline(pts, cornerR, rand, roughness) {
        if (pts.length < 2) return '';
        function j(k) { return (rand() - 0.5) * roughness * (k || 1); }
        function curveBetween(ax, ay, bx, by, isLast) {
          var dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
          if (len < 1) return '';
          var nx = -dy / len, ny = dx / len;
          var bow = (rand() - 0.5) * Math.min(roughness * 2.1, len * 0.045);
          var c1x = ax + dx * 0.34 + nx * bow + j(0.65);
          var c1y = ay + dy * 0.34 + ny * bow + j(0.65);
          var c2x = ax + dx * 0.66 + nx * bow * 0.8 + j(0.65);
          var c2y = ay + dy * 0.66 + ny * bow * 0.8 + j(0.65);
          var ex = bx + (isLast ? 0 : j(0.3));
          var ey = by + (isLast ? 0 : j(0.3));
          return 'C ' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' + ex.toFixed(1) + ' ' + ey.toFixed(1);
        }
        if (pts.length === 2) {
          return 'M ' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1) + ' ' +
            curveBetween(pts[0][0], pts[0][1], pts[1][0], pts[1][1], true);
        }
        var d = 'M ' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
        var prevX = pts[0][0], prevY = pts[0][1];
        for (var i = 1; i < pts.length - 1; i++) {
          var p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
          var v1x = p1[0] - p0[0], v1y = p1[1] - p0[1], l1 = Math.hypot(v1x, v1y);
          var v2x = p2[0] - p1[0], v2y = p2[1] - p1[1], l2 = Math.hypot(v2x, v2y);
          if (l1 < 0.5 || l2 < 0.5) continue;
          var r = Math.min(cornerR, l1 * 0.42, l2 * 0.42);
          var bx = p1[0] - (v1x / l1) * r, by = p1[1] - (v1y / l1) * r;
          var ax = p1[0] + (v2x / l2) * r, ay = p1[1] + (v2y / l2) * r;
          d += ' ' + curveBetween(prevX, prevY, bx, by, false);
          d += ' Q ' + (p1[0] + j(0.75)).toFixed(1) + ' ' + (p1[1] + j(0.75)).toFixed(1) + ', ' + ax.toFixed(1) + ' ' + ay.toFixed(1);
          prevX = ax; prevY = ay;
        }
        var last = pts[pts.length - 1];
        d += ' ' + curveBetween(prevX, prevY, last[0], last[1], true);
        return d;
      }

      function extractPathPoints(el) {
        var rawD = el.getAttribute('d') || '';
        // Multi-subpath paths (such as bundled ERD branches that deliberately omit
        // a shared trunk section) must keep their authored subpath gaps intact.
        if ((rawD.match(/[Mm]/g) || []).length > 1) return null;
        var attr = el.getAttribute('data-composition-points');
        if (attr) {
          var pts = attr.split(';').map(function (pair) {
            var p = pair.split(',').map(Number);
            return p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? p : null;
          }).filter(Boolean);
          if (pts.length >= 2) return pts;
        }
        var m = /^\s*M\s*([-\d.]+)[,\s]+([-\d.]+)\s+L\s*([-\d.]+)[,\s]+([-\d.]+)\s*$/.exec(rawD);
        if (m) return [[+m[1], +m[2]], [+m[3], +m[4]]];
        return null;
      }

      function standardMarkerTone(marker) {
        if (!marker || !marker.id || marker.id.indexOf('arrow') === -1) return null;
        if (/change|added|removed|modified|delta/i.test(marker.id)) return null;
        var child = marker.firstElementChild;
        var cls = child ? (child.getAttribute('class') || '') : '';
        if (/change/i.test(cls)) return null;
        if (cls.indexOf('m-emphasis') >= 0) return 'emphasis';
        if (cls.indexOf('m-security') >= 0) return 'security';
        if (cls.indexOf('m-dashed') >= 0) return 'dashed';
        if (cls.indexOf('m-default') >= 0 || cls === 'm-arrow' || /^arrow(?:-default)?$/i.test(marker.id)) return 'default';
        return null;
      }

      function fitSketchPills(svg) {
        Array.prototype.forEach.call(svg.querySelectorAll('rect.c-pill'), function (pill) {
          var text = pill.nextElementSibling;
          // A two-row pill takes its geometry from CSS, which already reserves the row.
          if (pill.hasAttribute('data-read-pill')) return;
          if (!text || text.tagName.toLowerCase() !== 'text' || text.hasAttribute('textLength')) return;
          var saved = pill.getAttribute('data-sk-orig-pill');
          if (saved) {
            saved = saved.split(' ');
            if (pill.getAttribute('x') !== saved[2] || pill.getAttribute('width') !== saved[3]) return;
          }
          var x = Number(saved ? saved[0] : pill.getAttribute('x'));
          var width = Number(saved ? saved[1] : pill.getAttribute('width'));
          var height = Number(pill.getAttribute('height'));
          var textWidth = 0;
          // Positioned spans share an anchor. The parent advance sums all rows.
          var lines = text.querySelectorAll(':scope > tspan[x]');
          try {
            if (lines.length) lines.forEach(function (line) { textWidth = Math.max(textWidth, line.getComputedTextLength()); });
            else textWidth = text.getComputedTextLength();
          } catch (error) { return; }
          if (![x, width, height, textWidth].every(Number.isFinite) || textWidth <= 0) return;
          var rawNeed = Math.max(width, textWidth + 2 * Math.max(4, height / (lines.length || 1) * 0.4));
          var need = rawNeed > width ? Math.ceil(rawNeed) : width;
          var fitX = (x + width / 2 - need / 2).toFixed(2);
          var fitWidth = need.toFixed(2);
          pill.setAttribute('data-sk-orig-pill', [saved ? saved[0] : pill.getAttribute('x'), saved ? saved[1] : pill.getAttribute('width'), fitX, fitWidth].join(' '));
          pill.setAttribute('x', fitX);
          pill.setAttribute('width', fitWidth);
        });
      }

      function teardown(svg, sourceSvg) {
        if (!svg) return;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sketch-art]'), function (node) {
          node.remove();
        });
        Array.prototype.forEach.call(svg.querySelectorAll('.sk-hide'), function (node) {
          node.classList.remove('sk-hide');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('.sk-edge'), function (node) {
          node.classList.remove('sk-edge');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sk-orig-d]'), function (node) {
          node.setAttribute('d', node.getAttribute('data-sk-orig-d'));
          node.removeAttribute('data-sk-orig-d');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sk-orig-cx]'), function (node) {
          node.setAttribute('cx', node.getAttribute('data-sk-orig-cx'));
          node.setAttribute('cy', node.getAttribute('data-sk-orig-cy'));
          node.removeAttribute('data-sk-orig-cx');
          node.removeAttribute('data-sk-orig-cy');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sk-orig-pill]'), function (node) {
          var saved = node.getAttribute('data-sk-orig-pill').split(' ');
          // Leave a pill alone when something else resized it after the fit.
          if (node.getAttribute('x') === saved[2] && node.getAttribute('width') === saved[3]) {
            node.setAttribute('x', saved[0]);
            node.setAttribute('width', saved[1]);
          }
          node.removeAttribute('data-sk-orig-pill');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sk-orig-refx]'), function (node) {
          node.setAttribute('refX', node.getAttribute('data-sk-orig-refx'));
          node.removeAttribute('data-sk-orig-refx');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-sk-orig-sw]'), function (node) {
          node.setAttribute('stroke-width', node.getAttribute('data-sk-orig-sw'));
          node.removeAttribute('data-sk-orig-sw');
        });
        var backup = markerBackups && (markerBackups.get(svg) || (sourceSvg && markerBackups.get(sourceSvg)));
        if (backup) {
          Array.prototype.forEach.call(svg.querySelectorAll('defs marker'), function (m) {
            var saved = backup[m.id];
            if (!saved) return;
            ['viewBox', 'markerWidth', 'markerHeight', 'refX', 'refY', 'markerUnits'].forEach(function (attr) {
              if (saved.attrs[attr] === null) m.removeAttribute(attr);
              else m.setAttribute(attr, saved.attrs[attr]);
            });
            m.innerHTML = saved.html;
          });
        }
        svg.removeAttribute('data-sketch-rendered');
      }

      function applyToSvg(svg, preset, theme) {
        if (!svg) return;
        teardown(svg);
        if (!isHandDrawn(preset)) return;

        var cfg = CONFIGS[preset];
        var activeTheme = theme || document.documentElement.getAttribute('data-theme') || 'dark';
        var defs = svg.querySelector('defs');
        if (!defs) {
          defs = svgEl('defs', { 'data-sketch-art': '1' });
          svg.insertBefore(defs, svg.firstChild);
        }

        // Back up original standard markers once per SVG for lossless teardown.
        if (markerBackups && !markerBackups.has(svg)) {
          var map = Object.create(null);
          Array.prototype.forEach.call(svg.querySelectorAll('defs marker'), function (m) {
            if (!m.id) return;
            var attrs = {};
            ['viewBox', 'markerWidth', 'markerHeight', 'refX', 'refY', 'markerUnits'].forEach(function (attr) {
              attrs[attr] = m.getAttribute(attr);
            });
            map[m.id] = { attrs: attrs, html: m.innerHTML };
          });
          markerBackups.set(svg, map);
        }

        if (cfg.softShadow) {
          var flt = svgEl('filter', { id: 'sk-soft-shadow', x: '-15%', y: '-15%', width: '130%', height: '140%', 'data-sketch-art': '1' });
          flt.appendChild(svgEl('feDropShadow', {
            dx: '0', dy: '3', stdDeviation: '3.2',
            class: 'sk-soft-shadow-node'
          }));
          defs.appendChild(flt);
        }

        // 1. Hand-drawn arrowheads for standard semantic arrows only (change-review markers stay untouched)
        Array.prototype.forEach.call(svg.querySelectorAll('defs marker'), function (m) {
          var tone = standardMarkerTone(m);
          if (!tone) return;
          m.setAttribute('viewBox', '0 0 16 14');
          m.setAttribute('markerWidth', '13');
          m.setAttribute('markerHeight', '12');
          m.setAttribute('refX', '13');
          m.setAttribute('refY', '7');
          m.setAttribute('markerUnits', 'userSpaceOnUse');
          m.innerHTML = '';
          if (cfg.arrowStyle === 'filled-bold') {
            m.appendChild(svgEl('path', {
              d: 'M 2.5 2.0 L 13.5 7 L 2.5 12.0 L 5.2 7 Z',
              class: 'sk-m-' + tone,
              'stroke-width': '1.2',
              'stroke-linejoin': 'round'
            }));
          } else {
            m.appendChild(svgEl('path', {
              d: 'M 2.5 1.8 Q 8.0 4.3, 13.6 7.0 M 13.6 7.0 Q 8.0 9.6, 2.2 12.2',
              class: 'sk-m-' + tone,
              'stroke-width': cfg.arrowStyle === 'open-thick' ? '2.25' : '2.05',
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round'
            }));
          }
        });

        // 2. Structural boundaries (regions, security groups, swimlanes)
        var boundarySpecs = [
          ['c-region', 'sk-region-fill', 'sk-region-stroke', '9 7', 16, 1.85],
          ['c-security-group', 'sk-sg-fill', 'sk-sg-stroke', '8 6', 14, 1.75],
          ['c-lane', 'sk-lane-fill', 'sk-lane-stroke', '7 6', 12, 1.35]
        ];
        boundarySpecs.forEach(function (spec) {
          var cls = spec[0], fillCls = spec[1], strokeCls = spec[2], dash = spec[3], rx = spec[4], sw = spec[5];
          Array.prototype.forEach.call(svg.querySelectorAll('rect.' + cls), function (rect, idx) {
            if (rect.closest('[data-sketch-art]')) return;
            if (rect.hasAttribute('data-change') || rect.hasAttribute('data-change-context') || rect.closest('[data-change], [data-change-context]')) return;
            var x = parseFloat(rect.getAttribute('x') || '0');
            var y = parseFloat(rect.getAttribute('y') || '0');
            var w = parseFloat(rect.getAttribute('width') || '0');
            var h = parseFloat(rect.getAttribute('height') || '0');
            if (w < 24 || h < 24) return;
            var rand = createRng(hashStr(preset + ':' + cls + ':' + x + ':' + y + ':' + idx));
            var g = svgEl('g', { 'data-sketch-art': '1', 'pointer-events': 'none' });
            g.appendChild(svgEl('rect', { x: x, y: y, width: w, height: h, rx: rx, ry: rx, class: 'sk-fill ' + fillCls }));
            g.appendChild(svgEl('path', {
              d: roughRectPath(x, y, w, h, rx, rand, Math.max(0.4, cfg.roughness)),
              'stroke-width': sw,
              'stroke-dasharray': dash,
              class: 'sk-stroke ' + strokeCls
            }));
            rect.classList.add('sk-hide');
            rect.parentNode.insertBefore(g, rect.nextSibling);
          });
        });

        // 3. Nodes (supports standard boxes, ERD/Class tables, Tree cards, Timeline/Waterfall items)
        var clipSeq = 0;
        Array.prototype.forEach.call(svg.querySelectorAll('g[data-node-id]'), function (nodeG) {
          if (nodeG.hasAttribute('data-change') || nodeG.hasAttribute('data-change-context') || nodeG.closest('[data-change], [data-change-context]')) return;
          if (nodeG.hasAttribute('data-waterfall-start')) return;
          var rawKind = nodeG.getAttribute('data-node-kind') || '';
          var shapeRect = (TONES.indexOf(rawKind) >= 0 && nodeG.querySelector(':scope > rect.c-' + rawKind)) ||
            nodeG.querySelector(':scope > rect:not(.c-mask):not([data-tree-stack])');
          if (!shapeRect) return;
          if (shapeRect.classList.contains('wf-open') || shapeRect.classList.contains('wf-span') || shapeRect.classList.contains('wf-solid')) return;
          var kind = '';
          for (var ti = 0; ti < TONES.length; ti++) {
            if (shapeRect.classList.contains('c-' + TONES[ti])) { kind = TONES[ti]; break; }
          }
          if (!kind) kind = TONES.indexOf(rawKind) >= 0 ? rawKind : 'external';
          var x = parseFloat(shapeRect.getAttribute('x') || '0');
          var y = parseFloat(shapeRect.getAttribute('y') || '0');
          var w = parseFloat(shapeRect.getAttribute('width') || '0');
          var h = parseFloat(shapeRect.getAttribute('height') || '0');
          if (w < 10 || h < 10) return;

          // Badge geometry belongs to the icon, not a table compartment.
          var isStructuredCard = !nodeG.hasAttribute('data-node-card') &&
            (Boolean(nodeG.querySelector('line')) || nodeG.querySelectorAll('rect:not(.c-mask)').length > 1);
          var id = nodeG.getAttribute('data-node-id') || (x + ',' + y);
          var rand = createRng(hashStr(preset + ':node:' + id + ':' + Math.round(w) + ':' + Math.round(h)));
          var rx = Math.min(cfg.rx, Math.max(4, Math.round(h * 0.22)));
          var strokeColor = (cfg.useInkOutline && kind !== 'security')
            ? 'var(--sketch-ink, var(--text))'
            : 'var(--' + kind + '-stroke)';
          var fillColor = 'var(--' + kind + '-fill)';

          var g = svgEl('g', { 'data-sketch-art': '1', 'pointer-events': 'none' });
          if (cfg.hardShadow && h >= 18) {
            g.appendChild(svgEl('rect', {
              x: x + cfg.hardShadow.dx, y: y + cfg.hardShadow.dy,
              width: w, height: h, rx: rx, ry: rx,
              class: 'sk-shadow'
            }));
          }

          var fx = cfg.offsetFill ? x + cfg.offsetFill.dx : x;
          var fy = cfg.offsetFill ? y + cfg.offsetFill.dy : y;
          var eligibleForHachure = cfg.hachure && !isStructuredCard && h >= 24;

          if (eligibleForHachure) {
            var isPrimaryHachure = Boolean(HACHURE_TONES[kind]);
            var cid = 'sk-clip-' + (++clipSeq);
            var cp = svgEl('clipPath', { id: cid, 'data-sketch-art': '1' });
            cp.appendChild(svgEl('rect', { x: fx, y: fy, width: w, height: h, rx: rx, ry: rx }));
            defs.appendChild(cp);
            g.appendChild(svgEl('rect', {
              x: fx, y: fy, width: w, height: h, rx: rx, ry: rx,
              fill: fillColor,
              class: isPrimaryHachure ? 'sk-fill sk-fill-hachured' : 'sk-fill sk-fill-hachured-extra'
            }));
            var hachureD = hachurePath(fx, fy, w, h, 8.5, rand);
            if (hachureD) {
              g.appendChild(svgEl('path', {
                d: hachureD,
                stroke: 'var(--' + kind + '-stroke)',
                'stroke-width': '1.05',
                'clip-path': 'url(#' + cid + ')',
                class: isPrimaryHachure ? 'sk-hachure' : 'sk-hachure sk-hachure-extra'
              }));
            }
          } else {
            var fillAttrs = {
              x: fx, y: fy, width: w, height: h, rx: rx, ry: rx,
              fill: fillColor,
              class: 'sk-fill'
            };
            if (cfg.offsetFill) fillAttrs.opacity = cfg.offsetFill.opacity;
            if (cfg.softShadow) fillAttrs.filter = 'url(#sk-soft-shadow)';
            g.appendChild(svgEl('rect', fillAttrs));
          }

          g.appendChild(svgEl('path', {
            d: roughRectPath(x, y, w, h, rx, rand, cfg.roughness),
            stroke: strokeColor,
            'stroke-width': h < 22 ? Math.min(1.5, cfg.strokeW) : cfg.strokeW,
            class: 'sk-stroke sk-outline'
          }));
          if (cfg.doublePass && h >= 22) {
            g.appendChild(svgEl('path', {
              d: roughRectPath(x, y, w, h, rx, rand, cfg.roughness * 1.25),
              stroke: strokeColor,
              'stroke-width': (cfg.strokeW * 0.48).toFixed(2),
              opacity: '0.48',
              class: 'sk-stroke'
            }));
          }

          shapeRect.classList.add('sk-hide');
          shapeRect.parentNode.insertBefore(g, shapeRect.nextSibling);
        });

        // 4. Edges — rewrite eligible <path> geometry in-place so focus/reach/route/lens,
        //    Share Cards, change-review styles, and WebM motion signals stay 100% native.
        Array.prototype.forEach.call(svg.querySelectorAll('path'), function (edge, idx) {
          if (edge.closest('[data-sketch-art]') || edge.hasAttribute('data-ambient-flow-overlay')) return;
          if (edge.classList.contains('phase-rule') || edge.classList.contains('c-lane-rule')) return;
          if (edge.getAttribute('stroke-width') === '0.8' && edge.getAttribute('stroke-dasharray') === '3,7') return;
          var isEdge = edge.classList.contains('a-default') || edge.classList.contains('a-emphasis') ||
            edge.classList.contains('a-security') || edge.classList.contains('a-dashed') ||
            edge.classList.contains('tree-edge');
          if (!isEdge) return;
          if (!edge.hasAttribute('data-edge-from') && !edge.closest('[data-edge-from]') && !edge.classList.contains('tree-edge')) return;

          edge.classList.add('sk-edge');
          var isChangeEdge = edge.hasAttribute('data-change') || Boolean(edge.closest('[data-change]'));
          // Scale authored stroke-width proportionally so thinner/thicker links retain
          // their relative hierarchy instead of flattening to one fixed width.
          var origSw = edge.getAttribute('stroke-width');
          if (origSw && !isChangeEdge && !edge.hasAttribute('data-emphasis')) {
            var swNum = parseFloat(origSw);
            if (Number.isFinite(swNum) && swNum > 0) {
              edge.setAttribute('data-sk-orig-sw', origSw);
              edge.setAttribute('stroke-width', (swNum * (cfg.edgeW / 1.4)).toFixed(2));
            }
          }
          // Shared class-hierarchy buses reverse their path and use marker-start;
          // explicit straight routes must preserve their single direct segment.
          // A connector departure port dot is the only marker-start that keeps
          // the hand-drawn pass.
          var startMarker = edge.getAttribute('marker-start');
          if ((startMarker && !/#edge-port-/.test(startMarker)) || edge.getAttribute('data-composition-route') === 'straight') return;
          var pts = extractPathPoints(edge);
          if (!pts) return;

          var rawD = edge.getAttribute('d') || '';
          var rand = createRng(hashStr(preset + ':edge:' + idx + ':' + (edge.getAttribute('data-edge-id') || '')));
          var d1 = organicPolyline(pts, cfg.cornerRadius, rand, cfg.edgeRoughness);
          if (!d1) return;

          edge.setAttribute('data-sk-orig-d', rawD);
          edge.setAttribute('d', d1);

          var computedDash = typeof getComputedStyle === 'function' ? getComputedStyle(edge).strokeDasharray : 'none';
          var isDashedEdge = Boolean(edge.getAttribute('stroke-dasharray')) ||
            (computedDash && computedDash !== 'none') ||
            edge.classList.contains('cl-dashed') ||
            edge.classList.contains('a-security') || edge.classList.contains('a-dashed');
          // A direct line-style override wins over the original semantic
          // class, including on a detached, theme-locked export clone.
          if (edge.style.strokeDasharray) isDashedEdge = edge.style.strokeDasharray !== 'none';
          var isTreeBranch = edge.classList.contains('tree-edge') || edge.hasAttribute('data-tree-ancestors');
          if (cfg.edgeDoublePass && !isChangeEdge && !isDashedEdge && !isTreeBranch) {
            var suffix = edge.classList.contains('a-emphasis') ? 'emphasis' : 'default';
            var d2 = organicPolyline(pts, cfg.cornerRadius, rand, cfg.edgeRoughness * 1.32);
            if (d2) {
              var pass2 = svgEl('path', {
                d: d2,
                'stroke-width': (cfg.edgeW * 0.45).toFixed(2),
                opacity: '0.4',
                class: 'sk-stroke sk-edge-' + suffix,
                'data-sketch-art': '1',
                'data-sketch-edge-pass': '1',
                'pointer-events': 'none'
              });
              edge.parentNode.insertBefore(pass2, edge.nextSibling);
            }
          }
        });

        var edgeRedraw = Object.create(null);
        Array.prototype.forEach.call(svg.querySelectorAll('path[data-edge-key]'), function (edge) {
          var key = edge.getAttribute('data-edge-key');
          if (!key) return;
          if (!edgeRedraw[key]) edgeRedraw[key] = { total: 0, redrawn: 0 };
          edgeRedraw[key].total += 1;
          if (edge.hasAttribute('data-sk-orig-d')) edgeRedraw[key].redrawn += 1;
        });

        // Connector junction dots mark where a branch leaves its shared stem.
        // Re-seat a dot only when every member route was actually hand-drawn;
        // otherwise it marks geometry the sketch pass intentionally kept.
        Array.prototype.forEach.call(svg.querySelectorAll('circle[data-junction-vertex]'), function (dot) {
          var junctionKeys = (dot.getAttribute('data-junction-keys') || '').split(' ').filter(Boolean);
          var knownMembers = junctionKeys.length > 0;
          var memberCount = 0;
          var redrawnCount = 0;
          junctionKeys.forEach(function (key) {
            var state = edgeRedraw[key];
            if (!state || !state.total) {
              knownMembers = false;
              return;
            }
            memberCount += state.total;
            redrawnCount += state.redrawn;
          });
          if (knownMembers && redrawnCount !== memberCount) return;
          var vertex = (dot.getAttribute('data-junction-vertex') || '').split(' ').map(Number);
          var back = (dot.getAttribute('data-junction-back') || '').split(' ').map(Number);
          var limit = Number(dot.getAttribute('data-junction-limit'));
          if (vertex.length !== 2 || back.length !== 2 || !vertex.concat(back).every(Number.isFinite) || !Number.isFinite(limit)) return;
          var r = Math.min(cfg.cornerRadius, limit * 0.42);
          dot.setAttribute('data-sk-orig-cx', dot.getAttribute('cx'));
          dot.setAttribute('data-sk-orig-cy', dot.getAttribute('cy'));
          dot.setAttribute('cx', (vertex[0] - back[0] * r).toFixed(2));
          dot.setAttribute('cy', (vertex[1] - back[1] * r).toFixed(2));
        });

        // Hand-drawn type runs wider than the renderer's measured label, so
        // widen each connector pill to keep its outline clear of the text.
        fitSketchPills(svg);
        if (document.fonts && document.fonts.status !== 'loaded') {
          var rendered = preset + ':' + activeTheme;
          document.fonts.ready.then(function () {
            if (svg.getAttribute('data-sketch-rendered') === rendered) fitSketchPills(svg);
          }).catch(function () {});
        }

        // A hard card shadow would cover the departure dot, so move the dot
        // outward along the departure by the shadow offset.
        if (cfg.hardShadow) {
          Array.prototype.forEach.call(svg.querySelectorAll('marker[data-connector-port]'), function (marker) {
            var refX = Number(marker.getAttribute('refX'));
            if (!Number.isFinite(refX)) return;
            marker.setAttribute('data-sk-orig-refx', marker.getAttribute('refX'));
            marker.setAttribute('refX', String(refX - Math.max(cfg.hardShadow.dx, cfg.hardShadow.dy)));
          });
        }

        svg.setAttribute('data-sketch-rendered', preset + ':' + activeTheme);
      }

      function sync() {
        var svg = document.querySelector('.diagram-container svg');
        if (!svg) return;
        var preset = document.documentElement.getAttribute('data-preset') || 'classic';
        var theme = document.documentElement.getAttribute('data-theme') || 'dark';
        applyToSvg(svg, preset, theme);
      }

      return { tones: TONES.slice(), isHandDrawn: isHandDrawn, applyToSvg: applyToSvg, teardown: teardown, sync: sync };
    })();
