    /* ============================================================
       Node Finder — stable-ID search over the existing semantic SVG.
       Search never changes the IR or SVG geometry: selecting a result resets
       the viewport and delegates to semantic focus.
       ============================================================ */
    Archify.finder = (function () {
      var html = document.documentElement;
      var container = document.querySelector('.diagram-container');
      var svg = container.querySelector('svg');
      var trigger = document.getElementById('btn-node-finder');
      var panel = document.getElementById('node-finder');
      var heading = document.getElementById('node-finder-title');
      var closeBtn = document.getElementById('node-finder-close');
      var input = document.getElementById('node-finder-input');
      var results = document.getElementById('node-finder-results');
      var empty = document.getElementById('node-finder-empty');
      var status = document.getElementById('node-finder-status');
      var visibleItems = [];
      var repository = Archify.sourceEvidence.repository();
      if (repository) {
        var finderName = viewerText('viewer.finder.repository.title');
        trigger.setAttribute('aria-label', finderName);
        trigger.title = finderName + ' (/)';
        input.setAttribute('aria-label', viewerText('viewer.finder.repository.placeholder'));
      }

      function defaultContext() {
        return {
          kind: 'focus',
          title: repository ? viewerText('viewer.finder.repository.title') : viewerText('viewer.finder.title'),
          placeholder: repository ? viewerText('viewer.finder.repository.placeholder') : viewerText('viewer.finder.placeholder'),
          empty: repository ? viewerText('viewer.finder.repository.empty') : viewerText('viewer.finder.empty'),
          resultsLabel: repository ? viewerText('viewer.finder.repository.title') : viewerText('viewer.finder.results'),
          availableNoun: repository ? viewerText('viewer.finder.repository.noun') : viewerText('viewer.finder.noun.nodes'),
          allowedIds: null,
          badges: null
        };
      }

      var context = defaultContext();

      function semanticType(node) {
        var authored = node.getAttribute('data-node-kind');
        if (authored) return authored;
        var types = ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external'];
        return types.find(function (type) { return node.querySelector('.c-' + type); }) || 'node';
      }

      function connectionsFor(id) {
        var count = 0;
        var seen = {};
        Array.prototype.forEach.call(svg.querySelectorAll('[data-edge-from][data-edge-to]'), function (edge) {
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          var key = from + '\u0000' + to;
          if ((from === id || to === id) && !seen[key]) {
            seen[key] = true;
            count += 1;
          }
        });
        return count;
      }

      function itemFor(node) {
        var id = node.getAttribute('data-node-id');
        var label = node.getAttribute('data-node-label') || (node.getAttribute('aria-label') || id).replace(/^Focus\s+/, '');
        var text = [node.textContent, node.getAttribute('data-node-detail')].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        var sublabel = node.getAttribute('data-node-sublabel') || '';
        var context = node.getAttribute('data-node-context') || '';
        var tag = node.getAttribute('data-node-tag') || '';
        var brand = node.getAttribute('data-node-brand') || '';
        var type = semanticType(node);
        var sources = Archify.sourceEvidence.node(id);
        var sourceSearch = sources.map(function (source) {
          return [source.path, source.label, source.line, source.endLine].filter(Boolean).join(' ');
        }).join(' ');
        return {
          id: id,
          label: label,
          type: type,
          sublabel: sublabel,
          context: context,
          tag: tag,
          brand: brand,
          sources: sources,
          links: connectionsFor(id),
          search: (id + ' ' + label + ' ' + type + ' ' + sublabel + ' ' + context + ' ' + tag + ' ' + sourceSearch + ' ' + text).toLowerCase() + ' ' + brand.toLowerCase(),
          node: node
        };
      }

      var items = Array.from(svg.querySelectorAll('[data-node-id]'), itemFor);
      var relationships = new Map();
      var endpointCounts = new Map();
      svg.querySelectorAll('[data-edge-key][data-edge-from][data-edge-to]').forEach(function (edge) {
        var key = edge.getAttribute('data-edge-key');
        var value = edge.getAttribute('data-edge-detail');
        // Focus pins the rendered key. Evidence is indexed before routing reorders the arrows.
        var authoredKey = edge.getAttribute('data-edge-authored-index') || key;
        var sources = Archify.sourceEvidence.relationship(authoredKey);
        if (!value && !sources.length) return;
        var endpoints = edge.getAttribute('data-edge-from') + ' → ' + edge.getAttribute('data-edge-to');
        var label = edge.getAttribute('data-edge-label') || endpoints;
        var id = '#' + (edge.getAttribute('data-edge-id') || (Number(key) + 1));
        // An arrow and its caption can carry the same relationship attributes.
        if (relationships.has(id)) return;
        endpointCounts.set(endpoints, (endpointCounts.get(endpoints) || 0) + 1);
        relationships.set(id, { id: id, key: key, label: label, type: 'relationship', links: 1, sources: sources,
          sublabel: value, context: endpoints, search: [label, id, endpoints, value].join(' ').toLowerCase() });
      });

      function sourceMatches(query, available) {
        var hits = new Map();
        if (!query) return { hits: hits };
        // Only interpret a numeric suffix as a location for a known path.
        var range = /^(.+):([1-9][0-9]*)(?:-([1-9][0-9]*))?$/.exec(query);
        var rawPath = range ? range[1] : query;
        var path = rawPath.replace(/^\.\//, '');
        var basename = !rawPath.includes('/');
        var start = range && Number(range[2]);
        var end = range && Number(range[3] || range[2]);
        var known = false;
        available.forEach(function (item) {
          var matches = item.sources.filter(function (source) {
            if (source.path !== path && !(basename && source.path.endsWith('/' + path))) return false;
            known = true;
            return !range || (source.line && start <= end && source.line <= end && (source.endLine || source.line) >= start);
          });
          if (matches.length) hits.set(item, matches);
        });
        return { hits: hits, location: known && range };
      }

      function showSource(item, matches, button, links, meta) {
        var source = matches[0];
        var range = source.line ? 'L' + source.line + (source.endLine && source.endLine !== source.line ? '–' + source.endLine : '') : '';
        // Prefer the route over an auto-generated ID. Parallel arrows still need both.
        var identity = item.context;
        if (item.node || endpointCounts.get(item.context) > 1) {
          identity = [item.context, item.id].filter(Boolean).join(' · ');
        }
        var path = source.path;
        if (repository.baseRevision) path += ' @ ' + (source.revision || repository.revision).slice(0, 7);
        var location = range + (matches.length > 1 ? ' +' + (matches.length - 1) : '');
        var description = [item.context, item.id, path, location].filter(Boolean).join(' · ');
        button.setAttribute('aria-label', button.getAttribute('aria-label') + ' · ' + description);
        if (location) {
          links.textContent = location;
          links.title = description;
          links.removeAttribute('data-zero');
        }
        meta.className = 'finder-source';
        meta.textContent = (identity === item.label ? '' : identity + '\n') + path;
        meta.title = description;
      }

      function refreshNode(node) {
        var index = items.findIndex(item => item.node === node);
        if (index < 0) return;
        items[index] = itemFor(node);
        if (!panel.hidden) render(input.value);
      }

      function resultButtons() {
        return Array.prototype.slice.call(results.querySelectorAll('.node-finder-result'));
      }

      function resolveContext(options) {
        var requested = options && options.context ? options.context : null;
        if (!requested) return defaultContext();
        var resolved = defaultContext();
        Object.keys(requested).forEach(function (key) { resolved[key] = requested[key]; });
        return resolved;
      }

      function availableItems() {
        if (!context.allowedIds) return context.kind === 'focus' ? items.concat(Array.from(relationships.values())) : items.slice();
        return items.filter(function (item) { return context.allowedIds.indexOf(item.id) !== -1; });
      }

      function applyContext() {
        panel.setAttribute('data-context', context.kind);
        heading.textContent = context.title;
        input.placeholder = context.placeholder;
        empty.textContent = context.empty;
        results.setAttribute('aria-label', context.resultsLabel);
      }

      function select(id) {
        var edge = relationships.get(id);
        if (edge && context.kind === 'focus') {
          close({ restoreFocus: false });
          return Archify.focus.inspectRelationship(edge.key, { toggle: false });
        }
        var item = items.find(function (candidate) { return candidate.id === id; });
        if (!item) return false;
        if (Archify.view && typeof Archify.view.reset === 'function') Archify.view.reset({ automatic: true });
        Archify.focus.set(id, { toggle: false });
        if (Archify.view && typeof Archify.view.reveal === 'function') {
          Archify.view.reveal([id], { includeNeighbors: true, reason: 'finder' });
        }
        close({ restoreFocus: false });
        try { item.node.focus({ preventScroll: true }); } catch (_) { try { item.node.focus(); } catch (_) {} }
        return true;
      }

      function render(query) {
        query = (query || '').trim();
        var available = availableItems();
        var matches = sourceMatches(repository && context.kind === 'focus' ? query : '', available);
        var lower = query.toLowerCase();
        visibleItems = Array.from(matches.hits.keys());
        if (!matches.location) {
          visibleItems = visibleItems.concat(available.filter(function (item) {
            return !matches.hits.has(item) && item.search.includes(lower);
          }));
        }
        results.textContent = '';
        visibleItems.forEach(function (item) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'node-finder-result';
          button.setAttribute('data-node-id', item.id);
          var badge = context.badges && context.badges[item.id]
            ? context.badges[item.id]
            : context.kind === 'focus'
              ? viewerCount('viewer.finder.link', item.links)
              : String(item.links);
          var action = viewerCount('viewer.finder.result.focus', item.links, { label: item.label });
          button.setAttribute('aria-label', action);

          var name = document.createElement('strong');
          name.textContent = item.label;
          var links = document.createElement('em');
          links.textContent = badge;
          links.title = context.kind === 'focus' ? badge : action;
          if (item.links === 0) links.setAttribute('data-zero', 'true');
          var meta = document.createElement('small');
          meta.textContent = [viewerKindLabel(item.type), item.id, item.sublabel, item.tag].filter(Boolean).join(' \u00b7 ');
          meta.title = [viewerKindLabel(item.type), item.id, item.context, item.sublabel, item.tag].filter(Boolean).join(' \u00b7 ');
          if (matches.hits.has(item)) showSource(item, matches.hits.get(item), button, links, meta);
          button.appendChild(name);
          button.appendChild(links);
          button.appendChild(meta);
          button.addEventListener('click', function () { select(item.id); });
          results.appendChild(button);
        });
        empty.hidden = visibleItems.length !== 0;
        status.textContent = query
          ? viewerText('viewer.finder.status.filtered', {
              visible: visibleItems.length,
              available: available.length,
              noun: context.availableNoun
            })
          : viewerText('viewer.finder.status.all', { available: available.length, noun: context.availableNoun });
      }

      function open(options) {
        if (html.getAttribute('data-embed') === 'true') return false;
        if (Archify.legendPreview && typeof Archify.legendPreview.clear === 'function') Archify.legendPreview.clear();
        if (Archify.exportMenu && Archify.exportMenu.isOpen()) Archify.exportMenu.close(false);
        context = resolveContext(options || {});
        applyContext();
        panel.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        input.value = '';
        render('');
        requestAnimationFrame(function () { input.focus(); });
        return true;
      }

      function close(options) {
        options = options || {};
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        input.value = '';
        if (options.restoreFocus !== false) {
          trigger.focus();
        }
      }

      function toggle() { return panel.hidden ? open() : (close(), false); }

      trigger.addEventListener('click', toggle);
      closeBtn.addEventListener('click', function () { close(); });
      input.addEventListener('input', function () { render(input.value); });
      input.addEventListener('keydown', function (event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        var buttons = resultButtons();
        if (event.key === 'ArrowDown' && buttons.length) {
          event.preventDefault();
          buttons[0].focus();
        } else if (event.key === 'Enter' && visibleItems.length) {
          event.preventDefault();
          select(visibleItems[0].id);
        }
      });
      results.addEventListener('keydown', function (event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        var buttons = resultButtons();
        var index = buttons.indexOf(document.activeElement);
        if (index < 0 || !buttons.length) return;
        var next = null;
        if (event.key === 'ArrowDown') next = (index + 1) % buttons.length;
        else if (event.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        if (next !== null) {
          event.preventDefault();
          buttons[next].focus();
        }
      });
      panel.addEventListener('keydown', function (event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      });
      document.addEventListener('click', function (event) {
        if (!panel.hidden && !panel.contains(event.target) && !event.target.closest('[data-node-finder-trigger]')) close({ restoreFocus: false });
      });

      render('');
      return {
        refreshNode: refreshNode,
        open: open,
        close: close,
        toggle: toggle,
        select: select,
        isOpen: function () { return !panel.hidden; },
        context: function () { return context.kind; },
        count: items.length
      };
    })();
