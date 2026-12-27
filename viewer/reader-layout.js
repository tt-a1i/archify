    Archify.readerLayout = (function () {
      var html = document.documentElement;
      var body = document.body;
      var shell = document.querySelector('.container');
      var diagram = document.querySelector('.diagram-container');
      var svg = diagram && diagram.querySelector(':scope > svg');
      var legend = svg && svg.querySelector('[data-legend]');
      var header = shell && shell.querySelector('.header');
      var cards = shell && shell.querySelector('.cards');
      var viewBox = svg && svg.viewBox && svg.viewBox.baseVal;
      var ratio = viewBox && viewBox.height > 0 ? viewBox.width / viewBox.height : 0;
      var readerFit = svg && svg.getAttribute('data-reader-fit');
      var canvasMode = svg && svg.getAttribute('data-diagram-type') === 'canvas';
      var fitCards = svg && svg.hasAttribute('data-reader-fit-cards');
      var widthFirstReading = readerFit === 'width-first';
      var automaticSequence = widthFirstReading && svg.hasAttribute('data-sequence-column-fit');
      var automaticLifecycle = widthFirstReading && svg.hasAttribute('data-lifecycle-layout');
      var readingScroll = widthFirstReading;
      var measuredHeightFit = readerFit === 'intrinsic-height' || widthFirstReading || canvasMode;
      var frame = 0;
      var settleFrame = 0;
      var lastWidth = 0;
      var automaticAreaHeight = 0;
      // Widest reader the overflow settle has accepted for this viewport (0 =
      // uncapped). Card copy rewraps as the reader narrows, so recomputing
      // from fixed heights alone would widen again and oscillate; only a
      // resize lifts the cap.
      var settledCap = 0;
      var sequenceShellFloor = 0;
      var WIDE_RATIO = 1.55;
      var MIN_DESKTOP_WIDTH = 1024;
      var MIN_READER_WIDTH = 960;
      var MAX_READER_WIDTH = 1920;
      var MAX_AUTOMATIC_SCALE = 1.5;
      var MIN_PROJECTED_NODE_TEXT_PX = 6;
      var declaredMinimumText = svg ? parseFloat(svg.getAttribute('data-reader-min-text') || '') : null;
      var requestedMinimumText = Number.isFinite(declaredMinimumText)
        ? Math.max(MIN_PROJECTED_NODE_TEXT_PX, declaredMinimumText)
        : MIN_PROJECTED_NODE_TEXT_PX;
      var declaredPrimaryText = svg ? parseFloat(svg.getAttribute('data-reader-primary-text') || '') : null;
      var SAFE_BOTTOM_GAP = 12;
      // The optional right rail uses spare width for notes.
      var RAIL_MIN_VIEWPORT = 1280;
      var RAIL_WIDTH = 288;
      var RAIL_GAP = 20;
      // A default rail must leave primary node labels comfortably readable;
      // otherwise it starts collapsed and the reader can still open it.
      var RAIL_COMFORT_PRIMARY_PX = 12;
      var railPanel = shell && shell.querySelector('.reader-rail');
      var feedback = document.querySelector('.page-feedback');
      var railReveal = document.getElementById('rail-reveal');
      var railCollapse = document.getElementById('rail-collapse');
      var railPlacement = document.getElementById('rail-placement');
      var RAIL_COLLAPSED_KEY = 'archify-rail-collapsed';
      var RAIL_PLACEMENT_KEY = 'archify-rail-placement';
      // Memory is the page's source of truth; storage only carries the choice
      // to later artifacts, so a blocked or full localStorage cannot freeze it.
      var preferences = Object.create(null);
      function readPreference(key) {
        if (key in preferences) return preferences[key];
        try { return localStorage.getItem(key); } catch (_) { return null; }
      }
      function writePreference(key, value) {
        preferences[key] = value;
        try { localStorage.setItem(key, value); } catch (_) {}
      }

      if (diagram && ratio >= WIDE_RATIO) {
        diagram.setAttribute('data-wide-diagram', 'true');
        html.setAttribute('data-diagram-shape', 'wide');
      }

      function number(value) {
        var parsed = parseFloat(value);
        return Number.isFinite(parsed) ? parsed : 0;
      }
      function visible(element) {
        return Boolean(element && !element.hidden && window.getComputedStyle(element).display !== 'none');
      }
      function outerHeight(element) {
        if (!visible(element)) return 0;
        var style = window.getComputedStyle(element);
        return element.getBoundingClientRect().height + number(style.marginTop) + number(style.marginBottom);
      }
      // Smallest scale that keeps node text at the requested floor and
      // context relationship labels readable. A declared wide reader holds
      // relationship labels to the requested floor too; every other reader
      // still keeps them at the 6px hard floor the browser gate enforces, so
      // a first-screen fit can never push them below it.
      function minimumReadableScale() {
        var nodeMinimum = null;
        var edgeMinimum = null;
        var selectors = canvasMode
          ? 'text, tspan'
          : 'text[data-node-label], text[data-boundary-label], text[data-detail="context"], g[data-detail="context"] text';
        Array.from(svg.querySelectorAll(selectors)).forEach(function (text) {
          if (text.getAttribute('data-detail') === 'fine' || text.closest('[data-detail="fine"]')) return;
          if (canvasMode) {
            if (text.getAttribute('data-decoration') === 'true' || text.closest('[data-decoration="true"]')) return;
            var hasDirectText = Array.prototype.some.call(text.childNodes, function (c) {
              return c.nodeType === 3 && (c.nodeValue || '').trim().length > 0;
            });
            if (!hasDirectText) return;
          }
          var sourceFontPx = parseFloat(text.getAttribute('font-size') || window.getComputedStyle(text).fontSize || '');
          if (!Number.isFinite(sourceFontPx)) return;
          if (canvasMode) {
            nodeMinimum = nodeMinimum == null ? sourceFontPx : Math.min(nodeMinimum, sourceFontPx);
            return;
          }
          var primary = text.hasAttribute('data-node-label') || text.hasAttribute('data-boundary-label');
          var context = text.getAttribute('data-detail') === 'context' || Boolean(text.closest('g[data-detail="context"]'));
          if (!primary && context && text.closest('[data-edge-from][data-edge-to]')) {
            edgeMinimum = edgeMinimum == null ? sourceFontPx : Math.min(edgeMinimum, sourceFontPx);
          } else if (primary || text.closest('[data-node-id]')) {
            nodeMinimum = nodeMinimum == null ? sourceFontPx : Math.min(nodeMinimum, sourceFontPx);
          }
        });
        var edgeTarget = measuredHeightFit && ratio >= WIDE_RATIO && Number.isFinite(declaredMinimumText)
          ? requestedMinimumText
          : MIN_PROJECTED_NODE_TEXT_PX;
        var scale = 0;
        if (nodeMinimum != null) scale = Math.max(scale, requestedMinimumText / nodeMinimum);
        if (edgeMinimum != null) scale = Math.max(scale, edgeTarget / edgeMinimum);
        return scale > 0 ? Math.min(1, scale) : 1;
      }
      var sourcePrimary = null;
      if (svg) Array.from(svg.querySelectorAll('text[data-node-label]')).forEach(function (text) {
        var size = parseFloat(text.getAttribute('font-size') || '');
        if (Number.isFinite(size) && size > 0) sourcePrimary = sourcePrimary == null ? size : Math.max(sourcePrimary, size);
      });
      // SVG width at which the largest node label renders at targetPx. Every
      // renderer writes label font sizes, so the rail comfort check works for
      // all diagram types; only the renderer-declared floor needs metadata.
      function labelWidth(targetPx) {
        return sourcePrimary == null || !viewBox ? 0 : viewBox.width * targetPx / sourcePrimary;
      }
      function primaryReadingWidth() {
        if (!measuredHeightFit || !Number.isFinite(declaredPrimaryText) || declaredPrimaryText <= 0) return 0;
        // Primary labels should remain comfortable to read when cards or
        // auxiliary rows make a one-screen fit too small. Ordinary page
        // scroll preserves that reading size; viewport width still caps it.
        // A long title may already use a smaller fitted font. Preserve that
        // hierarchy rather than enlarging every other node to compensate.
        return labelWidth(declaredPrimaryText);
      }
      function eligible() {
        return Boolean(
          shell && diagram && svg && (ratio >= WIDE_RATIO || measuredHeightFit) &&
          window.innerWidth >= MIN_DESKTOP_WIDTH &&
          html.getAttribute('data-embed') !== 'true' &&
          html.getAttribute('data-present') !== 'true' &&
          (!window.matchMedia || !window.matchMedia('print').matches)
        );
      }
      function resetWidthLimits() {
        settledCap = 0;
        sequenceShellFloor = 0;
      }
      function clear() {
        html.style.removeProperty('--archify-reader-width');
        html.style.removeProperty('--archify-diagram-max-width');
        html.style.removeProperty('--archify-diagram-min-height');
        html.removeAttribute('data-reader-area');
        html.removeAttribute('data-reader-narrow');
        html.removeAttribute('data-reader-layout');
        html.removeAttribute('data-reader-overflow');
        setRail(false);
        lastWidth = 0;
        automaticAreaHeight = 0;
        resetWidthLimits();
        clearLegend();
      }
      function clearLegend() {
        if (!legend || !legend.hasAttribute('data-reader-legend-corner')) return;
        legend.removeAttribute('data-reader-legend-corner');
        legend.style.removeProperty('--archify-reader-legend-transform');
      }
      // Keep the original legend in its SVG: renderer hover/focus selectors and
      // canonical export still own that same group. Ordinary capped reading
      // and fitted automatic sequences borrow the outer corner at 25–100%.
      function syncLegend() {
        var cameraScale = Number(svg && svg.getAttribute('data-view-scale')) || 1;
        var cornerReading = html.getAttribute('data-reader-area') === 'true' || automaticSequence && !readingScroll;
        if (!legend || !eligible() || !cornerReading || cameraScale > 1.001) {
          clearLegend();
          return;
        }
        var box = legend.getBBox();
        var parentMatrix = legend.parentNode.getScreenCTM();
        if (!parentMatrix || !box.width || !box.height) {
          clearLegend();
          return;
        }
        var rect = diagram.getBoundingClientRect();
        var style = window.getComputedStyle(diagram);
        var scale = Math.min(svg.clientWidth / viewBox.width, svg.clientHeight / viewBox.height);
        if (!Number.isFinite(scale) || scale <= 0) {
          clearLegend();
          return;
        }
        var left = rect.left + number(style.borderLeftWidth) + number(style.paddingLeft);
        var right = rect.right - number(style.borderRightWidth) - number(style.paddingRight);
        var bottom = rect.bottom - number(style.borderBottomWidth) - number(style.paddingBottom);
        var top = bottom - box.height * scale;
        var nav = diagram.querySelector('.diagram-nav');
        var navRect = visible(nav) ? nav.getBoundingClientRect() : null;
        // Long or multi-row legends retain their canonical position if the
        // spare corner cannot hold them clear of the dock and content area.
        if (left + box.width * scale > right || top < rect.top + number(style.paddingTop) + number(style.borderTopWidth) ||
            (navRect && left < navRect.right + 10 && left + box.width * scale > navRect.left - 10 &&
              top < navRect.bottom + 10 && bottom > navRect.top - 10)) {
          clearLegend();
          return;
        }
        var matrix = parentMatrix.inverse().translate(left, top).scale(scale).translate(-box.x, -box.y);
        var value = 'matrix(' + [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join(',') + ')';
        if (legend.style.getPropertyValue('--archify-reader-legend-transform') !== value) {
          legend.style.setProperty('--archify-reader-legend-transform', value);
        }
        if (!legend.hasAttribute('data-reader-legend-corner')) legend.setAttribute('data-reader-legend-corner', '');
      }
      // Rail modes: "true" docks beside the diagram, "collapsed" leaves only the
      // reveal control, "overlay" opens a drawer when docking would break the
      // readable floor, and "bottom" stacks notes and index below the diagram.
      function setRail(mode) {
        if (mode) {
          html.setAttribute('data-reader-rail', mode);
          html.style.setProperty('--archify-rail-width', RAIL_WIDTH + 'px');
          html.style.setProperty('--archify-rail-gap', RAIL_GAP + 'px');
        } else {
          html.removeAttribute('data-reader-rail');
          html.style.removeProperty('--archify-rail-width');
          html.style.removeProperty('--archify-rail-gap');
        }
        if (railReveal) railReveal.hidden = mode !== 'collapsed';
        if (railCollapse) {
          railCollapse.hidden = mode !== 'true' && mode !== 'overlay';
          railCollapse.setAttribute('aria-expanded', String(mode === 'true' || mode === 'overlay'));
        }
        if (railPlacement) {
          railPlacement.hidden = !mode || mode === 'collapsed' || (mode === 'bottom' && window.innerWidth < RAIL_MIN_VIEWPORT);
          railPlacement.setAttribute('data-placement', mode === 'bottom' ? 'bottom' : 'right');
          railPlacement.setAttribute('aria-label', viewerText(mode === 'bottom' ? 'viewer.rail.right' : 'viewer.rail.bottom'));
          railPlacement.title = railPlacement.getAttribute('aria-label');
        }
      }
      var outline = document.getElementById('node-outline');
      function hasCards() {
        return Boolean((cards && cards.children.length && !cards.hidden) || (outline && !outline.hidden));
      }
      function fitBottomCards() {
        return fitCards && html.getAttribute('data-reader-rail') === 'bottom' && visible(cards);
      }
      // The diagram can pass containment on its own when bottom notes or the
      // page colophon sit below the fold. First-screen card fitting is best effort.
      function belowFold() {
        return (html.getAttribute('data-reader-rail') === 'bottom' ? outerHeight(railPanel) : 0) +
          outerHeight(feedback);
      }
      // A docked rail may run past a short diagram down to the viewport floor,
      // so the index uses that space instead of scrolling inside the diagram's
      // height; it never pushes the page into overflow.
      function fitDockedRail() {
        if (html.getAttribute('data-reader-rail') !== 'true' || !railPanel) return;
        var top = railPanel.getBoundingClientRect().top + window.scrollY;
        var floor = window.innerHeight - number(window.getComputedStyle(body).paddingBottom) - top;
        html.style.setProperty('--archify-rail-max', Math.max(diagram.getBoundingClientRect().height, floor) + 'px');
      }
      function chromeMetrics() {
        var bodyStyle = window.getComputedStyle(body);
        var diagramStyle = window.getComputedStyle(diagram);
        var diagramTop = number(diagramStyle.paddingTop) + number(diagramStyle.borderTopWidth);
        return {
          bodyX: number(bodyStyle.paddingLeft) + number(bodyStyle.paddingRight),
          bodyY: number(bodyStyle.paddingTop) + number(bodyStyle.paddingBottom),
          diagramX: number(diagramStyle.paddingLeft) + number(diagramStyle.paddingRight) +
            number(diagramStyle.borderLeftWidth) + number(diagramStyle.borderRightWidth),
          diagramTop: diagramTop,
          diagramY: diagramTop + number(diagramStyle.paddingBottom) + number(diagramStyle.borderBottomWidth)
        };
      }
      function sequenceContentScale(chrome) {
        if (!legend || legend.hasAttribute('hidden')) return 0;
        var style = window.getComputedStyle(legend);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return 0;
        // getBBox ignores the temporary corner placement and camera transform.
        // Measure the stage origin in document coordinates, even when scrolled.
        var box = legend.getBBox();
        // Text hinting can move the same baseline by a fraction of a unit as
        // the SVG resizes. Snap it once in source units to avoid width jitter.
        var canonicalLegendBottom = Math.round(box.y + box.height - viewBox.y);
        if (!(box.width > 0 && box.height > 0 && canonicalLegendBottom > 0)) return 0;
        var diagramContentTop = diagram.getBoundingClientRect().top + window.scrollY + chrome.diagramTop;
        var available = window.innerHeight - diagramContentTop;
        if (available < canonicalLegendBottom) return 0;
        return Math.max(1, (available - SAFE_BOTTOM_GAP) / canonicalLegendBottom);
      }
      // `width` is the diagram's reading width. The page shell never narrows
      // below the desktop reader floor, so a narrow, tall diagram keeps a
      // usable header, toolbar, and controls; its SVG is centred instead.
      function applyWidth(width, minWidth) {
        var rounded = Math.max(Math.ceil(minWidth || 0), Math.round(width));
        var changed = Math.abs(rounded - lastWidth) >= 1;
        lastWidth = rounded;
        var chrome = chromeMetrics();
        var shellFloor = Math.min(MIN_READER_WIDTH, Math.max(0, window.innerWidth - chrome.bodyX));
        var shellWidth = Math.max(rounded, shellFloor, sequenceShellFloor);
        html.style.setProperty('--archify-reader-width', shellWidth + 'px');
        var railShare = html.getAttribute('data-reader-rail') === 'true' ? RAIL_WIDTH + RAIL_GAP : 0;
        var diagramWidth = Math.max(1, rounded - railShare - chrome.diagramX);
        // The SVG takes the narrower reading width. With first-screen cards,
        // let the stage follow that SVG's height and leave room for the notes.
        var automaticWidthCap = measuredHeightFit && viewBox && viewBox.width > 0
          ? viewBox.width * MAX_AUTOMATIC_SCALE : 0;
        var capped = automaticWidthCap > 0 && diagramWidth > automaticWidthCap;
        if (capped) diagramWidth = automaticWidthCap;
        // The natural SVG already includes the Lifecycle legend. Keep the
        // dock's measured padding, without centering a short run in empty space.
        var lifecycleFits = automaticLifecycle && diagramWidth / ratio + chrome.diagramY <= automaticAreaHeight;
        if (capped && !fitBottomCards() && !lifecycleFits) {
          html.style.setProperty('--archify-diagram-min-height', automaticAreaHeight + 'px');
          html.setAttribute('data-reader-area', 'true');
        } else {
          html.style.removeProperty('--archify-diagram-min-height');
          html.removeAttribute('data-reader-area');
        }
        if (diagramWidth < shellWidth - railShare - chrome.diagramX) {
          html.style.setProperty('--archify-diagram-max-width', diagramWidth + 'px');
          html.setAttribute('data-reader-narrow', 'true');
        } else {
          html.style.removeProperty('--archify-diagram-max-width');
          html.removeAttribute('data-reader-narrow');
        }
        html.setAttribute('data-reader-layout', 'adaptive');
        syncLegend();
        return changed;
      }
      function settleOverflow(minWidth) {
        if (settleFrame) cancelAnimationFrame(settleFrame);
        settleFrame = requestAnimationFrame(function () {
          settleFrame = 0;
          if (!eligible() || !lastWidth) return;
          fitDockedRail();
          var overflow = Math.max(
            document.documentElement.scrollHeight,
            document.body.scrollHeight
          ) - window.innerHeight - belowFold();
          // visual-check fails any page whose rounded-up height exceeds the
          // viewport, so even a 1px remainder must be reduced or declared.
          if (overflow > 0 && !readingScroll && lastWidth > Math.ceil(minWidth)) {
            applyWidth(Math.max(minWidth, lastWidth - overflow * ratio - 4), minWidth);
            settledCap = lastWidth;
            html.setAttribute('data-reader-overflow', 'reduced');
          } else if (overflow > 0) {
            html.setAttribute('data-reader-overflow', 'authored');
          } else {
            html.removeAttribute('data-reader-overflow');
          }
        });
      }
      function measure() {
        frame = 0;
        if (!eligible()) {
          clear();
          return null;
        }
        var chrome = chromeMetrics();
        var viewportCap = Math.max(0, window.innerWidth - chrome.bodyX);
        // Sequence first-screen fitting preserves source text sizes instead
        // of shrinking to the shared hard readability floor.
        var readableWidth = viewBox && viewBox.width > 0
          ? viewBox.width * (automaticSequence ? 1 : minimumReadableScale()) + chrome.diagramX
          : MIN_READER_WIDTH;
        var maxWidth = Math.min(MAX_READER_WIDTH, viewportCap);
        var readableMinimumWidth = automaticSequence || measuredHeightFit && ratio < WIDE_RATIO
          ? readableWidth
          : measuredHeightFit && ratio >= WIDE_RATIO && Number.isFinite(declaredMinimumText)
            ? Math.max(MIN_READER_WIDTH, readableWidth)
            : MIN_READER_WIDTH;
        var minWidth;
        if (automaticSequence) {
          minWidth = Math.min(readableMinimumWidth, maxWidth);
        } else if (measuredHeightFit && ratio < WIDE_RATIO) {
          minWidth = Math.min(readableMinimumWidth, viewportCap);
        } else if (measuredHeightFit && ratio >= WIDE_RATIO && Number.isFinite(declaredMinimumText)) {
          minWidth = Math.min(readableMinimumWidth, maxWidth);
        } else {
          minWidth = Math.min(readableMinimumWidth, viewportCap);
        }
        var primaryWidth = primaryReadingWidth();
        var railExtra = RAIL_WIDTH + RAIL_GAP;
        var mode = null;
        // Notes default below the diagram; the right rail is the reader's
        // opt-in and needs a wide viewport.
        if (hasCards() && (readPreference(RAIL_PLACEMENT_KEY) !== 'right' || window.innerWidth < RAIL_MIN_VIEWPORT)) {
          mode = 'bottom';
        } else if (hasCards()) {
          var fitsReadable = readableMinimumWidth + railExtra <= maxWidth;
          var comfortWidth = labelWidth(RAIL_COMFORT_PRIMARY_PX);
          var comfortable = fitsReadable && (!comfortWidth || comfortWidth + chrome.diagramX + railExtra <= maxWidth);
          var collapsedPreference = readPreference(RAIL_COLLAPSED_KEY);
          if (collapsedPreference === '1' || (collapsedPreference !== '0' && !comfortable)) mode = 'collapsed';
          else mode = fitsReadable ? 'true' : 'overlay';
        }
        // Height-fit families with notes below the fold may shrink to their
        // readable floor. Width-first families choose their reading width
        // below and retain page scrolling instead.
        if (mode === 'bottom') primaryWidth = 0;
        if (primaryWidth > 0) minWidth = Math.max(minWidth, Math.min(maxWidth, primaryWidth + chrome.diagramX));
        var docked = mode === 'true';
        setRail(mode);
        chrome = chromeMetrics();
        if (docked) minWidth = Math.min(maxWidth, minWidth + railExtra);
        // Keep the index outside the height budget. If cards need more room
        // than the readable width permits, they can continue below the fold.
        var stackedBelow = mode === 'bottom' || docked ? 0 : outerHeight(cards);
        if (fitBottomCards()) {
          minWidth = Math.max(minWidth, Math.min(maxWidth, readableWidth));
          stackedBelow = outerHeight(cards) + number(window.getComputedStyle(railPanel).marginTop);
        }
        var fixedHeight = chrome.bodyY + chrome.diagramY + SAFE_BOTTOM_GAP +
          outerHeight(header) + stackedBelow;
        var availableSvgHeight = Math.max(1, window.innerHeight - fixedHeight);
        var diagramChromeX = chrome.diagramX + (docked ? railExtra : 0);
        var desiredWidth = availableSvgHeight * ratio + diagramChromeX;
        // Compact automatic sequences fit the first screen without shrinking
        // their authored text. Longer sequences retain reading width and page
        // scroll; other width-first families keep their existing strategy.
        // Body and stage padding already bound the actual viewport. The
        // optional bottom gap may yield to the source-text floor; otherwise
        // a late header reflow can select an enlarged, scrolling diagram
        // even though its original size still fits the screen.
        var sourceWidth = readableWidth + (docked ? railExtra : 0);
        var sourceWidthFits = automaticSequence && sourceWidth <= maxWidth;
        var sequenceFits = sourceWidthFits && desiredWidth + SAFE_BOTTOM_GAP * ratio >= sourceWidth;
        readingScroll = widthFirstReading && !sequenceFits;
        if (readingScroll) {
          desiredWidth = maxWidth;
          // Let the dock and notes scroll when the canonical legend and all
          // messages above it can still fit at source size or larger.
          if (sourceWidthFits) {
            settledCap = 0;
            var maxContentScale = sequenceContentScale(chrome);
            if (maxContentScale >= 1) {
              // Keep the header wide through settling. Otherwise the title
              // can rewrap and alternate between full-stage and content fit.
              sequenceShellFloor = maxWidth;
              desiredWidth = Math.min(maxWidth, Math.floor(viewBox.width * maxContentScale + diagramChromeX));
            }
          }
        }
        // Only a binding enlargement cap needs a separate normal reader area.
        // Uncapped diagrams keep their existing natural height and Chrome fit.
        automaticAreaHeight = availableSvgHeight + chrome.diagramY;
        var width = Math.max(minWidth, Math.min(maxWidth, desiredWidth, settledCap || desiredWidth));
        applyWidth(width, minWidth);
        settleOverflow(minWidth);
        return {
          ratio: ratio,
          width: lastWidth,
          availableSvgHeight: Math.round(availableSvgHeight),
          fixedHeight: Math.round(fixedHeight)
        };
      }
      function schedule() {
        if (frame) return;
        frame = requestAnimationFrame(measure);
      }
      function stableSnapshot() {
        var shellRect = shell ? shell.getBoundingClientRect() : { width: 0, height: 0 };
        var diagramRect = diagram ? diagram.getBoundingClientRect() : { width: 0, height: 0 };
        return [
          lastWidth,
          html.getAttribute('data-reader-layout') || '',
          html.getAttribute('data-reader-overflow') || '',
          Math.ceil(document.documentElement.scrollWidth),
          Math.ceil(document.documentElement.scrollHeight),
          Math.ceil(document.body.scrollWidth),
          Math.ceil(document.body.scrollHeight),
          Math.round(shellRect.width * 100) / 100,
          Math.round(shellRect.height * 100) / 100,
          Math.round(diagramRect.width * 100) / 100,
          Math.round(diagramRect.height * 100) / 100,
          legend && legend.hasAttribute('data-reader-legend-corner') ? legend.style.getPropertyValue('--archify-reader-legend-transform') : ''
        ].join('|');
      }
      function layoutPending() { return Boolean(frame || settleFrame); }
      function whenStable() {
        return Archify.waitForStableLayout({
          schedule: schedule,
          pending: layoutPending,
          snapshot: stableSnapshot,
          timeoutMessage: 'Adaptive reader layout did not reach stable dimensions.'
        });
      }
      archifyLayoutOwners.reader = { schedule: schedule, pending: layoutPending, snapshot: stableSnapshot };

      window.addEventListener('resize', function () {
        resetWidthLimits();
        schedule();
      }, { passive: true });
      window.addEventListener('load', schedule, { once: true });
      window.addEventListener('beforeprint', clearLegend);
      window.addEventListener('afterprint', schedule);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule).catch(function () {});
      if (typeof ResizeObserver === 'function') {
        var resizeObserver = new ResizeObserver(schedule);
        [header, cards].forEach(function (element) { if (element) resizeObserver.observe(element); });
      }
      if (typeof MutationObserver === 'function') {
        var contentObserver = new MutationObserver(schedule);
        if (cards) contentObserver.observe(cards, { attributes: true, childList: true, subtree: true });
        contentObserver.observe(html, { attributes: true, attributeFilter: ['data-embed', 'data-present'] });
      }
      // Reader choices persist across artifacts; a resize-style remeasure
      // applies them without reloading.
      function chooseRail(key, value) {
        writePreference(key, value);
        resetWidthLimits();
        schedule();
      }
      function collapseRail() {
        chooseRail(RAIL_COLLAPSED_KEY, '1');
        if (railReveal) requestAnimationFrame(function () { try { railReveal.focus({ preventScroll: true }); } catch (_) {} });
      }
      if (railReveal) railReveal.addEventListener('click', function () { chooseRail(RAIL_COLLAPSED_KEY, '0'); });
      if (railCollapse) railCollapse.addEventListener('click', collapseRail);
      if (railPlacement) railPlacement.addEventListener('click', function () {
        var toBottom = html.getAttribute('data-reader-rail') !== 'bottom';
        if (!toBottom) writePreference(RAIL_COLLAPSED_KEY, '0');
        chooseRail(RAIL_PLACEMENT_KEY, toBottom ? 'bottom' : 'right');
      });
      document.addEventListener('keydown', function (event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' && html.getAttribute('data-reader-rail') === 'overlay') collapseRail();
      });
      document.addEventListener('pointerdown', function (event) {
        if (html.getAttribute('data-reader-rail') !== 'overlay' || !railPanel) return;
        if (!railPanel.contains(event.target) && !(railReveal && railReveal.contains(event.target))) chooseRail(RAIL_COLLAPSED_KEY, '1');
      });
      if (typeof ResizeObserver === 'function' && railPanel) new ResizeObserver(schedule).observe(railPanel);
      schedule();

      return {
        measure: measure,
        schedule: schedule,
        whenStable: whenStable,
        syncLegend: syncLegend,
        active: function () { return html.getAttribute('data-reader-layout') === 'adaptive'; },
        receipt: function () { return { ratio: ratio, width: lastWidth }; }
      };
    })();
