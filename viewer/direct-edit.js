    /* Standalone, opt-in editing. Keep authored geometry, live previews and
       committed values separate. Reading never indexes or restores a draft. */
    Archify.directEdit = (function () {
      const html = document.documentElement;
      const svg = document.querySelector('.diagram-container > svg');
      const fixedLayout = svg.matches('[data-sequence-column-fit], [data-timeline-ui], [data-waterfall-ui]');
      const byId = id => document.getElementById(id);
      const message = name => viewerText('viewer.edit.' + name);
      const saveShortcut = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '') ? '⌘S' : 'Ctrl+S';
      const button = byId('btn-direct-edit');
      const bar = byId('direct-edit-bar');
      const input = byId('direct-edit-input');
      const undoButton = byId('edit-undo');
      const redoButton = byId('edit-redo');
      const resetButton = byId('edit-reset');
      const saveButton = byId('edit-save');
      const doneButton = byId('edit-done');
      const nodePanel = byId('direct-edit-node');
      const edgePanel = byId('direct-edit-edge');
      const alignPanel = byId('direct-edit-align');
      const toneButton = byId('edit-tone');
      const swatches = byId('edit-swatches');
      const visibility = byId('edit-visibility');
      const styleButton = byId('edit-style');
      const help = byId('direct-edit-help');
      const draft = byId('direct-edit-draft');
      const hint = byId('direct-edit-hint');
      const status = byId('direct-edit-status');
      const compact = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 720px)') : null;
      const tones = Archify.sketchSurface.tones;
      const nodes = new Map();
      const edges = new Map();
      const groups = new Map();
      const labels = new Map();
      const branches = [];
      const composites = [];
      const junctions = [];
      let trunks, unbundled = false;
      const selection = new Set();
      const undoStack = [];
      const redoStack = [];
      const origin = { dx: 0, dy: 0 };
      let session = null;
      let drag = null;
      let editing = null;
      let selectedEdge = null;
      let overlay, rings, guides, marquee;
      let popup, popover, statusTimer, hintFadeTimer, draftKey, ownKey, pendingDraft;
      const otherDrafts = [];
      let space = false;
      let positionFrame = 0;
      let savedSignature = null;
      let fileHandle = null;
      let previewToken = null;
      let saving = false;
      let hintDismissed = false;
      let unloadBound = false;

      function active() { return session !== null; }
      function restore(el, name, value) {
        if (value == null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
      function shape(tag, attrs) {
        const el = document.createElementNS(svg.namespaceURI, tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        return el;
      }
      function round(value) { return Math.round(value * 1000) / 1000; }
      function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
      function diagramTitle() {
        const title = svg.querySelector('#archify-diagram-title') || document.querySelector('.header h1');
        return title ? title.textContent : document.title;
      }
      function edgeId(el) { return el.dataset.edgeId || el.dataset.edgeKey; }
      // A label plate can be indexed without a matching route. An empty
      // points list is valid when we can measure the path itself.
      function hasRoute(edge) { return edge?.path && Array.isArray(edge.points); }
      function indexDiagram() {
        svg.querySelectorAll('g[data-node-id]').forEach(el => {
          const card = el.querySelector(':scope > rect[data-animate="node"], :scope > rect[class*="c-"]:not(.c-mask)');
          const tone = tones.find(name => card?.classList.contains('c-' + name));
          const node = {
            id: el.dataset.nodeId, el, card: card || el, transform: el.getAttribute('transform'),
            links: [], base: { ...origin, ...(tone && { tone }) }
          };
          nodes.set(node.id, node);
          registerLabel(node, 'label', el.querySelector(':scope > text[data-node-label]'));
          registerLabel(node, 'sublabel', el.querySelector(':scope > text.t-muted[data-detail="context"]:not([data-node-step])'));
          if (!node.sublabel && !el.hasAttribute('data-node-sublabel')) prepareSecondLine(node);
        });
        svg.querySelectorAll('g[data-tree-toggle]').forEach(toggle => {
          const node = nodes.get(toggle.dataset.treeToggle);
          if (node) {
            node.toggle = toggle;
            node.toggleTransform = toggle.getAttribute('transform');
          }
        });
        svg.querySelectorAll('[data-edge-from][data-edge-to]').forEach(el => {
          // Paths and their plates can live in different painting layers.
          const id = edgeId(el);
          if (id == null) return;
          if (!edges.has(id)) {
            const from = nodes.get(el.dataset.edgeFrom);
            const to = nodes.get(el.dataset.edgeTo);
            const edge = { id, from, to, parts: [], base: { label: '', hidden: false } };
            edges.set(id, edge);
            if (from) from.links.push(edge);
            if (to && to !== from) to.links.push(edge);
          }
          const edge = edges.get(id);
          edge.parts.push(el);
          const path = el.matches('path') ? el : el.querySelector('path[data-composition-points]');
          if (path) {
            edge.path = path;
            edge.pathStyle = path.getAttribute('style');
            // A return role can be drawn as a solid emphasis link.
            edge.base.dashed = getComputedStyle(path).strokeDasharray !== 'none';
            edge.points = (path.dataset.compositionPoints || '').split(';').filter(Boolean).map(pair => pair.split(',').map(Number));
          }
          // Sequence nests its plate beside the message path and note.
          const text = el.querySelector(':scope > text:not([data-detail]), :scope > g[data-detail] > text') ||
            el.querySelector(':scope > text[data-detail="fine"]');
          if (text) {
            edge.plate = text.parentElement;
            edge.pill = edge.plate.querySelector(':scope > rect.c-mask');
            edge.visibility = edge.pill?.getAttribute('visibility');
            registerLabel(edge, 'label', text);
          }
        });
        svg.querySelectorAll('[data-relationship-hit-key]').forEach(hit => {
          const edge = edges.get(hit.dataset.relationshipId || hit.dataset.relationshipHitKey);
          if (edge) edge.hit = hit;
        });
        trunks = Array.from(svg.querySelectorAll('path')).filter(path => path.dataset.erTrunk !== undefined);
        if (trunks.length) edges.forEach(edge => {
          const source = edge.path?.getAttribute('d');
          if (source?.includes(' M ')) branches.push({ edge, source });
        });
        indexGroups();
        indexComposites();
        indexJunctions();
        for (const collection of [nodes, edges, groups]) collection.forEach(owner => { owner.state = owner.base; });
        draftKey = storageKey();
        savedSignature = JSON.stringify(patch());
      }

      // A lifecycle composite paints several semantic transitions on top of
      // one another. Their common exit belongs to the frame, not a single
      // state. Keep the original insets as its member bounds change.
      function indexComposites() {
        svg.querySelectorAll('rect[data-lifecycle-frame]').forEach(rect => {
          const box = bounds(rect);
          const exits = Array.from(edges.values()).filter(edge => {
            if (!edge.path?.hasAttribute('data-composition-junction') || !edge.from || !edge.points.length) return false;
            const [x, y] = edge.points[0];
            return x >= box.left && x <= box.right && Math.abs(y - box.bottom) < 0.01;
          });
          if (!exits.length) return;
          const members = Array.from(new Set(exits.map(edge => edge.from)), node => ({ node, box: bounds(node.card) }));
          const original = ['x', 'y', 'width', 'height'].map(name => [name, rect.getAttribute(name)]);
          const frame = { rect, box, original, exits, members, start: union(members.map(m => m.box)), offset: origin };
          composites.push(frame);
          for (const edge of exits) {
            edge.frame = frame;
            // Sketch uses a different stroke seed for each semantic link.
            edge.shared = exits.filter(other => other.to === edge.to &&
              other.path.dataset.compositionPoints === edge.path.dataset.compositionPoints);
            if (!edge.label) {
              edge.labelOwner = edge.shared.find(other => other.label);
              edge.metadata = edge.path.getAttribute('data-edge-label');
            }
          }
        });
      }
      // Lifecycle buses also depend on routes passing through a junction.
      // A crossing is not a junction: at least one route must turn here,
      // and the bus must still continue on both sides.
      function lifecycleJunctionAttached(dot, bus) {
        const x = Number(dot.getAttribute('cx')), y = Number(dot.getAttribute('cy'));
        let left = false, right = false, stem = false;
        const near = (a, b) => Math.abs(a - b) < 0.01;
        for (const edge of bus) {
          const points = edge.path.dataset.compositionPoints.split(';').map(pair => pair.split(',').map(Number));
          let previousAxis;
          for (let i = 1; i < points.length; i++) {
            const [ax, ay] = points[i - 1], [bx, by] = points[i];
            const sameX = near(ax, bx), sameY = near(ay, by);
            if (sameX && sameY) continue;
            const axis = sameY ? 'horizontal' : sameX ? 'vertical' : null;
            if (axis === 'horizontal' && near(ay, y) && near(by, y) &&
                Math.min(ax, bx) <= x + 0.01 && Math.max(ax, bx) >= x - 0.01) {
              left ||= Math.min(ax, bx) < x - 0.01;
              right ||= Math.max(ax, bx) > x + 0.01;
            }
            if (axis && previousAxis && axis !== previousAxis && near(ax, x) && near(ay, y)) stem = true;
            previousAxis = axis;
          }
          if (left && right && stem) return true;
        }
        return false;
      }
      function indexJunctions() {
        const byKey = new Map();
        const buses = new Map();
        edges.forEach(edge => {
          edge.parts.forEach(part => {
            if (part.dataset.edgeKey != null) byKey.set(part.dataset.edgeKey, edge);
          });
          const bus = edge.path?.dataset.compositionJunction;
          if (bus && edge.points.length) {
            if (!buses.has(bus)) buses.set(bus, []);
            buses.get(bus).push(edge);
          }
        });
        svg.querySelectorAll('circle[data-junction-keys]').forEach(dot => {
          const members = dot.dataset.junctionKeys.split(' ').map(key => byKey.get(key)).filter(Boolean);
          if (!members.length) return;
          const bus = dot.hasAttribute('data-lifecycle-junction') && buses.get(members[0].path?.dataset.compositionJunction);
          junctions.push({ dot, members, bus, visibility: dot.getAttribute('visibility') });
        });
      }
      function syncJunctions() {
        const moved = edge => endpoint(edge.from) !== origin || endpoint(edge.to) !== origin ||
          (edge.frame && edge.frame.offset !== origin);
        for (const { dot, members, bus, visibility } of junctions) {
          const detached = bus ? bus.some(moved) && !lifecycleJunctionAttached(dot, bus) : members.some(moved);
          restore(dot, 'visibility', detached ? 'hidden' : visibility);
        }
      }
      function syncComposites(routes) {
        for (const frame of composites) {
          const { members, exits, start, rect, box } = frame;
          // Only one transition owns the painted label. The converter also
          // reads metadata from its coincident paths, including hidden ones.
          for (const edge of exits) {
            if (!edge.labelOwner || edge.state.label) continue;
            const owner = edge.labelOwner;
            const omit = owner.state.hidden || owner.state.label !== owner.base.label;
            // Keep the attribute in place so Undo preserves XML order.
            if (edge.metadata != null) edge.path.setAttribute('data-edge-label', omit ? '' : edge.metadata);
          }
          if (!exits.some(edge => routes.has(edge))) continue;
          exits.forEach(edge => routes.add(edge));
          if (members.every(m => endpoint(m.node) === origin)) {
            frame.offset = origin;
            frame.original.forEach(([name, value]) => restore(rect, name, value));
            continue;
          }
          const now = union(members.map(({ node, box }) => {
            const { dx, dy } = node.state;
            return { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy };
          }));
          const left = now.left - start.left, right = now.right - start.right;
          const top = now.top - start.top, bottom = now.bottom - start.bottom;
          frame.offset = { dx: (left + right) / 2, dy: bottom };
          rect.setAttribute('x', round(box.left + left));
          rect.setAttribute('y', round(box.top + top));
          rect.setAttribute('width', round(box.right - box.left + right - left));
          rect.setAttribute('height', round(box.bottom - box.top + bottom - top));
        }
      }
      function indexGroups() {
        function add(id, text, parts, box) {
          if (!text || labels.has(text) || groups.has(id)) return;
          const group = { id, parts, box, base: {} };
          groups.set(id, group);
          registerLabel(group, 'label', text);
        }
        const frames = new Map();
        svg.querySelectorAll('rect[data-composition-frame-id]').forEach(rect => {
          const id = rect.dataset.compositionFrameId;
          frames.set(id, rect);
          // Workflow headings follow their frame, skipping sketch decoration
          // and the inset border of an exception lane.
          if (!['lane', 'group', 'stage'].includes(rect.dataset.compositionFrameKind)) return;
          let next = rect.nextElementSibling;
          while (next?.matches('[data-sketch-art], rect[data-composition-frame-kind="exception-lane"]')) {
            next = next.nextElementSibling;
          }
          if (next?.matches('text')) add(id, next, [rect], rect);
        });
        svg.querySelectorAll('g[data-group-id], g[data-composition-frame-id], g[data-segment-id], g[data-timeline-lane], g[data-domain-band]').forEach(el => {
          const id = el.dataset.groupId ?? el.dataset.compositionFrameId ?? el.dataset.segmentId ??
            el.dataset.timelineLane ?? el.dataset.domainBand;
          const text = el.querySelector(':scope > text[data-boundary-label], :scope > text[data-group-label], :scope > text');
          add(id, text, [el, frames.get(id)].filter(Boolean), el.querySelector(':scope > rect.c-mask'));
        });
        svg.querySelectorAll('rect.phase-chip + text').forEach((text, i) => {
          add('phase-' + i, text, [], text.previousElementSibling);
        });
        // Finder and the outline use authored context segments. Only bind
        // exact, unambiguous names, never replace arbitrary substrings.
        const names = new Map();
        groups.forEach(group => {
          const title = group.base.label;
          for (const name of new Set([title, shortName(title)])) names.set(name, names.has(name) ? null : group);
        });
        nodes.forEach(node => {
          const context = node.el.dataset.nodeContext;
          if (!context) return;
          const parts = context.split(' › ').map(name => {
            const group = names.get(name);
            if (!group) return name;
            if (!group.members) group.members = new Set();
            group.members.add(node);
            return { group, numbered: name === group.base.label };
          });
          if (parts.some(part => part.group)) node.context = { original: context, parts };
        });
      }
      function shortName(value) { return value.replace(/^(?:\d+|EX)\s+\/\s+/, ''); }

      // Use the renderer's absolute commands, including rounded corners,
      // hand-drawn cubic passes and disjoint ER branches. Interpolate the two
      // offsets along each axis separately so elbows stay square. A straight
      // segment uses its one moving axis for both coordinates.
      function routeWriter(el, attr, reverse) {
        const source = el.getAttribute(attr);
        const encoded = attr === 'data-composition-points';
        const tokens = source.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
        const points = [];
        let x = 0, y = 0, width = 0, height = 0;
        for (let i = 0; i < tokens.length;) {
          let command = /^[A-Z]$/.test(tokens[i]) ? tokens[i++] : '';
          const px = command === 'V' ? x : Number(tokens[i++]);
          const py = command === 'H' ? y : Number(tokens[i++]);
          if (!Number.isFinite(px) || !Number.isFinite(py)) return () => {};
          if (command === 'H' || command === 'V') command = 'L';
          if (points.length) {
            width += Math.abs(px - x);
            height += Math.abs(py - y);
          }
          points.push({ command, x: px, y: py, tx: width, ty: height });
          x = px;
          y = py;
        }
        // A sketched straight line has small perpendicular control point
        // offsets. Using that jitter as a denominator would kink the curve.
        const straight = points.length === 4 && points[1].command === 'C';
        for (const p of points) {
          const progress = (p.tx + p.ty) / (width + height || 1);
          p.tx = width && !straight ? p.tx / width : progress;
          p.ty = height && !straight ? p.ty / height : progress;
        }
        return (from, to) => {
          if (from === origin && to === origin) return el.setAttribute(attr, source);
          if (reverse) [from, to] = [to, from];
          const value = points.map(p => {
            const px = round(p.x + from.dx + (to.dx - from.dx) * p.tx);
            const py = round(p.y + from.dy + (to.dy - from.dy) * p.ty);
            return encoded ? px + ',' + py : (p.command ? p.command + ' ' : '') + px + ' ' + py;
          });
          el.setAttribute(attr, value.join(encoded ? ';' : ' '));
        };
      }
      function captureRoute(edge) {
        const path = edge.path;
        const reverse = path.hasAttribute('data-class-bus');
        const writers = [routeWriter(path, 'd', reverse)];
        for (const name of ['data-sk-orig-d', 'data-motion-path', 'data-composition-points']) {
          if (path.hasAttribute(name)) writers.push(routeWriter(path, name, false));
        }
        const underlay = path.previousElementSibling;
        if (underlay && underlay.matches('[data-graph-role="automatic-crossover-underlay"]')) {
          writers.push(routeWriter(underlay, 'd', false));
        }
        for (let el = path.nextElementSibling; el && el.matches('[data-sketch-edge-pass], [data-ambient-flow-overlay]'); el = el.nextElementSibling) {
          if (el.matches('path')) writers.push(routeWriter(el, 'd', false));
          if (el.matches('circle')) {
            const cx = el.getAttribute('cx'), cy = el.getAttribute('cy');
            writers.push((from, to) => {
              el.setAttribute('cx', to.dx ? round(Number(cx) + to.dx) : cx);
              el.setAttribute('cy', to.dy ? round(Number(cy) + to.dy) : cy);
            });
          }
        }
        if (edge.hit) edge.hit.querySelectorAll('path').forEach(el => {
          writers.push(routeWriter(el, 'd', reverse));
          if (el.hasAttribute('data-composition-points')) writers.push(routeWriter(el, 'data-composition-points', false));
        });
        return writers;
      }

      // Preserve the label's authored clearance from its closest segment.
      // For an unlabelled edge, insert a new plate at half the route length.
      function labelAnchor(edge) {
        const points = edge.points;
        const pill = edge.pill;
        const x = pill && Number(pill.getAttribute('x')) + Number(pill.getAttribute('width')) / 2;
        const y = pill && Number(pill.getAttribute('y')) + Number(pill.getAttribute('height')) / 2;
        let width = 0, height = 0, length = 0;
        const segments = [];
        for (let i = 1; i < points.length; i++) {
          const [ax, ay] = points[i - 1];
          const dx = points[i][0] - ax, dy = points[i][1] - ay;
          const size = Math.hypot(dx, dy);
          if (!size) continue;
          segments.push({ ax, ay, dx, dy, size, width, height, length });
          width += Math.abs(dx);
          height += Math.abs(dy);
          length += size;
        }
        if (!segments.length) {
          const mid = edge.path.getPointAtLength(edge.path.getTotalLength() / 2);
          return { x: mid.x, y: mid.y, dx: 0.5, dy: 0.5 };
        }
        let closest, best = Number.MAX_VALUE;
        for (const s of segments) {
          const fraction = clamp(pill
            ? ((x - s.ax) * s.dx + (y - s.ay) * s.dy) / (s.size * s.size)
            : (length / 2 - s.length) / s.size, 0, 1);
          const px = s.ax + s.dx * fraction, py = s.ay + s.dy * fraction;
          const distance = pill ? Math.hypot(px - x, py - y) : Math.abs(s.length + s.size * fraction - length / 2);
          if (distance >= best) continue;
          best = distance;
          const t = (s.length + s.size * fraction) / length;
          closest = { x: px, y: py,
            dx: width ? (s.width + Math.abs(s.dx) * fraction) / width : t,
            dy: height ? (s.height + Math.abs(s.dy) * fraction) / height : t };
        }
        return closest;
      }
      function endpoint(node) {
        return node && (node.state.dx || node.state.dy) ? node.state : origin;
      }
      function drawPlate(edge) {
        if (!edge.plate) return;
        if (!edge.anchor) edge.anchor = labelAnchor(edge);
        const from = edge.frame?.offset || endpoint(edge.from), to = endpoint(edge.to);
        const dx = round(from.dx + (to.dx - from.dx) * edge.anchor.dx);
        const dy = round(from.dy + (to.dy - from.dy) * edge.anchor.dy);
        const translate = 'translate(' + dx + ' ' + dy + ')';
        restore(edge.plate, 'transform', dx || dy ? translate + (edge.plateTransform ? ' ' + edge.plateTransform : '') : edge.plateTransform);
      }
      function drawRoute(edge) {
        if (!edge.path) return;
        if (!edge.writers) edge.writers = captureRoute(edge);
        const from = edge.frame?.offset || endpoint(edge.from), to = endpoint(edge.to);
        edge.writers.forEach(write => write(from, to));
        if (from === origin && to === origin) edge.writers = null;
        drawPlate(edge);
      }
      function restoreRoute(edge) {
        if (!edge.writers) return;
        edge.writers.forEach(write => write(origin, origin));
        edge.writers = null;
      }
      // The ER renderer omits shared runs from the individual paths. Once
      // branches move independently a single trunk can no longer serve them.
      // Join the authored gaps until all branch geometry and styles return.
      function syncBranches(routes) {
        const separate = branches.some(({ edge }) => endpoint(edge.from) !== origin ||
          endpoint(edge.to) !== origin || edge.state.dashed !== edge.base.dashed);
        if (separate === unbundled) return;
        unbundled = separate;
        trunks.forEach(path => restore(path, 'visibility', separate ? 'hidden' : null));
        for (const { edge, source } of branches) {
          restoreRoute(edge);
          const d = separate ? source.replaceAll(' M ', ' L ') : source;
          edge.path.setAttribute('d', d);
          edge.hit?.querySelectorAll('path').forEach(path => path.setAttribute('d', d));
          routes.add(edge);
        }
      }
      function syncSurface() {
        // Seed both sketch passes on authored geometry. A repaint replaces
        // secondary paths, so all touched routes must capture the new passes.
        const touched = Array.from(edges.values()).filter(edge => edge.writers);
        touched.forEach(restoreRoute);
        Archify.sketchSurface.sync();
        touched.forEach(drawRoute);
        if (active()) schedulePosition();
      }
      function move(node) {
        const offset = endpoint(node);
        const translate = 'translate(' + offset.dx + ', ' + offset.dy + ')';
        restore(node.el, 'transform', offset === origin ? node.transform : translate + (node.transform ? ' ' + node.transform : ''));
        if (node.toggle) restore(node.toggle, 'transform', offset === origin ? node.toggleTransform : translate + (node.toggleTransform ? ' ' + node.toggleTransform : ''));
      }

      function registerLabel(owner, key, text) {
        if (!text) return;
        const name = owner.el ? 'data-node-' + key : owner.plate ? 'data-edge-label' : 'data-composition-frame-label';
        const original = (owner.el || text.parentElement.closest('[data-edge-from]') || text.parentElement).getAttribute(name) || text.textContent;
        const field = {
          owner, key, text, name, original, children: Array.from(text.childNodes),
          length: text.getAttribute('textLength'), adjust: text.getAttribute('lengthAdjust')
        };
        if (owner.pill?.hasAttribute('data-pill-multiline')) {
          const pill = owner.pill;
          field.mask = Object.fromEntries(['x', 'y', 'width', 'height', 'rx', 'data-pill-multiline']
            .map(name => [name, pill.getAttribute(name)]));
          // The editor may first open in Sketch. Save the underlying SVG box.
          const saved = pill.getAttribute('data-sk-orig-pill')?.split(' ');
          if (saved) [field.mask.x, field.mask.width] = saved;
          if (pill.hasAttribute('data-read-pill')) {
            field.noteY = text.nextElementSibling.getAttribute('y');
            field.maskStyle = ['--archify-pill-x', '--archify-pill-w', '--archify-pill-h', '--archify-read-dx']
              .map(name => [name, pill.style.getPropertyValue(name)]);
          }
        }
        labels.set(text, field);
        owner[key] = field;
        owner.base[key] = original;
        if (owner.plate) owner.plateTransform = owner.plate.getAttribute('transform');
      }
      function prepareSecondLine(node) {
        // Card rows share an origin and a finite text column. Leave table
        // headers, time axes and wrapped titles alone.
        const title = node.label?.text, card = node.card;
        const column = Number(title?.dataset.cardWidth);
        if (!title || (!column && title.getAttribute('text-anchor') !== 'middle') || title.hasAttribute('transform') ||
          title.querySelectorAll('tspan[x]').length > 1 || !card.matches('rect') ||
          card.matches('.er-table, .cl-type, .tl-card') || card.height.baseVal.value < 48) return;
        const tag = title.dataset.detailAnchor === 'tag';
        const text = shape('text', {
          'data-detail': 'context', 'text-anchor': column ? 'start' : 'middle', 'font-size': 10.5,
          class: node.el.hasAttribute('data-tree-depth') ? 't-muted tree-sublabel' : 't-muted',
          x: column ? title.getAttribute('x') : card.x.baseVal.value + card.width.baseVal.value / 2,
          y: card.y.baseVal.value + card.height.baseVal.value / 2 + (tag ? Math.min(4.5, card.height.baseVal.value / 12) : 12)
        });
        if (column) {
          const right = card.x.baseVal.value + card.width.baseVal.value - 20;
          const limit = node.el.querySelector('.archify-drilldown-mark') ? Math.min(column, right - Number(text.getAttribute('x'))) : column;
          text.setAttribute('data-card-width', limit);
          if (tag) text.setAttribute('data-detail-anchor', 'stack');
        }
        registerLabel(node, 'sublabel', text);
        node.sublabel.added = true;
      }
      function createEdgeLabel(edge) {
        if (!hasRoute(edge)) return;
        const part = edge.parts[0];
        const plate = shape('g', { 'data-detail': 'context' });
        for (const name of ['data-edge-from', 'data-edge-to', 'data-edge-key', 'data-edge-id', 'data-tree-ancestors']) {
          restore(plate, name, part.getAttribute(name));
        }
        const anchor = edge.anchor = labelAnchor(edge);
        const text = shape('text', { x: anchor.x, y: anchor.y + 3.5, class: 't-edge-default', 'font-size': 10, 'text-anchor': 'middle' });
        edge.pill = shape('rect', { y: anchor.y - 8, height: 16, rx: 8, class: 'c-mask c-pill c-pill-default' });
        plate.append(edge.pill, text);
        edge.plate = plate;
        edge.parts.push(plate);
        registerLabel(edge, 'label', text);
        edge.added = true;
      }
      let ruler;
      function textWidth(el, value) {
        if (!ruler) ruler = document.createElement('canvas').getContext('2d');
        ruler.font = getComputedStyle(el).font;
        return ruler.measureText(value).width;
      }
      function fitEditedMask(field, reset) {
        const { owner: { pill }, text, mask } = field;
        pill.removeAttribute('data-sk-orig-pill');
        for (const [name, value] of Object.entries(mask)) restore(pill, name, value);
        const note = field.noteY && text.nextElementSibling;
        if (note) restore(note, 'y', reset ? field.noteY : Number(text.getAttribute('y')) + 11);
        if (reset) {
          field.maskStyle?.forEach(([name, value]) => pill.style.setProperty(name, value));
          return;
        }

        pill.removeAttribute('data-pill-multiline');
        const center = Number(text.getAttribute('x'));
        const readWidth = Math.min(Number(mask.width), Math.max(30, Math.ceil(text.getComputedTextLength()) + 12));
        const width = note ? Math.max(readWidth, Math.ceil(note.getComputedTextLength()) + 12) : readWidth;
        const height = note ? 27 : 16;
        const x = center - width / 2;
        pill.setAttribute('x', x);
        pill.setAttribute('width', width);
        pill.setAttribute('y', Number(text.getAttribute('y')) - 11);
        pill.setAttribute('height', height);
        pill.setAttribute('rx', height / 2);
        // The dataflow classification keeps a separate row at full detail.
        if (note) {
          pill.style.setProperty('--archify-pill-x', x + 'px');
          pill.style.setProperty('--archify-pill-w', width + 'px');
          pill.style.setProperty('--archify-pill-h', height + 'px');
          pill.style.setProperty('--archify-read-dx', ((width - readWidth) / 2) + 'px');
        }
      }
      function fitLabel(field) {
        const { owner, text, length, adjust, key } = field;
        const box = owner.el?.querySelector(':scope > rect.c-mask') || owner.pill || owner.box;
        let limit = Number(text.dataset.cardWidth) || Number(length) || (box && box.width.baseVal.value - (owner.el ? 16 : 8));
        if (field.mask) limit = Number(field.mask.width) - 12;
        if (owner.el?.hasAttribute('data-waterfall-start')) {
          limit = Number(svg.querySelector('.wf-axis')?.getAttribute('x1')) - Number(text.getAttribute('x')) - 8;
        }
        // Measure independently of the old textLength. Never stretch a shorter replacement.
        if ((owner.added || limit > 0) && owner.state[key] !== field.original) {
          if (text.hasAttribute('data-card-width')) {
            text.removeAttribute('textLength');
            text.removeAttribute('lengthAdjust');
            if (text.getComputedTextLength() > limit) {
              text.setAttribute('textLength', limit);
              text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
            }
            return;
          }
          const width = textWidth(text, text.textContent);
          if (owner.added) {
            limit = Math.min(160, Math.max(24, width));
            owner.pill.setAttribute('x', owner.anchor.x - limit / 2 - 7);
            owner.pill.setAttribute('width', limit + 14);
          }
          if (width && (length || width > limit)) {
            text.setAttribute('textLength', Math.min(width, limit));
            text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
            return;
          }
        }
        restore(text, 'textLength', length);
        restore(text, 'lengthAdjust', adjust);
      }
      function alignPrimary(node, sublabel) {
        const primary = node.label.text;
        if (primary.hasAttribute('data-card-width')) {
          const tag = node.el.querySelector(':scope > text[data-detail="fine"]:not([data-node-step])');
          const tile = node.el.querySelector(':scope > [data-sigil-anchor]');
          const icon = tile?.firstElementChild;
          if (tile || tag || node.sublabel.added) {
            const center = node.card.y.baseVal.value + node.card.height.baseVal.value / 2;
            if (!node.rows) node.rows = {
              y: primary.getAttribute('y'), anchor: primary.getAttribute('data-detail-anchor'),
              tag: tag?.getAttribute('y'), icon: icon?.getAttribute('transform')
            };
            const reset = Boolean(sublabel) === Boolean(node.sublabel.original);
            const scale = Math.min(1, node.card.height.baseVal.value / (tag && sublabel ? 54 : 38));
            const firstLine = Number(tag?.querySelector('tspan[x]')?.getAttribute('dy') || 0);
            const titleOffset = tag && sublabel ? -12 : tag || sublabel ? -4.5 : 4;
            const y = reset ? node.rows.y : center + titleOffset * scale + firstLine;
            const anchor = reset ? node.rows.anchor : tag ? (sublabel ? 'stack' : 'tag') : sublabel ? '' : null;
            restore(primary, 'y', y);
            restore(primary, 'data-detail-anchor', anchor);
            if (tile) {
              restore(tile, 'data-detail-anchor', anchor);
              // Reading depth owns the wrapper transform, including during edit.
              if (icon) {
                const shift = 'translate(0 ' + (y - node.rows.y) + ')';
                const transform = node.rows.icon;
                restore(icon, 'transform', reset ? transform : shift + (transform ? ' ' + transform : ''));
              }
            }
            if (tag) {
              const offset = sublabel ? Math.max(18, 9 + Number(tag.getAttribute('font-size'))) : 12;
              restore(tag, 'y', reset ? node.rows.tag : center + offset * scale);
            }
            return;
          }
        }
        if (node.sublabel.added) {
          restore(primary, 'transform', sublabel ? 'translate(0 -8)' : null);
          return;
        }
        if (sublabel) {
          if (node.alignment) {
            restore(primary, 'transform', node.alignment.transform);
            restore(primary, 'data-detail-anchor', node.alignment.anchor);
            node.alignment = null;
          }
          return;
        }
        // Replace the map zoom shift with SVG geometry that also survives export.
        const transform = primary.getAttribute('transform');
        node.alignment = { transform, anchor: primary.getAttribute('data-detail-anchor') };
        primary.removeAttribute('data-detail-anchor');
        const card = (node.el.querySelector(':scope > rect.c-mask') || node.el).getBBox();
        const line = primary.getBBox();
        const dy = round(card.y + card.height / 2 - line.y - line.height / 2);
        primary.setAttribute('transform', 'translate(0 ' + dy + ')' + (transform ? ' ' + transform : ''));
      }
      function writeLabel(field, value) {
        const { owner, key, text, name, original } = field;
        if (field.added) {
          if (value) owner.el.append(text);
          else text.remove();
        }
        if (owner.added && value && !owner.plate.isConnected) {
          restore(owner.plate, 'data-tree-hidden', owner.path.getAttribute('data-tree-hidden'));
          svg.append(owner.plate);
          drawPlate(owner);
        }
        if (!field.attrs) field.attrs = (owner.parts || [owner.el])
          .filter(el => owner.el || owner.path || el.hasAttribute(name))
          .map(el => [el, el.getAttribute(name)]);
        const reset = value === original;
        field.attrs.forEach(([el, before]) => restore(el, name, reset ? before : value));
        // Preserve the original positioned tspans for Reset, and keep the
        // first baseline and any authored change badge when replacing text.
        if (reset) text.replaceChildren(...field.children);
        else if (!value) text.replaceChildren();
        else {
          const line = field.children.find(child => child.nodeType === 1 && child.hasAttribute('x'));
          const target = line && !text.hasAttribute('y') ? line.cloneNode(false) : text;
          const badge = (line ? Array.from(line.children) : field.children).find(child =>
            child.nodeType === 1 && child.matches('[class*="t-change-badge"]'));
          target.replaceChildren(value);
          if (badge) target.prepend(badge.cloneNode(true));
          if (target !== text) text.replaceChildren(target);
        }
        fitLabel(field);
        if (field.mask) fitEditedMask(field, reset);
        if (owner.pill) restore(owner.pill, 'visibility', value ? owner.visibility : 'hidden');
        if (owner.added && !value) owner.plate.remove();
        if (key === 'sublabel' && owner.label) alignPrimary(owner, value);
      }
      function refreshDescription(node) {
        const title = node.el.querySelector(':scope > title');
        const currentTitle = Archify.hoverTooltips && typeof Archify.hoverTooltips.titleText === 'function'
          ? Archify.hoverTooltips.titleText(node.el)
          : (title && title.textContent);
        if (!node.description) node.description = {
          title: currentTitle, aria: node.el.getAttribute('aria-label'),
          evidence: node.el.getAttribute('data-source-evidence-original-label')
        };
        const fields = [node.label, node.sublabel].filter(Boolean).map(field => [field.original, node.state[field.key]]);
        if (node.context) {
          const context = node.context.parts.map(part => {
            if (!part.group) return part;
            return part.numbered ? part.group.state.label : shortName(part.group.state.label);
          }).join(' › ');
          node.el.dataset.nodeContext = context;
          fields.push([node.context.original, context]);
        }
        function describe(source) {
          if (!source) return source;
          let start = 0, out = '';
          for (const [original, value] of fields) {
            if (!original) {
              if (value) out += ' · ' + value;
              continue;
            }
            const index = source.indexOf(original, start);
            if (index < 0) continue;
            const separator = source.slice(start, index);
            if (value || !/^[, ·]+$/.test(separator)) out += separator + value;
            start = index + original.length;
          }
          return out + source.slice(start);
        }
        const nextTitle = describe(node.description.title);
        if (Archify.hoverTooltips && typeof Archify.hoverTooltips.setTitleText === 'function') {
          Archify.hoverTooltips.setTitleText(node.el, nextTitle);
        } else if (title) {
          title.textContent = nextTitle;
        }
        restore(node.el, 'aria-label', describe(node.description.aria));
        restore(node.el, 'data-source-evidence-original-label', describe(node.description.evidence));
        Archify.finder.refreshNode(node.el);
        Archify.outline.refreshNode?.(node.el);
      }
      function setHidden(edge, hidden) {
        // Showing a renamed caption must retain its current mask geometry.
        if (!edge.opacity) edge.opacity = Array.from(edge.plate.querySelectorAll('rect, text'), el =>
          [el, el.style.opacity, el.style.getPropertyPriority('opacity')]);
        edge.opacity.forEach(([el, value, priority]) => {
          el.style.setProperty('opacity', hidden ? '0' : value, hidden ? 'important' : priority);
          if (!el.style.length) el.removeAttribute('style');
        });
      }

      // A tone changes paint only. The Finder, Legend and Passport still
      // describe the authored type (e.g. a class remains a class).
      function setTone(node, before, after) {
        if (!node.paint) {
          node.paint = [];
          for (const el of node.el.querySelectorAll(':scope > [class], :scope > [data-sigil-anchor] > [class]')) {
            for (const prefix of ['c-', 's-', 't-', 'tree-stack-', 'tl-accent-']) {
              if (el.classList.contains(prefix + before)) node.paint.push({ el, prefix });
            }
          }
          node.style = node.el.getAttribute('style');
          node.cardStyle = node.card.getAttribute('style');
        }
        for (const { el, prefix } of node.paint) el.classList.replace(prefix + before, prefix + after);
        // Domain, compartment and branch accents can have their own authored
        // hue, independent of the card's semantic class. Preserve that class.
        const family = node.card.matches('.er-table') ? 'er' : node.card.matches('.cl-type') ? 'cl' :
          node.el.hasAttribute('data-tree-depth') ? 'tree' : null;
        if (!family) return;
        if (after === node.base.tone) {
          restore(node.el, 'style', node.style);
          restore(node.card, 'style', node.cardStyle);
        } else {
          const stroke = 'var(--' + after + '-stroke)';
          node.el.style.setProperty('--' + family + '-hue', stroke);
          node.el.style.setProperty('--' + family + '-wash', 'var(--' + after + '-fill)');
          if (node.card.matches('.tree-root')) node.card.style.fill = 'color-mix(in srgb, ' + stroke + ' 60%, var(--text))';
          if (node.card.matches('.tree-leaf')) node.card.style.fill = 'var(--' + after + '-fill)';
        }
      }
      function setDashed(edge, dashed) {
        if (dashed === edge.base.dashed) restore(edge.path, 'style', edge.pathStyle);
        else edge.path.style.setProperty('stroke-dasharray', dashed ? '6 4' : 'none', 'important');
      }

      // One immutable before/after pair per affected object. Saving, history
      // and reset all use the same scalar fields as the v1 patch.
      function change(owner, fields) {
        return { owner, before: owner.state, after: { ...owner.state, ...fields } };
      }
      function differs(a, b) { return Object.keys(a).some(key => a[key] !== b[key]); }
      function edited(owner) { return differs(owner.state, owner.base); }
      function write(changes, side) {
        const routes = new Set();
        const descriptions = new Set();
        let repaint = false;
        for (const item of changes) {
          const { owner } = item;
          const before = owner.state, after = item[side];
          owner.state = after;
          if (before.dx !== after.dx || before.dy !== after.dy) {
            move(owner);
            owner.links.forEach(edge => routes.add(edge));
          }
          if (before.label !== after.label) {
            if (!owner.label) createEdgeLabel(owner);
            writeLabel(owner.label, after.label);
            if (owner.label.mask) repaint = true;
            owner.members?.forEach(node => descriptions.add(node));
          }
          if (before.sublabel !== after.sublabel) writeLabel(owner.sublabel, after.sublabel);
          if (owner.el && (before.label !== after.label || before.sublabel !== after.sublabel)) descriptions.add(owner);
          if (before.hidden !== after.hidden) setHidden(owner, after.hidden);
          if (before.tone !== after.tone) {
            setTone(owner, before.tone, after.tone);
            if (!descriptions.has(owner)) Archify.outline.refreshNode?.(owner.el);
            repaint = true;
          }
          if (before.dashed !== after.dashed) {
            setDashed(owner, after.dashed);
            repaint = true;
          }
        }
        descriptions.forEach(refreshDescription);
        if (branches.length) syncBranches(routes);
        if (composites.length) syncComposites(routes);
        routes.forEach(drawRoute);
        if (junctions.length && routes.size) syncJunctions();
        if (repaint && Archify.sketchSurface.isHandDrawn(html.dataset.preset)) syncSurface();
      }
      function patch() {
        const result = { schemaVersion: 1, diagramTitle: diagramTitle(), nodes: Object.create(null), edges: Object.create(null) };
        for (const [name, collection] of [['nodes', nodes], ['edges', edges], ['groups', groups]]) {
          collection.forEach(owner => {
            if (!edited(owner)) return;
            const entry = owner.el ? { dx: owner.state.dx, dy: owner.state.dy } : {};
            for (const [key, value] of Object.entries(owner.state)) {
              if (value !== owner.base[key]) entry[key] = value;
            }
            if (!result[name]) result[name] = Object.create(null);
            result[name][owner.id] = entry;
          });
        }
        return result;
      }
      function hasEdits(edits) {
        return !!(edits.groups || Object.keys(edits.nodes).length || Object.keys(edits.edges).length);
      }
      function isDirty() {
        if (!nodes.size || savedSignature === null) return false;
        return JSON.stringify(patch()) !== savedSignature;
      }
      function onBeforeUnload(event) {
        if (!isDirty()) return;
        event.preventDefault();
        event.returnValue = '';
      }
      function syncBeforeUnload() {
        const dirty = isDirty();
        if (dirty && !unloadBound) {
          window.addEventListener('beforeunload', onBeforeUnload);
          unloadBound = true;
        } else if (!dirty && unloadBound) {
          window.removeEventListener('beforeunload', onBeforeUnload);
          unloadBound = false;
        }
      }
      function dismissHint(immediate) {
        if (hintDismissed && hint.hidden) return;
        hintDismissed = true;
        clearTimeout(hintFadeTimer);
        if (immediate) {
          hint.hidden = true;
          delete hint.dataset.fading;
        } else if (!hint.hidden) {
          hint.dataset.fading = 'true';
          hintFadeTimer = setTimeout(() => {
            hint.hidden = true;
            delete hint.dataset.fading;
          }, 220);
        }
      }
      function updateBar(save) {
        const focused = document.activeElement;
        undoButton.disabled = !undoStack.length;
        redoButton.disabled = !redoStack.length;
        const edits = patch();
        const dirty = isDirty();
        resetButton.disabled = !hasEdits(edits);
        saveButton.disabled = !dirty || saving;
        if (dirty) {
          saveButton.dataset.dirty = 'true';
          doneButton.dataset.secondary = 'true';
        } else {
          delete saveButton.dataset.dirty;
          delete doneButton.dataset.secondary;
        }
        syncBeforeUnload();
        if (save) saveDraft(edits);
        // Disabling the focused control otherwise drops keyboard navigation
        // out of the dock after the last undo, redo or reset.
        if (bar.contains(focused) && focused.disabled) {
          const next = focused === undoButton ? redoButton : focused === redoButton ? undoButton : doneButton;
          (next.disabled ? doneButton : next).focus({ preventScroll: true });
        }
        refreshSelection();
      }
      function commit(changes) {
        const batch = changes.filter(item => differs(item.before, item.after));
        if (!batch.length) return false;
        dismissHint();
        write(batch, 'after');
        undoStack.push(batch);
        redoStack.length = 0;
        updateBar(true);
        return true;
      }
      function step(source, destination, side) {
        if (!active() || drag || editing || !source.length) return;
        dismissHint();
        const batch = source.pop();
        write(batch, side);
        destination.push(batch);
        updateBar(true);
      }
      function undo() { step(undoStack, redoStack, 'before'); }
      function redo() { step(redoStack, undoStack, 'after'); }
      function reset() {
        if (!active()) return;
        dismissHint();
        finishText(false);
        cancelDrag();
        clearSelection();
        closePopover();
        const all = [...nodes.values(), ...edges.values(), ...groups.values()];
        write(all.filter(edited).map(owner => change(owner, owner.base)), 'after');
        undoStack.length = redoStack.length = 0;
        updateBar(true);
      }

      // Treat files and browser storage alike. Resolve and validate every
      // target before touching the first node, including on fixed layouts.
      function record(value) {
        return value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value));
      }
      function validText(owner, key, value) {
        return typeof value === 'string' && value.length <= input.maxLength &&
          !/[\u0000-\u001f\u007f\ud800-\udfff\ufffe\uffff]/u.test(value) &&
          (value.trim().length > 0 || (value === '' && (key === 'sublabel' || !!owner.path)));
      }
      function readPatch(data) {
        if (!record(data) || data.schemaVersion !== 1 || data.diagramTitle !== diagramTitle() ||
          Object.keys(data).some(key => !['schemaVersion', 'diagramTitle', 'nodes', 'edges', 'groups'].includes(key))) return null;
        const changes = [];
        for (const [entries, collection] of [[data.nodes, nodes], [data.edges, edges], [data.groups === undefined ? {} : data.groups, groups]]) {
          if (!record(entries)) return null;
          for (const [id, fields] of Object.entries(entries)) {
            const owner = collection.get(id);
            if (!owner || !record(fields) || (collection === edges && !hasRoute(owner))) return null;
            for (const [key, value] of Object.entries(fields)) {
              if (!Object.hasOwn(owner.base, key)) return null;
              if (key === 'dx' || key === 'dy') {
                if (!Number.isFinite(value) || (fixedLayout && value !== 0)) return null;
              } else if (key === 'tone') {
                if (!tones.includes(value)) return null;
              } else if (key === 'dashed' || key === 'hidden') {
                if (typeof value !== 'boolean' || !owner.path) return null;
              } else if (!validText(owner, key, value)) return null;
            }
            const item = change(owner, fields);
            if (owner.el && (item.after.dx || item.after.dy)) {
              const { dx, dy } = item.after;
              const box = bounds(owner.card);
              const view = svg.viewBox.baseVal;
              if (!box || box.left + dx - owner.state.dx < view.x || box.right + dx - owner.state.dx > view.x + view.width ||
                box.top + dy - owner.state.dy < view.y || box.bottom + dy - owner.state.dy > view.y + view.height) return null;
            }
            // Older v1 patches can clear and hide the same authored plate.
            if (item.after.hidden && !item.after.label && !owner.plate) return null;
            changes.push(item);
          }
        }
        return changes;
      }
      function applyPatch(data) {
        if (!active() || drag || editing) return false;
        let changes;
        try { changes = readPatch(typeof data === 'string' ? JSON.parse(data) : data); }
        catch (_) { return false; }
        if (!changes) return false;
        commit(changes);
        return true;
      }
      function storageKey() {
        // Ignore camera, theme, preset and URL query. Include the authored
        // topology, labels and coordinates so a re-render at the same path
        // cannot silently inherit an unrelated layout.
        const source = JSON.stringify([location.pathname, diagramTitle(), svg.getAttribute('viewBox'),
          Array.from(nodes.values(), n => [n.id, n.base, ...['x', 'y', 'width', 'height'].map(k => n.card.getAttribute(k))]),
          Array.from(edges.values(), e => [e.id, e.from?.id, e.to?.id, e.base, e.points]),
          Array.from(groups.values(), g => [g.id, g.base])]);
        let hash = 2166136261;
        for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
        return 'archify:direct-edit:1:' + source.length + ':' + (hash >>> 0).toString(36);
      }
      function showNextDraft() {
        pendingDraft = otherDrafts.shift();
        draft.hidden = !pendingDraft;
        schedulePosition();
      }
      function offerDraft() {
        if (pendingDraft) draft.hidden = false;
        if (pendingDraft || undoStack.length || redoStack.length) return;
        try {
          // Each open document writes only its own slot, even when two tabs
          // enter Edit before either saves. Also read the original unsuffixed key.
          ownKey ??= draftKey + ':' + crypto.getRandomValues(new Uint32Array(4)).join('-');
          for (const key of Object.keys(localStorage)) {
            if (key === ownKey || (key !== draftKey && !key.startsWith(draftKey + ':'))) continue;
            const raw = localStorage.getItem(key);
            let data;
            try { data = JSON.parse(raw); } catch (_) { continue; }
            const saved = data?.pending || data?.current || data;
            if (!readPatch(saved)?.length) continue;
            otherDrafts.push({ key, raw, saved, waitingFor: data.waitingFor });
            if (data.pending && readPatch(data.current)?.length) {
              otherDrafts.push({ key, raw, saved: data.current, waitingFor: key });
            }
          }
          // Resume work started alongside an unanswered offer. Independent
          // tabs have no such link and each requires an explicit choice.
          const [first, second] = otherDrafts;
          let current;
          if (otherDrafts.length === 2) {
            if (second.waitingFor === first.key) current = otherDrafts.pop();
            else if (first.waitingFor === second.key) current = otherDrafts.shift();
          }
          showNextDraft();
          if (current && applyPatch(current.saved) && current.key !== pendingDraft.key && saveDraft(patch())) {
            forgetDraft(current);
          }
        } catch (_) { /* Storage is optional, including for file: URLs. */ }
      }
      function forgetDraft({ key, raw }) {
        try {
          if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
        } catch (_) { /* Another tab may still own this draft. */ }
      }
      function saveDraft(edits) {
        if (!ownKey) return;
        try {
          if (hasEdits(edits)) {
            const saved = pendingDraft ? { waitingFor: pendingDraft.key, current: edits } : edits;
            localStorage.setItem(ownKey, JSON.stringify(saved));
          } else localStorage.removeItem(ownKey);
          return true;
        } catch (_) { /* Copy and download remain available. */ }
      }
      function resolveDraft(restore) {
        if (!pendingDraft) return;
        const previous = pendingDraft;
        pendingDraft = null;
        draft.hidden = true;
        if (restore && !applyPatch(previous.saved)) {
          pendingDraft = previous;
          draft.hidden = false;
          return;
        }
        showNextDraft();
        if (saveDraft(patch()) || !restore) forgetDraft(previous);
        doneButton.focus({ preventScroll: true });
      }
      function readPreviewMeta(doc) {
        try {
          const meta = doc && doc.querySelector('meta[name="archify-preview-save"]');
          const value = meta && meta.getAttribute('content');
          return value || null;
        } catch (_) {
          return null;
        }
      }
      function isPreviewFrame() {
        if (window.self === window.top) return false;
        try {
          return window.top.location.origin === window.location.origin && Boolean(readPreviewMeta(window.top.document));
        } catch (_) {
          return false;
        }
      }
      async function refreshPreviewToken() {
        if (location.protocol !== 'http:' || (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost')) {
          return null;
        }
        try {
          const response = await fetch('/', { credentials: 'same-origin', cache: 'no-store' });
          if (!response.ok) return null;
          const text = await response.text();
          const match = text.match(/<meta\s+name="archify-preview-save"\s+content="([^"]+)"/i);
          if (!match) return null;
          updatePreviewToken(match[1]);
          return match[1];
        } catch (_) {
          return null;
        }
      }
      async function resolvePreviewToken() {
        if (previewToken) return previewToken;
        if (isPreviewFrame()) {
          previewToken = readPreviewMeta(window.top.document);
          if (previewToken) return previewToken;
        }
        if (location.pathname === '/artifact.html') return refreshPreviewToken();
        return null;
      }
      function postPreviewSave(htmlText, token) {
        return fetch('/__archify/save', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Archify-Save-Token': token,
          },
          body: htmlText,
        });
      }
      function updatePreviewToken(next) {
        previewToken = next || null;
        if (isPreviewFrame() && next) {
          try {
            const meta = window.top.document.querySelector('meta[name="archify-preview-save"]');
            if (meta) meta.setAttribute('content', next);
          } catch (_) {}
        }
      }
      function suggestedFilename() {
        try {
          const segment = location.pathname.split('/').pop() || '';
          const decoded = decodeURIComponent(segment);
          if (/\.html?$/i.test(decoded) && decoded !== 'artifact.html') return decoded;
        } catch (_) {}
        const slug = String(diagramTitle() || 'diagram').trim().toLowerCase()
          .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '-').replace(/^-+|-+$/g, '');
        return (slug || 'diagram') + '.html';
      }
      function buildSavedHtml() {
        finishText(true);
        const clone = document.documentElement.cloneNode(true);
        [
          'data-direct-edit', 'data-edit-pan', 'data-theme-resolved', 'data-present',
          'data-guide-open', 'data-reader-layout', 'data-reader-overflow',
          'data-reader-rail', 'data-reader-rail-collapsed', 'data-reader-rail-placement',
          'data-nav-stage-rail', 'data-motion', 'data-motion-owner', 'data-motion-capable',
          'data-ambient-motion', 'data-ambient-entry', 'data-diagram-shape', 'data-document-hidden',
          'data-last-export-format', 'data-last-export-canonical', 'data-last-export-bytes'
        ].forEach(attr => clone.removeAttribute(attr));
        clone.removeAttribute('style');

        const header = clone.querySelector('.container > .header');
        if (header) {
          header.removeAttribute('style');
          header.removeAttribute('data-toolbar-above');
        }
        const container = clone.querySelector('.diagram-container');
        if (container) {
          container.removeAttribute('style');
          container.removeAttribute('data-nav-stage-rail');
          container.removeAttribute('data-camera-transaction');
          container.removeAttribute('data-wide-diagram');
          container.classList.remove('is-panning', 'is-zoomed');
          container.setAttribute('data-detail-level', 'read');
        }

        const svgClone = clone.querySelector('.diagram-container > svg');
        if (svgClone) {
          if (Archify.sketchSurface && typeof Archify.sketchSurface.teardown === 'function') {
            Archify.sketchSurface.teardown(svgClone, svg);
          }
          svgClone.querySelectorAll('a[data-archify-authored-href]').forEach(anchor => {
            anchor.setAttribute('href', anchor.getAttribute('data-archify-authored-href'));
            anchor.removeAttribute('data-archify-authored-href');
          });
          svgClone.querySelectorAll(
            '[data-edit-overlay], [data-ambient-flow-overlay], [data-intent-trace-overlay], ' +
            '[data-route-probe-overlay], [data-route-journey-overlay], [data-legend-bridge-runtime], ' +
            '[data-relationship-pulse-overlay], [data-relationship-hit-overlay], [data-source-evidence-beacon]'
          ).forEach(el => el.remove());
          svgClone.style.removeProperty('transform');
          svgClone.style.removeProperty('clip-path');
          if (!svgClone.style.length) svgClone.removeAttribute('style');
          [
            'data-view-scale', 'data-focus-active', 'data-reach-active', 'data-legend-preview-active',
            'data-relationship-preview-active', 'data-relationship-direct-active', 'data-relationship-pin-active',
            'data-intent-trace-active', 'data-route-picking', 'data-route-active', 'data-route-journey',
            'data-share-route', 'data-share-reach', 'data-tree-any-collapsed'
          ].forEach(attr => svgClone.removeAttribute(attr));
          svgClone.querySelectorAll('[data-reader-legend-corner]').forEach(el => {
            el.removeAttribute('data-reader-legend-corner');
            el.style.removeProperty('--archify-reader-legend-transform');
            if (!el.style.length) el.removeAttribute('style');
          });
          svgClone.querySelectorAll('[data-legend-kind]').forEach(el => {
            el.removeAttribute('data-legend-count');
            el.removeAttribute('data-legend-zero');
          });
          svgClone.querySelectorAll('[data-source-evidence-count]').forEach(el => {
            const originalLabel = el.getAttribute('data-source-evidence-original-label');
            if (originalLabel == null) el.removeAttribute('aria-label');
            else el.setAttribute('aria-label', originalLabel);
            el.removeAttribute('data-source-evidence-count');
            el.removeAttribute('data-source-evidence-original-label');
          });
          svgClone.querySelectorAll(
            '[data-focus-match], [data-focus-selected], [data-reach-match], [data-reach-origin], [data-reach-depth], ' +
            '[data-legend-preview-match], [data-legend-preview-selected], [data-legend-preview-peer], ' +
            '[data-relationship-preview], [data-relationship-preview-node], [data-relationship-preview-source], [data-relationship-preview-target], ' +
            '[data-intent-trace-match], [data-intent-trace-selected], ' +
            '[data-route-match], [data-route-start], [data-route-end], [data-route-step], [data-route-candidate], [data-route-journey-state], [data-route-journey-current], ' +
            '[data-share-route-match], [data-share-route-step], [data-share-route-start], [data-share-route-end], [data-share-route-middle], ' +
            '[data-share-reach-match], [data-share-reach-origin], [data-share-reach-depth], ' +
            '[data-tree-hidden], [data-tree-collapsed]'
          ).forEach(el => {
            [
              'data-focus-match', 'data-focus-selected', 'data-reach-match', 'data-reach-origin', 'data-reach-depth',
              'data-legend-preview-match', 'data-legend-preview-selected', 'data-legend-preview-peer',
              'data-relationship-preview', 'data-relationship-preview-node', 'data-relationship-preview-source', 'data-relationship-preview-target',
              'data-intent-trace-match', 'data-intent-trace-selected',
              'data-route-match', 'data-route-start', 'data-route-end', 'data-route-step', 'data-route-candidate', 'data-route-journey-state', 'data-route-journey-current',
              'data-share-route-match', 'data-share-route-step', 'data-share-route-start', 'data-share-route-end', 'data-share-route-middle',
              'data-share-reach-match', 'data-share-reach-origin', 'data-share-reach-depth',
              'data-tree-hidden', 'data-tree-collapsed'
            ].forEach(attr => el.removeAttribute(attr));
            el.style.removeProperty('--route-step');
            if (!el.style.length) el.removeAttribute('style');
          });
          svgClone.querySelectorAll('[data-node-id][aria-pressed]').forEach(el => el.setAttribute('aria-pressed', 'false'));
          svgClone.querySelectorAll('[data-tree-toggle]').forEach(el => {
            el.setAttribute('aria-expanded', 'true');
            const collapseLabel = el.getAttribute('data-tree-label-collapse');
            if (collapseLabel != null) el.setAttribute('aria-label', collapseLabel);
          });
          if (Archify.hoverTooltips && typeof Archify.hoverTooltips.restoreToClone === 'function') {
            Archify.hoverTooltips.restoreToClone(svgClone);
          }
        }

        const q = selector => clone.querySelector(selector);
        ['#preset-menu', '#export-menu'].forEach(sel => {
          const el = q(sel);
          if (el) { el.classList.remove('open'); el.removeAttribute('style'); }
        });
        ['#btn-preset', '#btn-export', '#btn-overview-map', '#btn-node-finder', '#btn-diagram-guide', '#edit-help', '#edit-tone'].forEach(sel => {
          const el = q(sel);
          if (el) el.setAttribute('aria-expanded', 'false');
        });
        ['#btn-route-probe', '#btn-direct-edit', '#btn-present'].forEach(sel => {
          const el = q(sel);
          if (el) el.setAttribute('aria-pressed', 'false');
        });
        [
          '#direct-edit-bar', '#edit-locked', '#direct-edit-input', '#direct-edit-node', '#direct-edit-edge',
          '#direct-edit-align', '#direct-edit-draft', '#direct-edit-help', '#direct-edit-hint', '#direct-edit-status',
          '#edit-swatches', '#diagram-guide', '#node-finder', '#focus-chip', '#route-probe',
          '#overview-map', '#overview-map-feedback', '#node-outline', '#btn-direct-edit'
        ].forEach(sel => {
          const el = q(sel);
          if (!el) return;
          el.hidden = true;
          el.removeAttribute('style');
          el.removeAttribute('data-fading');
        });
        ['#edit-undo', '#edit-redo', '#edit-reset', '#edit-save'].forEach(sel => {
          const el = q(sel);
          if (!el) return;
          el.disabled = true;
          el.removeAttribute('data-dirty');
        });
        const doneEl = q('#edit-done');
        if (doneEl) doneEl.removeAttribute('data-secondary');
        const inputEl = q('#direct-edit-input');
        if (inputEl) inputEl.removeAttribute('value');
        ['#edit-swatches', '#overview-map-surface', '#node-finder-results', '#node-outline-list', '#relationship-lens-list', '#direct-edit-status', '#direct-edit-hint'].forEach(sel => {
          const el = q(sel);
          if (el) el.textContent = '';
        });
        const pct = q('[data-view-percent]');
        if (pct) pct.textContent = '100%';
        const det = q('[data-view-detail]');
        if (det) det.hidden = true;
        const feedbackMenu = q('#page-feedback-menu');
        if (feedbackMenu) feedbackMenu.open = false;
        clone.querySelectorAll('a[download], textarea[readonly]').forEach(el => el.remove());

        return '<!DOCTYPE html>\n' + clone.outerHTML;
      }
      function markSaved(signature) {
        savedSignature = signature;
        try {
          if (ownKey && !isDirty()) localStorage.removeItem(ownKey);
        } catch (_) {}
        updateBar(false);
      }
      async function saveHtml() {
        if (!active() || saving || !isDirty()) return false;
        dismissHint();
        closePopover();
        saving = true;
        updateBar(false);
        try {
          const snapshotSignature = JSON.stringify(patch());
          const htmlText = buildSavedHtml();
          const token = await resolvePreviewToken();
          if (token) {
            let response = await postPreviewSave(htmlText, token);
            if (response.status === 403) {
              previewToken = null;
              const refreshed = await refreshPreviewToken();
              if (refreshed && refreshed !== token) {
                response = await postPreviewSave(htmlText, refreshed);
              }
            }
            if (!response.ok) {
              notify(message('saveFailed'), 3600);
              return false;
            }
            let data = null;
            try { data = await response.json(); } catch (_) {}
            if (data && data.nextToken) updatePreviewToken(data.nextToken);
            markSaved(snapshotSignature);
            notify(message('savedPreview'));
            return true;
          }
          if (typeof window.showSaveFilePicker === 'function') {
            if (fileHandle) {
              try {
                const writable = await fileHandle.createWritable();
                await writable.write(htmlText);
                await writable.close();
                markSaved(snapshotSignature);
                notify(viewerText('viewer.edit.savedUpdate', { name: fileHandle.name || suggestedFilename() }));
                return true;
              } catch (err) {
                if (err && err.name === 'AbortError') return false;
                fileHandle = null;
              }
            }
            try {
              const picked = await window.showSaveFilePicker({
                suggestedName: suggestedFilename(),
                types: [{ description: 'HTML', accept: { 'text/html': ['.html'] } }],
              });
              const writable = await picked.createWritable();
              await writable.write(htmlText);
              await writable.close();
              fileHandle = picked;
              markSaved(snapshotSignature);
              notify(viewerText('viewer.edit.savedFirst', { name: picked.name || suggestedFilename(), shortcut: saveShortcut }), 3600);
              return true;
            } catch (err) {
              if (err && err.name === 'AbortError') return false;
              if (!err || err.name !== 'SecurityError') {
                notify(message('saveFailed'), 3600);
                return false;
              }
            }
          }
          const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = suggestedFilename();
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          markSaved(snapshotSignature);
          notify(message('savedDownload'), 3600);
          return true;
        } catch (_) {
          notify(message('saveFailed'), 3600);
          return false;
        } finally {
          saving = false;
          if (active()) updateBar(false);
        }
      }

      // Read layout once when a click becomes a drag, then preview from
      // the same origin in diagram units on every animation frame.
      function bounds(el) {
        const box = Archify.view.diagramBounds(el);
        if (!box) return null;
        return { left: round(box.left), top: round(box.top), right: round(box.right), bottom: round(box.bottom) };
      }
      function union(boxes) {
        return {
          left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)),
          top: Math.min(...boxes.map(b => b.top)), bottom: Math.max(...boxes.map(b => b.bottom))
        };
      }
      function measure(node) {
        const card = bounds(node.card);
        const outer = union([bounds(node.el), node.toggle && bounds(node.toggle), card].filter(Boolean));
        return { node, card, outer, before: node.state };
      }
      function limits(box) {
        const view = svg.viewBox.baseVal;
        return {
          left: Math.min(0, view.x + 4 - box.left), right: Math.max(0, view.x + view.width - box.right - 4),
          top: Math.min(0, view.y + 4 - box.top), bottom: Math.max(0, view.y + view.height - box.bottom - 4)
        };
      }
      function translate(items, dx, dy) {
        return items.map(({ node, before }) => ({
          owner: node, before, after: { ...before, dx: round(before.dx + dx), dy: round(before.dy + dy) }
        }));
      }
      function nudge(dx, dy) {
        const items = Array.from(selection, measure);
        const limit = limits(union(items.map(item => item.outer)));
        commit(translate(items, clamp(dx, limit.left, limit.right), clamp(dy, limit.top, limit.bottom)));
      }
      function align(action) {
        if (fixedLayout || drag || selection.size < 2) return;
        const vertical = action.endsWith('-y');
        const first = vertical ? 'top' : 'left', last = vertical ? 'bottom' : 'right';
        const items = Array.from(selection, measure).sort((a, b) => a.card[first] - b.card[first]);
        const box = union(items.map(item => item.card));
        const size = card => card[last] - card[first];
        const gap = (size(box) - items.reduce((sum, item) => sum + size(item.card), 0)) / (items.length - 1);
        let cursor = box[first];
        commit(items.map(item => {
          const { card, outer } = item;
          const limit = limits(outer);
          let target = box[first];
          if (action.startsWith('center')) target += (size(box) - size(card)) / 2;
          if (action.startsWith('distribute')) {
            target = cursor;
            cursor += size(card) + gap;
          }
          const delta = clamp(target - card[first], limit[first], limit[last]);
          return translate([item], vertical ? 0 : delta, vertical ? delta : 0)[0];
        }));
      }
      function anchors(box, axis) {
        const a = axis === 'x' ? box.left : box.top;
        const b = axis === 'x' ? box.right : box.bottom;
        return [a, (a + b) / 2, b];
      }
      function snap(axis, delta) {
        const { box, peers, scale, limit } = drag;
        const vertical = axis === 'x';
        const low = vertical ? limit.left : limit.top, high = vertical ? limit.right : limit.bottom;
        let best = null;
        const moving = anchors(box, axis);
        for (const peer of peers) {
          for (const [i, mark] of peer[axis].entries()) {
            for (const [j, start] of moving.entries()) {
              // Center-to-edge snaps are especially sticky in dense trees.
              if ((i === 1) !== (j === 1)) continue;
              const next = mark - start;
              const distance = Math.abs(next - delta) * scale;
              if (distance > 4 || next < low || next > high) continue;
              // Prefer matching centers or like edges when distances tie.
              const score = distance + (i === j ? 0 : 0.1);
              if (!best || score < best.score) best = { delta: next, mark, score };
            }
          }
        }
        return best;
      }
      function guide(axis, match, crossDelta) {
        const vertical = axis === 'x';
        const a = vertical ? 'top' : 'left', b = vertical ? 'bottom' : 'right';
        let start = drag.box[a] + crossDelta, end = drag.box[b] + crossDelta;
        for (const peer of drag.peers) {
          if (!peer[axis].includes(match.mark)) continue;
          start = Math.min(start, peer.box[a]);
          end = Math.max(end, peer.box[b]);
        }
        start -= 8 / drag.scale;
        end += 8 / drag.scale;
        const line = shape('line', vertical
          ? { x1: match.mark, x2: match.mark, y1: start, y2: end }
          : { y1: match.mark, y2: match.mark, x1: start, x2: end });
        line.dataset.editGuide = axis;
        guides.append(line);
      }
      function selectNodes(list, focus) {
        if (list.length) dismissHint();
        selectedEdge = null;
        selection.clear();
        list.forEach(node => selection.add(node));
        if (focus) (selection.has(focus) ? focus.el : selection.values().next().value?.el || doneButton).focus({ preventScroll: true });
        refreshSelection();
      }
      function selectEdge(edge) {
        if (!hasRoute(edge)) return clearSelection();
        dismissHint();
        selection.clear();
        selectedEdge = edge;
        refreshSelection();
        (edge.hit || byId('edit-label')).focus({ preventScroll: true });
      }
      function clearSelection() {
        selection.clear();
        selectedEdge = null;
        refreshSelection();
      }
      function drawRings(boxes) {
        rings.removeAttribute('transform');
        rings.replaceChildren(...boxes.map(box => shape('rect', {
          x: box.left - 4, y: box.top - 4,
          width: box.right - box.left + 8, height: box.bottom - box.top + 8, rx: 10
        })));
      }
      function refreshSelection() {
        if (!active() || drag?.moved) return;
        const previous = popup;
        popup = null;
        const node = selection.values().next().value;
        const edge = selectedEdge;
        if (edge?.path) {
          rings.replaceChildren(shape('path', { d: edge.path.getAttribute('d') }));
          visibility.disabled = !edge.state.label;
          visibility.textContent = message(edge.state.hidden ? 'show' : 'hide');
          styleButton.setAttribute('aria-pressed', String(edge.state.dashed));
          byId('edit-line-style').textContent = message(edge.state.dashed ? 'dashed' : 'solid');
          byId('edit-reset-edge').disabled = !edited(edge);
          popup = edgePanel;
        } else {
          drawRings(Array.from(selection, n => bounds(n.card)).filter(Boolean));
          if (selection.size > 1) {
            byId('edit-count').textContent = selection.size;
            alignPanel.querySelectorAll('[data-align^="distribute"]').forEach(btn => { btn.disabled = selection.size < 3; });
            popup = alignPanel;
          } else if (node) {
            toneButton.hidden = !node.state.tone;
            toneButton.style.setProperty('--tone', 'var(--' + node.state.tone + '-stroke)');
            for (const btn of swatches.children) btn.setAttribute('aria-pressed', String(btn.dataset.tone === node.state.tone));
            byId('edit-reset-node').disabled = !edited(node);
            popup = nodePanel;
          }
        }
        if (previous && previous !== popup) previous.hidden = true;
        if (popup) popup.hidden = !!(editing || popover);
        positionEditor();
      }
      function hit(event) {
        const target = event.target;
        const node = nodes.get(target.closest('g[data-node-id]')?.dataset.nodeId);
        let field = labels.get(target.closest('text'));
        const rail = target.closest('[data-relationship-hit-key]');
        const part = target.closest('[data-edge-from]');
        let edge = edges.get(rail ? rail.dataset.relationshipId || rail.dataset.relationshipHitKey : part && edgeId(part));
        if (edge?.labelOwner && !edge.state.label) edge = edge.labelOwner;
        if (edge && !field && (edge.plate?.contains(target) || rail && edge.pill && inside(edge.pill.getBoundingClientRect(), event))) {
          field = edge.label;
        }
        return { node, edge, field };
      }
      function inside(box, event) {
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      }
      function startDrag(event) {
        if (event.button !== 0 || !event.isPrimary || drag) return;
        if (space) { space = true; return; }
        finishText(true);
        const { node, edge, field } = hit(event);
        const marqueeDrag = !node && !edge && !field && event.shiftKey && !fixedLayout;
        if (!node && !edge && !field && !marqueeDrag) {
          clearSelection();
          return; // Empty canvas remains available to the camera.
        }
        event.stopPropagation();
        // On time-based layouts, wait for a tap before selecting. A native
        // swipe across a participant should not leave an editor behind.
        if (fixedLayout && event.pointerType === 'touch') return;
        event.preventDefault();
        if (edge) return selectEdge(edge);
        if (!node && !marqueeDrag) return clearSelection();
        if (fixedLayout) return selectNodes([node], node);
        const toggle = node && event.shiftKey && selection.has(node);
        if (node && !selection.has(node)) selectNodes(event.shiftKey ? [...selection, node] : [node], node);
        else if (node) node.el.focus({ preventScroll: true });
        const matrix = svg.getScreenCTM();
        if (!matrix) return;
        const inverse = matrix.inverse();
        const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
        drag = {
          node, toggle, inverse, start, scale: 1 / Math.hypot(inverse.a, inverse.b),
          pointer: event.pointerId, target: event.target, last: event
        };
        // Capture the actual text/tspan to preserve native double clicks.
        event.target.setPointerCapture(event.pointerId);
      }
      function measureDrag() {
        drag.peers = [];
        nodes.forEach(candidate => {
          if (selection.has(candidate) || candidate.el.hasAttribute('data-tree-hidden')) return;
          const box = bounds(candidate.card);
          if (box) drag.peers.push({ node: candidate, box, x: anchors(box, 'x'), y: anchors(box, 'y') });
        });
        drag.items = Array.from(selection, measure);
        if (drag.node) {
          drag.box = union(drag.items.map(item => item.card));
          drag.limit = limits(union(drag.items.map(item => item.outer)));
        }
      }
      function previewDrag() {
        const { last, inverse, start, node, scale } = drag;
        drag.frame = 0;
        const point = new DOMPoint(last.clientX, last.clientY).matrixTransform(inverse);
        let dx = point.x - start.x, dy = point.y - start.y;
        if (!drag.moved && Math.hypot(dx, dy) * scale < 3) return;
        if (!drag.moved) {
          measureDrag();
          drag.moved = true;
          html.dataset.directEdit = node ? 'dragging' : 'marquee';
          if (popup) popup.hidden = true;
        }
        const { items, limit } = drag;
        if (!node) {
          const left = Math.min(point.x, start.x), top = Math.min(point.y, start.y);
          const right = Math.max(point.x, start.x), bottom = Math.max(point.y, start.y);
          marquee.replaceChildren(shape('rect', { x: left, y: top, width: right - left, height: bottom - top }));
          drag.matches = drag.peers.filter(({ box }) => box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom);
          drawRings([...items.map(item => item.card), ...drag.matches.map(peer => peer.box)]);
          return;
        }
        guides.replaceChildren();
        if (!last.altKey && last.shiftKey) {
          const { before } = items.find(item => item.node === node);
          dx = Math.round((before.dx + dx) / 8) * 8 - before.dx;
          dy = Math.round((before.dy + dy) / 8) * 8 - before.dy;
        } else if (!last.altKey) {
          const x = snap('x', dx), y = snap('y', dy);
          if (x) dx = x.delta;
          if (y) dy = y.delta;
          if (x) guide('x', x, dy);
          if (y) guide('y', y, dx);
        }
        dx = clamp(dx, limit.left, limit.right);
        dy = clamp(dy, limit.top, limit.bottom);
        rings.setAttribute('transform', 'translate(' + dx + ' ' + dy + ')');
        drag.changes = translate(items, dx, dy);
        write(drag.changes, 'after');
      }
      function queueDrag(event) {
        if (!drag || drag.pointer !== event.pointerId) return;
        drag.last = event;
        if (!drag.frame) drag.frame = requestAnimationFrame(previewDrag);
      }
      function endDrag(event) {
        if (!drag || (event && drag.pointer !== event.pointerId)) return;
        const save = event?.type === 'pointerup';
        if (drag.frame) cancelAnimationFrame(drag.frame);
        if (save) {
          drag.last = event;
          previewDrag();
        }
        const { node, toggle, changes, target, pointer, matches, moved } = drag;
        drag = null;
        if (moved) {
          html.dataset.directEdit = 'movable';
          guides.replaceChildren();
          marquee.replaceChildren();
        }
        if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
        if (changes) {
          if (save && commit(changes)) return;
          if (!save) write(changes, 'before');
        } else if (save && matches) {
          return selectNodes([...selection, ...matches.map(peer => peer.node)], matches[0]?.node || selection.values().next().value);
        } else if (save && node && !moved) {
          if (toggle) return selectNodes([...selection].filter(other => other !== node), node);
          if (!event.shiftKey && selection.size > 1) selectNodes([node], node);
          return;
        }
        refreshSelection();
      }
      function cancelDrag() { endDrag(null); }

      // Panels live outside the SVG and follow both the camera and the
      // visual viewport (including a phone's on-screen keyboard).
      function edgeRect(edge) {
        if (edge.plate?.isConnected && edge.pill) return edge.pill.getBoundingClientRect();
        const path = edge.path;
        const matrix = path.getScreenCTM();
        if (!matrix) return path.getBoundingClientRect();
        const mid = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
        return new DOMRect(mid.x - 4, mid.y - 4, 8, 8);
      }
      function positionEditor() {
        if (!active() || drag?.moved) return;
        const viewport = window.visualViewport;
        const left = (viewport?.offsetLeft || 0) + 8, top = (viewport?.offsetTop || 0) + 8;
        const right = left + (viewport?.width || innerWidth) - 16, bottom = top + (viewport?.height || innerHeight) - 16;
        function place(control, anchor, avoid = []) {
          const w = control.offsetWidth, h = control.offsetHeight;
          const x = (anchor.left + anchor.right - w) / 2;
          const y = (anchor.top + anchor.bottom - h) / 2;
          const above = anchor.top - h - 12, below = anchor.bottom + 12;
          const choices = control === input ? [[x, y]] : [[x, above], [x, below]];
          if (control === popup) {
            // Slide just past the label/card blocking the preferred slot.
            // Try only nearby obstacles so placement stays local on large maps.
            const cx = clamp(x, left, right - w);
            for (const box of avoid) {
              if (box === anchor || box.right < cx || box.left > cx + w) continue;
              for (const cy of [above, below]) {
                if (box.top > cy + h + 6 || box.bottom < cy - 6) continue;
                choices.push([box.left - w - 8, cy], [box.right + 8, cy]);
                choices.push([x, box.top - h - 8], [x, box.bottom + 8]);
              }
            }
            choices.push([anchor.right + 12, y], [anchor.left - w - 12, y]);
          }
          let best = Number.MAX_VALUE, position;
          for (const [px, py] of choices) {
            const cx = clamp(px, left, right - w), cy = clamp(py, top, bottom - h);
            let cost = Math.abs(x - cx) + 2 * Math.min(Math.abs(above - cy), Math.abs(below - cy));
            for (const box of avoid) {
              const dx = Math.min(cx + w, box.right + 4) - Math.max(cx, box.left - 4);
              const dy = Math.min(cy + h, box.bottom + 4) - Math.max(cy, box.top - 4);
              if (dx > 0 && dy > 0) cost += dx * dy * (box === anchor ? 100 : 1);
            }
            if (cost < best) {
              position = [cx, cy];
              best = cost;
            }
            if (!cost) break;
          }
          control.style.left = Math.round(position[0]) + 'px';
          control.style.top = Math.round(position[1]) + 'px';
        }
        const dock = bar.parentElement.getBoundingClientRect();
        if (popover) {
          if (popover === help) {
            const header = document.querySelector('.header').getBoundingClientRect();
            const room = Math.max(dock.top - Math.max(top, header.bottom + 4), bottom - dock.bottom);
            help.style.maxHeight = Math.min(bottom - top, Math.max(120, room - 12)) + 'px';
          }
          place(popover, dock, [dock]);
        }
        if (!draft.hidden) place(draft, dock, [dock]);
        if (!hint.hidden) place(hint, draft.hidden ? dock : draft.getBoundingClientRect(), [dock]);
        if (!status.hidden) {
          const anchor = !draft.hidden ? draft.getBoundingClientRect() : !hint.hidden ? hint.getBoundingClientRect() : dock;
          place(status, anchor, [dock]);
        }
        if (editing) {
          const { owner, key, text } = editing;
          const rect = owner.state[key] ? text.getBoundingClientRect() :
            owner.path ? edgeRect(owner) : owner.card.getBoundingClientRect();
          const anchor = text.isConnected ? text : owner.el || owner.path;
          const style = getComputedStyle(anchor);
          const matrix = anchor.getScreenCTM();
          const scale = matrix ? Math.hypot(matrix.c, matrix.d) : 1;
          input.style.fontFamily = style.fontFamily;
          input.style.fontWeight = style.fontWeight;
          input.style.fontStyle = style.fontStyle;
          input.style.textAlign = text.hasAttribute('data-card-width') ? 'start' : '';
          input.style.fontSize = clamp((parseFloat(style.fontSize) || 12) * scale, compact?.matches ? 16 : 13, 36) + 'px';
          const minimum = owner.card ? clamp(owner.card.getBoundingClientRect().width - 16, 128, 300) : 128;
          input.style.width = Math.min(right - left, Math.max(minimum, rect.width + 16, textWidth(input, input.value) + 24)) + 'px';
          place(input, rect);
        } else if (popup && !popup.hidden) {
          const rect = selectedEdge ? edgeRect(selectedEdge) : rings.getBoundingClientRect();
          const canvas = svg.parentElement.getBoundingClientRect();
          const visible = rect.right >= Math.max(left, canvas.left) && rect.left <= Math.min(right, canvas.right) &&
            rect.bottom >= Math.max(top, canvas.top) && rect.top <= Math.min(bottom, canvas.bottom);
          popup.style.visibility = visible ? '' : 'hidden';
          if (!visible) return;
          const avoid = [rect, dock, document.querySelector('.toolbar').getBoundingClientRect(), document.querySelector('.header').getBoundingClientRect()];
          const legend = svg.querySelector('[data-legend]');
          if (legend) avoid.push(legend.getBoundingClientRect());
          if (!draft.hidden) avoid.push(draft.getBoundingClientRect());
          if (!status.hidden) avoid.push(status.getBoundingClientRect());
          nodes.forEach(node => { if (!selection.has(node)) avoid.push(node.card.getBoundingClientRect()); });
          groups.forEach(group => avoid.push(group.label.text.getBoundingClientRect()));
          edges.forEach(edge => { if (edge.pill && !edge.state.hidden && edge.state.label) avoid.push(edge.pill.getBoundingClientRect()); });
          place(popup, rect, avoid);
        }
      }
      function positionDockToast() {
        if (status.hidden) return;
        const viewport = window.visualViewport;
        const left = (viewport?.offsetLeft || 0) + 8;
        const top = (viewport?.offsetTop || 0) + 8;
        const right = left + (viewport?.width || innerWidth) - 16;
        const bottom = top + (viewport?.height || innerHeight) - 16;
        const dock = bar.parentElement.getBoundingClientRect();
        const w = status.offsetWidth;
        const h = status.offsetHeight;
        const cx = clamp((dock.left + dock.right - w) / 2, left, right - w);
        const cy = clamp(dock.top - h - 12, top, bottom - h);
        status.style.left = Math.round(cx) + 'px';
        status.style.top = Math.round(cy) + 'px';
      }
      function schedulePosition() {
        if (!positionFrame && active() && (editing || popup || popover || !draft.hidden || !hint.hidden || !status.hidden)) {
          positionFrame = requestAnimationFrame(() => {
            positionFrame = 0;
            positionEditor();
          });
        }
      }
      function showSwatches(open) {
        swatches.hidden = !open;
        toneButton.setAttribute('aria-expanded', String(open));
      }
      function closePopover() {
        if (popover) {
          popover.hidden = true;
          const trigger = byId('edit-help');
          trigger.setAttribute('aria-expanded', 'false');
          if (popover.contains(document.activeElement)) trigger.focus({ preventScroll: true });
          popover = null;
        }
        if (popup && !editing && !drag?.moved) popup.hidden = false;
        if (pendingDraft) draft.hidden = false;
      }
      function togglePopover(panel) {
        const open = popover !== panel;
        closePopover();
        if (open) {
          dismissHint(true);
          showSwatches(false);
          if (popup) popup.hidden = true;
          draft.hidden = true;
          status.hidden = true;
          popover = panel;
          panel.hidden = false;
          byId('edit-help').setAttribute('aria-expanded', 'true');
          panel.focus({ preventScroll: true });
        }
        positionEditor();
      }
      function notify(text, duration = 2600) {
        dismissHint(true);
        status.textContent = text;
        status.hidden = false;
        if (active()) positionEditor();
        else positionDockToast();
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { status.hidden = true; }, duration);
      }

      function startText(field) {
        if (!field || !active() || drag) return;
        dismissHint();
        closePopover();
        showSwatches(false);
        if (popup) popup.hidden = true;
        editing = field;
        input.value = field.owner.state[field.key];
        input.hidden = false;
        positionEditor();
        input.focus({ preventScroll: true });
        input.select();
      }
      function finishText(save) {
        if (!editing) return;
        const { owner, key } = editing;
        editing = null;
        input.hidden = true;
        const value = input.value.trim();
        if (save && validText(owner, key, value) && value !== owner.state[key]) {
          const fields = { [key]: value };
          if (owner.path && !value) fields.hidden = false;
          commit([change(owner, fields)]);
        } else refreshSelection();
      }
      function handleClick(event) {
        event.preventDefault();
        event.stopPropagation();
        const { node, edge, field } = hit(event);
        if (edge && !hasRoute(edge)) return;
        if (event.type === 'click' && event.detail !== 0) {
          if (fixedLayout && event.pointerType === 'touch') {
            if (edge) selectEdge(edge);
            else if (node) selectNodes([node], node);
          }
          return;
        }
        if (edge && !edge.label) createEdgeLabel(edge);
        if (node && !selection.has(node)) selectNodes([node], node);
        startText(field || edge?.label || (node?.state.sublabel === '' && !node.sublabel.added ? node.sublabel : node?.label));
      }
      function handleKey(event) {
        if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
        const { target } = event;
        const key = event.key.toLowerCase();
        if (target === input && editing) {
          const { owner } = editing;
          if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === 's') {
            event.preventDefault();
            finishText(true);
            saveHtml();
            return;
          }
          if (key === 'tab' && owner.el && owner.sublabel &&
            (event.shiftKey ? editing === owner.sublabel : editing === owner.label)) {
            event.preventDefault();
            finishText(true);
            startText(event.shiftKey ? owner.label : owner.sublabel);
          } else if (key === 'enter' || key === 'escape') {
            event.preventDefault();
            finishText(key === 'enter');
            (owner.el || owner.hit || doneButton).focus({ preventScroll: true });
          }
          return;
        }
        if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
        if (drag) {
          if (key === 'escape') cancelDrag();
          else if (key === 'alt' || key === 'shift') updateModifiers(event);
          event.preventDefault();
          return;
        }
        if (event.altKey) return;
        if (event.metaKey || event.ctrlKey) {
          if (key === 'z') {
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
          } else if (key === 's' && !event.shiftKey) {
            event.preventDefault();
            saveHtml();
          }
          return;
        }
        if (Archify.preset.isOpen() || Archify.exportMenu.isOpen()) return;
        if (key === 'escape') {
          event.preventDefault();
          if (popover) closePopover();
          else if (!swatches.hidden) {
            showSwatches(false);
            toneButton.focus({ preventScroll: true });
            positionEditor();
          } else exit();
        } else if (key === '?') {
          event.preventDefault();
          togglePopover(help);
        } else if (['r', 'm', 'f', '/'].includes(key)) {
          exit();
        } else if (key === ' ') {
          if (!event.repeat) space = target;
          html.dataset.editPan = '';
          event.preventDefault();
          event.stopPropagation();
        } else {
          const node = nodes.get(target.closest('g[data-node-id]')?.dataset.nodeId);
          const rail = target.closest('[data-relationship-hit-key]');
          const delta = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
          if (delta && swatches.contains(target)) {
            event.preventDefault();
            event.stopPropagation();
            const options = Array.from(swatches.children);
            options[(options.indexOf(target) + delta[0] + delta[1] + options.length) % options.length].focus({ preventScroll: true });
          } else if (delta && selection.size && (node || popup?.contains(target) || target === document.body)) {
            event.preventDefault();
            event.stopPropagation();
            const amount = event.shiftKey ? 8 : 1;
            if (!fixedLayout) nudge(delta[0] * amount, delta[1] * amount);
          } else if (key === 'enter' && (node || rail)) {
            event.preventDefault();
            event.stopPropagation();
            if (node) startText(event.shiftKey && node.sublabel || node.label);
            else if (selectedEdge) byId('edit-label').click();
          } else if (rail && delta) {
            event.stopPropagation();
            event.preventDefault();
            const targets = Array.from(edges.values(), edge => !edge.labelOwner && edge.hit).filter(Boolean);
            targets[(targets.indexOf(rail) + delta[0] + delta[1] + targets.length) % targets.length]?.focus();
          }
        }
      }
      function updateModifiers(event) {
        if (!drag) return;
        const { clientX, clientY, pointerId } = drag.last;
        queueDrag({ clientX, clientY, pointerId, shiftKey: event.shiftKey, altKey: event.altKey });
      }
      function releaseSpace(event) {
        const target = space;
        space = false;
        delete html.dataset.editPan;
        if (event && target && target !== true && target === document.activeElement) {
          if (target.matches('button')) target.click();
          else if (selectedEdge) byId('edit-label').click();
          else startText(nodes.get(target.closest('g[data-node-id]')?.dataset.nodeId)?.label);
        }
      }
      function handleFocus(event) {
        event.stopPropagation();
        const { node, edge } = hit(event);
        if (node && !selection.has(node)) selectNodes([node]);
        if (edge && edge !== selectedEdge) selectEdge(edge);
      }
      function outside(event) {
        const target = event.target;
        if (!nodePanel.contains(target) && !swatches.hidden) {
          showSwatches(false);
          schedulePosition();
        }
        if (!target.closest('#edit-help') && !popover?.contains(target)) closePopover();
        if (!target.closest('.edit-panel, .diagram-nav, #direct-edit-input, .diagram-container > svg') && !space) clearSelection();
      }
      function enter() {
        if (active() || button.hidden || (typeof window.matchMedia === 'function' && window.matchMedia('print').matches)) return active();
        const close = { restoreFocus: false, preserveView: true };
        if (Archify.exportMenu.isOpen()) Archify.exportMenu.close(false);
        if (Archify.preset.isOpen()) Archify.preset.close(false);
        if (Archify.guide.isOpen()) Archify.guide.close(close);
        if (Archify.finder.isOpen()) Archify.finder.close(close);
        if (Archify.radar.isOpen()) Archify.radar.close(close);
        if (Archify.routeProbe.active()) Archify.routeProbe.clear(close);
        if (Archify.legendPreview && typeof Archify.legendPreview.clear === 'function') Archify.legendPreview.clear();
        Archify.focus.clear({ preserveView: true, updateUrl: !!Archify.focus.active() });
        if (!nodes.size) indexDiagram();
        session = new AbortController();
        const capture = { capture: true, signal: session.signal };
        const stop = event => event.stopPropagation();
        svg.addEventListener('pointerover', stop, capture);
        svg.addEventListener('focusin', handleFocus, capture);
        svg.addEventListener('pointerdown', startDrag, capture);
        svg.addEventListener('pointermove', queueDrag, capture);
        svg.addEventListener('pointerup', endDrag, capture);
        svg.addEventListener('pointercancel', endDrag, capture);
        svg.addEventListener('lostpointercapture', endDrag, capture);
        svg.addEventListener('click', handleClick, capture);
        svg.addEventListener('dblclick', handleClick, capture);
        document.addEventListener('keydown', handleKey, capture);
        document.addEventListener('keyup', event => {
          if (event.key === ' ') releaseSpace(event);
          if (event.key === 'Alt' || event.key === 'Shift') updateModifiers(event);
        }, capture);
        document.addEventListener('pointerdown', outside, capture);
        window.addEventListener('resize', schedulePosition, capture);
        window.addEventListener('scroll', schedulePosition, capture);
        window.visualViewport?.addEventListener('resize', schedulePosition, capture);
        window.visualViewport?.addEventListener('scroll', schedulePosition, capture);
        window.addEventListener('blur', () => { releaseSpace(); cancelDrag(); }, { signal: session.signal });
        window.addEventListener('pagehide', () => finishText(true), { signal: session.signal });
        html.dataset.directEdit = fixedLayout ? 'labels' : 'movable';
        overlay = shape('g', { 'data-edit-overlay': '', class: 'no-print', 'aria-hidden': 'true', 'pointer-events': 'none' });
        rings = shape('g', { 'data-edit-selection': '' });
        guides = shape('g', {});
        marquee = shape('g', { 'data-edit-marquee': '' });
        overlay.append(rings, guides, marquee);
        svg.append(overlay);
        button.setAttribute('aria-pressed', 'true');
        byId('edit-locked').hidden = !fixedLayout;
        bar.hidden = false;
        clearTimeout(statusTimer);
        status.hidden = true;
        offerDraft();
        hintDismissed = false;
        delete hint.dataset.fading;
        hint.textContent = viewerText(fixedLayout ? 'viewer.edit.guide.locked' : 'viewer.edit.guide.movable', { shortcut: saveShortcut });
        hint.hidden = Boolean(pendingDraft);
        updateBar();
        positionEditor();
        doneButton.focus({ preventScroll: true });
        return true;
      }
      function exit() {
        if (!active()) return false;
        finishText(true);
        cancelDrag();
        releaseSpace();
        showSwatches(false);
        closePopover();
        clearSelection();
        dismissHint(true);
        clearTimeout(statusTimer);
        status.hidden = draft.hidden = true;
        if (positionFrame) cancelAnimationFrame(positionFrame);
        positionFrame = 0;
        overlay.remove();
        session.abort();
        session = null;
        delete html.dataset.directEdit;
        button.setAttribute('aria-pressed', 'false');
        bar.hidden = true;
        button.focus({ preventScroll: true });
        if (isDirty()) notify(message('keptInPage'), 4200);
        return false;
      }
      function toggle() { return active() ? exit() : enter(); }

      button.hidden = (window.self !== window.top && !isPreviewFrame()) || html.dataset.embed === 'true' || !svg.querySelector('g[data-node-id]');
      saveButton.title = viewerText('viewer.edit.save.title', { shortcut: saveShortcut });
      button.addEventListener('click', toggle);
      undoButton.addEventListener('click', undo);
      redoButton.addEventListener('click', redo);
      resetButton.addEventListener('click', reset);
      saveButton.addEventListener('click', saveHtml);
      doneButton.addEventListener('click', exit);
      input.addEventListener('blur', () => finishText(true));
      input.addEventListener('input', schedulePosition);
      byId('edit-help').addEventListener('click', () => togglePopover(help));
      byId('edit-restore').addEventListener('click', () => resolveDraft(true));
      byId('edit-discard').addEventListener('click', () => resolveDraft(false));
      byId('edit-text').addEventListener('click', () => startText(selection.values().next().value.label));
      byId('edit-label').addEventListener('click', () => {
        if (!selectedEdge.label) createEdgeLabel(selectedEdge);
        startText(selectedEdge.label);
      });
      visibility.addEventListener('click', () => commit([change(selectedEdge, { hidden: !selectedEdge.state.hidden })]));
      styleButton.addEventListener('click', () => {
        const stroke = selectedEdge.shared || [selectedEdge];
        commit(stroke.map(edge => change(edge, { dashed: !selectedEdge.state.dashed })));
      });
      function resetSelected() {
        const owner = selectedEdge || selection.values().next().value;
        commit((owner.shared || [owner]).map(item => change(item, item.base)));
      }
      byId('edit-reset-node').addEventListener('click', resetSelected);
      byId('edit-reset-edge').addEventListener('click', resetSelected);
      alignPanel.addEventListener('click', event => {
        const action = event.target.closest('[data-align]')?.dataset.align;
        if (action) align(action);
      });
      toneButton.addEventListener('click', () => {
        if (!swatches.children.length) tones.forEach(tone => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.title = viewerKindLabel(tone);
          btn.setAttribute('aria-label', btn.title);
          btn.dataset.tone = tone;
          btn.style.setProperty('--tone', 'var(--' + tone + '-stroke)');
          const dot = document.createElement('span');
          dot.className = 'edit-dot';
          btn.append(dot);
          btn.addEventListener('click', () => {
            const node = selection.values().next().value;
            showSwatches(false);
            commit([change(node, { tone })]);
            toneButton.focus({ preventScroll: true });
            positionEditor();
          });
          swatches.append(btn);
        });
        showSwatches(swatches.hidden);
        refreshSelection();
        if (!swatches.hidden) swatches.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });

      return { active, enter, exit, toggle, undo, redo, reset, save: saveHtml, buildSavedHtml, isDirty, patch, applyPatch, syncSurface, schedulePosition };
    })();
