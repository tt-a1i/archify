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
      var fitCards = svg && svg.hasAttribute('data-reader-fit-cards');
      var widthFirstReading = readerFit === 'width-first';
      var automaticSequence = widthFirstReading && svg.hasAttribute('data-sequence-column-fit');
      var automaticLifecycle = widthFirstReading && svg.hasAttribute('data-lifecycle-layout');
      var readingScroll = widthFirstReading;
      var measuredHeightFit = readerFit === 'intrinsic-height' || widthFirstReading;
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
      var oneScreenRejected = false;
      var WIDE_RATIO = 1.55;
      var MIN_DESKTOP_WIDTH = 1024;
      var MIN_ONESCREEN_WIDTH = 1024;
      var MIN_ONESCREEN_HEIGHT = 680;
      var MAX_ONESCREEN_CARDS_HEIGHT = 180;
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
      var feedback = document.querySelector('.page-feedback');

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
        var selectors = 'text[data-node-label], text[data-boundary-label], text[data-detail="context"], g[data-detail="context"] text';
        Array.from(svg.querySelectorAll(selectors)).forEach(function (text) {
          if (text.getAttribute('data-detail') === 'fine' || text.closest('[data-detail="fine"]')) return;
          var sourceFontPx = parseFloat(text.getAttribute('font-size') || '');
          if (!Number.isFinite(sourceFontPx)) return;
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
      function oneScreenEligible() {
        return Boolean(
          shell && diagram && svg &&
          readerFit === 'intrinsic-height' &&
          window.innerWidth >= MIN_ONESCREEN_WIDTH &&
          window.innerHeight >= MIN_ONESCREEN_HEIGHT &&
          html.getAttribute('data-embed') !== 'true' &&
          html.getAttribute('data-present') !== 'true' &&
          html.getAttribute('data-bauify') !== 'on' &&
          !html.hasAttribute('data-story-active') &&
          (!window.matchMedia || !window.matchMedia('print').matches)
        );
      }
      function setOneScreen(active) {
        if (active) {
          if (html.getAttribute('data-onescreen') !== 'true') html.setAttribute('data-onescreen', 'true');
        } else if (html.hasAttribute('data-onescreen')) {
          html.removeAttribute('data-onescreen');
        }
      }
      function resetWidthLimits() {
        settledCap = 0;
        sequenceShellFloor = 0;
        oneScreenRejected = false;
      }
      function clear() {
        html.style.removeProperty('--archify-reader-width');
        html.style.removeProperty('--archify-diagram-max-width');
        html.style.removeProperty('--archify-diagram-min-height');
        html.removeAttribute('data-reader-area');
        html.removeAttribute('data-reader-narrow');
        html.removeAttribute('data-reader-layout');
        html.removeAttribute('data-reader-overflow');
        setOneScreen(oneScreenEligible() && !oneScreenRejected && !widthFirstReading);
        lastWidth = 0;
        automaticAreaHeight = 0;
        settledCap = 0;
        sequenceShellFloor = 0;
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
      function hasCards() {
        if (cards) {
          var empty = !cards.children.length;
          if (empty && !cards.hidden) cards.hidden = true;
          else if (!empty && cards.hidden && !html.hasAttribute('data-embed') && !html.hasAttribute('data-present')) cards.hidden = false;
        }
        return Boolean(cards && cards.children.length && visible(cards));
      }
      function fitBottomCards() {
        return fitCards && visible(cards);
      }
      function pendingNoticeHeight() {
        var notice = feedback && feedback.querySelector('.archify-update-notice:not([data-header])');
        if (!visible(notice)) return 0;
        var gap = feedback ? number(window.getComputedStyle(feedback).rowGap) : 0;
        return outerHeight(notice) + gap;
      }
      function belowFold() {
        var oneScreen = html.getAttribute('data-onescreen') === 'true';
        if (oneScreen) return pendingNoticeHeight();
        var notes = readerFit === 'intrinsic-height' && hasCards() ? outerHeight(cards) : 0;
        return outerHeight(feedback) + notes;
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
        var diagramWidth = Math.max(1, rounded - chrome.diagramX);
        // The SVG takes the narrower reading width. In one-screen mode the
        // flex container already reserves header, compact cards, and colophon.
        var automaticWidthCap = measuredHeightFit && viewBox && viewBox.width > 0
          ? viewBox.width * MAX_AUTOMATIC_SCALE : 0;
        var capped = automaticWidthCap > 0 && diagramWidth > automaticWidthCap;
        if (capped) diagramWidth = automaticWidthCap;
        var oneScreen = html.getAttribute('data-onescreen') === 'true';
        var lifecycleFits = automaticLifecycle && diagramWidth / ratio + chrome.diagramY <= automaticAreaHeight;
        if (capped && !fitBottomCards() && !lifecycleFits) {
          html.style.setProperty('--archify-diagram-min-height', automaticAreaHeight + 'px');
          html.setAttribute('data-reader-area', 'true');
        } else {
          html.style.removeProperty('--archify-diagram-min-height');
          html.removeAttribute('data-reader-area');
        }
        if (diagramWidth < shellWidth - chrome.diagramX) {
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
          var oneScreen = html.getAttribute('data-onescreen') === 'true';
          var noticeReserve = oneScreen ? pendingNoticeHeight() : 0;
          if (oneScreen && ((hasCards() && outerHeight(cards) > MAX_ONESCREEN_CARDS_HEIGHT) ||
              Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) - noticeReserve > window.innerHeight + 1)) {
            oneScreenRejected = true;
            setOneScreen(false);
            schedule();
            return;
          }
          var overflow = Math.max(
            document.documentElement.scrollHeight,
            document.body.scrollHeight
          ) - window.innerHeight - belowFold();
          // visual-check fails any page whose rounded-up height exceeds the
          // viewport, so even a 1px remainder must be reduced or declared.
          if (overflow > 0 && !oneScreen && !readingScroll && lastWidth > Math.ceil(minWidth)) {
            applyWidth(Math.max(minWidth, lastWidth - overflow * ratio - 4), minWidth);
            settledCap = lastWidth;
            html.setAttribute('data-reader-overflow', 'reduced');
          } else if (overflow > 0 && !oneScreen) {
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
        hasCards();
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
        var oneScreenCandidate = oneScreenEligible() && !widthFirstReading;
        var bottomFit = oneScreenCandidate && !oneScreenRejected &&
          !(hasCards() && outerHeight(cards) > MAX_ONESCREEN_CARDS_HEIGHT);
        var wantOneScreen = bottomFit;
        setOneScreen(wantOneScreen);
        if (oneScreenCandidate && hasCards() && outerHeight(cards) > MAX_ONESCREEN_CARDS_HEIGHT) {
          oneScreenRejected = true;
        }
        // Keep primaryWidth independent of width-sensitive card height and
        // oneScreenRejected so fallback cannot oscillate between reader widths.
        if (oneScreenCandidate) primaryWidth = 0;
        if (primaryWidth > 0) minWidth = Math.max(minWidth, Math.min(maxWidth, primaryWidth + chrome.diagramX));
        chrome = chromeMetrics();
        var cardsHeight = wantOneScreen && hasCards() ? outerHeight(cards) : 0;
        var feedbackHeight = wantOneScreen ? Math.max(0, outerHeight(feedback) - pendingNoticeHeight()) : 0;
        var shellGap = wantOneScreen ? number(window.getComputedStyle(shell).rowGap || window.getComputedStyle(shell).gap) : 0;
        var fixedHeight = wantOneScreen
          ? chrome.bodyY + chrome.diagramY + outerHeight(header) + shellGap +
            (cardsHeight ? cardsHeight + shellGap : 0) + feedbackHeight
          : chrome.bodyY + chrome.diagramY + SAFE_BOTTOM_GAP + outerHeight(header);
        var availableSvgHeight = Math.max(1, window.innerHeight - fixedHeight);
        // Never squish or letterbox an SVG below its hard readability floor
        // to force one-screen framing. If the minimum readable height exceeds
        // the remaining viewport height, fall back to natural page scroll.
        if (wantOneScreen && ratio > 0 && (minWidth - chrome.diagramX) / ratio > availableSvgHeight + 1) {
          oneScreenRejected = true;
          wantOneScreen = false;
          setOneScreen(false);
          chrome = chromeMetrics();
          fixedHeight = chrome.bodyY + chrome.diagramY + SAFE_BOTTOM_GAP + outerHeight(header);
          availableSvgHeight = Math.max(1, window.innerHeight - fixedHeight);
        }
        var diagramChromeX = chrome.diagramX;
        var desiredWidth = availableSvgHeight * ratio + diagramChromeX;
        // Compact automatic sequences fit the first screen without shrinking
        // their authored text. Longer sequences retain reading width and page
        // scroll; other width-first families keep their existing strategy.
        var sourceWidth = readableWidth;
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
        [header, cards, feedback].forEach(function (element) { if (element) resizeObserver.observe(element); });
      }
      if (typeof MutationObserver === 'function') {
        var contentObserver = new MutationObserver(function (records) {
          var external = records.some(function (record) {
            return !(record.target === cards && record.type === 'attributes' && record.attributeName === 'hidden');
          });
          if (!external) return;
          oneScreenRejected = false;
          schedule();
        });
        if (cards) contentObserver.observe(cards, { attributes: true, childList: true, subtree: true });
        contentObserver.observe(html, { attributes: true, attributeFilter: ['data-embed', 'data-present', 'data-story-active', 'data-bauify'] });
      }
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
