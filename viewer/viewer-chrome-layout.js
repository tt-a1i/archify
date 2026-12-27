    /* ============================================================
       Viewer Chrome Layout — keep HTML controls clear of the canonical SVG
       stage without changing authored geometry. The dock keeps its floating
       appearance while a small bottom stage rail becomes part of the reader
       budget whenever its zero-reserve position would enter the stage.
       ============================================================ */
    Archify.viewerChromeLayout = (function () {
      var html = document.documentElement;
      var toolbar = document.querySelector('.toolbar');
      var header = document.querySelector('.container > .header');
      var row = header && header.querySelector('.header-row');
      var title = row && row.querySelector('h1');
      var container = document.querySelector('.diagram-container');
      var svg = container && container.querySelector(':scope > svg');
      var nav = container && container.querySelector('.diagram-nav');
      var legend = svg && svg.querySelector('[data-legend]');
      var diagramType = svg && svg.dataset.diagramType;
      var canvas = diagramType === 'canvas';
      var architecture = diagramType === 'architecture' || (svg && !diagramType && svg.dataset.readerPrimaryText === '14');
      var workflow = diagramType === 'workflow' || (svg && !diagramType && !architecture &&
        Boolean(svg.querySelector('[data-composition-frame-kind="lane"]')));
      var sequence = diagramType === 'sequence' || (svg && !diagramType && svg.hasAttribute('data-sequence-column-fit'));
      var checkDiagramContent = architecture || workflow || sequence ||
        ['class', 'erd', 'tree'].includes(diagramType) ||
        (svg && !diagramType && svg.matches('[data-class-ui], [data-erd-ui], [data-tree-ui]'));
      var frame = 0;
      var settleFrame = 0;
      var reserve = 0;
      var railLatched = false;
      var probingBaseline = false;
      var probePromise = null;
      var baselineIntersectionArea = 0;
      var baselineStageGap = null;
      var restorableReserve = 0;
      var probeFallbackReserve = 0;
      var lastReceipt = null;
      var SAFE_GAP = 10;
      // One lift check per frame. If a dense stage exceeds the measurement
      // budget, keep the dock in its scrollable slot below the SVG.
      var MAX_DOCK_OBSTACLES = 512;
      // 13-menus.css switches to the mobile toolbar at max-width: 720px.
      var MOBILE_MAX_WIDTH = 720;
      // Keep room for a line of twelve full-width characters before stacking.
      var MIN_TITLE_EM = 12;

      function fitHeader() {
        if (!toolbar || !title || window.innerWidth <= MOBILE_MAX_WIDTH) return;
        var tools = toolbar.getBoundingClientRect();
        if (!usable(tools)) return;
        var headerRect = header.getBoundingClientRect();
        var gap = parseFloat(window.getComputedStyle(row).columnGap);
        var space = Math.max(0, Math.ceil(headerRect.right - tools.left + gap));
        // Keep the CSS fallback as a floor for stacking, even when the toolbar is above the title.
        var defaultSpace = Number(window.getComputedStyle(header).getPropertyValue('--archify-toolbar-reserve-rem'))
          * parseFloat(window.getComputedStyle(html).fontSize);
        // The fit-content row includes the dot, gaps and any localized preset badge.
        var extras = row.getBoundingClientRect().width - title.getBoundingClientRect().width;
        var minimum = MIN_TITLE_EM * parseFloat(window.getComputedStyle(title).fontSize) + extras;
        var stack = header.clientWidth - Math.max(defaultSpace, space) < minimum;
        header.style.setProperty('--archify-toolbar-space', space + 'px');
        header.style.setProperty('--archify-toolbar-height', tools.height + 'px');
        header.toggleAttribute('data-toolbar-above', stack);
      }

      function visible(element) {
        if (!element || element.hidden) return false;
        var style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      }
      function usable(rect) {
        return Boolean(rect && rect.width > 0 && rect.height > 0);
      }
      function intersectionArea(a, b) {
        var width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        var height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        return width * height;
      }
      function protectedStageRect() {
        if (!svg) return null;
        var rect = svg.getBoundingClientRect();
        var transform = '';
        try { transform = window.getComputedStyle(svg).transform || ''; } catch (_) {}
        var scaleX = 1;
        var scaleY = 1;
        var translateX = 0;
        var translateY = 0;
        var matrix = transform.match(/^matrix\(([^)]+)\)$/);
        var matrix3d = transform.match(/^matrix3d\(([^)]+)\)$/);
        if (matrix) {
          var values = matrix[1].split(',').map(Number);
          if (values.length === 6 && values.every(Number.isFinite)) {
            scaleX = Math.abs(values[0]) || 1;
            scaleY = Math.abs(values[3]) || 1;
            translateX = values[4];
            translateY = values[5];
          }
        } else if (matrix3d) {
          var values3d = matrix3d[1].split(',').map(Number);
          if (values3d.length === 16 && values3d.every(Number.isFinite)) {
            scaleX = Math.abs(values3d[0]) || 1;
            scaleY = Math.abs(values3d[5]) || 1;
            translateX = values3d[12];
            translateY = values3d[13];
          }
        }
        var width = rect.width / scaleX;
        var height = rect.height / scaleY;
        var left = rect.left - translateX;
        var top = rect.top - translateY;
        return {
          x: left,
          y: top,
          left: left,
          top: top,
          right: left + width,
          bottom: top + height,
          width: width,
          height: height
        };
      }
      function eligible() {
        return Boolean(
          container && svg && nav &&
          window.innerWidth > MOBILE_MAX_WIDTH &&
          html.getAttribute('data-embed') !== 'true' &&
          (!window.matchMedia || !window.matchMedia('print').matches) &&
          visible(nav)
        );
      }
      function cameraAtBaseline() {
        var scale = Number(svg && svg.getAttribute('data-view-scale'));
        return !Number.isFinite(scale) || Math.abs(scale - 1) < 0.001;
      }
      function writeReserve(next, options) {
        options = options || {};
        next = Math.max(0, Math.ceil(next));
        if (Math.abs(next - reserve) < 1) return false;
        reserve = next;
        if (reserve) {
          if (options.remember !== false) restorableReserve = reserve;
          container.style.setProperty('--archify-nav-reserve', reserve + 'px');
          container.setAttribute('data-nav-stage-rail', 'true');
          html.setAttribute('data-nav-stage-rail', 'true');
        } else {
          container.style.removeProperty('--archify-nav-reserve');
          container.removeAttribute('data-nav-stage-rail');
          html.removeAttribute('data-nav-stage-rail');
        }
        if (Archify.readerLayout && typeof Archify.readerLayout.schedule === 'function') {
          Archify.readerLayout.schedule();
        }
        if (options.quiet !== true) {
          if (settleFrame) cancelAnimationFrame(settleFrame);
          settleFrame = requestAnimationFrame(function () {
            settleFrame = 0;
            schedule();
          });
        }
        return true;
      }
      function clear(options) {
        options = options || {};
        railLatched = false;
        if (options.preserveBaseline !== true) {
          baselineIntersectionArea = 0;
          baselineStageGap = null;
          restorableReserve = 0;
        }
        writeReserve(0, { quiet: probingBaseline });
        lastReceipt = {
          eligible: false,
          active: false,
          reserve: 0,
          gap: SAFE_GAP,
          baselineStageGap: null,
          stageGap: null,
          stageIntersectionArea: 0,
          baselineIntersectionArea: 0,
          intersectionArea: 0
        };
        return lastReceipt;
      }
      /* When the stage runs below the viewport, the dock lifts to the viewport
         floor so its controls stay reachable while reading. Stage-rail
         decisions and receipts use its resting position, so the lift never
         feeds back into layout. */
      var lift = 0;
      var liftFrame = 0;
      function restingNavRect() {
        var rect = nav.getBoundingClientRect();
        if (!lift) return rect;
        return { x: rect.x, y: rect.y + lift, left: rect.left, right: rect.right, top: rect.top + lift, bottom: rect.bottom + lift, width: rect.width, height: rect.height };
      }
      function segmentReachesDock(start, end, rect, margin) {
        var entry = 0;
        var exit = 1;
        var limits = [[rect.left, rect.right], [rect.top, rect.bottom]];
        for (var axis = 0; axis < 2; axis += 1) {
          var lo = limits[axis][0] - margin;
          var hi = limits[axis][1] + margin;
          var change = end[axis] - start[axis];
          if (!change) {
            if (start[axis] < lo || start[axis] > hi) return false;
            continue;
          }
          var a = (lo - start[axis]) / change;
          var b = (hi - start[axis]) / change;
          entry = Math.max(entry, Math.min(a, b));
          exit = Math.min(exit, Math.max(a, b));
          if (entry > exit) return false;
        }
        return true;
      }
      function visibleDiagramContent(element) {
        // Detail levels can hide the entire label group while its children still have bounds.
        for (var part = element; part; part = part.parentElement) {
          var style = window.getComputedStyle(part);
          if (part.hasAttribute('hidden') || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
          if (part === svg) break;
        }
        return true;
      }
      function coversDiagram(dock, amount) {
        var lifted = { left: dock.left, right: dock.right, top: dock.top - amount, bottom: dock.bottom - amount };
        // A lifted dock can reach the legend even when its resting slot is clear.
        if (visible(legend) && intersectionArea(lifted, legend.getBoundingClientRect())) return true;
        if (canvas) return intersectionArea(lifted, protectedStageRect()) > 0;
        if (!checkDiagramContent) return false;
        if (!intersectionArea(lifted, protectedStageRect())) return false;
        // Measure cards and labels, leaving empty lanes and segments available.
        // Sequence activation bars have their own masks at the SVG root.
        var content = svg.querySelectorAll(architecture
          ? 'g[data-node-id], g[data-edge-from] > rect, [data-boundary-label]'
          : 'g[data-node-id] > rect, g[data-edge-from] rect, text' + (sequence ? ', :scope > rect.c-mask' : ''));
        if (content.length > MAX_DOCK_OBSTACLES) return true;
        if (Array.prototype.some.call(content, function (element) {
          return intersectionArea(lifted, element.getBoundingClientRect()) > 0 && visibleDiagramContent(element);
        })) return true;
        // Sequence puts the endpoints on the message group. Transparent
        // hit targets copy the route points but omit data-edge-from.
        var routes = svg.querySelectorAll(architecture
          ? 'path[data-composition-points]'
          : 'path[data-edge-from][data-composition-points], g[data-edge-from] path[data-composition-points]');
        if (content.length + routes.length > MAX_DOCK_OBSTACLES) return true;
        return Array.prototype.some.call(routes, function (edge) {
          var matrix = edge.getScreenCTM();
          if (!matrix) return false;
          var scale = Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
          var stroke = Number(edge.getAttribute('stroke-width')) || 1.5;
          var pad = Math.max(8, stroke / 2) * scale;
          var points = edge.dataset.compositionPoints.split(';').map(function (point) {
            var coords = point.split(',').map(Number);
            return [matrix.a * coords[0] + matrix.c * coords[1] + matrix.e, matrix.b * coords[0] + matrix.d * coords[1] + matrix.f];
          });
          var reachesDock = points.slice(1).some(function (end, index) {
            var start = points[index];
            // On short approaches a wide arrowhead can extend past the
            // last corner. Include that overhang as well as the stroke.
            var margin = index === points.length - 2 && edge.hasAttribute('marker-end')
              ? Math.max(pad, 3.5 * stroke * scale, 9 * stroke * scale - Math.hypot(end[0] - start[0], end[1] - start[1]))
              : pad;
            return segmentReachesDock(start, end, lifted, margin);
          });
          return reachesDock && visibleDiagramContent(edge);
        });
      }
      function updateLift() {
        liftFrame = 0;
        var next = 0;
        if (eligible()) {
          var rest = restingNavRect();
          var box = container.getBoundingClientRect();
          next = Math.round(Math.max(0, Math.min(rest.bottom - (window.innerHeight - 16), rest.top - box.top - 16)));
          if (next && coversDiagram(rest, next)) next = 0;
        }
        if (next === lift) return;
        lift = next;
        if (lift) container.style.setProperty('--archify-dock-lift', lift + 'px');
        else container.style.removeProperty('--archify-dock-lift');
      }
      function scheduleLift() {
        if (!liftFrame) liftFrame = requestAnimationFrame(updateLift);
      }
      function measure() {
        frame = 0;
        fitHeader();
        scheduleLift();
        if (probingBaseline) return null;
        if (!eligible()) return clear({ preserveBaseline: !cameraAtBaseline() });

        /* Camera transforms enlarge and translate authored paint inside the
           fixed, clipped root SVG viewport. They must not redefine the
           reader's baseline rail.
           Restore that baseline after temporary mobile/embed/print states.
           Camera Reset preserves the established rail while viewport, mode,
           and content changes remain responsible for baseline reprobes. */
        if (!cameraAtBaseline()) {
          if (reserve === 0 && restorableReserve > 0) {
            if (writeReserve(restorableReserve)) return null;
          }
          var cameraNavRect = restingNavRect();
          var cameraLegendRect = visible(legend) ? legend.getBoundingClientRect() : null;
          var cameraStageRect = protectedStageRect();
          var cameraIntersectionArea = usable(cameraLegendRect) && intersectionArea(cameraNavRect, cameraStageRect) > 0
            ? intersectionArea(cameraNavRect, cameraLegendRect)
            : 0;
          lastReceipt = {
            eligible: true,
            active: reserve > 0,
            reserve: reserve,
            gap: SAFE_GAP,
            baselineStageGap: baselineStageGap == null ? null : Math.round(baselineStageGap * 100) / 100,
            stageGap: Math.round((cameraNavRect.top - cameraStageRect.bottom) * 100) / 100,
            stageIntersectionArea: Math.round(intersectionArea(cameraNavRect, cameraStageRect) * 100) / 100,
            baselineIntersectionArea: Math.round(baselineIntersectionArea * 100) / 100,
            intersectionArea: Math.round(cameraIntersectionArea * 100) / 100
          };
          return lastReceipt;
        }

        var navRect = restingNavRect();
        var legendRect = visible(legend) ? legend.getBoundingClientRect() : null;
        var stageRect = protectedStageRect();
        if (!usable(navRect) || !usable(stageRect)) return clear();

        var actualIntersectionArea = usable(legendRect) ? intersectionArea(navRect, legendRect) : 0;
        var stageGap = navRect.top - stageRect.bottom;
        if (!railLatched && reserve === 0) {
          baselineIntersectionArea = actualIntersectionArea;
          baselineStageGap = stageGap;
          if (stageGap < SAFE_GAP) {
            railLatched = true;
            if (writeReserve(Math.max(0, SAFE_GAP - stageGap))) return null;
          }
        } else if (railLatched && reserve > 0 && stageGap < SAFE_GAP) {
          /* Keep the decision latched while Adaptive Reader incorporates the
             rail. Presentation and rounded layout values can require one
             bounded follow-up before the full stage gap is established. */
          var remaining = Math.max(1, SAFE_GAP - stageGap);
          if (writeReserve(reserve + remaining)) return null;
        }

        navRect = restingNavRect();
        legendRect = visible(legend) ? legend.getBoundingClientRect() : null;
        stageRect = protectedStageRect();
        stageGap = navRect.top - stageRect.bottom;
        lastReceipt = {
          eligible: true,
          active: reserve > 0,
          reserve: reserve,
          gap: SAFE_GAP,
          baselineStageGap: baselineStageGap == null ? null : Math.round(baselineStageGap * 100) / 100,
          stageGap: Math.round(stageGap * 100) / 100,
          stageIntersectionArea: Math.round(intersectionArea(navRect, stageRect) * 100) / 100,
          baselineIntersectionArea: Math.round(baselineIntersectionArea * 100) / 100,
          intersectionArea: Math.round((usable(legendRect) ? intersectionArea(navRect, legendRect) : 0) * 100) / 100
        };
        return lastReceipt;
      }
      function reprobe() {
        if (probingBaseline) return probePromise || Promise.resolve(false);
        if (!cameraAtBaseline()) {
          schedule();
          return Promise.resolve(false);
        }
        if (!reserve && !railLatched && !restorableReserve) {
          schedule();
          return Promise.resolve(false);
        }
        probeFallbackReserve = restorableReserve || reserve;
        probingBaseline = true;
        railLatched = false;
        baselineIntersectionArea = 0;
        baselineStageGap = null;
        restorableReserve = 0;
        writeReserve(0, { quiet: true });
        var readerReady = Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function'
          ? Archify.readerLayout.whenStable().catch(function () {})
          : Promise.resolve();
        probePromise = readerReady.then(function () {
          probingBaseline = false;
          probePromise = null;
          if (!cameraAtBaseline() && probeFallbackReserve > 0) {
            restorableReserve = probeFallbackReserve;
          }
          probeFallbackReserve = 0;
          schedule();
          return true;
        });
        return probePromise;
      }
      function schedule() {
        if (frame) return;
        frame = requestAnimationFrame(measure);
      }
      function stableSnapshot() {
        var containerRect = container ? container.getBoundingClientRect() : { width: 0, height: 0 };
        var navRect = nav ? restingNavRect() : { top: 0, left: 0 };
        var legendRect = legend ? legend.getBoundingClientRect() : { top: 0, left: 0 };
        return [
          reserve,
          lift,
          Math.round(containerRect.width * 100) / 100,
          Math.round(containerRect.height * 100) / 100,
          Math.round(navRect.left * 100) / 100,
          Math.round(navRect.top * 100) / 100,
          Math.round(legendRect.left * 100) / 100,
          Math.round(legendRect.top * 100) / 100,
          railLatched ? 'latched' : 'clear',
          lastReceipt ? lastReceipt.stageGap : ''
        ].join('|');
      }
      function layoutPending() { return Boolean(frame || settleFrame || liftFrame || probingBaseline); }
      function whenStable() {
        return Archify.waitForStableLayout({
          schedule: schedule,
          pending: layoutPending,
          snapshot: stableSnapshot,
          timeoutMessage: 'Viewer chrome layout did not reach stable dimensions.'
        });
      }
      archifyLayoutOwners.viewerChrome = { schedule: schedule, pending: layoutPending, snapshot: stableSnapshot };

      window.addEventListener('resize', reprobe, { passive: true });
      window.addEventListener('scroll', scheduleLift, { passive: true });
      window.addEventListener('load', schedule, { once: true });
      window.addEventListener('beforeprint', schedule);
      window.addEventListener('afterprint', reprobe);
      // Font readiness changes measurement, not viewport mode: schedule a
      // flush instead of dropping the rail for several painted frames.
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule).catch(function () {});
      if (typeof ResizeObserver === 'function') {
        var resizeObserver = new ResizeObserver(schedule);
        [toolbar, header, nav, svg, legend].forEach(function (element) { if (element) resizeObserver.observe(element); });
        // Camera zoom changes outer page flow without changing intrinsic SVG
        // size. Follow that box for dock placement, independently of scrolling
        // and the baseline stage-rail measurement.
        new ResizeObserver(scheduleLift).observe(container);
      }
      if (typeof MutationObserver === 'function') {
        var lastPreset = html.getAttribute('data-preset');
        var contentObserver = new MutationObserver(function (records) {
          // A theme switch or a same-value preset write changes paint, not the
          // stage geometry. Reprobing drops the bottom rail for several
          // painted frames and makes the diagram jump (#1178).
          var currentPreset = html.getAttribute('data-preset');
          var presetChanged = currentPreset !== lastPreset;
          lastPreset = currentPreset;
          var viewerModeChanged = records.some(function (record) {
            if (record.target !== html || record.attributeName === 'data-theme') return false;
            if (record.attributeName === 'data-preset') return presetChanged;
            return true;
          });
          if (viewerModeChanged) reprobe();
          else schedule();
        });
        if (legend) contentObserver.observe(legend, { attributes: true, childList: true, subtree: true });
        contentObserver.observe(html, {
          attributes: true,
          attributeFilter: ['data-embed', 'data-present', 'data-preset', 'data-theme']
        });
      }
      schedule();

      return {
        measure: measure,
        schedule: schedule,
        reprobe: reprobe,
        whenStable: whenStable,
        stageRect: protectedStageRect,
        dockRect: function () { return nav ? restingNavRect() : null; },
        active: function () { return reserve > 0; },
        receipt: function () { return lastReceipt || measure(); }
      };
    })();
