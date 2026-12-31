    /* ============================================================
       Explore — stable-ID neighborhood focus + dependency-free pan/zoom.
       Renderer IDs become deep-linkable semantic hooks without turning the
       standalone artifact into a canvas editor.
       ============================================================ */
    Archify.focus = (function () {
      var html = document.documentElement;
      var container = document.querySelector('.diagram-container');
      var svg = container.querySelector('svg');
      var chip = document.getElementById('focus-chip');
      var label = document.getElementById('focus-label');
      var detail = document.getElementById('focus-detail');
      var kind = document.getElementById('focus-kind');
      var contextSep = document.getElementById('focus-context-sep');
      var context = document.getElementById('focus-context');
      var badges = document.getElementById('focus-badges');
      var tag = document.getElementById('focus-tag');
      var brand = document.getElementById('focus-brand');
      var semanticId = document.getElementById('focus-id');
      var evidence = document.getElementById('focus-evidence');
      var repositoryLink = document.getElementById('focus-repository');
      var evidenceLinks = document.getElementById('focus-evidence-links');
      var summary = document.getElementById('focus-summary');
      var reachSection = document.getElementById('focus-reach');
      var reachStatus = document.getElementById('focus-reach-status');
      var upstreamBtn = document.getElementById('btn-reach-upstream');
      var downstreamBtn = document.getElementById('btn-reach-downstream');
      var upstreamCount = document.getElementById('focus-reach-upstream-count');
      var downstreamCount = document.getElementById('focus-reach-downstream-count');
      var relationshipList = document.getElementById('relationship-lens-list');
      var copyBtn = document.getElementById('btn-focus-copy');
      var explainBtn = document.getElementById('btn-focus-explain');
      var explanationFace = document.getElementById('focus-explanation');
      var explanationTitle = document.getElementById('focus-explanation-title');
      var explanationBody = document.getElementById('focus-explanation-body');
      var explanationBack = document.getElementById('focus-explanation-back');
      var explanationBaseHeight = 0;
      var relationsBtn = document.getElementById('btn-focus-relations');
      var clearBtn = document.getElementById('btn-focus-clear');
      var parentBackBar = document.getElementById('parent-back-bar');
      var parentBackBtn = document.getElementById('btn-parent-back');
      var drilldownsSection = document.getElementById('focus-drilldowns');
      var drilldownsList = document.getElementById('focus-drilldowns-list');
      var payloadSection = document.getElementById('focus-payload');
      var payloadRole = document.getElementById('focus-payload-role');
      var payloadType = document.getElementById('focus-payload-type');
      var payloadSummary = document.getElementById('focus-payload-summary');
      var payloadStatus = document.getElementById('focus-payload-status');
      var payloadBody = document.getElementById('focus-payload-body');
      var moveBtn = document.getElementById('btn-focus-move');
      var activeIds = [];
      var hoveredRelationship = null;
      var focusedRelationship = null;
      var pinnedRelationship = null;
      var pinnedRelationshipKey = null;
      var activeRelationshipPreview = null;
      var relationshipHitOverlay = null;
      var relationshipHitTargets = [];
      var directPreviewTimer = null;
      var lensDrag = null;
      var lensDragClickPointer = null;
      var manualLensPosition = null;
      var reachabilityMode = null;
      var activeReachability = null;
      var svgNamespace = 'http://www.w3.org/2000/svg';
      var reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      var finePointerQuery = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

      function nodes() {
        return Array.prototype.slice.call(svg.querySelectorAll('[data-node-id]'));
      }
      function edges() {
        return Array.prototype.slice.call(svg.querySelectorAll('[data-edge-from][data-edge-to]'));
      }
      function nodeLabel(node, fallback) {
        return node.getAttribute('data-node-label') || (node.getAttribute('aria-label') || fallback).replace(/^Focus\s+/, '');
      }
      function reachabilityRelationships() {
        var seen = Object.create(null);
        var relationships = [];
        edges().forEach(function (edge) {
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          var key = edge.getAttribute('data-edge-key') || (from + '\u0000' + to + '\u0000' + (edge.getAttribute('data-edge-label') || ''));
          if (!from || !to || seen[key]) return;
          seen[key] = true;
          relationships.push({ key: key, from: from, to: to });
        });
        return relationships;
      }
      function computeReachability(originId, direction, relationships) {
        if (typeof originId !== 'string' || !originId ||
            (direction !== 'upstream' && direction !== 'downstream') ||
            !Array.isArray(relationships)) return null;
        var records = [];
        var seenKeys = Object.create(null);
        relationships.forEach(function (relationship, index) {
          if (!relationship || typeof relationship.from !== 'string' || !relationship.from ||
              typeof relationship.to !== 'string' || !relationship.to) return;
          var key = typeof relationship.key === 'string' && relationship.key
            ? relationship.key : String(index);
          if (seenKeys[key]) return;
          seenKeys[key] = true;
          records.push({ key: key, from: relationship.from, to: relationship.to });
        });

        var depths = Object.create(null);
        var order = [];
        var queue = [originId];
        depths[originId] = 0;
        for (var cursor = 0; cursor < queue.length; cursor += 1) {
          var current = queue[cursor];
          records.forEach(function (relationship) {
            var next = null;
            if (direction === 'downstream' && relationship.from === current) next = relationship.to;
            else if (direction === 'upstream' && relationship.to === current) next = relationship.from;
            if (next == null || Object.prototype.hasOwnProperty.call(depths, next)) return;
            depths[next] = depths[current] + 1;
            queue.push(next);
          });
        }
        queue.forEach(function (id) { order.push(id); });

        var edgeKeys = [];
        records.forEach(function (relationship) {
          if (Object.prototype.hasOwnProperty.call(depths, relationship.from) &&
              Object.prototype.hasOwnProperty.call(depths, relationship.to)) edgeKeys.push(relationship.key);
        });
        var maxDepth = order.reduce(function (maximum, id) {
          return Math.max(maximum, depths[id]);
        }, 0);
        return {
          direction: direction,
          originId: originId,
          nodeIds: order,
          edgeKeys: edgeKeys,
          depths: depths,
          maxDepth: maxDepth
        };
      }
      function reachabilityFor(id, direction) {
        return computeReachability(id, direction, reachabilityRelationships());
      }
      function resetReachabilityButtons() {
        upstreamBtn.setAttribute('aria-pressed', 'false');
        downstreamBtn.setAttribute('aria-pressed', 'false');
      }
      function clearReachability(options) {
        options = options || {};
        reachabilityMode = null;
        activeReachability = null;
        svg.removeAttribute('data-reach-active');
        chip.removeAttribute('data-reach-mode');
        nodes().forEach(function (node) {
          node.removeAttribute('data-reach-match');
          node.removeAttribute('data-reach-origin');
          node.removeAttribute('data-reach-depth');
        });
        edges().forEach(function (edge) {
          edge.removeAttribute('data-reach-match');
          edge.removeAttribute('data-reach-depth');
        });
        resetReachabilityButtons();
        reachStatus.textContent = '';
        reachStatus.hidden = true;
        if (Archify.exportMenu && typeof Archify.exportMenu.syncReachShare === 'function') {
          Archify.exportMenu.syncReachShare();
        }
        if (options.updateUrl === true && activeIds.length === 1) {
          try {
            history.replaceState(null, '', location.pathname + location.search + '#focus=' + encodeURIComponent(activeIds[0]));
          } catch (_) {}
        }
      }
      function renderReachabilityControls(id) {
        var upstream = reachabilityFor(id, 'upstream');
        var downstream = reachabilityFor(id, 'downstream');
        var upstreamReach = upstream ? Math.max(0, upstream.nodeIds.length - 1) : 0;
        var downstreamReach = downstream ? Math.max(0, downstream.nodeIds.length - 1) : 0;
        upstreamCount.textContent = String(upstreamReach);
        downstreamCount.textContent = String(downstreamReach);
        upstreamBtn.disabled = upstreamReach === 0;
        downstreamBtn.disabled = downstreamReach === 0;
        upstreamBtn.setAttribute('aria-label', upstreamReach
          ? viewerCount('viewer.passport.reach.upstream', upstreamReach)
          : viewerText('viewer.passport.reach.noUpstream'));
        downstreamBtn.setAttribute('aria-label', downstreamReach
          ? viewerCount('viewer.passport.reach.downstream', downstreamReach)
          : viewerText('viewer.passport.reach.noDownstream'));
        reachSection.hidden = false;
      }
      function applyReachability(direction, options) {
        options = options || {};
        if (activeIds.length !== 1 || (direction !== 'upstream' && direction !== 'downstream')) return false;
        if (reachabilityMode === direction && options.toggle !== false) {
          clearReachability({ updateUrl: options.updateUrl !== false });
          placeRelationshipLens(true);
          return true;
        }
        var result = reachabilityFor(activeIds[0], direction);
        if (!result || result.nodeIds.length <= 1) return false;
        if (pinnedRelationshipKey) renderPassport(activeIds[0], svg.querySelector('[data-focus-selected]'));
        clearRelationshipPreview({ clearPin: true });
        clearReachability({ updateUrl: false });
        reachabilityMode = direction;
        activeReachability = result;
        var edgeKeySet = Object.create(null);
        result.edgeKeys.forEach(function (key) { edgeKeySet[key] = true; });
        svg.setAttribute('data-reach-active', direction);
        chip.setAttribute('data-reach-mode', direction);
        nodes().forEach(function (node) {
          var id = node.getAttribute('data-node-id');
          if (!Object.prototype.hasOwnProperty.call(result.depths, id)) return;
          node.setAttribute('data-reach-match', '');
          node.setAttribute('data-reach-depth', String(result.depths[id]));
          if (id === result.originId) node.setAttribute('data-reach-origin', '');
        });
        edges().forEach(function (edge) {
          var key = edge.getAttribute('data-edge-key') || (
            edge.getAttribute('data-edge-from') + '\u0000' +
            edge.getAttribute('data-edge-to') + '\u0000' +
            (edge.getAttribute('data-edge-label') || '')
          );
          if (!edgeKeySet[key]) return;
          edge.setAttribute('data-reach-match', '');
          var fromDepth = result.depths[edge.getAttribute('data-edge-from')];
          var toDepth = result.depths[edge.getAttribute('data-edge-to')];
          edge.setAttribute('data-reach-depth', String(Math.max(fromDepth || 0, toDepth || 0)));
        });
        resetReachabilityButtons();
        var activeButton = direction === 'upstream' ? upstreamBtn : downstreamBtn;
        activeButton.setAttribute('aria-pressed', 'true');
        var reachableCount = result.nodeIds.length - 1;
        var directionLabel = viewerText(direction === 'upstream'
          ? 'viewer.passport.upstream'
          : 'viewer.passport.downstream');
        reachStatus.textContent = viewerText('viewer.passport.reach.status', {
          direction: directionLabel,
          nodes: reachableCount,
          links: result.edgeKeys.length,
          hops: result.maxDepth
        });
        reachStatus.hidden = false;
        if (Archify.exportMenu && typeof Archify.exportMenu.syncReachShare === 'function') {
          Archify.exportMenu.syncReachShare();
        }
        if (options.updateUrl !== false) {
          try {
            history.replaceState(null, '', location.pathname + location.search + '#focus=' +
              encodeURIComponent(activeIds[0]) + '&reach=' + direction);
          } catch (_) {}
        }
        if (options.reveal !== false && Archify.view && typeof Archify.view.reveal === 'function') {
          Archify.view.reveal(result.nodeIds, { includeNeighbors: false, reason: 'reachability' });
        }
        placeRelationshipLens(true);
        return true;
      }
      function reachabilitySnapshot() {
        if (!activeReachability || activeIds.length !== 1 ||
            (reachabilityMode !== 'upstream' && reachabilityMode !== 'downstream') ||
            activeReachability.direction !== reachabilityMode ||
            activeReachability.originId !== activeIds[0] ||
            svg.getAttribute('data-reach-active') !== reachabilityMode) return null;

        var originId = activeReachability.originId;
        var nodeIds = activeReachability.nodeIds.slice();
        var edgeKeys = activeReachability.edgeKeys.slice();
        if (nodeIds.length < 2 || nodeIds[0] !== originId || !edgeKeys.length ||
            !activeReachability.depths || !Number.isInteger(activeReachability.maxDepth) ||
            activeReachability.maxDepth < 1) return null;

        var allNodes = nodes();
        var allEdges = edges();
        var seenNodeIds = Object.create(null);
        var seenEdgeKeys = Object.create(null);
        var nodeIdSet = Object.create(null);
        var depths = Object.create(null);
        var originNode = null;
        var measuredMaxDepth = 0;

        if (nodeIds.some(function (id) {
          var depth = activeReachability.depths[id];
          var matches = allNodes.filter(function (node) {
            return node.getAttribute('data-node-id') === id;
          });
          if (typeof id !== 'string' || !id || seenNodeIds[id] || matches.length !== 1 ||
              !matches[0].hasAttribute('data-reach-match') ||
              !Number.isInteger(depth) || depth < 0 || depth > activeReachability.maxDepth ||
              (id === originId
                ? (!matches[0].hasAttribute('data-reach-origin') || depth !== 0)
                : depth < 1)) return true;
          seenNodeIds[id] = true;
          nodeIdSet[id] = true;
          depths[id] = depth;
          measuredMaxDepth = Math.max(measuredMaxDepth, depth);
          if (id === originId) originNode = matches[0];
          return false;
        }) || !originNode || measuredMaxDepth !== activeReachability.maxDepth ||
            allNodes.filter(function (node) { return node.hasAttribute('data-reach-match'); }).length !== nodeIds.length) return null;

        var edgeRecords = [];
        if (edgeKeys.some(function (key) {
          if (typeof key !== 'string' || !key || seenEdgeKeys[key]) return true;
          var fragments = allEdges.filter(function (edge) {
            return edge.getAttribute('data-edge-key') === key;
          });
          var drawableFragments = fragments.filter(hasDrawableGeometry);
          if (!fragments.length || drawableFragments.length !== 1 ||
              !fragments.every(function (fragment) { return fragment.hasAttribute('data-reach-match'); })) return true;
          var first = fragments[0];
          var from = first.getAttribute('data-edge-from');
          var to = first.getAttribute('data-edge-to');
          var id = first.getAttribute('data-edge-id') || '';
          var labelValue = first.getAttribute('data-edge-label') || '';
          if (!nodeIdSet[from] || !nodeIdSet[to] || !fragments.every(function (fragment) {
            return fragment.getAttribute('data-edge-from') === from &&
              fragment.getAttribute('data-edge-to') === to &&
              (fragment.getAttribute('data-edge-id') || '') === id;
          })) return true;
          seenEdgeKeys[key] = true;
          edgeRecords.push({
            key: key,
            id: id,
            from: from,
            to: to,
            label: labelValue,
            depth: Math.max(depths[from], depths[to])
          });
          return false;
        })) return null;

        var liveEdgeKeys = Object.create(null);
        if (allEdges.some(function (edge) {
          if (!edge.hasAttribute('data-reach-match')) return false;
          var key = edge.getAttribute('data-edge-key');
          if (!key || !seenEdgeKeys[key]) return true;
          liveEdgeKeys[key] = true;
          return false;
        }) || Object.keys(liveEdgeKeys).length !== edgeKeys.length) return null;

        return {
          direction: reachabilityMode,
          origin: { id: originId, label: nodeLabel(originNode, originId) },
          nodeIds: nodeIds,
          depths: depths,
          maxDepth: activeReachability.maxDepth,
          edges: edgeRecords
        };
      }
      function setPassportValue(element, value) {
        var normalized = value == null ? '' : String(value).trim();
        element.textContent = normalized;
        element.hidden = !normalized;
      }
      function renderSourceEvidence(sources) {
        evidenceLinks.textContent = '';
        repositoryLink.removeAttribute('href');
        repositoryLink.removeAttribute('aria-label');
        repositoryLink.textContent = '';
        var repository = Archify.sourceEvidence.repository();
        if (!repository || !sources.length) {
          evidence.hidden = true;
          return;
        }
        var revision = sources[0].revision || repository.revision;
        var shortRevision = revision.slice(0, 7);
        repositoryLink.textContent = repository.label + ' @ ' + shortRevision;
        if (repository.href) {
          repositoryLink.href = repository.href.replace(repository.revision, revision);
          repositoryLink.setAttribute('aria-label', viewerText('viewer.passport.repository.open', { revision: revision }));
        }
        evidence.title = viewerText('viewer.passport.verificationScope');
        var repoPrefix = (repository.label ? repository.label + ' @ ' + shortRevision + ' · ' : '');
        sources.forEach(function (source) {
          var link = document.createElement(source.href ? 'a' : 'div');
          link.className = 'semantic-passport-source';
          var lineRange = source.line
            ? 'L' + source.line + (source.endLine && source.endLine !== source.line ? '–' + source.endLine : '')
            : '';
          var sourceLocation = source.path + (lineRange ? ' (' + lineRange + ')' : '');
          link.title = repoPrefix + sourceLocation;
          if (source.href) {
            link.href = source.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.referrerPolicy = 'no-referrer';
            link.setAttribute('aria-label', viewerText('viewer.passport.source.open', { path: sourceLocation, revision: shortRevision }));
          }
          var sourcePath = document.createElement('small');
          sourcePath.textContent = source.path;
          var location = document.createElement('code');
          location.textContent = lineRange
            ? lineRange + (source.href ? ' ↗' : '')
            : source.href ? viewerText('viewer.passport.source.openLink') : '';
          link.appendChild(sourcePath);
          link.appendChild(location);
          evidenceLinks.appendChild(link);
        });
        evidence.hidden = false;
      }
      function explanationFor(id) {
        return Archify.explanations && typeof Archify.explanations.node === 'function' ? Archify.explanations.node(id) : null;
      }
      function payloadFor(edgeId) {
        return Archify.payloads && typeof Archify.payloads.edge === 'function' ? Archify.payloads.edge(edgeId) : null;
      }
      /* Flatten a payload document into leaf fields keyed by a stable path.
         Object keys are sorted so before/after line up regardless of authored
         order; arrays keep their index so reordering shows as a change. */
      function flattenPayload(value, path, out) {
        if (value && typeof value === 'object') {
          var keys = Array.isArray(value)
            ? value.map(function (_, index) { return index; })
            : Object.keys(value).sort();
          if (!keys.length) { out.push({ path: path || '$', value: Array.isArray(value) ? '[]' : '{}' }); return out; }
          keys.forEach(function (key) {
            var segment = Array.isArray(value) ? '[' + key + ']' : (path ? '.' : '') + key;
            flattenPayload(value[key], path + segment, out);
          });
          return out;
        }
        out.push({ path: path || '$', value: payloadLeafText(value) });
        return out;
      }
      function payloadLeafText(value) {
        if (value === null) return 'null';
        if (value === undefined) return 'undefined';
        if (typeof value === 'string') return JSON.stringify(value);
        return String(value);
      }
      function diffPayloadFields(before, after) {
        var left = {};
        var right = {};
        var order = [];
        flattenPayload(before, '', []).forEach(function (field) { left[field.path] = field.value; order.push(field.path); });
        flattenPayload(after, '', []).forEach(function (field) {
          right[field.path] = field.value;
          if (!Object.prototype.hasOwnProperty.call(left, field.path)) order.push(field.path);
        });
        return order.map(function (path) {
          var hasLeft = Object.prototype.hasOwnProperty.call(left, path);
          var hasRight = Object.prototype.hasOwnProperty.call(right, path);
          if (hasLeft && !hasRight) return { path: path, state: 'removed', before: left[path] };
          if (!hasLeft && hasRight) return { path: path, state: 'added', after: right[path] };
          if (left[path] !== right[path]) return { path: path, state: 'modified', before: left[path], after: right[path] };
          return { path: path, state: 'unchanged', after: right[path] };
        });
      }
      function payloadFieldRow(field) {
        var row = document.createElement('div');
        row.className = 'semantic-passport-payload-field';
        row.setAttribute('data-diff', field.state);
        var sign = document.createElement('span');
        sign.className = 'semantic-passport-payload-sign';
        sign.setAttribute('aria-hidden', 'true');
        sign.textContent = field.state === 'added' ? '+' : field.state === 'removed' ? '-' : field.state === 'modified' ? '~' : '';
        var path = document.createElement('code');
        path.className = 'semantic-passport-payload-path';
        path.textContent = field.path;
        var value = document.createElement('span');
        value.className = 'semantic-passport-payload-value';
        if (field.state === 'modified') {
          var oldValue = document.createElement('del');
          oldValue.textContent = field.before;
          var newValue = document.createElement('ins');
          newValue.textContent = field.after;
          value.appendChild(oldValue);
          value.appendChild(document.createTextNode(' \u2192 '));
          value.appendChild(newValue);
        } else {
          value.textContent = field.state === 'removed' ? field.before : field.after;
        }
        row.setAttribute('aria-label', viewerText('viewer.passport.payload.field.' + field.state, {
          path: field.path,
          before: field.before == null ? '' : field.before,
          after: field.after == null ? '' : field.after
        }));
        row.appendChild(sign);
        row.appendChild(path);
        row.appendChild(value);
        return row;
      }
      function clearPayload() {
        if (!payloadSection) return;
        payloadSection.hidden = true;
        payloadSection.removeAttribute('data-payload-mode');
        payloadRole.hidden = true;
        payloadRole.textContent = '';
        payloadType.hidden = true;
        payloadType.textContent = '';
        payloadSummary.hidden = true;
        payloadSummary.textContent = '';
        payloadStatus.hidden = true;
        payloadStatus.textContent = '';
        payloadBody.textContent = '';
      }
      function renderPayload(record) {
        clearPayload();
        if (!payloadSection || !record || !record.id) return false;
        var payload = payloadFor(record.id);
        if (!payload) return false;
        var hasBefore = Object.prototype.hasOwnProperty.call(payload, 'before');
        var hasAfter = Object.prototype.hasOwnProperty.call(payload, 'after');
        var hasSample = Object.prototype.hasOwnProperty.call(payload, 'sample');
        var role = payload.role === 'response' || payload.role === 'request' || payload.role === 'flow' ? payload.role : null;
        if (role) {
          payloadRole.textContent = viewerText('viewer.passport.payload.role.' + role);
          payloadRole.hidden = false;
        }
        if (typeof payload.contentType === 'string' && payload.contentType.trim()) {
          payloadType.textContent = payload.contentType.trim();
          payloadType.hidden = false;
        }
        if (typeof payload.summary === 'string' && payload.summary.trim()) {
          payloadSummary.textContent = payload.summary.trim();
          payloadSummary.hidden = false;
        }
        var mode;
        if (hasBefore && hasAfter) {
          mode = 'diff';
          var fields = diffPayloadFields(payload.before, payload.after);
          var counts = { added: 0, removed: 0, modified: 0, unchanged: 0 };
          var unchanged = [];
          fields.forEach(function (field) {
            counts[field.state] += 1;
            if (field.state === 'unchanged') unchanged.push(field);
            else payloadBody.appendChild(payloadFieldRow(field));
          });
          if (unchanged.length) {
            var fold = document.createElement('details');
            fold.className = 'semantic-passport-payload-unchanged';
            var foldLabel = document.createElement('summary');
            foldLabel.textContent = viewerText('viewer.passport.payload.unchanged', { count: unchanged.length });
            fold.appendChild(foldLabel);
            unchanged.forEach(function (field) { fold.appendChild(payloadFieldRow(field)); });
            payloadBody.appendChild(fold);
          }
          payloadStatus.textContent = viewerText('viewer.passport.payload.diff', counts);
          payloadStatus.hidden = false;
        } else if (hasAfter || hasSample || hasBefore) {
          mode = hasSample ? 'sample' : hasAfter ? 'after' : 'before';
          var document_ = hasSample ? payload.sample : hasAfter ? payload.after : payload.before;
          flattenPayload(document_, '', []).forEach(function (field) {
            payloadBody.appendChild(payloadFieldRow({ path: field.path, state: 'unchanged', after: field.value }));
          });
          payloadStatus.textContent = viewerText('viewer.passport.payload.' + mode);
          payloadStatus.hidden = false;
        } else {
          mode = 'summary';
        }
        payloadSection.setAttribute('data-payload-mode', mode);
        payloadSection.hidden = false;
        placeRelationshipLens();
        return true;
      }
      function compactPassportViewport() {
        return window.innerWidth <= 720 && window.innerHeight <= 480;
      }
      function compactPassportHeight() {
        var toolbar = document.querySelector('.toolbar');
        var top = Math.max(8, toolbar ? toolbar.getBoundingClientRect().bottom + 8 : 8);
        chip.style.setProperty('--passport-viewport-top', top + 'px');
        return Math.max(0, window.innerHeight - top - 8);
      }
      function closeExplanation(options) {
        options = options || {};
        if (!explanationFace) return false;
        var wasOpen = chip.getAttribute('data-explaining') === 'true';
        chip.removeAttribute('data-explaining');
        chip.style.height = '';
        explanationBaseHeight = 0;
        explanationFace.hidden = true;
        if (wasOpen) placeRelationshipLens();
        if (wasOpen && options.restoreFocus !== false && explainBtn && !explainBtn.hidden) {
          try { explainBtn.focus({ preventScroll: true }); } catch (_) { try { explainBtn.focus(); } catch (_) {} }
          if (compactPassportViewport()) {
            var controlRect = explainBtn.getBoundingClientRect();
            var panelRect = chip.getBoundingClientRect();
            if (controlRect.bottom > panelRect.bottom) chip.scrollTop += controlRect.bottom - panelRect.bottom;
            else if (controlRect.top < panelRect.top) chip.scrollTop -= panelRect.top - controlRect.top;
          }
        }
        return wasOpen;
      }
      function fitExplanation() {
        if (chip.getAttribute('data-explaining') !== 'true') return;
        var rect = container.getBoundingClientRect();
        var padding = window.innerWidth <= 720 ? 8 : 16;
        var available = Math.max(0, Math.min(rect.bottom - padding, window.innerHeight - padding)
          - Math.max(rect.top + padding, padding));
        if (compactPassportViewport()) available = compactPassportHeight();
        var needed = explanationFace.scrollHeight - explanationBody.clientHeight + explanationBody.scrollHeight + 2;
        chip.style.height = Math.ceil(Math.min(available, Math.max(explanationBaseHeight, needed))) + 'px';
      }
      function openExplanation() {
        if (!explanationFace || chip.hidden || activeIds.length !== 1) return false;
        var text = explanationFor(activeIds[0]);
        if (!text) return false;
        var title = label.textContent;
        explanationTitle.textContent = title;
        while (explanationBody.firstChild) explanationBody.removeChild(explanationBody.firstChild);
        text.split(/\n\s*\n/).forEach(function (paragraph) {
          var trimmed = paragraph.trim();
          if (!trimmed) return;
          var p = document.createElement('p');
          p.textContent = trimmed;
          explanationBody.appendChild(p);
        });
        explanationBaseHeight = chip.offsetHeight;
        explanationFace.hidden = false;
        chip.setAttribute('data-explaining', 'true');
        explanationBody.scrollTop = 0;
        chip.scrollTop = 0;
        fitExplanation();
        placeRelationshipLens();
        if (explanationBack) { try { explanationBack.focus({ preventScroll: true }); } catch (_) { try { explanationBack.focus(); } catch (_) {} } }
        return true;
      }
      function toggleExplanation() {
        return chip.getAttribute('data-explaining') === 'true' ? !closeExplanation() : openExplanation();
      }
      if (svg.querySelector('[data-node-detail],[data-edge-detail]')) {
        nodes().forEach(function (node) {
          if (node.hasAttribute('data-node-detail')) node.setAttribute('aria-description', node.getAttribute('data-node-detail'));
        });
      }
      function showClaim(node, edge) {
        var caption = node && node.getAttribute('data-node-sublabel');
        var value = edge ? edge.getAttribute('data-edge-detail') : node.getAttribute('data-node-detail');
        detail.classList.toggle('has-claim', !!value);
        if (value) detail.setAttribute('tabindex', '0');
        else detail.removeAttribute('tabindex');
        detail.scrollTop = 0;
        setPassportValue(detail, [caption, value && caption !== value && !(caption || '').endsWith(' — ' + value) ? value : ''].filter(Boolean).join('\n'));
      }
      function resolveNodeTone(node) {
        if (!node) return 'default';
        var toneRe = /\bc-(frontend|backend|database|cloud|security|messagebus|external)\b/;
        var candidates = [node].concat(Array.prototype.slice.call(
          node.querySelectorAll('rect:not(.c-mask), circle, ellipse, polygon, path')
        ));
        for (var i = 0; i < candidates.length; i += 1) {
          var cls = candidates[i].getAttribute('class') || '';
          var match = cls.match(toneRe);
          if (match) return match[1];
        }
        var rawKind = (node.getAttribute('data-node-kind') || '').toLowerCase();
        if (rawKind === 'frontend' || rawKind === 'start' || rawKind === 'active') return 'frontend';
        if (rawKind === 'backend' || rawKind === 'success') return 'backend';
        if (rawKind === 'database') return 'database';
        if (rawKind === 'cloud' || rawKind === 'decision') return 'cloud';
        if (rawKind === 'security' || rawKind === 'failure') return 'security';
        if (rawKind === 'messagebus' || rawKind === 'waiting') return 'messagebus';
        if (rawKind === 'external' || rawKind === 'neutral' || rawKind === 'node') return 'external';
        return 'default';
      }
      function renderPassport(id, node) {
        closeExplanation({ restoreFocus: false });
        clearPayload();
        chip.setAttribute('data-focus-tone', resolveNodeTone(node));
        if (explainBtn) explainBtn.hidden = !explanationFor(id);
        showClaim(node);
        setPassportValue(kind, viewerKindLabel(node.getAttribute('data-node-kind') || 'node'));
        setPassportValue(context, node.getAttribute('data-node-context'));
        if (contextSep) contextSep.hidden = kind.hidden || context.hidden;
        setPassportValue(tag, node.getAttribute('data-node-tag'));
        if (brand) setPassportValue(brand, node.getAttribute('data-node-brand'));
        if (badges) badges.hidden = tag.hidden && (!brand || brand.hidden);
        semanticId.textContent = id;
        semanticId.hidden = true;
        renderDrilldowns(node);
        renderSourceEvidence(Archify.sourceEvidence.node(id));
      }
      /**
       * 仅允许同目录文件名.html（可选 ?query / #fragment）。
       * 与 schema relativeHtmlHref / isSiblingHtmlHref 对齐：拒绝协议、/、..，防跳出产物目录。
       */
      function isSafeRelativeHtmlHref(value) {
        if (typeof value !== 'string') return false;
        var href = value.trim();
        if (!href || href.length > 512) return false;
        return /^[A-Za-z0-9][A-Za-z0-9._-]*\.html(?:\?[A-Za-z0-9._~/=&%+!?$-]*)?(?:#[A-Za-z0-9._~/=&%+!?$-]*)?$/.test(href);
      }
      function currentPageHref() {
        var parts = (location.pathname || '').split('/');
        var filename = parts[parts.length - 1] || '';
        return withReaderContext(filename);
      }
      /**
       * 跳子图时带上 ?from=当前页，子图无 meta.parentHref 时仍可返回。
       */
      function withReaderContext(targetHref) {
        if (!isSafeRelativeHtmlHref(targetHref)) return null;
        var hashIndex = targetHref.indexOf('#');
        var hash = hashIndex >= 0 ? targetHref.slice(hashIndex) : '';
        var target = hashIndex >= 0 ? targetHref.slice(0, hashIndex) : targetHref;
        var queryIndex = target.indexOf('?');
        var filename = queryIndex >= 0 ? target.slice(0, queryIndex) : target;
        var params = new URLSearchParams(queryIndex >= 0 ? target.slice(queryIndex + 1) : '');
        var current = new URLSearchParams(location.search);
        ['theme', 'embed', 'present'].forEach(function (key) {
          if (!params.has(key) && current.has(key)) params.set(key, current.get(key));
        });
        var query = params.toString();
        return filename + (query ? '?' + query : '') + hash;
      }
      function hrefWithFrom(targetHref) {
        var next = withReaderContext(targetHref);
        if (!next) return null;
        var from = currentPageHref();
        if (!from || !isSafeRelativeHtmlHref(from)) return next;
        var hashIndex = next.indexOf('#');
        var hash = hashIndex >= 0 ? next.slice(hashIndex) : '';
        var target = hashIndex >= 0 ? next.slice(0, hashIndex) : next;
        var queryIndex = target.indexOf('?');
        var filename = queryIndex >= 0 ? target.slice(0, queryIndex) : target;
        var params = new URLSearchParams(queryIndex >= 0 ? target.slice(queryIndex + 1) : '');
        params.set('from', from);
        return filename + '?' + params.toString() + hash;
      }
      function resolveParentHref() {
        try {
          var from = new URLSearchParams(location.search).get('from');
          if (from && isSafeRelativeHtmlHref(from)) return from.trim();
        } catch (_) {}
        var authored = svg.getAttribute('data-parent-href');
        if (authored && isSafeRelativeHtmlHref(authored)) return authored.trim();
        return null;
      }
      function navigateToRelativeHtml(href) {
        var next = hrefWithFrom(href);
        if (!next) return false;
        location.assign(next);
        return true;
      }
      function navigateToParent() {
        var parent = resolveParentHref();
        if (!parent) return false;
        location.assign(withReaderContext(parent));
        return true;
      }
      function syncParentBackControls() {
        var parent = resolveParentHref();
        if (parentBackBar) parentBackBar.hidden = !parent;
        if (parentBackBtn) {
          if (parent) parentBackBtn.setAttribute('data-parent-href', parent);
          else parentBackBtn.removeAttribute('data-parent-href');
        }
      }
      /**
       * 渲染时 <a href> 是裸文件名；打开页后再补 ?from=，子图无 parentHref 也能回。
       * 只改 data-archify-drilldown，不动 Passport / 证据链接。
       */
      function rewriteDrilldownAnchors() {
        Array.prototype.forEach.call(svg.querySelectorAll('a[data-archify-drilldown]'), function (anchor) {
          var authored = anchor.getAttribute('href');
          anchor.setAttribute('data-archify-authored-href', authored);
          var next = hrefWithFrom(authored);
          if (next) anchor.setAttribute('href', next);
        });
      }
      function parseNodeDrilldowns(node) {
        if (!node) return [];
        var raw = node.getAttribute('data-node-drilldowns');
        if (!raw) return [];
        try {
          var list = JSON.parse(raw);
          if (!Array.isArray(list)) return [];
          return list.filter(function (entry) {
            return entry
              && typeof entry === 'object'
              && isSafeRelativeHtmlHref(entry.href)
              && entry.label
              && String(entry.label).trim();
          }).map(function (entry) {
            return {
              href: String(entry.href).trim(),
              label: String(entry.label).trim(),
              diagram_type: entry.diagram_type ? String(entry.diagram_type).trim() : ''
            };
          });
        } catch (_) {
          return [];
        }
      }
      function openPrimaryDrilldown(node) {
        var targets = parseNodeDrilldowns(node);
        if (!targets.length) return false;
        return navigateToRelativeHtml(targets[0].href);
      }

      function renderDrilldowns(node) {
        if (!drilldownsSection || !drilldownsList) return;
        drilldownsList.textContent = '';
        var targets = parseNodeDrilldowns(node);
        if (!targets.length) {
          drilldownsSection.hidden = true;
          return;
        }
        targets.forEach(function (target, index) {
          var link = document.createElement('a');
          link.className = 'semantic-passport-drilldown';
          link.href = hrefWithFrom(target.href) || target.href;
          link.setAttribute('data-drilldown-index', String(index));
          link.setAttribute('aria-label', viewerText('viewer.passport.drilldowns.open', { label: target.label }));
          var title = document.createElement('span');
          title.textContent = target.label;
          link.appendChild(title);
          if (target.diagram_type) {
            var type = document.createElement('small');
            type.textContent = target.diagram_type;
            link.appendChild(type);
          }
          drilldownsList.appendChild(link);
        });
        drilldownsSection.hidden = false;
      }

      function relationshipsFor(id, byId) {
        var seen = {};
        var relationships = [];
        edges().forEach(function (edge) {
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          if (from !== id && to !== id) return;
          var edgeLabel = edge.getAttribute('data-edge-label') || '';
          var edgeKey = edge.getAttribute('data-edge-key') || (from + '\u0000' + to + '\u0000' + edgeLabel);
          var edgeId = edge.getAttribute('data-edge-id') || '';
          if (seen[edgeKey]) return;
          seen[edgeKey] = true;
          var direction = from === id && to === id ? 'loop' : (from === id ? 'out' : 'in');
          var neighborId = direction === 'in' ? from : to;
          var neighbor = byId[neighborId];
          relationships.push({
            key: edgeKey,
            id: edgeId,
            from: from,
            to: to,
            direction: direction,
            detail: edge.getAttribute('data-edge-detail'),
            neighborId: neighborId,
            neighborLabel: neighbor ? nodeLabel(neighbor, neighborId) : neighborId,
            label: edgeLabel || viewerText(direction === 'loop'
              ? 'viewer.passport.relationship.loopsBack'
              : direction === 'out'
                ? 'viewer.passport.relationship.connectsTo'
                : 'viewer.passport.relationship.connectsFrom')
          });
        });
        return relationships;
      }
      function relationshipEdgeShapes(edge) {
        if (!edge) return [];
        if (/^(path|line|polyline)$/i.test(edge.tagName || '')) return [edge];
        return Array.prototype.slice.call(edge.querySelectorAll('path:not([data-ambient-flow-overlay]), line, polyline'));
      }
      function relationshipHitRecords() {
        var recordsByKey = {};
        var recordsById = Object.create(null);
        var byId = Object.create(null);
        nodes().forEach(function (node) { byId[node.getAttribute('data-node-id')] = node; });
        var records = [];
        edges().forEach(function (edge) {
          var shapes = relationshipEdgeShapes(edge);
          if (!shapes.length) return;
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          var labelValue = edge.getAttribute('data-edge-label') || '';
          var edgeId = edge.getAttribute('data-edge-id') || '';
          var key = edge.getAttribute('data-edge-key') || (from + '\u0000' + to + '\u0000' + labelValue);
          var existing = recordsByKey[key];
          if (existing) {
            if (existing.from !== from || existing.to !== to || existing.labelValue !== labelValue || existing.id !== edgeId) {
              existing.invalid = true;
              return;
            }
            shapes.forEach(function (shape) {
              if (existing.shapes.indexOf(shape) === -1) existing.shapes.push(shape);
            });
            return;
          }
          var record = {
            key: key,
            id: edgeId,
            from: from,
            to: to,
            fromLabel: byId[from] ? nodeLabel(byId[from], from) : from,
            toLabel: byId[to] ? nodeLabel(byId[to], to) : to,
            labelValue: labelValue,
            label: labelValue || viewerText(from === to
              ? 'viewer.passport.relationship.loopsBack'
              : 'viewer.passport.relationship.connectsTo'),
            edge: edge,
            shapes: shapes,
            invalid: false
          };
          recordsByKey[key] = record;
          if (edgeId) {
            if (recordsById[edgeId]) {
              recordsById[edgeId].invalid = true;
              record.invalid = true;
            } else {
              recordsById[edgeId] = record;
            }
          }
          records.push(record);
        });
        return records.filter(function (record) { return !record.invalid && record.from && record.to; });
      }
      function relationshipRecordForKey(key) {
        return relationshipHitRecords().find(function (record) { return record.key === key; }) || null;
      }
      function pinnedRelationshipRecord() {
        return pinnedRelationshipKey ? relationshipRecordForKey(pinnedRelationshipKey) : null;
      }
      function renderRelationshipCopyAction() {
        var record = pinnedRelationshipRecord();
        copyBtn.removeAttribute('data-copy-state');
        if (record && record.id) {
          copyBtn.textContent = viewerText('viewer.passport.copyRelation');
          copyBtn.setAttribute('aria-label', viewerText('viewer.passport.copyPinned'));
          copyBtn.title = copyBtn.textContent;
        } else if (pinnedRelationshipKey) {
          copyBtn.textContent = viewerText('viewer.passport.copyNode');
          copyBtn.setAttribute('aria-label', viewerText('viewer.passport.copySource'));
          copyBtn.title = copyBtn.textContent;
        } else {
          copyBtn.textContent = viewerText('viewer.passport.copy');
          copyBtn.setAttribute('aria-label', viewerText('viewer.passport.copy.focus'));
          copyBtn.title = copyBtn.textContent;
        }
      }
      function relationshipHitGeometry(shape, className) {
        var clone = shape.cloneNode(false);
        clone.removeAttribute('id');
        clone.removeAttribute('class');
        clone.removeAttribute('style');
        clone.removeAttribute('filter');
        clone.removeAttribute('marker-start');
        clone.removeAttribute('marker-mid');
        clone.removeAttribute('marker-end');
        clone.removeAttribute('role');
        clone.removeAttribute('tabindex');
        clone.removeAttribute('aria-label');
        clone.removeAttribute('aria-labelledby');
        clone.removeAttribute('aria-hidden');
        clone.removeAttribute('data-animate');
        clone.removeAttribute('data-edge-from');
        clone.removeAttribute('data-edge-to');
        clone.removeAttribute('data-edge-key');
        clone.removeAttribute('data-edge-id');
        clone.removeAttribute('data-edge-label');
        clone.setAttribute('class', className || 'relationship-hit-rail');
        return clone;
      }
      function removeRelationshipPulse() {
        Array.prototype.forEach.call(svg.querySelectorAll('[data-relationship-pulse-overlay]'), function (element) {
          element.remove();
        });
      }
      function relationshipPulseGeometry(shape) {
        var clone = shape.cloneNode(false);
        if (shape.getAttribute('data-motion-path')) clone.setAttribute('d', relationshipTokenPath(shape));
        clone.removeAttribute('data-motion-path');
        clone.removeAttribute('id');
        clone.removeAttribute('class');
        clone.removeAttribute('style');
        clone.removeAttribute('transform');
        clone.removeAttribute('filter');
        clone.removeAttribute('marker-start');
        clone.removeAttribute('marker-mid');
        clone.removeAttribute('marker-end');
        clone.removeAttribute('role');
        clone.removeAttribute('tabindex');
        clone.removeAttribute('aria-label');
        clone.removeAttribute('aria-hidden');
        clone.removeAttribute('data-animate');
        clone.removeAttribute('data-edge-from');
        clone.removeAttribute('data-edge-to');
        clone.removeAttribute('data-edge-key');
        clone.removeAttribute('data-edge-id');
        clone.removeAttribute('data-edge-label');
        clone.removeAttribute('data-focus-match');
        clone.removeAttribute('data-relationship-preview');
        clone.setAttribute('class', 'relationship-flow-pulse');
        clone.setAttribute('pathLength', '1');
        return clone;
      }
      function relationshipTokenKind(edge) {
        var shapes = relationshipEdgeShapes(edge);
        var classEvidence = [edge.getAttribute('class') || ''].concat(shapes.map(function (shape) {
          return shape.getAttribute('class') || '';
        })).join(' ');
        var from = edge.getAttribute('data-edge-from') || '';
        var to = edge.getAttribute('data-edge-to') || '';
        var source = nodes().find(function (node) { return node.getAttribute('data-node-id') === from; });
        var target = nodes().find(function (node) { return node.getAttribute('data-node-id') === to; });
        var sourceKind = source ? source.getAttribute('data-node-kind') || 'neutral' : 'neutral';
        var targetKind = target ? target.getAttribute('data-node-kind') || 'neutral' : 'neutral';
        if (/\ba-security\b/.test(classEvidence) || sourceKind === 'security' || targetKind === 'security' || targetKind === 'failure') return 'security';
        if (/\ba-dashed\b/.test(classEvidence) || sourceKind === 'messagebus' || targetKind === 'messagebus') return 'event';
        if (sourceKind === 'database' || targetKind === 'database') return 'data';
        if (targetKind === 'waiting' || targetKind === 'success') return 'state';
        return 'call';
      }
      function relationshipTokenPath(shape) {
        if (!shape) return '';
        var tagName = String(shape.tagName || '').toLowerCase();
        if (tagName === 'path') return shape.getAttribute('data-motion-path') || shape.getAttribute('d') || '';
        if (tagName === 'line') {
          return 'M ' + shape.getAttribute('x1') + ' ' + shape.getAttribute('y1') +
            ' L ' + shape.getAttribute('x2') + ' ' + shape.getAttribute('y2');
        }
        if (tagName === 'polyline' && shape.points && shape.points.numberOfItems > 1) {
          var commands = [];
          for (var i = 0; i < shape.points.numberOfItems; i += 1) {
            var point = shape.points.getItem(i);
            commands.push((i === 0 ? 'M ' : 'L ') + point.x + ' ' + point.y);
          }
          return commands.join(' ');
        }
        return '';
      }
      function relationshipTokenPart(tagName, className, attrs) {
        var part = document.createElementNS(svgNamespace, tagName);
        part.setAttribute('class', className);
        Object.keys(attrs || {}).forEach(function (name) { part.setAttribute(name, attrs[name]); });
        return part;
      }
      function relationshipTokenGeometry(shape, kind, key, options) {
        options = options || {};
        var pathData = relationshipTokenPath(shape);
        if (!pathData) return null;
        var token = document.createElementNS(svgNamespace, 'g');
        token.setAttribute('class', 'semantic-flow-token ' + (options.className || 'relationship-flow-token'));
        token.setAttribute('data-token-kind', kind);
        token.setAttribute('data-token-edge-key', key);
        token.setAttribute('aria-hidden', 'true');
        token.appendChild(relationshipTokenPart('circle', 'semantic-flow-token-halo', { cx: '0', cy: '0', r: '7' }));
        if (kind === 'data') {
          token.appendChild(relationshipTokenPart('rect', 'relationship-flow-token-shape', { x: '-5', y: '-4', width: '10', height: '8', rx: '2' }));
          token.appendChild(relationshipTokenPart('path', 'relationship-flow-token-ink', { d: 'M -2.8 -1.2 h 5.6 M -2.8 1.4 h 3.8' }));
        } else if (kind === 'event') {
          token.appendChild(relationshipTokenPart('rect', 'relationship-flow-token-shape', { x: '-7', y: '-3', width: '4', height: '6', rx: '1' }));
          token.appendChild(relationshipTokenPart('rect', 'relationship-flow-token-shape', { x: '-2', y: '-3', width: '4', height: '6', rx: '1' }));
          token.appendChild(relationshipTokenPart('rect', 'relationship-flow-token-shape', { x: '3', y: '-3', width: '4', height: '6', rx: '1' }));
        } else if (kind === 'security') {
          token.appendChild(relationshipTokenPart('path', 'relationship-flow-token-shape', { d: 'M 0 -5 L 4 -3.4 V 0 c 0 3 -1.6 4.5 -4 5.5 C -2.4 4.5 -4 3 -4 0 v -3.4 Z' }));
          token.appendChild(relationshipTokenPart('path', 'relationship-flow-token-ink', { d: 'm -2 .2 1.4 1.4 L 2 -1.4' }));
        } else if (kind === 'state') {
          token.appendChild(relationshipTokenPart('circle', 'relationship-flow-token-shape', { cx: '0', cy: '0', r: '5' }));
          token.appendChild(relationshipTokenPart('circle', 'relationship-flow-token-dot', { cx: '0', cy: '0', r: '1.35' }));
        } else {
          token.appendChild(relationshipTokenPart('path', 'relationship-flow-token-ink', { d: 'M -5 -3 L -1 0 L -5 3 M 0 -3 L 4 0 L 0 3' }));
        }
        var motion = document.createElementNS(svgNamespace, 'animateMotion');
        motion.setAttribute('path', pathData);
        motion.setAttribute('dur', options.duration || '1.2s');
        motion.setAttribute('begin', '0s');
        motion.setAttribute('fill', 'freeze');
        motion.setAttribute('rotate', 'auto');
        motion.setAttribute('calcMode', 'spline');
        motion.setAttribute('keyTimes', '0;1');
        motion.setAttribute('keySplines', '.2 0 .2 1');
        token.appendChild(motion);
        return token;
      }
      function createSemanticFlowToken(edge, shape, options) {
        if (!edge || !shape) return null;
        var key = edge.getAttribute('data-edge-key') || (
          edge.getAttribute('data-edge-from') + '\u0000' +
          edge.getAttribute('data-edge-to') + '\u0000' +
          (edge.getAttribute('data-edge-label') || '')
        );
        return relationshipTokenGeometry(shape, relationshipTokenKind(edge), key, options);
      }
      Archify.flowTokens = {
        create: createSemanticFlowToken,
        kind: function (edge) { return relationshipTokenKind(edge); },
        path: relationshipTokenPath
      };
      function renderRelationshipPulse(key) {
        removeRelationshipPulse();
        if (!key || document.documentElement.getAttribute('data-embed') === 'true') return false;
        if (document.hidden || (Archify.motionGovernor && Archify.motionGovernor.isPaused())) return false;
        if (reducedMotionQuery && reducedMotionQuery.matches) return false;
        var matchingEdges = edges().filter(function (edge) {
          return edge.getAttribute('data-edge-key') === key;
        });
        if (!matchingEdges.length) return false;
        var overlay = document.createElementNS(svgNamespace, 'g');
        overlay.setAttribute('class', 'relationship-pulse-overlay');
        overlay.setAttribute('data-relationship-pulse-overlay', '');
        overlay.setAttribute('data-relationship-pulse-key', key);
        overlay.setAttribute('aria-hidden', 'true');
        var tokenAdded = false;
        matchingEdges.forEach(function (edge) {
          var wrapper = document.createElementNS(svgNamespace, 'g');
          if (edge.hasAttribute('transform')) wrapper.setAttribute('transform', edge.getAttribute('transform'));
          var shapes = relationshipEdgeShapes(edge);
          shapes.forEach(function (shape) {
            wrapper.appendChild(relationshipPulseGeometry(shape));
          });
          if (!tokenAdded && shapes.length) {
            var tokenKind = relationshipTokenKind(edge);
            var token = relationshipTokenGeometry(shapes[0], tokenKind, key);
            if (token) {
              wrapper.appendChild(token);
              overlay.setAttribute('data-relationship-token-kind', tokenKind);
              tokenAdded = true;
            }
          }
          if (wrapper.childNodes.length) overlay.appendChild(wrapper);
        });
        if (!overlay.childNodes.length) return false;
        var finishPulse = function () {
          if (overlay.parentNode) overlay.remove();
        };
        overlay.addEventListener('animationend', finishPulse, { once: true });
        overlay.addEventListener('animationcancel', finishPulse, { once: true });
        var firstNode = svg.querySelector('[data-node-id]');
        if (firstNode) svg.insertBefore(overlay, firstNode);
        else svg.appendChild(overlay);
        return true;
      }
      function clearRelationshipPreview(options) {
        options = options || {};
        if (directPreviewTimer) window.clearTimeout(directPreviewTimer);
        directPreviewTimer = null;
        removeRelationshipPulse();
        activeRelationshipPreview = null;
        svg.removeAttribute('data-relationship-preview-active');
        svg.removeAttribute('data-relationship-direct-active');
        if (options.clearPin === true) {
          pinnedRelationship = null;
          pinnedRelationshipKey = null;
          svg.removeAttribute('data-relationship-pin-active');
          clearPayload();
        }
        chip.removeAttribute('data-relationship-previewing');
        edges().forEach(function (edge) { edge.removeAttribute('data-relationship-preview'); });
        nodes().forEach(function (node) {
          node.removeAttribute('data-relationship-preview-node');
          node.removeAttribute('data-relationship-preview-source');
          node.removeAttribute('data-relationship-preview-target');
        });
        Array.prototype.forEach.call(relationshipList.querySelectorAll('[data-preview-active]'), function (button) {
          button.removeAttribute('data-preview-active');
        });
        relationshipHitTargets.forEach(function (target) {
          target.setAttribute('aria-pressed', pinnedRelationshipKey && target.getAttribute('data-relationship-key') === pinnedRelationshipKey ? 'true' : 'false');
          target.removeAttribute('data-preview-active');
        });
        renderRelationshipCopyAction();
        placeRelationshipLens();
      }
      function previewRelationship(button, options) {
        options = options || {};
        if (pinnedRelationshipKey && pinnedRelationship && button !== pinnedRelationship) return;
        clearRelationshipPreview();
        if (!button) return;
        var key = button.getAttribute('data-relationship-key');
        var from = button.getAttribute('data-relationship-from');
        var to = button.getAttribute('data-relationship-to');
        if (!key || !from || !to) return;
        svg.setAttribute('data-relationship-preview-active', key);
        if (options.direct === true) svg.setAttribute('data-relationship-direct-active', key);
        edges().forEach(function (edge) {
          if (edge.getAttribute('data-edge-key') === key) edge.setAttribute('data-relationship-preview', '');
        });
        nodes().forEach(function (node) {
          var id = node.getAttribute('data-node-id');
          if (id !== from && id !== to) return;
          node.setAttribute('data-relationship-preview-node', '');
          if (id === from) node.setAttribute('data-relationship-preview-source', '');
          if (id === to) node.setAttribute('data-relationship-preview-target', '');
        });
        button.setAttribute('data-preview-active', 'true');
        if (!chip.hidden && options.direct !== true) chip.setAttribute('data-relationship-previewing', 'true');
        activeRelationshipPreview = button;
        renderRelationshipPulse(key);
        placeRelationshipLens();
      }
      function syncRelationshipPreview() {
        var next = pinnedRelationship || focusedRelationship || hoveredRelationship;
        if (next === activeRelationshipPreview) return;
        previewRelationship(next, { direct: !!(next && next.hasAttribute('data-relationship-hit-key')) });
      }
      function directRelationshipBlocked() {
        return html.getAttribute('data-embed') === 'true' ||
          html.getAttribute('data-guide-open') === 'true' ||
          container.classList.contains('is-panning') ||
          (activeIds.length > 0 && !pinnedRelationshipKey);
      }
      function scheduleDirectRelationshipPreview(target) {
        if (directPreviewTimer) window.clearTimeout(directPreviewTimer);
        if (pinnedRelationshipKey) return;
        directPreviewTimer = window.setTimeout(function () {
          directPreviewTimer = null;
          if (pinnedRelationshipKey || hoveredRelationship !== target || directRelationshipBlocked()) return;
          previewRelationship(target, { direct: true });
        }, reducedMotionQuery && reducedMotionQuery.matches ? 0 : 90);
      }
      function relationshipHitTarget(key) {
        return relationshipHitTargets.find(function (target) {
          return target.getAttribute('data-relationship-key') === key;
        }) || null;
      }
      function revealPinnedRelationship(record) {
        function reveal() {
          if (!record || pinnedRelationshipKey !== record.key) return true;
          if (!Archify.view || typeof Archify.view.reveal !== 'function') return false;
          Archify.view.reveal([record.from, record.to], { reason: 'relationship-direct' });
          return true;
        }
        if (!reveal()) requestAnimationFrame(reveal);
      }
      function inspectRelationship(key, options) {
        options = options || {};
        if (html.getAttribute('data-embed') === 'true') return false;
        if (directPreviewTimer) window.clearTimeout(directPreviewTimer);
        directPreviewTimer = null;
        hoveredRelationship = null;
        focusedRelationship = null;
        if (pinnedRelationshipKey === key) {
          if (options.toggle === false) return true;
          clear({ updateUrl: options.updateUrl !== false });
          return true;
        }
        var record = relationshipRecordForKey(key);
        if (!record) return false;
        set(record.from, { toggle: false, updateUrl: false });
        var row = Array.prototype.slice.call(relationshipList.querySelectorAll('[data-relationship-key]')).find(function (candidate) {
          return candidate.getAttribute('data-relationship-key') === key;
        });
        if (!row) return false;
        previewRelationship(row);
        pinnedRelationship = row;
        pinnedRelationshipKey = key;
        svg.setAttribute('data-relationship-pin-active', key);
        var target = relationshipHitTarget(key);
        if (target) target.setAttribute('aria-pressed', 'true');
        renderRelationshipCopyAction();
        summary.textContent = viewerText('viewer.passport.relationship.pinned', {
          from: record.fromLabel,
          to: record.toLabel,
          label: record.label
        });
        revealPinnedRelationship(record);
        renderPayload(record);
        showClaim(null, record.edge);
        var authoredKey = record.edge.getAttribute('data-edge-authored-index') || record.key;
        renderSourceEvidence(Archify.sourceEvidence.relationship(authoredKey));
        placeRelationshipLens();
        if (options.updateUrl !== false && record.id) {
          try { history.replaceState(null, '', location.pathname + location.search + '#relation=' + encodeURIComponent(record.id)); } catch (_) {}
        }
        return true;
      }
      function inspectRelationshipById(id, options) {
        var record = relationshipHitRecords().find(function (item) { return item.id === id; });
        return record ? inspectRelationship(record.key, options) : false;
      }
      function installRelationshipHitTargets() {
        if (html.getAttribute('data-embed') === 'true') return 0;
        var records = relationshipHitRecords();
        if (!records.length) return 0;
        relationshipHitOverlay = document.createElementNS(svgNamespace, 'g');
        relationshipHitOverlay.setAttribute('class', 'relationship-hit-overlay');
        relationshipHitOverlay.setAttribute('data-relationship-hit-overlay', '');
        relationshipHitOverlay.setAttribute('role', 'group');
        relationshipHitOverlay.setAttribute('aria-label', viewerText('viewer.passport.relationship.explorer'));
        var relationshipHelp = document.createElementNS(svgNamespace, 'desc');
        relationshipHelp.id = 'archify-relationship-help';
        relationshipHelp.textContent = viewerText('viewer.passport.relationship.help');
        relationshipHitOverlay.appendChild(relationshipHelp);
        records.forEach(function (record, index) {
          var target = document.createElementNS(svgNamespace, 'g');
          target.setAttribute('class', 'relationship-hit-target');
          target.setAttribute('data-relationship-hit-key', record.key);
          target.setAttribute('data-relationship-key', record.key);
          target.setAttribute('data-relationship-from', record.from);
          target.setAttribute('data-relationship-to', record.to);
          if (record.id) target.setAttribute('data-relationship-id', record.id);
          if (record.id && payloadFor(record.id)) target.setAttribute('data-relationship-payload', '');
          target.setAttribute('role', 'button');
          target.setAttribute('tabindex', index === 0 ? '0' : '-1');
          target.setAttribute('aria-pressed', 'false');
          target.setAttribute('aria-describedby', relationshipHelp.id);
          var claim = record.edge.getAttribute('data-edge-detail');
          if (claim) target.setAttribute('aria-description', claim);
          var description = viewerText('viewer.passport.relationship.inspect', {
            index: index + 1,
            total: records.length,
            from: record.fromLabel,
            to: record.toLabel,
            label: record.label
          });
          target.setAttribute('aria-label', description);
          var title = document.createElementNS(svgNamespace, 'title');
          title.textContent = record.fromLabel + ' \u2192 ' + record.toLabel + ' \u00b7 ' + record.label;
          target.appendChild(title);
          record.shapes.forEach(function (shape) {
            target.appendChild(relationshipHitGeometry(shape));
            target.appendChild(relationshipHitGeometry(shape, 'relationship-focus-rail'));
          });
          if (target.childNodes.length > 1) {
            relationshipHitTargets.push(target);
            relationshipHitOverlay.appendChild(target);
          }
        });
        if (!relationshipHitTargets.length) return 0;
        var firstNode = svg.querySelector('[data-node-id]');
        var nodeLayer = firstNode;
        while (nodeLayer && nodeLayer.parentNode && nodeLayer.parentNode !== svg) nodeLayer = nodeLayer.parentNode;
        if (nodeLayer && nodeLayer.parentNode === svg) svg.insertBefore(relationshipHitOverlay, nodeLayer);
        else svg.appendChild(relationshipHitOverlay);
        if (Archify.hoverTooltips && typeof Archify.hoverTooltips.sync === 'function') {
          Archify.hoverTooltips.sync();
        }

        relationshipHitOverlay.addEventListener('pointerdown', function (event) {
          if (event.target.closest('[data-relationship-hit-key]')) event.stopPropagation();
        });
        relationshipHitOverlay.addEventListener('pointerover', function (event) {
          if (event.pointerType === 'touch') return;
          if (finePointerQuery && !finePointerQuery.matches) return;
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target || directRelationshipBlocked() || pinnedRelationshipKey) return;
          if (event.relatedTarget && target.contains(event.relatedTarget)) return;
          hoveredRelationship = target;
          scheduleDirectRelationshipPreview(target);
        });
        relationshipHitOverlay.addEventListener('pointerout', function (event) {
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target || (event.relatedTarget && target.contains(event.relatedTarget))) return;
          if (hoveredRelationship === target) hoveredRelationship = null;
          syncRelationshipPreview();
        });
        relationshipHitOverlay.addEventListener('focusin', function (event) {
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target || directRelationshipBlocked()) return;
          focusedRelationship = target;
          if (!pinnedRelationshipKey) previewRelationship(target, { direct: true });
        });
        relationshipHitOverlay.addEventListener('focusout', function (event) {
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target || (event.relatedTarget && target.contains(event.relatedTarget))) return;
          if (focusedRelationship === target) focusedRelationship = null;
          syncRelationshipPreview();
        });
        relationshipHitOverlay.addEventListener('click', function (event) {
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target || directRelationshipBlocked()) return;
          event.preventDefault();
          event.stopPropagation();
          focusedRelationship = null;
          hoveredRelationship = null;
          inspectRelationship(target.getAttribute('data-relationship-key'));
        });
        relationshipHitOverlay.addEventListener('keydown', function (event) {
          if (event.isComposing || event.keyCode === 229) return;
          var target = event.target.closest('[data-relationship-hit-key]');
          if (!target) return;
          if (event.key === 'Escape' && pinnedRelationshipKey) {
            event.preventDefault();
            clear({ updateUrl: false });
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            focusedRelationship = null;
            hoveredRelationship = null;
            inspectRelationship(target.getAttribute('data-relationship-key'));
            return;
          }
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
          var index = relationshipHitTargets.indexOf(target);
          if (event.key === 'Home') index = 0;
          else if (event.key === 'End') index = relationshipHitTargets.length - 1;
          else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') index = (index + 1) % relationshipHitTargets.length;
          else index = (index - 1 + relationshipHitTargets.length) % relationshipHitTargets.length;
          event.preventDefault();
          relationshipHitTargets.forEach(function (item, itemIndex) { item.setAttribute('tabindex', itemIndex === index ? '0' : '-1'); });
          try { relationshipHitTargets[index].focus({ preventScroll: true }); }
          catch (_) { try { relationshipHitTargets[index].focus(); } catch (_) {} }
        });
        return relationshipHitTargets.length;
      }
      function renderRelationshipLens(id, byId) {
        hoveredRelationship = null;
        focusedRelationship = null;
        clearRelationshipPreview({ clearPin: true });
        renderPassport(id, byId[id]);
        var relationships = relationshipsFor(id, byId);
        chip.removeAttribute('data-relations-expanded');
        relationsBtn.setAttribute('aria-expanded', 'false');
        relationsBtn.textContent = viewerCount('viewer.passport.relationship.count', relationships.length);
        relationsBtn.setAttribute('aria-label', viewerCount('viewer.passport.relationship.show', relationships.length));
        var counts = { out: 0, in: 0, loop: 0 };
        relationships.forEach(function (relationship) { counts[relationship.direction] += 1; });
        summary.textContent = viewerText('viewer.passport.relationship.summary', {
          out: counts.out,
          in: counts.in,
          loops: counts.loop ? viewerText('viewer.passport.relationship.loops', { count: counts.loop }) : ''
        });
        renderReachabilityControls(id);
        relationshipList.textContent = '';
        if (!relationships.length) {
          var empty = document.createElement('p');
          empty.className = 'relationship-lens-empty';
          empty.textContent = viewerText('viewer.passport.relationship.none');
          relationshipList.appendChild(empty);
          return;
        }

        [
          { id: 'in', label: viewerText('viewer.passport.relationship.group.in') },
          { id: 'out', label: viewerText('viewer.passport.relationship.group.out') },
          { id: 'loop', label: viewerText('viewer.passport.relationship.group.loop') }
        ].forEach(function (group) {
          var items = relationships.filter(function (relationship) { return relationship.direction === group.id; });
          if (!items.length) return;
          var section = document.createElement('div');
          section.className = 'relationship-lens-group';
          var heading = document.createElement('span');
          heading.className = 'relationship-lens-group-title';
          heading.textContent = group.label + ' · ' + items.length;
          section.appendChild(heading);
          items.forEach(function (relationship) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'relationship-lens-row';
            button.setAttribute('data-direction', relationship.direction);
            button.setAttribute('data-relationship-target', relationship.neighborId);
            button.setAttribute('data-relationship-key', relationship.key);
            button.setAttribute('data-relationship-from', relationship.from);
            button.setAttribute('data-relationship-to', relationship.to);
            if (relationship.detail) button.setAttribute('aria-description', relationship.detail);
            if (relationship.id) button.setAttribute('data-relationship-id', relationship.id);
            button.setAttribute('aria-label', viewerText('viewer.passport.relationship.row', {
              group: group.label,
              relationship: relationship.label,
              neighbor: relationship.neighborLabel
            }));
            var direction = document.createElement('span');
            direction.className = 'relationship-lens-direction';
            direction.setAttribute('aria-hidden', 'true');
            direction.textContent = viewerText(relationship.direction === 'out'
              ? 'viewer.passport.relationship.direction.out'
              : relationship.direction === 'in'
                ? 'viewer.passport.relationship.direction.in'
                : 'viewer.passport.relationship.direction.loop');
            var target = document.createElement('strong');
            target.textContent = relationship.neighborLabel;
            var relation = document.createElement('small');
            relation.textContent = relationship.label;
            button.appendChild(direction);
            button.appendChild(target);
            button.appendChild(relation);
            section.appendChild(button);
          });
          relationshipList.appendChild(section);
        });
      }
      function lensPlacementBounds() {
        var containerRect = container.getBoundingClientRect();
        if (containerRect.width <= 0 || containerRect.height <= 0 || chip.offsetWidth <= 0 || chip.offsetHeight <= 0) return null;
        var padding = window.innerWidth <= 720 ? 8 : 16;
        var visibleLeft = Math.max(padding, -containerRect.left + padding);
        var visibleRight = Math.min(
          container.clientWidth - padding,
          window.innerWidth - containerRect.left - padding
        );
        var visibleTop = Math.max(padding, -containerRect.top + padding);
        var visibleBottom = Math.min(
          container.clientHeight - padding,
          window.innerHeight - containerRect.top - padding
        );
        var minLeft = visibleLeft;
        var minTop = Math.min(visibleTop, Math.max(padding, visibleBottom - chip.offsetHeight));
        return {
          containerRect: containerRect,
          minLeft: minLeft,
          maxLeft: Math.max(minLeft, visibleRight - chip.offsetWidth),
          minTop: minTop,
          maxTop: Math.max(minTop, visibleBottom - chip.offsetHeight)
        };
      }
      function manualLensPlacementAvailable() {
        return window.innerWidth > 720 && (!finePointerQuery || finePointerQuery.matches);
      }
      function clampLensPosition(position, bounds) {
        if (!position || !bounds) return null;
        return {
          left: Math.max(bounds.minLeft, Math.min(bounds.maxLeft, position.left)),
          top: Math.max(bounds.minTop, Math.min(bounds.maxTop, position.top))
        };
      }
      function currentLensPosition() {
        var bounds = lensPlacementBounds();
        if (!bounds) return null;
        var rect = chip.getBoundingClientRect();
        return clampLensPosition({
          left: rect.left - bounds.containerRect.left,
          top: rect.top - bounds.containerRect.top
        }, bounds);
      }
      function applyManualLensPosition(position) {
        if (!manualLensPlacementAvailable()) return false;
        // A drag or key nudge must not expand the list over the zoom controls.
        chip.style.translate = '';
        var bounds = lensPlacementBounds();
        var clamped = clampLensPosition(position, bounds);
        if (!clamped) return false;
        manualLensPosition = clamped;
        chip.setAttribute('data-manual-placement', 'true');
        chip.style.left = Math.round(clamped.left) + 'px';
        chip.style.top = Math.round(clamped.top) + 'px';
        if (Archify.radar && typeof Archify.radar.sync === 'function') Archify.radar.sync();
        return true;
      }
      function resetLensPlacement(options) {
        options = options || {};
        manualLensPosition = null;
        chip.removeAttribute('data-manual-placement');
        chip.style.removeProperty('left');
        chip.style.removeProperty('top');
        if (options.reposition !== false && !chip.hidden) requestLensPlacement();
      }
      function beginLensDrag(event) {
        if (!manualLensPlacementAvailable() || event.button !== 0 || lensDrag) return;
        var start = currentLensPosition();
        if (!start) return;
        event.preventDefault();
        event.stopPropagation();
        lensDrag = {
          pointerId: event.pointerId,
          originX: event.clientX,
          originY: event.clientY,
          start: start,
          previousManual: manualLensPosition ? { left: manualLensPosition.left, top: manualLensPosition.top } : null,
          moved: false
        };
        chip.setAttribute('data-panel-dragging', 'true');
        try { moveBtn.setPointerCapture(event.pointerId); } catch (_) {}
      }
      function moveLensDrag(event) {
        if (!lensDrag || lensDrag.pointerId !== event.pointerId) return;
        var dx = event.clientX - lensDrag.originX;
        var dy = event.clientY - lensDrag.originY;
        if (!lensDrag.moved && Math.hypot(dx, dy) <= 3) return;
        lensDrag.moved = true;
        event.preventDefault();
        event.stopPropagation();
        applyManualLensPosition({ left: lensDrag.start.left + dx, top: lensDrag.start.top + dy });
      }
      function finishLensDrag(event, cancel) {
        if (!lensDrag || lensDrag.pointerId !== event.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        var activeDrag = lensDrag;
        lensDrag = null;
        if (activeDrag.moved) lensDragClickPointer = activeDrag.pointerId;
        chip.removeAttribute('data-panel-dragging');
        try { moveBtn.releasePointerCapture(event.pointerId); } catch (_) {}
        if (!cancel) return;
        manualLensPosition = activeDrag.previousManual
          ? { left: activeDrag.previousManual.left, top: activeDrag.previousManual.top }
          : null;
        if (manualLensPosition && manualLensPlacementAvailable()) {
          applyManualLensPosition(manualLensPosition);
        } else {
          chip.removeAttribute('data-manual-placement');
          chip.style.removeProperty('left');
          chip.style.removeProperty('top');
          if (!chip.hidden) requestLensPlacement();
        }
      }
      function moveLensWithKeyboard(event) {
        if (event.key === 'Home') {
          event.preventDefault();
          resetLensPlacement();
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey || !manualLensPlacementAvailable()) return;
        var directions = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1]
        };
        var direction = directions[event.key];
        if (!direction) return;
        event.preventDefault();
        var current = manualLensPosition || currentLensPosition();
        if (!current) return;
        var distance = event.shiftKey ? 4 : 16;
        applyManualLensPosition({
          left: current.left + direction[0] * distance,
          top: current.top + direction[1] * distance
        });
      }
      var lensFrame = 0;
      function lensSpace(top, bottom, manual) {
        var list = relationshipList.getBoundingClientRect();
        var space = Math.floor(bottom - top - (chip.getBoundingClientRect().height - list.height));
        var first = relationshipList.querySelector('.relationship-lens-row');
        if (first && !chip.hasAttribute('data-explaining')) {
          // Keep the heading with the first action when choosing a side. At a
          // user-chosen position the heading may scroll out, but a row must fit.
          var minimum = manual ? first.offsetHeight : first.getBoundingClientRect().bottom - list.top + relationshipList.scrollTop;
          if (space >= minimum) return { bottom: bottom, listSpace: space };
        }
        return space >= list.height ? { bottom: bottom } : null;
      }
      function alternateLensSide(nodeRect, top, bottom, gap, manual) {
        var room = lensPlacementBounds();
        if (!room) return null;
        var origin = room.containerRect.left + container.clientLeft;
        // A grazing border does not justify covering the opposite side of the graph.
        if (!manual && (nodeRect.left + Math.min(gap, nodeRect.width / 2) >= origin + chip.offsetLeft + chip.offsetWidth ||
            nodeRect.right + gap > origin + room.maxLeft)) return null;

        var right = room.maxLeft;
        var nav = container.querySelector('.diagram-nav');
        var bar = nav && nav.getBoundingClientRect();
        if (!bar || !bar.height) return { shift: right - chip.offsetLeft, bottom: bottom };
        if (!manual || manual.left + chip.offsetWidth + gap > bar.left - origin) {
          bottom = Math.min(bottom, Math.floor(bar.top - room.containerRect.top - container.clientTop - gap));
        }
        var fit = lensSpace(top, bottom, manual);
        if (manual) return fit;
        if (fit) {
          fit.shift = right - chip.offsetLeft;
          return fit;
        }

        // The list cannot shrink enough to show its first action. Try beside the dock.
        right = bar.left - origin - chip.offsetWidth - gap;
        if (right < room.minLeft || nodeRect.right + gap > origin + right) return null;
        return { shift: right - chip.offsetLeft, bottom: bottom };
      }
      function placeRelationshipLens(reflow) {
        if (lensFrame) {
          reflow = true;
          cancelAnimationFrame(lensFrame);
          lensFrame = 0;
        }
        if (chip.hidden || activeIds.length !== 1) return;
        if (compactPassportViewport()) compactPassportHeight();
        else {
          chip.style.removeProperty('--passport-viewport-top');
          chip.scrollTop = 0;
        }
        var node = svg.querySelector('[data-node-id="' + activeIds[0] + '"]');
        if (!node) return;
        var containerRect = container.getBoundingClientRect();
        var nodeRect = node.getBoundingClientRect();
        if (containerRect.bottom <= 0 || containerRect.top >= window.innerHeight) return;
        fitExplanation();
        var padding = window.innerWidth <= 720 ? 8 : 16;
        var visibleTop = Math.max(padding, -containerRect.top + padding);
        var visibleBottom = Math.min(containerRect.height - padding, window.innerHeight - containerRect.top - padding);
        var mobile = window.innerWidth <= 720;
        var manual = manualLensPlacementAvailable() && manualLensPosition;
        // Hover and keyboard preview must keep the row under the pointer.
        if (manual && reflow !== true) {
          applyManualLensPosition(manual);
          return;
        }
        if (!manual) {
          chip.removeAttribute('data-manual-placement');
          chip.style.removeProperty('left');
        }
        var safeGap = 10;
        var side = mobile ? null : alternateLensSide(nodeRect, visibleTop, visibleBottom, safeGap, manual);
        // Keep the camera's layout origin and avoid resetting the scroll range on preview.
        chip.style.translate = side && !manual ? side.shift + 'px' : '';
        relationshipList.style.setProperty('--lens-list-space', side && side.listSpace ? side.listSpace + 'px' : '');
        // A shorter list can clip a row that already owns keyboard focus.
        // Scroll only this list, leaving the page and the diagram in place.
        if (!mobile && reflow && relationshipList.contains(document.activeElement)) {
          var row = document.activeElement.getBoundingClientRect();
          var list = relationshipList.getBoundingClientRect();
          if (row.bottom > list.bottom) relationshipList.scrollTop += Math.ceil(row.bottom - list.bottom);
          else if (row.top < list.top) relationshipList.scrollTop -= Math.ceil(list.top - row.top);
        }
        if (manual) {
          if (side) manual.top = Math.min(manual.top, side.bottom - chip.offsetHeight);
          applyManualLensPosition(manual);
          return;
        }
        if (side) visibleBottom = side.bottom;
        var maxTop = Math.max(padding, visibleBottom - chip.offsetHeight);
        var minTop = Math.min(visibleTop, maxTop);
        var nodeCenter = nodeRect.top - containerRect.top + nodeRect.height / 2;
        var previewingOnMobile = mobile && chip.getAttribute('data-relationship-previewing') === 'true';
        var compactOnMobile = mobile && chip.getAttribute('data-relations-expanded') !== 'true';
        var preferred;
        if (compactOnMobile) {
          var nodeTop = nodeRect.top - containerRect.top;
          var nodeBottom = nodeRect.bottom - containerRect.top;
          var gap = 10;
          var above = nodeTop - chip.offsetHeight - gap;
          var below = nodeBottom + gap;
          if (above >= visibleTop) preferred = above;
          else if (below + chip.offsetHeight <= visibleBottom - 56) preferred = below;
          else preferred = nodeCenter < (visibleTop + visibleBottom) / 2
            ? Math.max(minTop, visibleBottom - chip.offsetHeight - 56)
            : visibleTop;
        } else if (previewingOnMobile) {
          var pinnedTop = visibleTop;
          var pinnedBottom = Math.max(minTop, visibleBottom - chip.offsetHeight - 56);
          preferred = nodeCenter < (visibleTop + visibleBottom) / 2 ? pinnedBottom : pinnedTop;
        } else {
          preferred = nodeCenter - chip.offsetHeight / 2;
        }
        var chipRect = chip.getBoundingClientRect();
        if (!mobile && (side || chipRect.left < nodeRect.right && chipRect.right > nodeRect.left)) {
          var before = nodeRect.top - containerRect.top - chip.offsetHeight - safeGap;
          var after = nodeRect.bottom - containerRect.top + safeGap;
          if (before >= minTop) preferred = before;
          else if (!side && after <= maxTop) preferred = after;
        }
        var top = Math.max(minTop, Math.min(maxTop, preferred));
        var protectViewerChrome = !mobile || compactOnMobile || previewingOnMobile;
        var protectedRects = (protectViewerChrome
          ? [svg.querySelector('[data-legend]'), container.querySelector('.diagram-nav')]
          : [])
          .filter(function (element) {
            if (!element || element.hidden) return false;
            var style = window.getComputedStyle(element);
            return style.display !== 'none' && style.visibility !== 'hidden';
          })
          .map(function (element) { return element.getBoundingClientRect(); })
          .filter(function (rect) {
            return rect.width > 0 && rect.height > 0 &&
              chipRect.left < rect.right + safeGap && chipRect.right > rect.left - safeGap;
          });
        if (protectedRects.length) {
          var candidates = [top, minTop, maxTop];
          protectedRects.forEach(function (rect) {
            candidates.push(
              rect.top - containerRect.top - chip.offsetHeight - safeGap,
              rect.bottom - containerRect.top + safeGap
            );
          });
          var valid = candidates.map(function (candidate) {
            return Math.max(minTop, Math.min(maxTop, candidate));
          }).filter(function (candidate, index, all) {
            if (all.indexOf(candidate) !== index) return false;
            var candidateTop = containerRect.top + candidate;
            var candidateBottom = candidateTop + chip.offsetHeight;
            return protectedRects.every(function (rect) {
              return candidateBottom <= rect.top - safeGap || candidateTop >= rect.bottom + safeGap;
            });
          });
          valid.sort(function (first, second) {
            return Math.abs(first - preferred) - Math.abs(second - preferred);
          });
          if (valid.length) top = valid[0];
        }
        chip.style.top = Math.round(top) + 'px';
        if (Archify.radar && typeof Archify.radar.sync === 'function') Archify.radar.sync();
      }
      function requestLensPlacement() {
        if (lensFrame) return;
        lensFrame = requestAnimationFrame(function () { placeRelationshipLens(true); });
      }
      function clear(options) {
        options = options || {};
        if (lensDrag) {
          var dragPointerId = lensDrag.pointerId;
          lensDrag = null;
          chip.removeAttribute('data-panel-dragging');
          try { moveBtn.releasePointerCapture(dragPointerId); } catch (_) {}
        }
        var restoreNode = options.restoreFocus === true && activeIds.length === 1
          ? svg.querySelector('[data-node-id="' + activeIds[0] + '"]')
          : null;
        clearReachability({ updateUrl: false });
        if (Archify.intentTrace && typeof Archify.intentTrace.clear === 'function') {
          Archify.intentTrace.clear({ announce: false });
        }
        hoveredRelationship = null;
        focusedRelationship = null;
        clearRelationshipPreview({ clearPin: true });
        activeIds = [];
        svg.removeAttribute('data-focus-active');
        nodes().forEach(function (node) {
          node.removeAttribute('data-focus-match');
          node.removeAttribute('data-focus-selected');
          node.setAttribute('aria-pressed', 'false');
        });
        edges().forEach(function (edge) { edge.removeAttribute('data-focus-match'); });
        closeExplanation({ restoreFocus: false });
        if (explainBtn) explainBtn.hidden = true;
        chip.removeAttribute('data-focus-tone');
        chip.hidden = true;
        label.textContent = '';
        detail.textContent = '';
        detail.hidden = true;
        kind.textContent = '';
        kind.hidden = true;
        if (contextSep) contextSep.hidden = true;
        context.textContent = '';
        context.hidden = true;
        tag.textContent = '';
        tag.hidden = true;
        if (brand) {
          brand.textContent = '';
          brand.hidden = true;
        }
        if (badges) badges.hidden = true;
        semanticId.textContent = '';
        semanticId.hidden = true;
        evidence.hidden = true;
        evidenceLinks.textContent = '';
        repositoryLink.removeAttribute('href');
        repositoryLink.textContent = '';
        summary.textContent = '';
        reachSection.hidden = true;
        upstreamCount.textContent = '0';
        downstreamCount.textContent = '0';
        upstreamBtn.disabled = true;
        downstreamBtn.disabled = true;
        relationshipList.textContent = '';
        copyBtn.removeAttribute('data-copy-state');
        copyBtn.textContent = viewerText('viewer.passport.copy');
        copyBtn.setAttribute('aria-label', viewerText('viewer.passport.copy.focus'));
        copyBtn.title = copyBtn.textContent;
        relationsBtn.textContent = viewerText('viewer.passport.relations');
        relationsBtn.setAttribute('aria-label', viewerText('viewer.passport.relations.show'));
        relationsBtn.setAttribute('aria-expanded', 'false');
        chip.removeAttribute('data-relations-expanded');
        if (options.preserveLensPlacement !== true) resetLensPlacement({ reposition: false });
        if (options.preserveView !== true && Archify.view && typeof Archify.view.reset === 'function') {
          Archify.view.reset({ automatic: true });
        }
        if (options.updateUrl !== false) {
          try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
        }
        if (restoreNode) {
          try { restoreNode.focus({ preventScroll: true }); }
          catch (_) { try { restoreNode.focus(); } catch (_) {} }
        }
      }

      function setMany(ids, options) {
        options = options || {};
        if (Archify.legendPreview && typeof Archify.legendPreview.clear === 'function') Archify.legendPreview.clear();
        var nodeList = nodes();
        var byId = Object.create(null);
        nodeList.forEach(function (node) { byId[node.getAttribute('data-node-id')] = node; });
        var normalized = [];
        (ids || []).forEach(function (id) {
          if (byId[id] && normalized.indexOf(id) === -1) normalized.push(id);
        });
        if (!normalized.length) return false;
        // Hash restoration and internal selections use this path too. Reveal
        // tree ancestors before measuring the selected node for its lens.
        if (Archify.treeBranches && Archify.treeBranches.active) {
          normalized.forEach(function (id) { Archify.treeBranches.reveal(id); });
        }
        if (normalized.length === activeIds.length && normalized.every(function (id, index) { return activeIds[index] === id; }) && options.toggle !== false) {
          clear();
          return true;
        }

        var preserveLensPlacement = activeIds.length === 1 && normalized.length === 1 && !chip.hidden;
        clear({ updateUrl: false, preserveView: true, preserveLensPlacement: preserveLensPlacement });
        activeIds = normalized;
        var selected = Object.create(null);
        var related = Object.create(null);
        var seenEdges = {};
        var matchedEdges = 0;
        normalized.forEach(function (id) { selected[id] = true; related[id] = true; });
        var selectionMode = options.mode === 'selection' || normalized.length > 1;

        edges().forEach(function (edge) {
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          var match = selectionMode ? selected[from] && selected[to] : selected[from] || selected[to];
          if (!match) return;
          edge.setAttribute('data-focus-match', '');
          if (!selectionMode) { related[from] = true; related[to] = true; }
          var edgeKey = edge.getAttribute('data-edge-key') || (from + '\u0000' + to + '\u0000' + (edge.getAttribute('data-edge-label') || ''));
          if (!seenEdges[edgeKey]) { seenEdges[edgeKey] = true; matchedEdges += 1; }
        });
        nodeList.forEach(function (node) {
          var nodeId = node.getAttribute('data-node-id');
          if (related[nodeId]) node.setAttribute('data-focus-match', '');
          if (selected[nodeId]) {
            node.setAttribute('data-focus-selected', '');
            node.setAttribute('aria-pressed', 'true');
          }
        });
        svg.setAttribute('data-focus-active', normalized.join(' '));
        var defaultLabel = normalized.length === 1
          ? nodeLabel(byId[normalized[0]], normalized[0])
          : viewerText('viewer.focus.selectedNodes', { count: normalized.length });
        label.textContent = options.label || defaultLabel;
        chip.hidden = options.hideChip === true || normalized.length !== 1 || selectionMode;
        if (!chip.hidden) {
          renderRelationshipLens(normalized[0], byId);
          placeRelationshipLens(true);
        }
        if (options.updateUrl !== false) {
          var key = options.urlKey || 'focus';
          var value = options.urlValue || normalized[0];
          try { history.replaceState(null, '', location.pathname + location.search + '#' + key + '=' + encodeURIComponent(value)); } catch (_) {}
        }
        return true;
      }

      function set(id, options) {
        options = options || {};
        options.mode = 'neighborhood';
        return setMany([id], options);
      }

      function copyFocusLink() {
        if (activeIds.length !== 1) return Promise.resolve(false);
        var record = pinnedRelationshipRecord();
        var relationId = record && record.id;
        var value = readerLink(relationId
          ? 'relation=' + encodeURIComponent(relationId)
          : 'focus=' + encodeURIComponent(activeIds[0]) + (reachabilityMode ? '&reach=' + reachabilityMode : ''));
        return (value === null ? Promise.resolve(false) : copyReaderText(value)).then(function (copied) {
          copyBtn.setAttribute('data-copy-state', copied ? 'copied' : 'failed');
          copyBtn.textContent = viewerText(copied ? 'viewer.common.copied' : 'viewer.common.copyFailed');
          copyBtn.title = copyBtn.textContent;
          copyBtn.setAttribute('aria-label', copied
            ? viewerText(relationId ? 'viewer.passport.copy.pinned.success' : 'viewer.passport.copy.focused.success')
            : viewerText(relationId ? 'viewer.passport.copy.pinned.failed' : 'viewer.passport.copy.focused.failed'));
          window.setTimeout(function () {
            renderRelationshipCopyAction();
          }, 1600);
          return copied;
        });
      }

      svg.addEventListener('click', function (event) {
        if (container.getAttribute('data-just-panned') === 'true') return;
        var node = event.target.closest('[data-node-id]');
        if (node) {
          // Ctrl/Cmd+单击：跳过 focus，直接打开 Passport 列表第一项子图
          if ((event.ctrlKey || event.metaKey) && openPrimaryDrilldown(node)) {
            event.preventDefault();
            return;
          }
          // Alt+单击：即使节点包了原生 <a> 也不跳，只 focus（审稿：探路仍要能选中）
          if (event.altKey) {
            event.preventDefault();
          } else if (event.target.closest('a[data-archify-drilldown]')) {
            // 单目标：交给浏览器跟 <a>，不再 set(id) 以免抢导航
            return;
          }
          var id = node.getAttribute('data-node-id');
          set(id);
          if (activeIds.indexOf(id) !== -1 && Archify.view && typeof Archify.view.reveal === 'function') {
            Archify.view.reveal([id], { includeNeighbors: true, reason: 'focus' });
          }
        }
        else if (activeIds.length) clear();
      });
      // 双击同样默认打开排在最上面的子图（与 Ctrl+单击一致）
      svg.addEventListener('dblclick', function (event) {
        if (container.getAttribute('data-just-panned') === 'true') return;
        var node = event.target.closest('[data-node-id]');
        if (!node) return;
        if (openPrimaryDrilldown(node)) {
          event.preventDefault();
        }
      });

      svg.addEventListener('keydown', function (event) {
        var node = event.target.closest('[data-node-id]');
        if (!node || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        var id = node.getAttribute('data-node-id');
        set(id);
        if (activeIds.indexOf(id) !== -1 && Archify.view && typeof Archify.view.reveal === 'function') {
          Archify.view.reveal([id], { includeNeighbors: true, reason: 'focus' });
        }
      });
      moveBtn.addEventListener('pointerdown', beginLensDrag);
      moveBtn.addEventListener('pointermove', moveLensDrag);
      moveBtn.addEventListener('pointerup', function (event) { finishLensDrag(event, false); });
      moveBtn.addEventListener('pointercancel', function (event) { finishLensDrag(event, true); });
      moveBtn.addEventListener('lostpointercapture', function (event) { finishLensDrag(event, true); });
      moveBtn.addEventListener('dblclick', function (event) {
        event.preventDefault();
        event.stopPropagation();
        resetLensPlacement();
      });
      moveBtn.addEventListener('keydown', moveLensWithKeyboard);
      clearBtn.addEventListener('click', function () { clear({ restoreFocus: true }); });
      copyBtn.addEventListener('click', copyFocusLink);
      if (explainBtn) explainBtn.addEventListener('click', function (event) { event.stopPropagation(); toggleExplanation(); });
      if (explanationBack) {
        explanationBack.addEventListener('click', function (event) { event.stopPropagation(); closeExplanation(); });
      }
      if (parentBackBtn) parentBackBtn.addEventListener('click', navigateToParent);
      rewriteDrilldownAnchors();
      syncParentBackControls();
      upstreamBtn.addEventListener('click', function () { applyReachability('upstream'); });
      downstreamBtn.addEventListener('click', function () { applyReachability('downstream'); });
      relationsBtn.addEventListener('click', function () {
        var expanded = chip.getAttribute('data-relations-expanded') === 'true';
        if (expanded) chip.removeAttribute('data-relations-expanded');
        else chip.setAttribute('data-relations-expanded', 'true');
        relationsBtn.setAttribute('aria-expanded', expanded ? 'false' : 'true');
        relationsBtn.setAttribute('aria-label', viewerText(expanded
          ? 'viewer.passport.relations.show'
          : 'viewer.passport.relations.hide'));
        placeRelationshipLens();
      });
      relationshipList.addEventListener('click', function (event) {
        var button = event.target.closest('[data-relationship-target]');
        if (!button) return;
        var id = button.getAttribute('data-relationship-target');
        set(id, { toggle: false });
        if (Archify.view && typeof Archify.view.reveal === 'function') {
          Archify.view.reveal([id], { includeNeighbors: true, reason: 'relationship' });
        }
        var node = svg.querySelector('[data-node-id="' + id + '"]');
        if (node) {
          try { node.focus({ preventScroll: true }); } catch (_) { try { node.focus(); } catch (_) {} }
        }
      });
      relationshipList.addEventListener('pointerover', function (event) {
        if (event.pointerType === 'touch') return;
        if (finePointerQuery && !finePointerQuery.matches) return;
        var button = event.target.closest('[data-relationship-key]');
        if (!button || !relationshipList.contains(button)) return;
        if (event.relatedTarget && button.contains(event.relatedTarget)) return;
        hoveredRelationship = button;
        syncRelationshipPreview();
      });
      relationshipList.addEventListener('pointerout', function (event) {
        var button = event.target.closest('[data-relationship-key]');
        if (!button || (event.relatedTarget && button.contains(event.relatedTarget))) return;
        if (hoveredRelationship === button) hoveredRelationship = null;
        syncRelationshipPreview();
      });
      relationshipList.addEventListener('focusin', function (event) {
        var button = event.target.closest('[data-relationship-key]');
        if (!button) return;
        focusedRelationship = button;
        syncRelationshipPreview();
      });
      relationshipList.addEventListener('focusout', function (event) {
        var button = event.target.closest('[data-relationship-key]');
        if (!button || (event.relatedTarget && button.contains(event.relatedTarget))) return;
        if (focusedRelationship === button) focusedRelationship = null;
        syncRelationshipPreview();
      });
      relationshipList.addEventListener('keydown', function (event) {
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
        var buttons = Array.prototype.slice.call(relationshipList.querySelectorAll('[data-relationship-target]'));
        if (!buttons.length) return;
        var index = buttons.indexOf(document.activeElement);
        if (event.key === 'Home') index = 0;
        else if (event.key === 'End') index = buttons.length - 1;
        else if (event.key === 'ArrowDown') index = Math.min(buttons.length - 1, Math.max(0, index + 1));
        else index = Math.max(0, index < 0 ? 0 : index - 1);
        event.preventDefault();
        buttons[index].focus();
      });
      document.addEventListener('pointerdown', function () {
        lensDragClickPointer = null;
      }, true);
      document.addEventListener('click', function (event) {
        // Losing capture (for example when a resize hides the handle) can
        // retarget this drag's final click to the page. It is not dismissal.
        // A new pointerdown releases the guard; keyboard clicks remain live.
        if (lensDragClickPointer != null && event.detail > 0 &&
            (event.pointerId == null || event.pointerId === lensDragClickPointer)) {
          lensDragClickPointer = null;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        var target = event.target;
        if (chip.hidden || !target || typeof target.closest !== 'function' || chip.contains(target)) return;
        if (container.getAttribute('data-just-panned') === 'true') return;
        // Export consumes the active semantic snapshot and the diagram nav
        // operates on it; neither is an outside selection. Genuine outside
        // activation still clears it.
        if (target.closest('[data-node-id], [data-relationship-hit-key], .overview-map, .diagram-nav, #btn-export, #export-menu')) return;
        clear();
      }, true);
      window.addEventListener('scroll', requestLensPlacement, { passive: true });
      window.addEventListener('resize', requestLensPlacement);
      container.addEventListener('scroll', requestLensPlacement, { passive: true });
      // Reader and Chrome may finish resizing the stage after window resize.
      // Padding can change the outer bounds while the content box stays fixed.
      // The absolute Passport does not resize its container when reclamped.
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function () {
          if (!chip.hidden) requestLensPlacement();
        }).observe(container, { box: 'border-box' });
      }
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) removeRelationshipPulse();
      });
      function syncRelationshipMotionPreference(event) {
        if (event.matches) removeRelationshipPulse();
      }
      if (reducedMotionQuery) {
        if (typeof reducedMotionQuery.addEventListener === 'function') {
          reducedMotionQuery.addEventListener('change', syncRelationshipMotionPreference);
        } else if (typeof reducedMotionQuery.addListener === 'function') {
          reducedMotionQuery.addListener(syncRelationshipMotionPreference);
        }
      }

      installRelationshipHitTargets();

      function syncFocusFromHash() {
        try {
          var params = new URLSearchParams(location.hash.replace(/^#/, ''));
          var relation = params.get('relation');
          var initial = params.get('focus');
          var reach = params.get('reach');
          if (relation) {
            if (html.getAttribute('data-embed') === 'true' ||
                !inspectRelationshipById(relation, { updateUrl: false, toggle: false })) clear({ updateUrl: false });
          }
          else if (initial) {
            if (set(initial, { updateUrl: false, toggle: false }) &&
                (reach === 'upstream' || reach === 'downstream')) {
              applyReachability(reach, { updateUrl: false, toggle: false, reveal: false });
            }
          }
          else clear({ updateUrl: false });
        } catch (_) {}
      }

      window.addEventListener('hashchange', syncFocusFromHash);
      syncFocusFromHash();

      return {
        set: set,
        setMany: setMany,
        clear: clear,
        copyLink: copyFocusLink,
        explain: toggleExplanation,
        explaining: function () { return chip.getAttribute('data-explaining') === 'true'; },
        reach: applyReachability,
        clearReach: clearReachability,
        reachabilitySnapshot: reachabilitySnapshot,
        inspectRelationship: inspectRelationship,
        inspectRelationshipById: inspectRelationshipById,
        reposition: placeRelationshipLens,
        relationship: function () {
          var record = pinnedRelationshipRecord();
          return record ? { id: record.id || null, key: record.key, from: record.from, to: record.to, label: record.label } : null;
        },
        reachability: function () {
          return activeReachability ? {
            direction: activeReachability.direction,
            originId: activeReachability.originId,
            nodeIds: activeReachability.nodeIds.slice(),
            edgeKeys: activeReachability.edgeKeys.slice(),
            maxDepth: activeReachability.maxDepth
          } : null;
        },
        active: function () { return activeIds.length === 0 ? null : (activeIds.length === 1 ? activeIds[0] : activeIds.slice()); }
      };
    })();
