    /* ============================================================
       Export — Share Card / PNG / JPEG / WebP / SVG / Excalidraw / WebM and clipboard

       Raster exports are always rendered at 4x source resolution for
       maximum sharpness. The trick: we set the serialized SVG's
       `width`/`height` to viewBox * 4 so the browser rasterizes the
       vectors at that resolution natively. drawImage then draws at
       the image's natural size (no upscaling = no blur).

       JPEG/WebP paint the current theme's background explicitly since
       those formats have no alpha channel.
       ============================================================ */
    (function () {
      var RASTER_SCALE = 4;
      var MOTION_DURATION = 6000;
      var MOTION_FPS = 30;
      var SHARE_CARD_WIDTH = 1200;
      var SHARE_CARD_HEIGHT = 630;
      var SHARE_CARD_PADDING = 40;
      var SHARE_CARD_HEADER = 124;

      function exportError(key, values) {
        var error = new Error(viewerText(key, values));
        error.archifyViewerMessage = true;
        return error;
      }

      function exportMessage(error) {
        return error && error.archifyViewerMessage
          ? error.message
          : viewerText('viewer.export.unknown');
      }

      function diagramFilename() {
        // Prefer the authored heading: the document title may carry a
        // locale-specific page decoration ("Diagram", "Diagrama", ...).
        // Without a heading, keep the complete document title; suffix-like
        // words in either source are authored text and are not stripped.
        var heading = document.querySelector('.header h1');
        var title = (heading && heading.textContent || '').trim() ||
          (document.title || '').trim();
        // A mark is kept only while attached to a letter or number base;
        // a detached mark (the variation selector after an emoji, say)
        // would otherwise survive as an invisible filename.
        var name = title.replace(/([\p{L}\p{N}])(\p{M}+)|\p{M}+/gu, '$1$2')
                        .replace(/[^\p{L}\p{M}\p{N}_\-]+/gu, '-')
                        .toLowerCase()
                        .replace(/^-+|-+$/g, '');
        return name || 'diagram';
      }

      function currentBg() {
        return getComputedStyle(document.body).backgroundColor || '#ffffff';
      }

/* ARCHIFY:EXPORT_CLEANUP */

      /**
       * Serialize the main SVG into a standalone document.
       *
       * Two modes:
       * - Default (opts.autoTheme=false) — locks the serialized SVG to the
       *   viewer's current theme. Used by the raster pipeline
       *   (PNG/JPEG/WebP/clipboard) because canvas rasterization needs
       *   deterministic colors; a raster cannot react to
       *   prefers-color-scheme after encoding.
       * - theme=auto — emits BOTH dark and light variable sets plus a
       *   `@media (prefers-color-scheme)` rule so the resulting SVG
       *   self-themes when embedded in GitHub READMEs or other hosts that
       *   expose a color scheme. Used for the default "Download SVG".
       * - theme=light|dark — locks the standalone SVG to the requested
       *   theme, independently of its source Viewer and host OS themes.
       */
      function applyRouteSnapshot(clone, snapshot) {
        if (!snapshot || !Array.isArray(snapshot.nodeIds) || !Array.isArray(snapshot.edges) ||
            snapshot.nodeIds.length < 2 || snapshot.edges.length !== snapshot.nodeIds.length - 1 ||
            snapshot.hops !== snapshot.edges.length ||
            !snapshot.source || !snapshot.target ||
            snapshot.source.id !== snapshot.nodeIds[0] ||
            snapshot.target.id !== snapshot.nodeIds[snapshot.nodeIds.length - 1]) return false;

        clone.removeAttribute('data-animation');
        Array.prototype.forEach.call(clone.querySelectorAll('[data-animate]'), function (element) {
          element.removeAttribute('data-animate');
          element.style.removeProperty('--step');
        });

        var cloneNodes = Array.prototype.slice.call(clone.querySelectorAll('[data-node-id]'));
        var cloneEdges = Array.prototype.slice.call(clone.querySelectorAll('[data-edge-key]'));
        var nodeIds = Object.create(null);
        var edgeKeys = Object.create(null);
        var nodeMatches = [];
        var edgeMatches = [];

        for (var nodeIndex = 0; nodeIndex < snapshot.nodeIds.length; nodeIndex++) {
          var nodeId = snapshot.nodeIds[nodeIndex];
          if (typeof nodeId !== 'string' || !nodeId || nodeIds[nodeId]) return false;
          var matchedNodes = cloneNodes.filter(function (candidate) {
            return candidate.getAttribute('data-node-id') === nodeId;
          });
          if (matchedNodes.length !== 1) return false;
          nodeIds[nodeId] = true;
          nodeMatches.push(matchedNodes);
        }

        for (var edgeIndex = 0; edgeIndex < snapshot.edges.length; edgeIndex++) {
          var edge = snapshot.edges[edgeIndex];
          var fromId = snapshot.nodeIds[edgeIndex];
          var toId = snapshot.nodeIds[edgeIndex + 1];
          if (!edge || typeof edge.key !== 'string' || !edge.key || edgeKeys[edge.key] ||
              edge.from !== fromId || edge.to !== toId) return false;
          var matchedEdges = cloneEdges.filter(function (candidate) {
            return candidate.getAttribute('data-edge-key') === edge.key;
          });
          var drawableMatches = matchedEdges.filter(hasDrawableGeometry);
          if (!matchedEdges.length || drawableMatches.length !== 1 || !matchedEdges.every(function (candidate) {
            return candidate.getAttribute('data-edge-from') === edge.from &&
              candidate.getAttribute('data-edge-to') === edge.to &&
              (candidate.getAttribute('data-edge-id') || '') === (edge.id || '');
          })) return false;
          edgeKeys[edge.key] = true;
          edgeMatches.push(matchedEdges);
        }

        clone.setAttribute('data-share-route', '');
        nodeMatches.forEach(function (matches, step) {
          matches.forEach(function (element) {
            element.setAttribute('data-share-route-match', '');
            element.setAttribute('data-share-route-step', String(step));
            if (step === 0) element.setAttribute('data-share-route-start', '');
            else if (step === snapshot.nodeIds.length - 1) element.setAttribute('data-share-route-end', '');
            else element.setAttribute('data-share-route-middle', '');
          });
        });
        edgeMatches.forEach(function (matches, step) {
          matches.forEach(function (element) {
            element.setAttribute('data-share-route-match', '');
            element.setAttribute('data-share-route-step', String(step));
          });
        });

        return clone.hasAttribute('data-share-route') &&
          !clone.hasAttribute('data-animation') &&
          !clone.hasAttribute('data-route-active') &&
          !clone.hasAttribute('data-route-journey') &&
          clone.querySelectorAll('[data-animate], [data-route-match], [data-route-step], [data-route-start], [data-route-end], [data-route-journey-state], [data-route-journey-current], [data-route-journey-overlay]').length === 0 &&
          clone.querySelectorAll('[data-share-route-match]').length ===
            nodeMatches.reduce(function (count, matches) { return count + matches.length; }, 0) +
            edgeMatches.reduce(function (count, matches) { return count + matches.length; }, 0);
      }

      function applyReachSnapshot(clone, snapshot) {
        if (!snapshot || (snapshot.direction !== 'upstream' && snapshot.direction !== 'downstream') ||
            !snapshot.origin || typeof snapshot.origin.id !== 'string' || !snapshot.origin.id ||
            typeof snapshot.origin.label !== 'string' || !snapshot.origin.label.trim() ||
            !Array.isArray(snapshot.nodeIds) || snapshot.nodeIds.length < 2 ||
            !Array.isArray(snapshot.edges) || !snapshot.edges.length ||
            !snapshot.depths || typeof snapshot.depths !== 'object' ||
            !Number.isInteger(snapshot.maxDepth) || snapshot.maxDepth < 1 ||
            snapshot.nodeIds[0] !== snapshot.origin.id) return false;

        clone.removeAttribute('data-animation');
        Array.prototype.forEach.call(clone.querySelectorAll('[data-animate]'), function (element) {
          element.removeAttribute('data-animate');
          element.style.removeProperty('--step');
        });

        var cloneNodes = Array.prototype.slice.call(clone.querySelectorAll('[data-node-id]'));
        var cloneEdges = Array.prototype.slice.call(clone.querySelectorAll('[data-edge-key]'));
        var nodeIds = Object.create(null);
        var edgeKeys = Object.create(null);
        var nodeMatches = [];
        var edgeMatches = [];
        var measuredMaxDepth = 0;

        for (var nodeIndex = 0; nodeIndex < snapshot.nodeIds.length; nodeIndex++) {
          var nodeId = snapshot.nodeIds[nodeIndex];
          var depth = snapshot.depths[nodeId];
          if (typeof nodeId !== 'string' || !nodeId || nodeIds[nodeId] ||
              !Number.isInteger(depth) || depth < 0 || depth > snapshot.maxDepth ||
              (nodeId === snapshot.origin.id ? depth !== 0 : depth < 1)) return false;
          var matchedNodes = cloneNodes.filter(function (candidate) {
            return candidate.getAttribute('data-node-id') === nodeId;
          });
          if (matchedNodes.length !== 1) return false;
          nodeIds[nodeId] = true;
          measuredMaxDepth = Math.max(measuredMaxDepth, depth);
          nodeMatches.push({ elements: matchedNodes, id: nodeId, depth: depth });
        }
        if (measuredMaxDepth !== snapshot.maxDepth) return false;

        for (var edgeIndex = 0; edgeIndex < snapshot.edges.length; edgeIndex++) {
          var edge = snapshot.edges[edgeIndex];
          if (!edge || typeof edge.key !== 'string' || !edge.key || edgeKeys[edge.key] ||
              !nodeIds[edge.from] || !nodeIds[edge.to] ||
              !Number.isInteger(edge.depth) || edge.depth < 1 || edge.depth > snapshot.maxDepth ||
              edge.depth !== Math.max(snapshot.depths[edge.from], snapshot.depths[edge.to])) return false;
          var matchedEdges = cloneEdges.filter(function (candidate) {
            return candidate.getAttribute('data-edge-key') === edge.key;
          });
          var drawableMatches = matchedEdges.filter(hasDrawableGeometry);
          if (!matchedEdges.length || drawableMatches.length !== 1 || !matchedEdges.every(function (candidate) {
            return candidate.getAttribute('data-edge-from') === edge.from &&
              candidate.getAttribute('data-edge-to') === edge.to &&
              (candidate.getAttribute('data-edge-id') || '') === (edge.id || '');
          })) return false;
          edgeKeys[edge.key] = true;
          edgeMatches.push({ elements: matchedEdges, depth: edge.depth });
        }

        clone.setAttribute('data-share-reach', snapshot.direction);
        nodeMatches.forEach(function (match) {
          match.elements.forEach(function (element) {
            element.setAttribute('data-share-reach-match', '');
            element.setAttribute('data-share-reach-depth', String(match.depth));
            if (match.id === snapshot.origin.id) element.setAttribute('data-share-reach-origin', '');
          });
        });
        edgeMatches.forEach(function (match) {
          match.elements.forEach(function (element) {
            element.setAttribute('data-share-reach-match', '');
            element.setAttribute('data-share-reach-depth', String(match.depth));
          });
        });

        return clone.getAttribute('data-share-reach') === snapshot.direction &&
          !clone.hasAttribute('data-animation') &&
          !clone.hasAttribute('data-reach-active') &&
          clone.querySelectorAll('[data-animate], [data-reach-match], [data-reach-origin], [data-reach-depth]').length === 0 &&
          clone.querySelectorAll('[data-share-reach-origin]').length === 1 &&
          clone.querySelectorAll('[data-share-reach-match]').length ===
            nodeMatches.reduce(function (count, match) { return count + match.elements.length; }, 0) +
            edgeMatches.reduce(function (count, match) { return count + match.elements.length; }, 0);
      }

      // Only the export grows. Keep the reader's viewBox and all diagram
      // coordinates intact, including the origin of auto-cropped diagrams.
      function exportBounds(svg, clone) {
        var vb = svg.viewBox.baseVal;
        var seen = new Set();
        var y = vb.y + vb.height;
        var width = Math.max(vb.width, 320);
        var measure;
        svg.querySelectorAll('[data-node-id][data-node-detail],[data-edge-key][data-edge-detail]').forEach(function (item) {
          var node = item.hasAttribute('data-node-id');
          var prefix = node ? 'data-node-' : 'data-edge-';
          var key = item.getAttribute(prefix + (node ? 'id' : 'key'));
          if (seen.has(prefix + key)) return;
          seen.add(prefix + key);
          if (!measure) {
            measure = document.createElement('canvas').getContext('2d');
            measure.font = '13px ' + getComputedStyle(svg).fontFamily;
          }
          var identity = node ? key : (item.getAttribute('data-edge-id') || '#' + (Number(key) + 1)) +
            ' · ' + item.getAttribute('data-edge-from') + ' → ' + item.getAttribute('data-edge-to');
          var claim = [identity, item.getAttribute(prefix + 'label'), item.getAttribute(prefix + 'detail')].filter(Boolean).join(' — ');
          y += 8;
          function addLine(line) {
            y += 19;
            if (!clone) return;
            var text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.setAttribute('x', vb.x + 16);
            text.setAttribute('y', y);
            text.style.cssText = 'white-space:pre;font-size:13px;fill:var(--text)';
            text.textContent = line;
            clone.appendChild(text);
          }
          (seen.size + '. ' + claim).split(/\r?\n/).forEach(function (paragraph) {
            var line = '';
            Array.from(paragraph).forEach(function (glyph) {
              if (line && measure.measureText(line + glyph).width > width - 40) {
                addLine(line);
                line = '';
              }
              line += glyph;
            });
            addLine(line);
          });
        });
        if (!seen.size) return vb;
        var height = y + 16 - vb.y;
        if (clone) clone.setAttribute('viewBox', [vb.x, vb.y, width, height].join(' '));
        return { x: vb.x, y: vb.y, width: width, height: height };
      }

      function serializeSvg(scale, opts) {
        // scale: multiplier (integer unless the figure is oversized) for intrinsic SVG pixel dimensions used by
        // the raster path. Defaults to 1 (natural size) for SVG download.
        scale = scale || 1;
        opts = opts || {};
        var requestedTheme = opts.theme || (opts.autoTheme === true ? 'auto' : null);
        if (requestedTheme && requestedTheme !== 'auto' && requestedTheme !== 'light' && requestedTheme !== 'dark') {
          throw new Error('Unsupported SVG theme: ' + requestedTheme);
        }
        var autoTheme = requestedTheme === 'auto';
        var svg = document.querySelector('.diagram-container svg');
        var clone = svg.cloneNode(true);
        var softwareNotices = document.getElementById('archify-software-notices');
        if (softwareNotices) {
          var softwareMetadata = document.createElementNS('http://www.w3.org/2000/svg', 'metadata');
          softwareMetadata.setAttribute('id', 'archify-software-notices');
          softwareMetadata.textContent = JSON.parse(softwareNotices.textContent);
          clone.insertBefore(softwareMetadata, clone.firstChild);
        }

        var canonicalStateClean = cleanExportClone(clone);

        var vb = exportBounds(svg, clone);
        var finiteSvgDimensions = Number.isFinite(vb.x) && Number.isFinite(vb.y) &&
          Number.isFinite(vb.width) && Number.isFinite(vb.height) && vb.width > 0 && vb.height > 0;
        var routeStateClean = opts.routeSnapshot
          ? canonicalStateClean && finiteSvgDimensions && applyRouteSnapshot(clone, opts.routeSnapshot)
          : null;
        var reachStateClean = opts.reachSnapshot
          ? canonicalStateClean && finiteSvgDimensions && !opts.routeSnapshot && applyReachSnapshot(clone, opts.reachSnapshot)
          : null;
        // Scale width/height so the browser rasterizes the vectors at target
        // resolution directly. viewBox stays unchanged so coordinates don't
        // shift. This is the key to sharp rasters — do NOT scale later via
        // canvas upscaling.
        clone.setAttribute('width', vb.width * scale);
        clone.setAttribute('height', vb.height * scale);
        // Keep copied Viewer layout rules from overriding the export's size.
        clone.style.width = vb.width * scale + 'px';
        clone.style.height = vb.height * scale + 'px';
        clone.style.minWidth = '0';
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

        // Only the SVG-relevant rules: semantic classes, markers, and the
        // theme variable blocks. Toolbar/cards/print CSS can never apply
        // inside a standalone SVG and would only bloat the export.
        var hostStyle = (function () {
          var out = [];
          Array.prototype.forEach.call(document.styleSheets, function (sheet) {
            var rules;
            try { rules = sheet.cssRules; } catch (_) { return; } // cross-origin
            if (!rules) return;
            Array.prototype.forEach.call(rules, function (rule) {
              if (rule.type === 7 && /^archify-/.test(rule.name || '')) {
                out.push(rule.cssText);
                return;
              }
              if (rule.type !== 1) return; // plain style rules only
              var sel = rule.selectorText || '';
              if (/(^|,)\s*(svg|:root|\[data-theme|\[data-preset|\.c-|\.t-|\.a-|\.m-|\.sk-)/.test(sel)) {
                out.push(rule.cssText);
              } else if (opts.figure && /\.diagram-container\s*>\s*svg/.test(sel)) {
                // Figures look like the Viewer canvas: keep its preset/theme paint
                // (quiet grid, lifted nodes) by rescoping matching rules to svg.
                var scoped = sel.split(',').map(function (part) {
                  var match = /\.diagram-container\s*>\s*svg/.exec(part);
                  if (!match) return null;
                  var prefix = part.slice(0, match.index).trim();
                  try { if (prefix && !document.documentElement.matches(prefix)) return null; } catch (_) { return null; }
                  return 'svg' + part.slice(match.index + match[0].length);
                }).filter(Boolean);
                if (scoped.length) out.push(scoped.join(', ') + ' { ' + rule.style.cssText + ' }');
              }
            });
          });
          return out.join('\n');
        })();

        // Derive the variable list from the stylesheet so newly added theme
        // variables can never be missed by the export pipeline again
        // (--lane-fill/--lane-stroke once were).
        var varNames = (function () {
          var seen = {};
          var names = [];
          (hostStyle.match(/--[a-zA-Z0-9-]+(?=\s*:)/g) || []).forEach(function (n) {
            if (!seen[n]) { seen[n] = true; names.push(n); }
          });
          return names;
        })();

        // Resolve the full variable set for a given data-theme via an
        // off-DOM probe, independent of what the viewer is currently set to.
        function resolveVars(themeAttr) {
          var probe = document.createElement('div');
          probe.setAttribute('data-theme', themeAttr);
          probe.setAttribute('data-preset', document.documentElement.getAttribute('data-preset') || 'classic');
          probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;';
          document.body.appendChild(probe);
          try {
            var c = getComputedStyle(probe);
            return {
              background: c.getPropertyValue('--bg').trim(),
              vars: varNames.map(function (n) {
                return n + ': ' + c.getPropertyValue(n).trim() + ';';
              }).join(' ')
            };
          } finally {
            document.body.removeChild(probe);
          }
        }

        // Keep the same font bytes, character coverage, and attribution in
        // standalone SVGs and the SVG images used by every raster export.
        var fontCss = document.getElementById('archify-fonts').textContent;

        var style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        var bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        // Cover the real viewBox: auto-cropped canvases start below y=0, and a
        // 100% rect anchored at the origin left an unpainted band at the bottom.
        bgRect.setAttribute('x', vb.x);
        bgRect.setAttribute('y', vb.y);
        bgRect.setAttribute('width', vb.width);
        bgRect.setAttribute('height', vb.height);

        if (autoTheme) {
          // Dual-theme SVG. Dark is the default (so hosts without
          // prefers-color-scheme still render), light swaps in via media
          // query, and svg[data-theme="..."] still lets downstream
          // consumers force a specific theme.
          var darkTheme = resolveVars('dark');
          var lightTheme = resolveVars('light');

          style.textContent =
            fontCss + "\n" +
            "svg { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono CJK SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace; }\n" +
            hostStyle + "\n" +
            ":root, svg { " + darkTheme.vars + " }\n" +
            "@media (prefers-color-scheme: light) { :root, svg { " + lightTheme.vars + " } }\n" +
            "svg[data-theme=\"light\"] { " + lightTheme.vars + " }\n" +
            "svg[data-theme=\"dark\"] { " + darkTheme.vars + " }\n" +
            "rect.c-bg-rect { fill: var(--bg); }\n";

          // Don't lock the serialized SVG to the viewer's current theme.
          clone.removeAttribute('data-theme');
          // Background follows the CSS variable, not a fixed color, so it
          // swaps with the media query.
          bgRect.setAttribute('class', 'c-bg-rect');
        } else {
          // Raster exports keep the viewer's current theme. Explicit SVG
          // exports instead select their own stable light/dark source.
          var lockedTheme = requestedTheme || document.documentElement.getAttribute('data-theme') || 'dark';
          var resolvedTheme = requestedTheme && resolveVars(lockedTheme);
          var computed = getComputedStyle(document.documentElement);
          var vars = resolvedTheme ? resolvedTheme.vars : varNames.map(function (n) {
            return n + ': ' + computed.getPropertyValue(n).trim() + ';';
          }).join(' ');

          // IMPORTANT: inject the resolved variables AFTER hostStyle,
          // otherwise hostStyle's ":root, [data-theme=\"dark\"] { ... }" rule
          // overrides our chosen theme via later-in-cascade equal-specificity.
          // Keep this order.
          style.textContent =
            fontCss + "\n" +
            "svg { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono CJK SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace; }\n" +
            hostStyle + "\n" +
            ":root, svg { " + vars + " }\n";

          if (requestedTheme) {
            clone.setAttribute('data-theme', lockedTheme);
            var activePreset = document.documentElement.getAttribute('data-preset') || 'classic';
            if (Archify.sketchSurface && Archify.sketchSurface.isHandDrawn(activePreset)) {
              Archify.sketchSurface.applyToSvg(clone, activePreset, lockedTheme);
            }
          }
          bgRect.setAttribute('fill', (resolvedTheme ? resolvedTheme.background : computed.getPropertyValue('--bg').trim()) || '#ffffff');
        }

        if (opts.routeSnapshot) {
          style.textContent += "\nsvg[data-share-route] [data-node-id], svg[data-share-route] [data-edge-from], svg[data-share-route] [data-graph-role=\"automatic-crossover-underlay\"] { opacity: 0.18; }\n" +
            "svg[data-share-route] [data-share-route-match], svg[data-share-route] [data-graph-role=\"automatic-crossover\"]:has(> [data-share-route-match]) > [data-graph-role=\"automatic-crossover-underlay\"] { opacity: 1; }\n" +
            "svg[data-share-route] [data-share-route-start] > :is(rect, circle, polygon):not(.c-mask), svg[data-share-route] [data-share-route-start] > [data-sketch-art] > path.sk-outline { stroke-width: 3; stroke-dasharray: 5 3; }\n" +
            "svg[data-share-route] [data-share-route-middle] > :is(rect, circle, polygon):not(.c-mask), svg[data-share-route] [data-share-route-middle] > [data-sketch-art] > path.sk-outline { stroke-width: 2.2; }\n" +
            "svg[data-share-route] [data-share-route-end] > :is(rect, circle, polygon):not(.c-mask), svg[data-share-route] [data-share-route-end] > [data-sketch-art] > path.sk-outline { stroke-width: 3.4; stroke-dasharray: 1 0; }\n";
        }
        if (opts.reachSnapshot) {
          style.textContent += "\nsvg[data-share-reach] [data-node-id], svg[data-share-reach] [data-edge-from], svg[data-share-reach] [data-graph-role=\"automatic-crossover-underlay\"] { opacity: 0.14; }\n" +
            "svg[data-share-reach] [data-share-reach-match], svg[data-share-reach] [data-graph-role=\"automatic-crossover\"]:has(> [data-share-reach-match]) > [data-graph-role=\"automatic-crossover-underlay\"] { opacity: 1; }\n" +
            "svg[data-share-reach] [data-edge-from][data-share-reach-match] { stroke-width: 1.55; }\n" +
            "svg[data-share-reach=\"upstream\"] [data-share-reach-origin] > :is(rect, circle, polygon):not(.c-mask), svg[data-share-reach=\"upstream\"] [data-share-reach-origin] > [data-sketch-art] > path.sk-outline { stroke: var(--database-stroke); stroke-width: 3.4; stroke-dasharray: 5 3; }\n" +
            "svg[data-share-reach=\"downstream\"] [data-share-reach-origin] > :is(rect, circle, polygon):not(.c-mask), svg[data-share-reach=\"downstream\"] [data-share-reach-origin] > [data-sketch-art] > path.sk-outline { stroke: var(--backend-stroke); stroke-width: 3.4; stroke-dasharray: 1 0; }\n" +
            "svg[data-preset=\"blueprint\"][data-share-reach] [data-share-reach-origin], svg[data-preset=\"blueprint\"][data-share-reach] [data-edge-from][data-share-reach-match] { filter: none; }\n";
        }

        // Figures draw the diagram on a painted canvas card, like the Viewer.
        if (opts.figure) bgRect.setAttribute('fill', 'none');

        clone.insertBefore(style, clone.firstChild);
        clone.insertBefore(bgRect, style.nextSibling);

        // The XML declaration pins UTF-8: without it, consumers that guess an
        // encoding instead of defaulting to UTF-8 mangle non-ASCII text.
        return {
          svgString: '<?xml version="1.0" encoding="UTF-8"?>\n' +
            new XMLSerializer().serializeToString(clone),
          width: vb.width * scale,
          height: vb.height * scale,
          canonicalStateClean: canonicalStateClean,
          routeStateClean: routeStateClean,
          reachStateClean: reachStateClean
        };
      }

      function download(blob, filename) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        // Keep the export-owned activation inside its existing control boundary.
        // The synthetic download click must not dismiss the reader selection.
        menu.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }

      // BEGIN bundled excalidrawScene from archify/renderers/shared/excalidraw-export.mjs
/* ARCHIFY:EXCALIDRAW_SCENE */
      // END bundled excalidrawScene

      // The shared converter consumes absolute SVG geometry and semantic
      // labels. Flatten session edits only on its detached input.
      function prepareEditedScene(clone, edits) {
        if (Object.keys(edits.nodes).length) clone.querySelectorAll('g[data-node-id]').forEach(function (node) {
          var offset = edits.nodes[node.dataset.nodeId];
          if (!offset || (!offset.dx && !offset.dy)) return;
          node.querySelectorAll(':scope > rect, :scope > text').forEach(function (part) {
            if (part.hasAttribute('x')) part.setAttribute('x', Number(part.getAttribute('x')) + offset.dx);
            if (part.hasAttribute('y')) part.setAttribute('y', Number(part.getAttribute('y')) + offset.dy);
          });
        });
        if (Object.keys(edits.nodes).length || Object.keys(edits.edges).length) clone.querySelectorAll('[data-edge-from]').forEach(function (part) {
          // Plates are translated as a unit, including wrapped text runs.
          // The converter reads absolute label anchors, ignoring transforms.
          if (part.matches('g[transform]') && !part.querySelector('path')) {
            var shift = part.transform?.baseVal?.consolidate()?.matrix;
            if (shift) part.querySelectorAll('text, tspan').forEach(function (el) {
              if (el.hasAttribute('x')) el.setAttribute('x', Number(el.getAttribute('x')) + shift.e);
              if (el.hasAttribute('y')) el.setAttribute('y', Number(el.getAttribute('y')) + shift.f);
            });
          }
          var edit = edits.edges[part.dataset.edgeId || part.dataset.edgeKey];
          if (!edit || (!edit.hidden && edit.label !== '')) return;
          part.removeAttribute('data-edge-label');
          part.removeAttribute('data-change');
          // Keep the empty first label slot so a sequence note stays a caption.
          part.querySelectorAll('text').forEach(function (text) {
            if (text.style.opacity === '0') text.textContent = '';
          });
        });
      }

      function downloadExcalidraw(base) {
        var clone = document.querySelector('.diagram-container svg').cloneNode(true);
        var canonical = cleanExportClone(clone);
        var edits = Archify.directEdit && Archify.directEdit.patch();
        if (edits) prepareEditedScene(clone, edits);
        var root = document.documentElement;
        var colors = getComputedStyle(root);
        var scene = excalidrawScene(clone, {
          preset: root.getAttribute('data-preset') || 'classic',
          variable: function (name) { return colors.getPropertyValue(name); }
        });
        // An explicit solid override must also win over semantic defaults
        // (e.g. security links and returns) without changing their color.
        if (edits && Object.keys(edits.edges).length) scene.elements.forEach(function (element) {
          if (element.type !== 'arrow') return;
          var edit = edits.edges[element.id.replace(/^(edge|route)-/, '')];
          if (edit && typeof edit.dashed === 'boolean') element.strokeStyle = edit.dashed ? 'dashed' : 'solid';
        });
        var blob = new Blob([JSON.stringify(scene, null, 2) + '\n'], { type: 'application/vnd.excalidraw+json' });
        recordExportReceipt('excalidraw', blob, canonical);
        download(blob, base + '.excalidraw');
      }

      // Conservative upper bound on total canvas pixels. Older Safari on iOS
      // silently produces a blank canvas above ~16 Mpx; Chrome / Firefox /
      // desktop Safari are far higher but start failing on memory-constrained
      // devices. We pick the largest integer scale in {4,3,2,1} whose target
      // pixel count fits under this cap; a figure too large even at 1x is
      // downscaled to fit rather than allocating an oversized canvas.
      var MAX_CANVAS_PIXELS = 16 * 1024 * 1024;

      function pickSafeScale(vbW, vbH) {
        for (var s = RASTER_SCALE; s >= 1; s--) {
          if (vbW * s * vbH * s <= MAX_CANVAS_PIXELS) return s;
        }
        return Math.sqrt(MAX_CANVAS_PIXELS / (vbW * vbH)) * 0.999;
      }

      // Raster exports reproduce the Viewer page without its controls: the
      // title row with its accent dot, then the diagram on the same rounded
      // canvas card (fill, hairline, shadow, dot field). CSS pixels.
      var FIGURE_MARGIN = 28;
      var FIGURE_CARD_PADDING = 24;
      var FIGURE_TITLE_SIZE = 24;
      var FIGURE_SUBTITLE_SIZE = 14;

      function figureLayout(vb) {
        var titleNode = document.querySelector('.header h1');
        var subtitleNode = document.querySelector('.header .subtitle');
        var container = document.querySelector('.diagram-container');
        var root = getComputedStyle(document.documentElement);
        var card = container ? getComputedStyle(container) : null;
        var title = titleNode ? titleNode.textContent.trim() : '';
        var subtitle = subtitleNode ? subtitleNode.textContent.trim() : '';
        var header = title ? 32 + (subtitle ? 24 : 0) + 18 : 0;
        var cardWidth = vb.width + FIGURE_CARD_PADDING * 2;
        var cardHeight = vb.height + FIGURE_CARD_PADDING * 2;
        var cardFill = card && card.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(card.backgroundColor)
          ? card.backgroundColor : (root.getPropertyValue('--panel').trim() || 'transparent');
        return {
          title: title,
          subtitle: subtitle,
          family: titleNode ? getComputedStyle(titleNode).fontFamily : 'sans-serif',
          text: root.getPropertyValue('--text').trim() || '#111827',
          muted: root.getPropertyValue('--text-muted').trim() || '#64748b',
          accent: root.getPropertyValue('--frontend-stroke').trim() || '#0891b2',
          bg: root.getPropertyValue('--bg').trim() || currentBg(),
          cardFill: cardFill,
          cardBorder: root.getPropertyValue('--panel-border').trim() || 'transparent',
          dot: card && /radial-gradient/.test(card.backgroundImage) ? (root.getPropertyValue('--canvas-dot').trim() || '') : '',
          light: (document.documentElement.getAttribute('data-theme') || 'dark') === 'light',
          header: header,
          cardWidth: cardWidth,
          cardHeight: cardHeight,
          width: cardWidth + FIGURE_MARGIN * 2,
          height: cardHeight + FIGURE_MARGIN * 2 + header
        };
      }

      function paintFigure(ctx, layout) {
        var m = FIGURE_MARGIN;
        ctx.fillStyle = layout.bg;
        ctx.fillRect(0, 0, layout.width, layout.height);
        if (layout.title) {
          var titleMid = m + 16;
          ctx.fillStyle = layout.accent;
          ctx.globalAlpha = 0.16;
          ctx.beginPath(); ctx.arc(m + 5, titleMid, 9, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(m + 5, titleMid, 5, 0, Math.PI * 2); ctx.fill();
          ctx.textBaseline = 'middle';
          ctx.fillStyle = layout.text;
          ctx.fillText(fitCanvasText(ctx, layout.title, layout.width - m * 2 - 22, FIGURE_TITLE_SIZE, 14, '650', layout.family), m + 22, titleMid + 1);
          if (layout.subtitle) {
            ctx.fillStyle = layout.muted;
            ctx.fillText(fitCanvasText(ctx, layout.subtitle, layout.width - m * 2, FIGURE_SUBTITLE_SIZE, 11, '400', layout.family), m, titleMid + 30);
          }
          ctx.textBaseline = 'alphabetic';
        }
        var x = m, y = m + layout.header, w = layout.cardWidth, h = layout.cardHeight, r = 16;
        function cardPath() {
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
          else ctx.rect(x, y, w, h);
        }
        ctx.save();
        if (layout.light) {
          ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
          ctx.shadowBlur = 28;
          ctx.shadowOffsetY = 10;
        }
        cardPath();
        ctx.fillStyle = layout.bg;
        ctx.fill();
        ctx.restore();
        cardPath();
        ctx.fillStyle = layout.cardFill;
        ctx.fill();
        if (layout.dot) {
          ctx.save();
          cardPath();
          ctx.clip();
          ctx.fillStyle = layout.dot;
          for (var dy = y + 1; dy < y + h; dy += 20) {
            for (var dx = x + 1; dx < x + w; dx += 20) {
              ctx.beginPath(); ctx.arc(dx, dy, 1, 0, Math.PI * 2); ctx.fill();
            }
          }
          ctx.restore();
        }
        cardPath();
        ctx.strokeStyle = layout.cardBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
        return { x: x + FIGURE_CARD_PADDING, y: y + FIGURE_CARD_PADDING };
      }

      function rasterize(format) {
        // Serialize at a safe scale (RASTER_SCALE=4 by default, reduced if the
        // resulting canvas would exceed MAX_CANVAS_PIXELS). The SVG itself is
        // rasterized at target resolution natively; drawImage draws at natural
        // size — no upsampling blur.
        var svg = document.querySelector('.diagram-container svg');
        var vb = exportBounds(svg);
        var layout = figureLayout(vb);
        var scale = pickSafeScale(layout.width, layout.height);
        var data = serializeSvg(scale, { figure: true });
        var svgBlob = new Blob([data.svgString], { type: 'image/svg+xml;charset=utf-8' });
        var svgUrl = URL.createObjectURL(svgBlob);

        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () {
            try {
              var canvas = document.createElement('canvas');
              canvas.width = Math.round(layout.width * scale);
              canvas.height = Math.round(layout.height * scale);
              var ctx = canvas2dOrThrow(canvas, format);
              // Paint in CSS pixels; the SVG image is already rendered at scale,
              // so drawing it at CSS size under this transform stays 1:1.
              ctx.setTransform(scale, 0, 0, scale, 0, 0);
              var origin = paintFigure(ctx, layout);
              ctx.drawImage(img, origin.x, origin.y, vb.width, vb.height);
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              URL.revokeObjectURL(svgUrl);
              var mime = format === 'jpeg' ? 'image/jpeg' :
                         format === 'webp' ? 'image/webp' : 'image/png';
              var quality = format === 'png' ? undefined : 0.95;
              canvas.toBlob(function (blob) {
                if (!blob) reject(exportError('viewer.export.error.toBlobNull', { label: format }));
                else resolve(blob);
              }, mime, quality);
            } catch (error) {
              URL.revokeObjectURL(svgUrl);
              reject(error);
            }
          };
          img.onerror = function (e) {
            URL.revokeObjectURL(svgUrl);
            reject(e);
          };
          img.src = svgUrl;
        });
      }

      function fitCanvasText(ctx, text, maxWidth, startSize, minSize, weight, fontFamily) {
        var value = String(text || '').trim();
        var size = startSize;
        var family = fontFamily || "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
        while (size > minSize) {
          ctx.font = (weight || '600') + ' ' + size + 'px ' + family;
          if (ctx.measureText(value).width <= maxWidth) return value;
          size -= 1;
        }
        ctx.font = (weight || '600') + ' ' + minSize + 'px ' + family;
        if (ctx.measureText(value).width <= maxWidth) return value;
        var suffix = '\u2026';
        while (value.length > 1 && ctx.measureText(value + suffix).width > maxWidth) {
          value = value.slice(0, -1);
        }
        return value + suffix;
      }

      function canvas2dOrThrow(canvas, label) {
        if (!canvas || typeof canvas.getContext !== 'function') {
          throw exportError('viewer.export.error.canvasUnavailable', { label: label });
        }
        var ctx = canvas.getContext('2d');
        if (!ctx) throw exportError('viewer.export.error.contextUnavailable', { label: label });
        if (typeof canvas.toBlob !== 'function') throw exportError('viewer.export.error.toBlobUnavailable', { label: label });
        return ctx;
      }

      function renderShareCard(options) {
        var routeSnapshot = options.routeSnapshot || null;
        var reachSnapshot = options.reachSnapshot || null;
        if (routeSnapshot && reachSnapshot) return Promise.reject(exportError('viewer.export.error.variantsCombined'));
        var svg = document.querySelector('.diagram-container svg');
        var vb = exportBounds(svg);
        var sourceScale = Math.min(2, pickSafeScale(vb.width, vb.height));
        var data = serializeSvg(sourceScale, { routeSnapshot: routeSnapshot, reachSnapshot: reachSnapshot, figure: true });
        if (!data.canonicalStateClean) return Promise.reject(exportError('viewer.export.error.viewerState'));
        if (routeSnapshot && !data.routeStateClean) return Promise.reject(exportError('viewer.export.error.routeState'));
        if (reachSnapshot && !data.reachStateClean) return Promise.reject(exportError('viewer.export.error.reachState'));
        var svgBlob = new Blob([data.svgString], { type: 'image/svg+xml;charset=utf-8' });
        var svgUrl = URL.createObjectURL(svgBlob);

        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () {
            try {
              var canvas = document.createElement('canvas');
              canvas.width = SHARE_CARD_WIDTH;
              canvas.height = SHARE_CARD_HEIGHT;
              var ctx = canvas2dOrThrow(canvas, viewerText('viewer.export.shareCard'));
              var computed = getComputedStyle(document.documentElement);
              var bg = computed.getPropertyValue('--bg').trim() || currentBg();
              var text = computed.getPropertyValue('--text').trim() || '#ffffff';
              var muted = computed.getPropertyValue('--text-muted').trim() || '#94a3b8';
              var border = computed.getPropertyValue('--panel-border').trim() || '#334155';
              var accentProperty = reachSnapshot
                ? (reachSnapshot.direction === 'upstream' ? '--database-stroke' : '--backend-stroke')
                : '--frontend-stroke';
              var accent = computed.getPropertyValue(accentProperty).trim() || '#22d3ee';
              var titleNode = document.querySelector('.header h1');
              var title = titleNode ? titleNode.textContent : document.title;
              var directionLabel = reachSnapshot
                ? viewerText('viewer.export.direction.' + reachSnapshot.direction)
                : '';
              var subtitle = routeSnapshot
                ? viewerCount('viewer.export.card.routeSummary', routeSnapshot.hops, {
                    source: routeSnapshot.source.label,
                    target: routeSnapshot.target.label
                  })
                : viewerText('viewer.export.card.reachSummary', {
                    direction: directionLabel,
                    origin: reachSnapshot.origin.label,
                    nodes: viewerCount('viewer.export.card.node', reachSnapshot.nodeIds.length - 1),
                    links: viewerCount('viewer.export.card.link', reachSnapshot.edges.length),
                    hops: viewerCount('viewer.export.card.hop', reachSnapshot.maxDepth)
                  });
              var cardLabel = routeSnapshot
                ? viewerText('viewer.export.card.routeBadge', {
                    hops: viewerCount('viewer.export.card.hop', routeSnapshot.hops).toUpperCase()
                  })
                : viewerText('viewer.export.card.reachBadge', { direction: directionLabel.toUpperCase() });

              var family = titleNode ? getComputedStyle(titleNode).fontFamily : 'sans-serif';
              var panelFill = bg;

              ctx.fillStyle = bg;
              ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

              // Header: a short accent rule and badge over the title and summary.
              ctx.fillStyle = accent;
              ctx.fillRect(SHARE_CARD_PADDING, 34, 28, 3);
              ctx.textBaseline = 'alphabetic';
              ctx.font = '600 12px ' + family;
              ctx.textAlign = 'right';
              ctx.fillStyle = muted;
              ctx.fillText(cardLabel, SHARE_CARD_WIDTH - SHARE_CARD_PADDING, 40);
              ctx.textAlign = 'left';

              ctx.fillStyle = text;
              var fittedTitle = fitCanvasText(ctx, title, SHARE_CARD_WIDTH - SHARE_CARD_PADDING * 2 - 260, 30, 18, '650', family);
              ctx.fillText(fittedTitle, SHARE_CARD_PADDING, 74);

              ctx.fillStyle = muted;
              var fittedSubtitle = fitCanvasText(ctx, subtitle, SHARE_CARD_WIDTH - SHARE_CARD_PADDING * 2, 15, 12, '400', family);
              ctx.fillText(fittedSubtitle, SHARE_CARD_PADDING, 99);

              // The diagram sits on one soft rounded panel with an even inset.
              var panelX = SHARE_CARD_PADDING;
              var panelY = SHARE_CARD_HEADER;
              var panelWidth = SHARE_CARD_WIDTH - SHARE_CARD_PADDING * 2;
              var panelHeight = SHARE_CARD_HEIGHT - SHARE_CARD_HEADER - SHARE_CARD_PADDING;
              var inset = 18;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') ctx.roundRect(panelX, panelY, panelWidth, panelHeight, 14);
              else ctx.rect(panelX, panelY, panelWidth, panelHeight);
              ctx.fillStyle = panelFill;
              ctx.fill();
              ctx.strokeStyle = border;
              ctx.lineWidth = 1;
              ctx.stroke();

              var availableWidth = panelWidth - inset * 2;
              var availableHeight = panelHeight - inset * 2;
              var fit = Math.min(availableWidth / data.width, availableHeight / data.height);
              var drawWidth = data.width * fit;
              var drawHeight = data.height * fit;
              var drawX = panelX + inset + (availableWidth - drawWidth) / 2;
              var drawY = panelY + inset + (availableHeight - drawHeight) / 2;
              ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);
              URL.revokeObjectURL(svgUrl);

              canvas.toBlob(function (blob) {
                if (!blob) reject(exportError('viewer.export.error.toBlobNull', { label: viewerText('viewer.export.shareCard') }));
                else resolve(blob);
              }, 'image/png');
            } catch (error) {
              URL.revokeObjectURL(svgUrl);
              reject(error);
            }
          };
          img.onerror = function (e) {
            URL.revokeObjectURL(svgUrl);
            reject(e);
          };
          img.src = svgUrl;
        });
      }

      function rasterizeShareCard(options) {
        options = options || {};
        if (options.variant !== 'route' && options.variant !== 'reach') {
          return Promise.reject(exportError('viewer.export.unknownVariant', { variant: options.variant }));
        }
        if (options.variant === 'route') {
          var routeSnapshot = Archify.routeProbe && Archify.routeProbe.exportSnapshot();
          if (!routeSnapshot) return Promise.reject(exportError('viewer.export.routeRequired'));
          return renderShareCard({ routeSnapshot: routeSnapshot });
        }
        var snapshot = Archify.focus && typeof Archify.focus.reachabilitySnapshot === 'function'
          ? Archify.focus.reachabilitySnapshot()
          : null;
        if (!snapshot) return Promise.reject(exportError('viewer.export.reachRequired'));
        return renderShareCard({ reachSnapshot: snapshot });
      }

      function motionMimeType() {
        if (typeof MediaRecorder === 'undefined') return '';
        var candidates = [
          'video/webm;codecs=vp9',
          'video/webm;codecs=vp8',
          'video/webm'
        ];
        for (var i = 0; i < candidates.length; i++) {
          if (!MediaRecorder.isTypeSupported || MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
        }
        return '';
      }

      function canRecordMotion() {
        var svg = document.querySelector('.diagram-container svg');
        return !!(svg && svg.getAttribute('data-animation') === 'trace' &&
          typeof MediaRecorder !== 'undefined' && motionMimeType() &&
          typeof HTMLCanvasElement !== 'undefined' &&
          typeof HTMLCanvasElement.prototype.captureStream === 'function');
      }

      // Shared motion scene for the WebM recorder and the GIF encoder: sample
      // the authored SVG geometry once, then paint each timeline frame over a
      // crisp static SVG background at the target canvas size.
      function createMotionScene(root, plan, secondsPerPlanSecond) {
        var rootMatrix = root.getCTM ? root.getCTM() : null;

        function pointInRoot(element, point) {
          if (!rootMatrix || !element.getCTM || !point.matrixTransform) return { x: point.x, y: point.y };
          try {
            var elementMatrix = element.getCTM();
            if (!elementMatrix) return { x: point.x, y: point.y };
            var mapped = point.matrixTransform(rootMatrix.inverse().multiply(elementMatrix));
            return { x: mapped.x, y: mapped.y };
          } catch (_) {
            return { x: point.x, y: point.y };
          }
        }

        function samplesFor(element) {
          if (typeof element.getTotalLength !== 'function' || typeof element.getPointAtLength !== 'function') return [];
          var geometry = element;
          if (element.getAttribute('data-motion-path')) {
            geometry = element.cloneNode(false);
            geometry.setAttribute('d', element.getAttribute('data-motion-path'));
          }
          var length;
          try { length = geometry.getTotalLength(); } catch (_) { return []; }
          if (!Number.isFinite(length) || length <= 0) return [];
          var count = Math.max(12, Math.min(72, Math.ceil(length / 12)));
          var points = [];
          for (var i = 0; i <= count; i++) {
            points.push(pointInRoot(element, geometry.getPointAtLength(length * i / count)));
          }
          return points;
        }

        function authoredStep(element, fallback) {
          var raw = element.style.getPropertyValue('--step') || getComputedStyle(element).getPropertyValue('--step');
          var value = Number(raw);
          return Number.isFinite(value) ? value : fallback;
        }

        var edges = Array.prototype.slice.call(root.querySelectorAll('[data-animate="edge"]')).map(function (element, index) {
          var cue = plan && plan.edges.get(element);
          if (plan && !cue) return null;
          var computed = getComputedStyle(element);
          return {
            points: samplesFor(element),
            color: computed.stroke && computed.stroke !== 'none' ? computed.stroke : '#22d3ee',
            width: Math.max(1.5, parseFloat(computed.strokeWidth) || 1.5),
            delay: cue ? cue.depart * secondsPerPlanSecond : Math.min(12, authoredStep(element, index)) * 0.16,
            travel: cue ? cue.travel * secondsPerPlanSecond : 1.75
          };
        }).filter(function (edge) { return edge && edge.points.length > 1; });

        var nodeSelector = plan ? '[data-animate="node"]' : '[data-node-id][data-animate="node"]';
        var nodes = Array.prototype.slice.call(root.querySelectorAll(nodeSelector)).map(function (element, index) {
          var wrapper = plan ? element.closest('[data-node-id]') : element;
          if (!wrapper) return null;
          var windows = plan && plan.nodes[wrapper.getAttribute('data-node-id')];
          if (plan && !(windows && windows.length)) return null;
          var box;
          try { box = element.getBBox(); } catch (_) { return null; }
          var painted = element.querySelector('[class*="c-"]') || element;
          var computed = getComputedStyle(painted);
          return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            color: computed.stroke && computed.stroke !== 'none' ? computed.stroke : '#22d3ee',
            pulses: plan ? windows.map(function (window) {
              var span = Math.max(0.35, Number.isFinite(window.end) ? window.end - window.start : 0);
              return { delay: window.start * secondsPerPlanSecond, duration: span * secondsPerPlanSecond };
            }) : [{ delay: Math.min(12, authoredStep(element, index)) * 0.16, duration: 2.6 }]
          };
        }).filter(Boolean);

        // The static background is serialized at the expanded export bounds,
        // so the overlays have to be placed in that same coordinate system.
        var box = exportBounds(root);
        return { edges: edges, nodes: nodes, x: box.x, y: box.y, width: box.width, height: box.height };
      }

      function pointAlong(points, progress) {
        var scaled = Math.max(0, Math.min(1, progress)) * (points.length - 1);
        var index = Math.min(points.length - 2, Math.floor(scaled));
        var mix = scaled - index;
        return {
          x: points[index].x + (points[index + 1].x - points[index].x) * mix,
          y: points[index].y + (points[index + 1].y - points[index].y) * mix
        };
      }

      function roundedRectPath(ctx, x, y, width, height, radius) {
        var r = Math.max(0, Math.min(radius, width / 2, height / 2));
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + width - r, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + r);
        ctx.lineTo(x + width, y + height - r);
        ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
        ctx.lineTo(x + r, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      }

      function drawMotionFrame(ctx, backgroundImage, motionScene, elapsed) {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.drawImage(backgroundImage, 0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.save();
        ctx.scale(ctx.canvas.width / motionScene.width, ctx.canvas.height / motionScene.height);
        ctx.translate(-motionScene.x, -motionScene.y);

        motionScene.edges.forEach(function (edge) {
          var progress = (elapsed - edge.delay) / edge.travel;
          if (progress < 0 || progress > 1) return;
          var head = Math.max(0, Math.min(1, progress));
          var tail = Math.max(0, head - 0.24);
          var opacity = Math.sin(Math.PI * Math.min(1, progress));

          ctx.save();
          ctx.strokeStyle = edge.color;
          ctx.fillStyle = edge.color;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(3.2, edge.width * 2.2);
          ctx.globalAlpha = 0.42 + opacity * 0.5;
          ctx.shadowColor = edge.color;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          for (var i = 0; i <= 14; i++) {
            var trailPoint = pointAlong(edge.points, tail + (head - tail) * i / 14);
            if (i === 0) ctx.moveTo(trailPoint.x, trailPoint.y);
            else ctx.lineTo(trailPoint.x, trailPoint.y);
          }
          ctx.stroke();

          var point = pointAlong(edge.points, head);
          ctx.globalAlpha = 0.95;
          ctx.beginPath();
          ctx.arc(point.x, point.y, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });

        motionScene.nodes.forEach(function (node) {
          var pulse = node.pulses.reduce(function (peak, window) {
            var progress = (elapsed - window.delay) / window.duration;
            return progress < 0 || progress > 1 ? peak : Math.max(peak, Math.sin(Math.PI * progress));
          }, 0);
          if (pulse <= 0.02) return;
          ctx.save();
          ctx.strokeStyle = node.color;
          ctx.lineWidth = 1.4 + pulse * 1.8;
          ctx.globalAlpha = pulse * 0.5;
          ctx.shadowColor = node.color;
          ctx.shadowBlur = 12 * pulse;
          var inset = 2 + pulse * 3;
          roundedRectPath(ctx, node.x - inset, node.y - inset, node.width + inset * 2, node.height + inset * 2, 8);
          ctx.stroke();
          ctx.restore();
        });

        ctx.restore();
      }

      // Paint frame `index` of the fixed-step GIF timeline. `interval` is the
      // spacing in milliseconds between frames, so the sampled elapsed time is
      // the centre of each frame's interval rather than its leading edge.
      function drawGifMotionFrame(ctx, backgroundImage, motionScene, index, interval, clockScale) {
        var elapsed = (index + 0.5) * interval;
        drawMotionFrame(ctx, backgroundImage, motionScene, elapsed / clockScale);
      }

      // Record the live CSS animation without Puppeteer, ffmpeg, or a network
      // dependency. SVG files loaded through Image are commonly rasterized as
      // one cached bitmap, so repeatedly drawing that Image does not reliably
      // advance its CSS animation. Keep one crisp static SVG background, then
      // render an explicit time-varying signal scene over the real authored
      // relationship geometry on every captured canvas frame.
      function recordWebm(options) {
        options = options || {};
        if (!canRecordMotion()) {
          return Promise.reject(exportError('viewer.export.error.webmRequirements'));
        }
        var fps = Math.max(1, Number(options.fps) || MOTION_FPS);
        var svg = document.querySelector('.diagram-container svg');
        var vb = exportBounds(svg);
        var scale = Math.min(1, 1280 / vb.width);
        var data = serializeSvg(scale);
        var governor = Archify.motionGovernor;
        var plan = governor && governor.recordingPlan ? governor.recordingPlan()
          : (governor && governor.sequenceRecordingPlan ? governor.sequenceRecordingPlan() : null);
        var timeScale = (governor && governor.timeScale) || 1;
        // Without a caller duration, capture the scaled choreography cycle
        // (Sequence or Lifecycle walk) or the scaled default length. A caller
        // duration stays exact; a planned cycle is fitted into it so handoffs
        // and the final arrival stay visible.
        var duration = Math.max(250, Number(options.duration) || (plan ? plan.cycle * 1000 : MOTION_DURATION) * timeScale);
        var secondsPerPlanSecond = plan ? duration / (1000 * plan.cycle) : 1;
        var clockScale = plan ? 1 : timeScale;
        var motionScene = createMotionScene(svg, plan, secondsPerPlanSecond);

        return new Promise(function (resolve, reject) {
          var sourceUrl = null;
          var backgroundImage = null;
          var stream = null;
          var recorder = null;
          var raf = 0;
          var durationTimer = 0;
          var flushTimer = 0;
          var settled = false;

          function finish(error, blob) {
            if (settled) return;
            // 先锁定终态：停止录制和释放流可能产生晚到的编码事件。
            settled = true;
            cancelAnimationFrame(raf);
            clearTimeout(durationTimer);
            clearTimeout(flushTimer);
            if (backgroundImage) {
              backgroundImage.onload = null;
              backgroundImage.onerror = null;
            }
            if (recorder) {
              recorder.ondataavailable = null;
              recorder.onerror = null;
              recorder.onstop = null;
              try { if (recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
            }
            if (stream) stream.getTracks().forEach(function (track) { track.stop(); });
            if (sourceUrl) URL.revokeObjectURL(sourceUrl);
            if (blob) resolve(blob);
            else reject(error);
          }

          try {
            sourceUrl = URL.createObjectURL(new Blob([data.svgString], { type: 'image/svg+xml;charset=utf-8' }));
            backgroundImage = new Image();
            backgroundImage.onload = function () {
              if (settled) return;
              try {
                var canvas = document.createElement('canvas');
                canvas.width = Math.max(2, Math.round(data.width / 2) * 2);
                canvas.height = Math.max(2, Math.round(data.height / 2) * 2);
                var ctx = canvas.getContext('2d');
                if (!ctx) throw exportError('viewer.export.error.contextUnavailable', { label: 'WebM' });
                stream = canvas.captureStream(fps);
                var mime = motionMimeType();
                recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
                var chunks = [];
                var startedAt = performance.now();
                var capturing = true;
                var awaitingChunk = false;
                var flushDelayMs = 120;
                var emptyChunkGraceMs = 1200;
                function stopRecorder() {
                  if (settled || !recorder || recorder.state === 'inactive') return;
                  awaitingChunk = false;
                  try { recorder.stop(); }
                  catch (error) { finish(error); }
                }
                function requestCanvasFrame() {
                  if (!stream || typeof stream.getVideoTracks !== 'function') return;
                  stream.getVideoTracks().forEach(function (track) {
                    try { if (track && typeof track.requestFrame === 'function') track.requestFrame(); } catch (_) {}
                  });
                }
                function draw(now) {
                  if (settled || !capturing) return;
                  try {
                    var elapsed = Math.max(0, ((Number(now) || performance.now()) - startedAt) / 1000);
                    drawMotionFrame(ctx, backgroundImage, motionScene, elapsed / clockScale);
                    raf = requestAnimationFrame(draw);
                  } catch (error) { finish(error); }
                }
                recorder.ondataavailable = function (event) {
                  if (settled || !event.data || !event.data.size) return;
                  chunks.push(event.data);
                  if (awaitingChunk) {
                    awaitingChunk = false;
                    clearTimeout(flushTimer);
                    flushTimer = setTimeout(stopRecorder, 0);
                  }
                };
                recorder.onerror = function (event) {
                  finish(event.error || exportError('viewer.export.error.mediaRecorder'));
                };
                recorder.onstop = function () {
                  if (settled) return;
                  try {
                    var blob = new Blob(chunks, { type: recorder.mimeType || mime });
                    if (!blob.size) throw exportError('viewer.export.error.emptyWebm');
                    finish(null, blob);
                  } catch (error) { finish(error); }
                };
                drawMotionFrame(ctx, backgroundImage, motionScene, 0);
                recorder.start(250);
                if (settled) return;
                startedAt = performance.now();
                raf = requestAnimationFrame(draw);
                durationTimer = setTimeout(function () {
                  if (settled || recorder.state === 'inactive') return;
                  // Stop drawing once duration elapses so encoder drain never
                  // paints extra frames past the requested timeline.
                  capturing = false;
                  cancelAnimationFrame(raf);
                  raf = 0;
                  // 保留最佳努力的编码器 flush；失败后仍通过 stop 收集最后的片段。
                  requestCanvasFrame();
                  try { recorder.requestData(); } catch (_) {}
                  if (settled) return;
                  // If software encoding has not emitted any chunk yet at the end
                  // of duration, wait up to a bounded grace window and stop as soon
                  // as the first non-empty chunk arrives.
                  awaitingChunk = chunks.length === 0;
                  flushTimer = setTimeout(stopRecorder, awaitingChunk ? emptyChunkGraceMs : flushDelayMs);
                }, duration);
              } catch (error) { finish(error); }
            };
            backgroundImage.onerror = function () {
              finish(exportError('viewer.export.error.webmBackground'));
            };
            backgroundImage.src = sourceUrl;
          } catch (error) { finish(error); }
        });
      }

      // ---- GIF ------------------------------------------------------------
      // GIF export re-renders the WebM motion scene at fixed time steps and
      // encodes the frames in-page as GIF89a. It does not need MediaRecorder,
      // ffmpeg or a network round trip, so the offline Viewer keeps a motion
      // export in browsers that cannot record WebM. The default width matches
      // the 1280px scene the WebM path samples, so the GIF keeps the diagram's
      // own pixel size; `exportGif({maxWidth})` trades clarity for file size.
      var GIF_MAX_WIDTH = 1280;
      var GIF_MAX_FPS = 15;
      var GIF_MAX_FRAMES = 150;
      // GIF pixels per diagram pixel follow the display, up to this; and one
      // frame never exceeds this many pixels, so a very large figure is still
      // quantized quickly.
      var GIF_MAX_PIXEL_RATIO = 2;
      var GIF_MAX_PIXELS = 4194304;

      // Animated GIF cannot carry partial transparency, so palette entries are
      // opaque (alpha 0xFF) packed 0xRRGGBB colours. Index 0 is reserved for
      // transparent pixels only when a frame actually carries some.
      function gifColorKey(r, g, b) {
        return (255 << 24 | b << 16 | g << 8 | r) >>> 0;
      }

      // Shared exact nearest-colour lookup for all frames of one export, so
      // identical colours map identically. A 4-wide cell of colour space maps
      // to one entry whenever that entry is nearest at all eight of its
      // corners: a palette entry's nearest region is the intersection of
      // half-spaces, hence convex, so it then contains the whole cell. A cell
      // that straddles a boundary is split into eight smaller cells, down to
      // single colours. Error diffusion depends on this being exact: a lookup
      // that rounded a value to a far entry would amplify its error instead of
      // letting it decay, which shows up as speckle on flat surfaces.
      // `firstIndex` is the first opaque entry: index 0 is reserved for
      // transparency when the GIF carries transparent pixels, and it stores
      // black, so an opaque black pixel must never match it.
      function createGifColorCache(palette, firstIndex) {
        function nearest(r, g, b) {
          var index = 0;
          // Farther apart than any two colours can be. It is written as a
          // finite number because rendered pages are checked for stray
          // "Infinity" text.
          var best = 3 * 256 * 256;
          for (var i = firstIndex; i < palette.length; i++) {
            var key = palette[i];
            var dr = r - (key & 0xff);
            var dg = g - ((key >>> 8) & 0xff);
            var db = b - ((key >>> 16) & 0xff);
            var distance = dr * dr * 2 + dg * dg * 4 + db * db * 3;
            if (distance < best) {
              best = distance;
              index = i;
              if (!best) break;
            }
          }
          return index;
        }
        // A box resolves to a palette index when one entry is nearest at every
        // corner, otherwise to a negative handle for its eight-way split.
        var nodes = [];
        function resolve(r, g, b, size) {
          var index = nearest(r, g, b);
          if (size === 1) return index;
          var last = size - 1;
          var corner;
          for (corner = 1; corner < 8; corner++) {
            if (nearest(r + (corner & 1) * last, g + (corner & 2 ? last : 0), b + (corner & 4 ? last : 0)) !== index) break;
          }
          if (corner === 8) return index;
          var children = new Int32Array(8);
          var half = size / 2;
          for (var child = 0; child < 8; child++) {
            children[child] = resolve(r + (child & 1) * half, g + (child & 2 ? half : 0), b + (child & 4 ? half : 0), half);
          }
          nodes.push(children);
          return -nodes.length;
        }
        // -1 marks an unvisited cell; any other negative value addresses nodes[].
        var cells = new Int32Array(262144).fill(-1);
        return {
          lookup: function (cr, cg, cb) {
            var slot = ((cr >> 2) << 12) | ((cg >> 2) << 6) | (cb >> 2);
            var node = cells[slot];
            if (node === -1) {
              node = resolve(cr & 252, cg & 252, cb & 252, 4);
              cells[slot] = node;
            }
            if (node >= 0) return node;
            node = nodes[-node - 1][((cr >> 1) & 1) | (((cg >> 1) & 1) << 1) | (((cb >> 1) & 1) << 2)];
            if (node >= 0) return node;
            return nodes[-node - 1][(cr & 1) | ((cg & 1) << 1) | ((cb & 1) << 2)];
          }
        };
      }

      // Median cut over the sampled colours. Boxes split along the channel
      // with the widest range at the weighted median; each final box becomes
      // the colour of most of its pixels (the count-weighted average), so a
      // flat surface that owns a box keeps its exact shade. `weightOf`
      // defaults to the pixel count, so callers may trade pixel mass for
      // palette coverage when splitting without skewing the box colours.
      function medianCutGifPalette(entries, maxColors, weightOf) {
        weightOf = weightOf || function (item) { return item.count; };
        function makeBox(items) {
          var minR = 255, minG = 255, minB = 255, maxR = 0, maxG = 0, maxB = 0, total = 0;
          for (var i = 0; i < items.length; i++) {
            var item = items[i];
            total += weightOf(item);
            if (item.r < minR) minR = item.r;
            if (item.r > maxR) maxR = item.r;
            if (item.g < minG) minG = item.g;
            if (item.g > maxG) maxG = item.g;
            if (item.b < minB) minB = item.b;
            if (item.b > maxB) maxB = item.b;
          }
          var rangeR = maxR - minR, rangeG = maxG - minG, rangeB = maxB - minB;
          var channel = rangeR >= rangeG && rangeR >= rangeB ? 'r' : (rangeG >= rangeB ? 'g' : 'b');
          return { items: items, channel: channel, total: total, score: Math.max(rangeR, rangeG, rangeB) * total };
        }
        var boxes = [makeBox(entries)];
        while (boxes.length < maxColors) {
          var pick = -1;
          var bestScore = 0;
          for (var i = 0; i < boxes.length; i++) {
            if (boxes[i].items.length > 1 && boxes[i].score > bestScore) {
              bestScore = boxes[i].score;
              pick = i;
            }
          }
          if (pick === -1) break;
          var box = boxes[pick];
          var channel = box.channel;
          var items = box.items.slice().sort(function (a, b) { return a[channel] - b[channel]; });
          var half = box.total / 2;
          var cut = 1, running = 0;
          for (var j = 0; j < items.length - 1; j++) {
            running += weightOf(items[j]);
            cut = j + 1;
            if (running >= half) break;
          }
          boxes.splice(pick, 1, makeBox(items.slice(0, cut)), makeBox(items.slice(cut)));
        }
        return boxes.map(function (box) {
          var total = 0, r = 0, g = 0, b = 0;
          for (var i = 0; i < box.items.length; i++) {
            var item = box.items[i];
            var weight = typeof item.count === 'number' ? item.count : weightOf(item);
            total += weight;
            r += item.r * weight;
            g += item.g * weight;
            b += item.b * weight;
          }
          return gifColorKey(Math.round(r / total) & 0xff, Math.round(g / total) & 0xff, Math.round(b / total) & 0xff);
        });
      }

      // Sample a bounded number of pixels per frame into a colour histogram.
      // Every distinct colour keeps its own count; median cut only sees the
      // merged (5:5:5) buckets so large flat fills cannot bury small inks.
      function gifSampleHistogram(pixels, count, histogram) {
        var stride = Math.max(1, Math.ceil(count / 30000));
        for (var i = 0; i < count; i += stride) {
          var offset = i * 4;
          var key = gifColorKey(pixels[offset], pixels[offset + 1], pixels[offset + 2]);
          histogram.set(key, (histogram.get(key) || 0) + 1);
        }
      }

      // Weight small, rare clusters by area^(1 - GIF_RARITY_EXPONENT) so thin
      // strokes, glyphs and accents of a few hundred pixels still earn palette
      // slots next to near-white surfaces occupying a large share of the
      // frame; the log compresses the dynamic range of that reweighting.
      var GIF_RARITY_EXPONENT = 0.5;
      var GIF_BUCKET_MIN = 8;
      // Colour differences no larger than this (per channel, out of 255) are
      // invisible. A pixel within it of a palette entry is written as that entry
      // and absorbs incoming dither error, and an error this small is dropped
      // rather than passed on; both keep flat surfaces free of speckle.
      var GIF_DITHER_FLOOR = 2;

      function gifBucketKey(r, g, b) {
        return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      }

      // Merge exact colours into 5:5:5 buckets; a palette entry then stands
      // for a whole bucket, so nearest-colour mapping never splits one 8-wide
      // step into several competing slots. Each bucket stands for the colour
      // most of its pixels actually have (not the first one sampled): the
      // flat surfaces that fill a frame keep their exact colour, and dithering
      // is not asked to rebuild it from neighbouring entries.
      function gifBucketHistogram(histogram) {
        var buckets = new Map();
        histogram.forEach(function (count, key) {
          var r = key & 0xff, g = (key >>> 8) & 0xff, b = (key >>> 16) & 0xff;
          var bucketKey = gifBucketKey(r, g, b);
          var bucket = buckets.get(bucketKey);
          if (!bucket) {
            bucket = { r: r, g: g, b: b, count: 0, top: 0 };
            buckets.set(bucketKey, bucket);
          }
          bucket.count += count;
          if (count > bucket.top) {
            bucket.top = count;
            bucket.r = r;
            bucket.g = g;
            bucket.b = b;
          }
        });
        return buckets;
      }

      // Palette from the sampled histogram: every distinct colour when there
      // are at most maxColors, otherwise a median-cut reduction over merged
      // buckets. Index 0 is left for transparency when `transparent` is set.
      function gifPaletteFromHistogram(histogram, maxColors, transparent) {
        var available = maxColors - (transparent ? 1 : 0);
        var colors;
        if (histogram.size <= available) {
          var exact = [];
          histogram.forEach(function (count, key) { exact.push({ key: key, count: count }); });
          colors = exact.sort(function (a, b) { return b.count - a.count; }).map(function (entry) { return entry.key; });
        } else {
          var entries = [];
          gifBucketHistogram(histogram).forEach(function (bucket) {
            entries.push({
              key: gifColorKey(bucket.r, bucket.g, bucket.b),
              r: bucket.r, g: bucket.g, b: bucket.b, count: bucket.count,
              weight: Math.pow(Math.max(GIF_BUCKET_MIN, bucket.count), GIF_RARITY_EXPONENT)
            });
          });
          colors = medianCutGifPalette(entries, available, function (item) { return item.weight; });
        }
        return transparent ? [0].concat(colors) : colors;
      }

      // Map a frame into GIF palette indexes with serpentine Floyd-Steinberg
      // error diffusion so thin glow trails stay smooth after frame
      // reduction. Pixels below 50% alpha map to index 0, and pixels already
      // on a palette entry take it unchanged.
      function gifQuantize(frame, palette, colorCache, firstIndex) {
        var width = frame.width;
        var height = frame.height;
        var data = frame.data;
        var indexes = new Uint8Array(width * height);
        var current = new Float32Array(width * 3);
        var next = new Float32Array(width * 3);
        for (var y = 0; y < height; y++) {
          var leftToRight = (y & 1) === 0;
          next.fill(0);
          for (var step = 0; step < width; step++) {
            var x = leftToRight ? step : width - 1 - step;
            var offset = (y * width + x) * 4;
            if (data[offset + 3] < 128) {
              indexes[y * width + x] = 0;
              continue;
            }
            // A pixel that already sits on a palette entry anchors the image
            // there: it is written as that entry and absorbs whatever error
            // arrives from a dithered neighbour, so dithering stays inside the
            // gradients and soft edges that need it and cannot travel across
            // a flat surface as speckle.
            var own = colorCache.lookup(data[offset], data[offset + 1], data[offset + 2]);
            var ownKey = palette[own < firstIndex ? firstIndex : own];
            if (Math.abs(data[offset] - (ownKey & 0xff)) <= GIF_DITHER_FLOOR &&
                Math.abs(data[offset + 1] - ((ownKey >>> 8) & 0xff)) <= GIF_DITHER_FLOOR &&
                Math.abs(data[offset + 2] - ((ownKey >>> 16) & 0xff)) <= GIF_DITHER_FLOOR) {
              indexes[y * width + x] = own < firstIndex ? firstIndex : own;
              continue;
            }
            var r = data[offset] + current[x * 3];
            var g = data[offset + 1] + current[x * 3 + 1];
            var b = data[offset + 2] + current[x * 3 + 2];
            var cr = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
            var cg = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
            var cb = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
            var index = colorCache.lookup(cr, cg, cb);
            if (index < firstIndex) index = firstIndex;
            indexes[y * width + x] = index;
            var key = palette[index];
            var er = r - (key & 0xff);
            var eg = g - ((key >>> 8) & 0xff);
            var eb = b - ((key >>> 16) & 0xff);
            if (er <= GIF_DITHER_FLOOR && er >= -GIF_DITHER_FLOOR &&
                eg <= GIF_DITHER_FLOOR && eg >= -GIF_DITHER_FLOOR &&
                eb <= GIF_DITHER_FLOOR && eb >= -GIF_DITHER_FLOOR) continue;
            var neighbor = 3 * (x + (leftToRight ? 1 : -1));
            if (neighbor >= 0 && neighbor < width * 3) {
              current[neighbor] += er * 7 / 16;
              current[neighbor + 1] += eg * 7 / 16;
              current[neighbor + 2] += eb * 7 / 16;
            }
            var below = 3 * x;
            next[below] += er * 5 / 16;
            next[below + 1] += eg * 5 / 16;
            next[below + 2] += eb * 5 / 16;
            neighbor = below + 3 * (leftToRight ? -1 : 1);
            if (neighbor >= 0 && neighbor < width * 3) {
              next[neighbor] += er * 1 / 16;
              next[neighbor + 1] += eg * 1 / 16;
              next[neighbor + 2] += eb * 1 / 16;
            }
            neighbor = below + 3 * (leftToRight ? 1 : -1);
            if (neighbor >= 0 && neighbor < width * 3) {
              next[neighbor] += er * 3 / 16;
              next[neighbor + 1] += eg * 3 / 16;
              next[neighbor + 2] += eb * 3 / 16;
            }
          }
          var swap = current;
          current = next;
          next = swap;
        }
        return indexes;
      }

      function gifWriteSubBlocks(bytes, data) {
        for (var offset = 0; offset < data.length; offset += 255) {
          var end = Math.min(data.length, offset + 255);
          bytes.push(end - offset);
          for (var i = offset; i < end; i++) bytes.push(data[i]);
        }
        bytes.push(0);
      }

      // GIF-flavoured LZW: clear and end codes follow the minimum code size,
      // codes are packed least-significant bit first, and the code width grows
      // with the dictionary up to the GIF limit of 12 bits. A fresh table can
      // address 2^codeSize codes; the decoder adds one entry per code read
      // after the first, so the encoder switches one code later than the
      // naive nextCode === 1 << codeSize check.
      function gifLzwEncode(indexes, minCodeSize) {
        var clearCode = 1 << minCodeSize;
        var endCode = clearCode + 1;
        var nextCode = endCode + 1;
        var codeSize = minCodeSize + 1;
        var out = [];
        var bitBuffer = 0;
        var bitCount = 0;
        function emit(code) {
          bitBuffer |= code << bitCount;
          bitCount += codeSize;
          while (bitCount >= 8) {
            out.push(bitBuffer & 0xff);
            bitBuffer >>>= 8;
            bitCount -= 8;
          }
        }
        emit(clearCode);
        var dictionary = new Map();
        var prefix = indexes[0];
        for (var i = 1; i < indexes.length; i++) {
          var value = indexes[i];
          var key = prefix * 256 + value;
          var code = dictionary.get(key);
          if (code !== undefined) {
            prefix = code;
            continue;
          }
          emit(prefix);
          if (nextCode < 4096) {
            dictionary.set(key, nextCode++);
            if (nextCode === (1 << codeSize) + 1 && codeSize < 12) codeSize++;
          } else {
            emit(clearCode);
            dictionary.clear();
            nextCode = endCode + 1;
            codeSize = minCodeSize + 1;
          }
          prefix = value;
        }
        emit(prefix);
        emit(endCode);
        if (bitCount > 0) out.push(bitBuffer & 0xff);
        return out;
      }

      // GIF89a header with one 256-entry global palette, index 0 kept for
      // transparency, and a NETSCAPE2.0 loop block. `delay` is in hundredths of
      // a second and is written with every frame.
      function writeGifHeader(bytes, width, height, palette) {
        for (var i = 0; i < 6; i++) bytes.push('GIF89a'.charCodeAt(i));
        bytes.push(width & 0xff, width >>> 8, height & 0xff, height >>> 8);
        // Global colour table flag, 8-bit colour resolution, 256 entries
        // (size exponent 7 in the low three bits, which the 0x80 flag alone
        // would leave at 0 and make decoders read only a 2-colour table).
        bytes.push(0x80 | 0x70 | 0x07, 0, 0);
        for (i = 0; i < 256; i++) {
          var key = i < palette.length ? palette[i] : 0;
          bytes.push(key & 0xff, (key >>> 8) & 0xff, (key >>> 16) & 0xff);
        }
        bytes.push(0x21, 0xff, 0x0b);
        bytes.push(78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48);
        gifWriteSubBlocks(bytes, [0x01, 0x00, 0x00]);
      }

      // One frame as a graphic-control + image block. After the first frame
      // only the rectangle that differs from `previous` is written, with the
      // transparent index wherever a pixel kept its colour; a frame in which a
      // pixel turns transparent is written whole, because transparent pixels
      // cannot erase what is already on screen. `delay` is in hundredths of a
      // second; `clears` restores the frame's rectangle to the background
      // once it has been shown.
      function writeGifFrame(bytes, width, height, delay, indexes, previous, clears) {
        var left = 0;
        var top = 0;
        var right = width - 1;
        var bottom = height - 1;
        var patch = false;
        if (previous && !clears) {
          left = width;
          top = height;
          right = -1;
          bottom = -1;
          var erased = false;
          for (var i = 0; i < indexes.length; i++) {
            if (indexes[i] === previous[i]) continue;
            if (!indexes[i]) erased = true;
            var x = i % width;
            var y = (i - x) / width;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
          if (!erased) {
            patch = true;
            // Nothing moved: one transparent pixel still carries the delay.
            if (right < left) { left = top = right = bottom = 0; }
          } else {
            left = 0;
            top = 0;
            right = width - 1;
            bottom = height - 1;
          }
        }
        var frameWidth = right - left + 1;
        var frameHeight = bottom - top + 1;
        var data = new Uint8Array(frameWidth * frameHeight);
        for (var row = 0; row < frameHeight; row++) {
          var at = (top + row) * width + left;
          for (var column = 0; column < frameWidth; column++, at++) {
            data[row * frameWidth + column] = patch && indexes[at] === previous[at] ? 0 : indexes[at];
          }
        }
        // Graphic Control Extension: disposal 1 leaves the frame for the next
        // one to patch over, disposal 2 clears it; the transparent index is 0.
        var disposal = (clears ? 2 : 1) << 2;
        bytes.push(0x21, 0xf9, 0x04, disposal | 0x01, delay & 0xff, delay >>> 8, 0, 0x00);
        bytes.push(0x2c, left & 0xff, left >>> 8, top & 0xff, top >>> 8,
          frameWidth & 0xff, frameWidth >>> 8, frameHeight & 0xff, frameHeight >>> 8, 0x00, 8);
        gifWriteSubBlocks(bytes, gifLzwEncode(data, 8));
      }

      function canExportGif() {
        var svg = document.querySelector('.diagram-container svg');
        if (!(svg && svg.getAttribute('data-animation') === 'trace' && typeof HTMLCanvasElement !== 'undefined')) return false;
        // getContext can exist and still return null (for example at the
        // browser's context limit), so ask for a context rather than check
        // for the method.
        var canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        var context = canvas.getContext && canvas.getContext('2d');
        return !!context;
      }

      // Render the shared motion scene frame by frame, then encode one
      // looping GIF89a. Frames are sampled at up to 150 frames and 15fps.
      // `maxWidth` (default 1280, the same scene width as WebM) caps the
      // diagram's width. `pixelRatio` is the number of GIF pixels per diagram
      // pixel: it defaults to the exporting display's own device pixel ratio,
      // capped at 2, so the GIF is as sharp as the page on high-density
      // screens while a standard display does not pay for pixels it cannot
      // show. Only the pixels that change between frames are stored, which is
      // what keeps a dense export small.
      function exportGif(options) {
        options = options || {};
        if (!canExportGif()) {
          return Promise.reject(exportError('viewer.export.error.gifRequirements'));
        }
        var fps = Math.max(1, Number(options.fps) || GIF_MAX_FPS);
        var maxWidth = Math.max(2, Number(options.maxWidth) || GIF_MAX_WIDTH);
        var pixelRatio = Math.max(1, Number(options.pixelRatio) ||
          Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, GIF_MAX_PIXEL_RATIO));
        var svg = document.querySelector('.diagram-container svg');
        var vb = exportBounds(svg);
        var sceneScale = Math.min(1, maxWidth / vb.width);
        // Bound one frame's pixel count so quantizing a very large figure
        // stays quick.
        pixelRatio = Math.min(pixelRatio, Math.sqrt(GIF_MAX_PIXELS / (vb.width * sceneScale * vb.height * sceneScale)));
        var data = serializeSvg(sceneScale * pixelRatio);
        var governor = Archify.motionGovernor;
        var plan = governor && governor.recordingPlan ? governor.recordingPlan()
          : (governor && governor.sequenceRecordingPlan ? governor.sequenceRecordingPlan() : null);
        var timeScale = (governor && governor.timeScale) || 1;
        var duration = Math.max(250, Number(options.duration) || (plan ? plan.cycle * 1000 : MOTION_DURATION) * timeScale);
        var secondsPerPlanSecond = plan ? duration / (1000 * plan.cycle) : 1;
        var clockScale = plan ? 1 : timeScale;
        var frameCount = Math.min(GIF_MAX_FRAMES, Math.max(2, Math.round(duration / 1000 * fps)));
        var interval = duration / 1000 / frameCount;
        var delay = Math.max(2, Math.round(interval * 100));
        var width = Math.max(2, Math.round(data.width / 2) * 2);
        var height = Math.max(2, Math.round(data.height / 2) * 2);
        // Same scene as WebM, painted at the GIF canvas size.
        var motionScene = null;

        return new Promise(function (resolve, reject) {
          var sourceUrl = null;
          var backgroundImage = null;
          var canvas = null;
          var settled = false;
          var palette = null;

          function finish(error, blob) {
            if (settled) return;
            settled = true;
            if (backgroundImage) {
              backgroundImage.onload = null;
              backgroundImage.onerror = null;
            }
            if (sourceUrl) URL.revokeObjectURL(sourceUrl);
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
            }
            if (blob) resolve(blob);
            else reject(error);
          }

          // Yield between frames so a default-length export does not block
          // the page for its whole render.
          function nextTick() {
            return new Promise(function (resolveTick) { setTimeout(resolveTick, 0); });
          }

          // Pass 1 renders every frame once to collect its colours.
          function sampleFrame(index, ctx, histogram) {
            if (settled) return;
            try {
              drawGifMotionFrame(ctx, backgroundImage, motionScene, index, interval, clockScale);
              gifSampleHistogram(ctx.getImageData(0, 0, width, height).data, width * height, histogram);
              if (index + 1 < frameCount) {
                nextTick().then(function () { sampleFrame(index + 1, ctx, histogram); });
                return;
              }
              palette = gifPaletteFromHistogram(histogram, 256, true);
              var bytes = [];
              writeGifHeader(bytes, width, height, palette);
              encodeFrame(0, ctx, bytes, createGifColorCache(palette, 1), null);
            } catch (error) {
              finish(error);
            }
          }

          // Pass 2 renders the frames again, quantizes each one and writes it
          // straight into the GIF, so no frame has to be held in memory.
          // `clears` is set when the first frame has transparent pixels: the
          // last frame then clears the canvas, so a decoder that does not
          // reset between loops still starts from the background.
          function encodeFrame(index, ctx, bytes, colorCache, previous, clears) {
            if (settled) return;
            try {
              drawGifMotionFrame(ctx, backgroundImage, motionScene, index, interval, clockScale);
              var indexes = gifQuantize(ctx.getImageData(0, 0, width, height), palette, colorCache, 1);
              if (!index) clears = indexes.indexOf(0) >= 0;
              var last = index + 1 === frameCount;
              writeGifFrame(bytes, width, height, delay, indexes, previous, last && clears);
              if (!last) {
                nextTick().then(function () { encodeFrame(index + 1, ctx, bytes, colorCache, indexes, clears); });
                return;
              }
              bytes.push(0x3b);
              finish(null, new Blob([new Uint8Array(bytes)], { type: 'image/gif' }));
            } catch (error) {
              finish(error);
            }
          }

          try {
            sourceUrl = URL.createObjectURL(new Blob([data.svgString], { type: 'image/svg+xml;charset=utf-8' }));
            backgroundImage = new Image();
            backgroundImage.onload = function () {
              if (settled) return;
              try {
                canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                var ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) throw exportError('viewer.export.error.contextUnavailable', { label: 'GIF' });
                motionScene = createMotionScene(svg, plan, secondsPerPlanSecond);
                sampleFrame(0, ctx, new Map());
              } catch (error) {
                finish(error);
              }
            };
            backgroundImage.onerror = function () {
              finish(exportError('viewer.export.error.gifBackground'));
            };
            backgroundImage.src = sourceUrl;
          } catch (error) {
            finish(error);
          }
        });
      }

      var menu = document.getElementById('export-menu');
      var btn = document.getElementById('btn-export');
      var shortcutOrigin = null;
      var routeShareItem = menu.querySelector('button[data-action="route-share-card"]');
      var reachShareItem = menu.querySelector('button[data-action="reach-share-card"]');
      var items = function () {
        return Array.prototype.slice.call(menu.querySelectorAll('button[role="menuitem"]'));
      };

      function syncRouteShareItem() {
        var snapshot = Archify.routeProbe && typeof Archify.routeProbe.exportSnapshot === 'function'
          ? Archify.routeProbe.exportSnapshot()
          : null;
        routeShareItem.hidden = !snapshot;
        routeShareItem.disabled = !snapshot;
        return snapshot;
      }

      function syncReachShareItem() {
        var snapshot = Archify.focus && typeof Archify.focus.reachabilitySnapshot === 'function'
          ? Archify.focus.reachabilitySnapshot()
          : null;
        reachShareItem.hidden = !snapshot;
        reachShareItem.disabled = !snapshot;
        return snapshot;
      }

      // ---- Clipboard support ----------------------------------------------
      function canCopyImage() {
        return typeof ClipboardItem !== 'undefined' &&
               navigator.clipboard &&
               typeof navigator.clipboard.write === 'function';
      }

      // ---- Raster format detection ----------------------------------------
      // canvas.toBlob('image/webp') silently returns a PNG on browsers without
      // WebP encoding (older Safari), so detect explicitly.
      function supports(format) {
        if (format === 'svg' || format === 'svg-light' || format === 'svg-dark' || format === 'png' || format === 'excalidraw') return true;
        if (format === 'webm') return canRecordMotion();
        if (format === 'gif') return canExportGif();
        var mime = format === 'jpeg' ? 'image/jpeg' : 'image/webp';
        try {
          var c = document.createElement('canvas');
          c.width = c.height = 2;
          return c.toDataURL(mime).indexOf('data:' + mime) === 0;
        } catch (_) { return false; }
      }

      // Gray out unsupported items.
      items().forEach(function (it) {
        if (it.dataset.format && !supports(it.dataset.format)) {
          it.disabled = true;
          it.title = viewerText('viewer.export.unsupported');
        }
        if (it.dataset.action === 'copy' && !canCopyImage()) {
          it.disabled = true;
          it.title = viewerText('viewer.export.clipboardUnsupported');
        }
      });

      // ---- Toast ----------------------------------------------------------
      // A live region only announces CHANGES to an existing node, so the toast
      // element is created once up front and updated in place.
      var toastEl = document.createElement('div');
      toastEl.className = 'archify-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
      var toastTimer = null;
      var toastFrame = null;

      function toast(msg, isError) {
        if (toastFrame !== null) {
          cancelAnimationFrame(toastFrame);
          toastFrame = null;
        }
        clearTimeout(toastTimer);
        toastTimer = null;
        toastEl.setAttribute('role', isError ? 'alert' : 'status');
        if (isError) {
          toastEl.setAttribute('data-tone', 'error');
          toastEl.style.maxWidth = 'min(32rem, calc(100vw - 2rem))';
          toastEl.style.whiteSpace = 'normal';
          toastEl.style.borderColor = 'var(--security-stroke, #fb7185)';
        } else {
          toastEl.removeAttribute('data-tone');
          toastEl.style.maxWidth = '';
          toastEl.style.whiteSpace = '';
          toastEl.style.borderColor = '';
        }
        toastEl.textContent = '';
        toastEl.classList.remove('show');
        toastFrame = requestAnimationFrame(function () {
          toastFrame = null;
          toastEl.textContent = msg;
          toastEl.classList.add('show');
          toastTimer = setTimeout(function () {
            toastTimer = null;
            toastEl.classList.remove('show');
          }, isError ? 4500 : 1500);
        });
      }

      function toastError(msg) {
        toast(msg, true);
      }

      function syncToolbarBottom() {
        var bottom = btn.closest('.toolbar').getBoundingClientRect().bottom;
        menu.style.setProperty('--toolbar-bottom', bottom + 'px');
      }

      function open(focusLast, origin) {
        shortcutOrigin = origin || null;
        if (Archify.preset && Archify.preset.isOpen()) Archify.preset.close(false);
        if (Archify.semanticLens && typeof Archify.semanticLens.clearPreview === 'function') Archify.semanticLens.clearPreview();
        if (Archify.semanticLens && Archify.semanticLens.isOpen()) Archify.semanticLens.close({ restoreFocus: false });
        syncRouteShareItem();
        syncReachShareItem();
        syncToolbarBottom();
        window.addEventListener('scroll', syncToolbarBottom, { passive: true });
        window.addEventListener('resize', syncToolbarBottom);
        menu.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
        var available = items().filter(function (i) { return !i.hidden && !i.disabled; });
        var target = focusLast ? available[available.length - 1] : available[0];
        if (target) target.focus();
      }
      function close(restoreFocus) {
        window.removeEventListener('scroll', syncToolbarBottom);
        window.removeEventListener('resize', syncToolbarBottom);
        menu.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
        var origin = shortcutOrigin;
        shortcutOrigin = null;
        if (!restoreFocus) return;
        // The E shortcut can be used while the toolbar is offscreen.
        if (origin && origin !== document.body && origin.isConnected && !origin.disabled) {
          var rect = origin.getBoundingClientRect();
          if (rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight &&
              rect.right > 0 && rect.left < innerWidth && getComputedStyle(origin).visibility === 'visible') {
            origin.focus({ preventScroll: true });
            if (document.activeElement === origin) return;
          }
        }
        btn.focus({ preventScroll: true });
      }
      function isOpen() { return menu.classList.contains('open'); }

      document.getElementById('edit-patch').addEventListener('click', function () {
        var json = JSON.stringify(Archify.directEdit.patch(), null, 2) + '\n';
        download(new Blob([json], { type: 'application/json' }), diagramFilename() + '.patch.json');
      });

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (isOpen()) close(false);
        else open();
      });
      // APG menu-button pattern: ArrowDown/ArrowUp on the trigger opens the menu.
      btn.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!isOpen()) open(e.key === 'ArrowUp');
        }
      });
      document.addEventListener('click', function (e) {
        if (!menu.contains(e.target) && e.target !== btn) close(false);
      });

      // Keyboard navigation inside the menu.
      //   Menu items: Up/Down, Home/End.
      //   Esc closes + restores focus to the opener; Tab closes.
      menu.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
        if (e.key === 'Tab')    { close(false); return; }
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;

        var available = items().filter(function (i) { return !i.hidden && !i.disabled; });
        var current = available.indexOf(document.activeElement);
        switch (e.key) {
          case 'ArrowDown':
            e.preventDefault();
            if (available.length) available[(current + 1 + available.length) % available.length].focus();
            break;
          case 'ArrowUp':
            e.preventDefault();
            if (available.length) available[(current - 1 + available.length) % available.length].focus();
            break;
          case 'Home':
            e.preventDefault();
            if (available[0]) available[0].focus();
            break;
          case 'End':
            e.preventDefault();
            if (available.length) available[available.length - 1].focus();
            break;
        }
      });

      function runExport(format) {
        if (['svg', 'svg-light', 'svg-dark', 'png', 'jpeg', 'webp', 'excalidraw', 'webm', 'gif'].indexOf(format) === -1) {
          return Promise.reject(exportError('viewer.export.unsupported'));
        }
        var base = diagramFilename();
        var svgTheme = format === 'svg' ? 'auto' :
          format === 'svg-light' ? 'light' :
          format === 'svg-dark' ? 'dark' : null;
        close(true);
        clearExportReceipt();
        if (format === 'webm') toast(viewerText('viewer.export.recording'));
        if (format === 'gif') toast(viewerText('viewer.export.encodingGif'));
        return (svgTheme
          ? Promise.resolve(serializeSvg(1, { theme: svgTheme })).then(function (d) {
              var blob = new Blob([d.svgString], { type: 'image/svg+xml;charset=utf-8' });
              recordExportReceipt('svg', blob, d.canonicalStateClean);
              download(blob, base + (svgTheme === 'auto' ? '' : '-' + svgTheme) + '.svg');
            })
          : format === 'excalidraw'
            ? Promise.resolve().then(function () { downloadExcalidraw(base); })
          : format === 'webm'
            ? recordWebm().then(function (blob) {
                document.documentElement.setAttribute('data-last-motion-bytes', String(blob.size));
                recordExportReceipt('webm', blob, true);
                download(blob, base + '.webm');
                toast(viewerText('viewer.export.downloadedWebm'));
              })
          : format === 'gif'
            ? exportGif().then(function (blob) {
                document.documentElement.setAttribute('data-last-motion-bytes', String(blob.size));
                recordExportReceipt('gif', blob, true);
                download(blob, base + '.gif');
                toast(viewerText('viewer.export.downloadedGif'));
              })
          : rasterize(format).then(function (blob) {
              recordExportReceipt(format, blob, true);
              download(blob, base + '.' + format);
            })
        ).catch(function (err) {
          console.error(err);
          var technicalMessage = err && err.message ? err.message : format;
          var message = exportMessage(err);
          document.documentElement.setAttribute('data-last-export-error-format', format);
          document.documentElement.setAttribute('data-last-export-error', technicalMessage);
          if (format === 'webm') {
            var motionItem = menu.querySelector('button[data-format="webm"]');
            if (motionItem) {
              motionItem.disabled = true;
              motionItem.title = viewerText('viewer.export.motionUnavailable');
              motionItem.style.opacity = '0.5';
            }
            toast(viewerText('viewer.export.webmUnavailable'));
            return;
          }
          if (format === 'gif') {
            var gifItem = menu.querySelector('button[data-format="gif"]');
            // A failed image load or draw is transient, so the item stays
            // usable and can be retried; it is disabled only when the browser
            // can no longer export GIF at all.
            if (gifItem && !canExportGif()) {
              gifItem.disabled = true;
              gifItem.title = viewerText('viewer.export.gifUnavailable');
              gifItem.style.opacity = '0.5';
            }
            toast(viewerText('viewer.export.gifUnavailable'));
            return;
          }
          toastError(viewerText('viewer.export.failed', { message: message }));
        });
      }

      function runRouteShareCard() {
        close(false);
        clearExportReceipt();
        var snapshot = Archify.routeProbe && Archify.routeProbe.exportSnapshot();
        var blobPromise = snapshot
          ? renderShareCard({ routeSnapshot: snapshot })
          : Promise.reject(exportError('viewer.export.routeRequired'));
        return blobPromise.then(function (blob) {
          recordExportReceipt('share-card', blob, false, { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT }, 'route', true);
          download(blob, diagramFilename() + '-route-share-card.png');
          toast(viewerText('viewer.export.downloadedRoute'));
          return blob;
        }).catch(function (err) {
          console.error(err);
          var technicalMessage = err && err.message ? err.message : 'share-card';
          var message = exportMessage(err);
          document.documentElement.setAttribute('data-last-export-error-format', 'share-card');
          document.documentElement.setAttribute('data-last-export-error', technicalMessage);
          toastError(viewerText('viewer.export.routeFailed', { message: message }));
        });
      }

      function runReachShareCard() {
        close(false);
        clearExportReceipt();
        var snapshot = Archify.focus && typeof Archify.focus.reachabilitySnapshot === 'function'
          ? Archify.focus.reachabilitySnapshot()
          : null;
        var blobPromise = snapshot
          ? renderShareCard({ reachSnapshot: snapshot })
          : Promise.reject(exportError('viewer.export.reachRequired'));
        return blobPromise.then(function (blob) {
          recordExportReceipt('share-card', blob, false, { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT }, 'reach', false, true);
          download(blob, diagramFilename() + '-' + snapshot.direction + '-reach-share-card.png');
          toast(viewerText('viewer.export.downloadedReach'));
          return blob;
        }).catch(function (err) {
          console.error(err);
          var technicalMessage = err && err.message ? err.message : 'share-card';
          var message = exportMessage(err);
          document.documentElement.setAttribute('data-last-export-error-format', 'share-card');
          document.documentElement.setAttribute('data-last-export-error', technicalMessage);
          toastError(viewerText('viewer.export.reachFailed', { message: message }));
        });
      }

      // A compact, machine-readable receipt for local QA and generated proof
      // galleries. It exposes no diagram contents, only the completed format,
      // byte count, and whether temporary viewer state was excluded.
      function recordExportReceipt(format, blob, canonical, dimensions, variant, routeStateClean, reachStateClean) {
        document.documentElement.setAttribute('data-last-export-format', format);
        document.documentElement.setAttribute('data-last-export-bytes', String(blob.size));
        document.documentElement.setAttribute('data-last-export-canonical', canonical ? 'true' : 'false');
        if (variant) {
          document.documentElement.setAttribute('data-last-export-variant', variant);
        } else {
          document.documentElement.removeAttribute('data-last-export-variant');
        }
        if (routeStateClean === true) {
          document.documentElement.setAttribute('data-last-export-route-state-clean', 'true');
        } else {
          document.documentElement.removeAttribute('data-last-export-route-state-clean');
        }
        if (reachStateClean === true) {
          document.documentElement.setAttribute('data-last-export-reach-state-clean', 'true');
        } else {
          document.documentElement.removeAttribute('data-last-export-reach-state-clean');
        }
        if (dimensions) {
          document.documentElement.setAttribute('data-last-export-width', String(dimensions.width));
          document.documentElement.setAttribute('data-last-export-height', String(dimensions.height));
        } else {
          document.documentElement.removeAttribute('data-last-export-width');
          document.documentElement.removeAttribute('data-last-export-height');
        }
      }

      function clearExportReceipt() {
        document.documentElement.removeAttribute('data-last-export-format');
        document.documentElement.removeAttribute('data-last-export-bytes');
        document.documentElement.removeAttribute('data-last-export-canonical');
        document.documentElement.removeAttribute('data-last-export-width');
        document.documentElement.removeAttribute('data-last-export-height');
        document.documentElement.removeAttribute('data-last-export-variant');
        document.documentElement.removeAttribute('data-last-export-route-state-clean');
        document.documentElement.removeAttribute('data-last-export-reach-state-clean');
        document.documentElement.removeAttribute('data-last-export-error-format');
        document.documentElement.removeAttribute('data-last-export-error');
      }

      function writePngToClipboard(blobPromise) {
        // WebKit requires ClipboardItem to be constructed synchronously inside
        // the user gesture. Chromium accepts the same pending Promise<Blob>;
        // engines that reject promise values fall back to an awaited Blob.
        try {
          return navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
        } catch (_) {
          return blobPromise.then(function (blob) {
            return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          });
        }
      }

      function runCopy() {
        close(true);
        clearExportReceipt();
        if (!canCopyImage()) {
          toastError(viewerText('viewer.export.clipboardUnsupported.short'));
          return;
        }
        var blobPromise = rasterize('png');
        return writePngToClipboard(blobPromise).then(function () {
          toast(viewerText('viewer.export.copiedPng'));
        }).catch(function (err) {
          console.error(err);
          toastError(viewerText('viewer.export.copyFailed', {
            message: exportMessage(err)
          }));
        });
      }

      menu.addEventListener('click', function (e) {
        var routeShareCardBtn = e.target.closest('button[data-action="route-share-card"]');
        if (routeShareCardBtn && !routeShareCardBtn.disabled && !routeShareCardBtn.hidden) { runRouteShareCard(); return; }

        var reachShareCardBtn = e.target.closest('button[data-action="reach-share-card"]');
        if (reachShareCardBtn && !reachShareCardBtn.disabled && !reachShareCardBtn.hidden) { runReachShareCard(); return; }

        var copyBtn = e.target.closest('button[data-action="copy"]');
        if (copyBtn && !copyBtn.disabled) { runCopy(); return; }

        var formatBtn = e.target.closest('button[data-format]');
        if (formatBtn && !formatBtn.disabled) { runExport(formatBtn.dataset.format); }
      });

      Archify.motion = { canRecord: canRecordMotion, recordWebm: recordWebm };
      Archify.gif = { canExport: canExportGif, exportGif: exportGif };
      Archify.exportMenu = {
        open: open,
        close: close,
        isOpen: isOpen,
        run: runExport,
        shareCard: rasterizeShareCard,
        downloadRouteShareCard: runRouteShareCard,
        downloadReachShareCard: runReachShareCard,
        syncRouteShare: syncRouteShareItem,
        syncReachShare: syncReachShareItem
      };

      // Auto-open on page load for demo/screenshot purposes: ?openExport=1
      // Wait for fonts (so the menu doesn't flash before typography lands)
      // and paint before opening. Fallback timeout for browsers without the
      // Font Loading API.
      try {
        if (new URLSearchParams(window.location.search).get('openExport') === '1') {
          var openWhenReady = function () {
            requestAnimationFrame(function () { requestAnimationFrame(open); });
          };
          if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(openWhenReady);
          } else {
            setTimeout(openWhenReady, 200);
          }
        }
      } catch (_) {}
    })();
