    /* Light direct editing. Only an explicit entry indexes the diagram or
       installs gesture handlers. Committed changes live in this document. */
    Archify.directEdit = (function () {
      const html = document.documentElement;
      const svg = document.querySelector('.diagram-container > svg');
      // These renderers anchor separate lifelines, stems or bars to fixed axes.
      const fixedLayout = svg.matches('[data-sequence-column-fit], [data-timeline-ui], [data-waterfall-ui]');
      const button = document.getElementById('btn-direct-edit');
      const bar = document.getElementById('direct-edit-bar');
      const input = document.getElementById('direct-edit-input');
      const popup = document.getElementById('direct-edit-edge');
      const editLabel = document.getElementById('edit-label');
      const visibility = document.getElementById('edit-visibility');
      const undoButton = document.getElementById('edit-undo');
      const redoButton = document.getElementById('edit-redo');
      const resetButton = document.getElementById('edit-reset');
      const patchButton = document.getElementById('edit-patch');
      const doneButton = document.getElementById('edit-done');
      const nodes = new Map();
      const edges = new Map();
      const labels = new Map();
      const undoStack = [];
      const redoStack = [];
      const origin = { dx: 0, dy: 0 };
      let session = null;
      let drag = null;
      let editing = null;
      let selected = null;

      function active() { return session !== null; }
      function restore(el, name, value) {
        if (value == null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
      function indexDiagram() {
        svg.querySelectorAll('g[data-node-id]').forEach(el => {
          const node = { id: el.dataset.nodeId, el, offset: origin, transform: el.getAttribute('transform'), links: [] };
          nodes.set(node.id, node);
          registerLabel(node, 'label', el.querySelector(':scope > text[data-node-label]'));
          registerLabel(node, 'sublabel', el.querySelector(':scope > text.t-muted[data-detail="context"]'));
        });
        svg.querySelectorAll('g[data-tree-toggle]').forEach(toggle => {
          const node = nodes.get(toggle.dataset.treeToggle);
          if (node) node.toggle = toggle;
        });
        svg.querySelectorAll('[data-edge-from][data-edge-to]').forEach(el => {
          // A path and its label often live in different painting layers.
          const id = el.dataset.edgeId || el.dataset.edgeKey;
          if (id == null) return;
          if (!edges.has(id)) {
            const from = nodes.get(el.dataset.edgeFrom);
            const to = nodes.get(el.dataset.edgeTo);
            const edge = { id, from, to, parts: [], hidden: false };
            edges.set(id, edge);
            if (from) from.links.push(edge);
            if (to && to !== from) to.links.push(edge);
          }
          const edge = edges.get(id);
          edge.parts.push(el);
          const path = el.matches('path') ? el : el.querySelector('path[data-composition-points]');
          if (path) edge.path = path;
          // Sequence nests its plate beside the message path and note.
          const text = el.querySelector(':scope > text:not([data-detail]), :scope > g[data-detail] > text') ||
            el.querySelector(':scope > text[data-detail="fine"]');
          if (text) {
            edge.plate = text.parentElement;
            registerLabel(edge, 'label', text);
            const pill = edge.plate.querySelector(':scope > rect.c-mask');
            if (pill) {
              edge.pill = pill;
              edge.visibility = pill.getAttribute('visibility');
            }
          }
        });
        svg.querySelectorAll('[data-relationship-hit-key]').forEach(hit => {
          const edge = edges.get(hit.dataset.relationshipId || hit.dataset.relationshipHitKey);
          if (edge) edge.hit = hit;
        });
      }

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
        for (const p of points) {
          const progress = (p.tx + p.ty) / (width + height || 1);
          p.tx = width ? p.tx / width : progress;
          p.ty = height ? p.ty / height : progress;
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
      function round(value) { return Math.round(value * 1000) / 1000; }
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
        // Wrapped Dataflow lines can be detached by a text edit. Move the
        // original spans too so restoring their text keeps the current nudge.
        if (edge.plate) [...edge.plate.querySelectorAll('rect, text'), ...edge.label.children].forEach(el => {
          if (el.nodeType !== 1 || !el.hasAttribute('x')) return;
          for (const axis of ['x', 'y']) {
            const start = el.getAttribute(axis);
            if (start == null) continue;
            const key = 'd' + axis;
            writers.push((from, to) => {
              const delta = (from[key] + to[key]) / 2;
              el.setAttribute(axis, delta ? round(Number(start) + delta) : start);
            });
          }
        });
        return writers;
      }
      function drawRoute(edge) {
        if (!edge.path) return;
        if (!edge.writers) edge.writers = captureRoute(edge);
        const from = edge.from ? edge.from.offset : origin;
        const to = edge.to ? edge.to.offset : origin;
        edge.writers.forEach(write => write(from, to));
        if (from === origin && to === origin) edge.writers = null;
      }
      function syncSurface() {
        // Let Sketch Surface seed both passes on the same authored geometry
        // in every preset. A repaint replaces its secondary paths.
        const touched = Array.from(edges.values()).filter(edge => edge.writers);
        touched.forEach(edge => {
          edge.writers.forEach(write => write(origin, origin));
          edge.writers = null;
        });
        Archify.sketchSurface.sync();
        touched.forEach(drawRoute);
      }
      function move(node, offset) {
        if (node.offset === offset) return;
        node.offset = offset;
        const translate = 'translate(' + offset.dx + ', ' + offset.dy + ')';
        restore(node.el, 'transform', offset === origin ? node.transform : translate + (node.transform ? ' ' + node.transform : ''));
        if (node.toggle) restore(node.toggle, 'transform', offset === origin ? null : translate);
        node.links.forEach(drawRoute);
      }

      function registerLabel(owner, key, text) {
        if (!text) return;
        const name = (owner.el ? 'data-node-' : 'data-edge-') + key;
        const original = (owner.el || text.closest('[data-edge-from]')).getAttribute(name) || text.textContent;
        const field = {
          owner, key, text, name, original, value: original, children: Array.from(text.childNodes),
          length: text.getAttribute('textLength'), adjust: text.getAttribute('lengthAdjust')
        };
        labels.set(text, field);
        owner[key] = field;
      }
      function fitLabel(field) {
        const { owner, text, length, adjust } = field;
        const box = (owner.el || owner.plate).querySelector(':scope > rect.c-mask');
        const limit = Number(length) || (box && box.width.baseVal.value - (owner.el ? 16 : 4));
        // getComputedTextLength includes the old forced width. Measure the
        // replacement independently so a shorter label is never stretched.
        if (limit > 0 && field.value !== field.original) {
          const ruler = document.createElement('canvas').getContext('2d');
          ruler.font = getComputedStyle(text).font;
          const width = ruler.measureText(text.textContent).width;
          if (length || width > limit) {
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
        if (!field.attrs) field.attrs = (owner.parts || [owner.el]).map(el => [el, el.getAttribute(name)]);
        field.value = value;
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
        if (owner.pill) restore(owner.pill, 'visibility', value ? owner.visibility : 'hidden');
        if (key === 'sublabel' && owner.label) alignPrimary(owner, value);
        if (owner.el) {
          const outline = document.querySelector('[data-outline-node="' + CSS.escape(owner.id) + '"] ' + (key === 'label' ? 'strong' : 'small'));
          if (outline) outline.textContent = value;
          const title = owner.el.querySelector(':scope > title');
          if (!owner.description) owner.description = {
            title: title && title.textContent, aria: owner.el.getAttribute('aria-label'),
            evidence: owner.el.getAttribute('data-source-evidence-original-label')
          };
          function describe(source) {
            if (!source) return source;
            const fields = [owner.label, owner.sublabel].filter(Boolean);
            let start = 0, out = '';
            for (const item of fields) {
              const index = source.indexOf(item.original, start);
              if (index < 0) continue;
              const separator = source.slice(start, index);
              if (item.value || !/^[, ·]+$/.test(separator)) out += separator + item.value;
              start = index + item.original.length;
            }
            return out + source.slice(start);
          }
          if (title) title.textContent = describe(owner.description.title);
          restore(owner.el, 'aria-label', describe(owner.description.aria));
          restore(owner.el, 'data-source-evidence-original-label', describe(owner.description.evidence));
          Archify.finder.refreshNode(owner.el);
        }
      }
      function setHidden(edge, hidden) {
        if (!edge.styles) edge.styles = Array.from(edge.plate.querySelectorAll('rect, text'), el => [el, el.getAttribute('style')]);
        edge.hidden = hidden;
        edge.styles.forEach(([el, style]) => {
          if (hidden) el.style.setProperty('opacity', '0', 'important');
          else restore(el, 'style', style);
        });
      }
      function patch() {
        const changedNodes = Object.create(null), changedEdges = Object.create(null);
        nodes.forEach(node => {
          const entry = { dx: node.offset.dx, dy: node.offset.dy };
          for (const field of [node.label, node.sublabel]) {
            if (field && field.value !== field.original) entry[field.key] = field.value;
          }
          if (node.offset !== origin || 'label' in entry || 'sublabel' in entry) changedNodes[node.id] = entry;
        });
        edges.forEach(edge => {
          const entry = {};
          if (edge.label && edge.label.value !== edge.label.original) entry.label = edge.label.value;
          if (edge.hidden) entry.hidden = true;
          if ('label' in entry || entry.hidden) changedEdges[edge.id] = entry;
        });
        const title = svg.querySelector('#archify-diagram-title') || document.querySelector('.header h1');
        return { schemaVersion: 1, diagramTitle: title ? title.textContent : document.title, nodes: changedNodes, edges: changedEdges };
      }
      function updateBar() {
        const focused = document.activeElement;
        undoButton.disabled = !undoStack.length;
        redoButton.disabled = !redoStack.length;
        const edits = patch();
        resetButton.disabled = patchButton.disabled = !Object.keys(edits.nodes).length && !Object.keys(edits.edges).length;
        // Disabling the focused control otherwise drops keyboard navigation
        // out of the dock after the last undo, redo or reset.
        if (bar.contains(focused) && focused.disabled) {
          const next = focused === undoButton ? redoButton : focused === redoButton ? undoButton : doneButton;
          (next.disabled ? doneButton : next).focus({ preventScroll: true });
        }
      }
      function commit(write, target, before, after) {
        write(target, after);
        undoStack.push({ write, target, before, after });
        redoStack.length = 0;
        updateBar();
      }
      function step(source, destination, key) {
        if (!active() || drag || !source.length) return;
        closePopup();
        const change = source.pop();
        change.write(change.target, change[key]);
        destination.push(change);
        updateBar();
      }
      function undo() { step(undoStack, redoStack, 'before'); }
      function redo() { step(redoStack, undoStack, 'after'); }
      function reset() {
        if (!active()) return;
        finishText(false);
        closePopup();
        cancelDrag();
        nodes.forEach(node => { if (node.offset !== origin) move(node, origin); });
        labels.forEach(field => { if (field.value !== field.original) writeLabel(field, field.original); });
        edges.forEach(edge => { if (edge.hidden) setHidden(edge, false); });
        undoStack.length = redoStack.length = 0;
        updateBar();
      }

      function positionEditor() {
        const field = editing || selected;
        if (!field) return;
        const anchor = field.value ? field.text : field.owner.pill || field.owner.el || field.text;
        const rect = anchor.getBoundingClientRect();
        const control = editing ? input : popup;
        if (editing) {
          const style = getComputedStyle(field.text);
          const matrix = field.text.getScreenCTM();
          input.style.fontFamily = style.fontFamily;
          input.style.fontWeight = style.fontWeight;
          input.style.fontStyle = style.fontStyle;
          input.style.fontSize = Math.max(12, parseFloat(style.fontSize) * Math.hypot(matrix.c, matrix.d)) + 'px';
          input.style.width = Math.max(160, rect.width + 44) + 'px';
        }
        const left = rect.left + (rect.width - control.offsetWidth) / 2;
        let top = rect.top + (rect.height - control.offsetHeight) / 2;
        if (!editing) {
          top = rect.bottom + 6;
          if (top + control.offsetHeight > window.innerHeight - 8) top = rect.top - control.offsetHeight - 6;
        }
        control.style.left = Math.max(8, Math.min(left, window.innerWidth - control.offsetWidth - 8)) + 'px';
        control.style.top = Math.max(8, Math.min(top, window.innerHeight - control.offsetHeight - 8)) + 'px';
      }
      function closePopup() {
        if (popup.contains(document.activeElement)) doneButton.focus({ preventScroll: true });
        popup.hidden = true;
        selected = null;
      }
      function selectEdge(field) {
        selected = field;
        popup.hidden = false;
        visibility.textContent = viewerText(field.owner.hidden ? 'viewer.edit.show' : 'viewer.edit.hide');
        positionEditor();
        if (!popup.contains(document.activeElement)) editLabel.focus({ preventScroll: true });
      }
      function startText(field) {
        if (!field) return;
        closePopup();
        editing = field;
        input.value = field.value;
        input.hidden = false;
        positionEditor();
        input.focus({ preventScroll: true });
        input.select();
      }
      function finishText(save) {
        if (!editing) return;
        const field = editing;
        editing = null;
        input.hidden = true;
        const value = input.value.trim();
        const required = field.owner.el && field.key === 'label';
        if (save && (value || !required) && value !== field.value) commit(writeLabel, field, field.value, value);
      }
      function handleClick(event) {
        event.preventDefault();
        event.stopPropagation();
        let field = labels.get(event.target.closest('text'));
        if (event.target.matches('rect.c-mask[visibility="hidden"]')) {
          field = labels.get(event.target.parentElement.querySelector(':scope > text'));
        }
        if (!field && event.type === 'dblclick') {
          const node = nodes.get(event.target.closest('g[data-node-id]')?.dataset.nodeId);
          if (node?.sublabel?.value === '') field = node.sublabel;
        }
        if (!field) return;
        if (event.type === 'dblclick') startText(field);
        else if (field.owner.plate) selectEdge(field);
      }

      // Measure once per gesture, including any previous nudge and the
      // separate tree control. Leave room for strokes at the export boundary.
      function offsetLimiter(node) {
        const view = svg.viewBox.baseVal;
        const boxes = [node.el, node.toggle].filter(Boolean).map(Archify.view.diagramBounds);
        const { dx, dy } = node.offset;
        if (boxes.includes(null)) return () => node.offset;
        const minX = dx + view.x + 4 - Math.min(...boxes.map(box => box.left));
        const minY = dy + view.y + 4 - Math.min(...boxes.map(box => box.top));
        const maxX = dx + view.x + view.width - 4 - Math.max(...boxes.map(box => box.right));
        const maxY = dy + view.y + view.height - 4 - Math.max(...boxes.map(box => box.bottom));
        return (x, y) => {
          x = minX > maxX ? dx : round(Math.max(minX, Math.min(maxX, x)));
          y = minY > maxY ? dy : round(Math.max(minY, Math.min(maxY, y)));
          if (x === node.offset.dx && y === node.offset.dy) return node.offset;
          return x || y ? { dx: x, dy: y } : origin;
        };
      }
      function startDrag(event) {
        if (event.button !== 0 || !event.isPrimary || drag) return;
        const group = event.target.closest('g[data-node-id]');
        if (!group && !labels.has(event.target.closest('text'))) return;
        if (!fixedLayout || event.pointerType !== 'touch') event.preventDefault();
        event.stopPropagation();
        finishText(true);
        if (!group || fixedLayout) return;
        const node = nodes.get(group.dataset.nodeId);
        const inverse = svg.getScreenCTM().inverse();
        const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
        drag = { node, inverse, start, limit: offsetLimiter(node), before: node.offset, pointer: event.pointerId, target: event.target };
        // Capturing the actual text/tspan preserves native double clicks.
        event.target.setPointerCapture(event.pointerId);
      }
      function previewDrag(event) {
        if (!drag || drag.pointer !== event.pointerId) return;
        const { node, inverse, start, before } = drag;
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
        if (!drag.moved && Math.hypot(point.x - start.x, point.y - start.y) < 2) return;
        if (!drag.moved) {
          drag.moved = true;
          html.dataset.directEdit = 'dragging';
        }
        const snap = value => event.shiftKey ? Math.round(value / 8) * 8 : value;
        const dx = snap(before.dx + point.x - start.x);
        const dy = snap(before.dy + point.y - start.y);
        move(node, drag.limit(dx, dy));
      }
      function endDrag(event) {
        if (!drag || (event && drag.pointer !== event.pointerId)) return;
        const save = event && event.type === 'pointerup';
        if (save) previewDrag(event);
        const { node, before, target, pointer, moved } = drag;
        drag = null;
        html.dataset.directEdit = 'movable';
        if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
        if (!moved) return;
        if (!save) move(node, before);
        else if (before.dx !== node.offset.dx || before.dy !== node.offset.dy) commit(move, node, before, node.offset);
      }
      function cancelDrag() { endDrag(null); }

      function handleKey(event) {
        if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.altKey) return;
        const target = event.target;
        if (target === input) {
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            const focus = editing.owner.el || doneButton;
            finishText(event.key === 'Enter');
            focus.focus({ preventScroll: true });
          }
          return;
        }
        if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
        const key = event.key.toLowerCase();
        if (event.metaKey || event.ctrlKey) {
          if (key === 'z') {
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
          }
          return;
        }
        if (key === 'escape' && !Archify.preset.isOpen() && !Archify.exportMenu.isOpen()) {
          event.preventDefault();
          if (drag) cancelDrag();
          else exit();
        } else if (['r', 'm', 'l', 'f', '?', '/'].includes(key)) {
          // The reader shortcut can now use its normal selection handlers.
          exit();
        } else if (target.closest && target.closest('g[data-node-id]') && !drag) {
          const node = nodes.get(target.closest('g[data-node-id]').dataset.nodeId);
          const delta = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
          if (delta) {
            event.preventDefault();
            event.stopPropagation();
            if (fixedLayout) return;
            const amount = event.shiftKey ? 8 : 1;
            const dx = node.offset.dx + delta[0] * amount;
            const dy = node.offset.dy + delta[1] * amount;
            const next = offsetLimiter(node)(dx, dy);
            if (next !== node.offset) commit(move, node, node.offset, next);
          } else if (key === 'enter' || key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            startText(event.shiftKey && node.sublabel || node.label);
          }
        }
      }
      function enter() {
        if (active() || button.hidden || window.matchMedia('print').matches) return active();
        const close = { restoreFocus: false, preserveView: true };
        if (Archify.exportMenu.isOpen()) Archify.exportMenu.close(false);
        if (Archify.preset.isOpen()) Archify.preset.close(false);
        if (Archify.guide.isOpen()) Archify.guide.close(close);
        if (Archify.finder.isOpen()) Archify.finder.close(close);
        if (Archify.radar.isOpen()) Archify.radar.close(close);
        if (Archify.routeProbe.active()) Archify.routeProbe.clear(close);
        if (Archify.semanticLens.isOpen()) Archify.semanticLens.close(close);
        if (Archify.semanticLens.active()) Archify.semanticLens.clear(close);
        Archify.semanticLens.clearPreview();
        Archify.focus.clear({ preserveView: true, updateUrl: !!Archify.focus.active() });
        if (!nodes.size) indexDiagram();
        session = new AbortController();
        const capture = { capture: true, signal: session.signal };
        const stop = event => event.stopPropagation();
        svg.addEventListener('pointerover', stop, capture);
        svg.addEventListener('focusin', stop, capture);
        svg.addEventListener('pointerdown', startDrag, capture);
        svg.addEventListener('pointermove', previewDrag, capture);
        svg.addEventListener('pointerup', endDrag, capture);
        svg.addEventListener('pointercancel', endDrag, capture);
        svg.addEventListener('lostpointercapture', endDrag, capture);
        svg.addEventListener('click', handleClick, capture);
        svg.addEventListener('dblclick', handleClick, capture);
        document.addEventListener('keydown', handleKey, capture);
        document.addEventListener('pointerdown', event => {
          if (!popup.contains(event.target)) closePopup();
        }, capture);
        window.addEventListener('resize', positionEditor, capture);
        window.addEventListener('scroll', positionEditor, capture);
        window.addEventListener('blur', cancelDrag, { signal: session.signal });
        html.dataset.directEdit = fixedLayout ? 'labels' : 'movable';
        button.setAttribute('aria-pressed', 'true');
        bar.hidden = false;
        updateBar();
        doneButton.focus({ preventScroll: true });
        return true;
      }
      function exit() {
        if (!active()) return false;
        finishText(true);
        closePopup();
        cancelDrag();
        session.abort();
        session = null;
        delete html.dataset.directEdit;
        button.setAttribute('aria-pressed', 'false');
        bar.hidden = true;
        button.focus({ preventScroll: true });
        return false;
      }
      function toggle() { return active() ? exit() : enter(); }

      button.hidden = window.self !== window.top || html.dataset.embed === 'true' || !svg.querySelector('g[data-node-id]');
      button.addEventListener('click', toggle);
      undoButton.addEventListener('click', undo);
      redoButton.addEventListener('click', redo);
      resetButton.addEventListener('click', reset);
      doneButton.addEventListener('click', exit);
      input.addEventListener('blur', () => finishText(true));
      editLabel.addEventListener('click', () => startText(selected));
      visibility.addEventListener('click', () => {
        const edge = selected.owner;
        commit(setHidden, edge, edge.hidden, !edge.hidden);
        selectEdge(selected);
      });

      return { active, enter, exit, toggle, undo, redo, reset, patch, syncSurface };
    })();
