import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { git, fixture, run, skillRoot } from './helpers/repository-evidence-fixture.mjs';

test('browser renders local-only sources as searchable text and web sources as links', {
  skip: process.env.ARCHIFY_CHROME ? false : 'Set ARCHIFY_CHROME to run evidence browser checks.',
  timeout: 60000,
}, async () => {
  const data = fixture();
  const browser = new ChromeVisualBrowser(findChrome());
  try {
    for (const mode of ['github', 'gitee', 'gitlab', 'local-only']) {
      const local = mode === 'local-only';
      const url = local ? 'http://git.internal/Team/repo' : `https://${mode}.com/example/evidence-repo`;
      data.diagram.meta.repository = { url, revision: data.revision, ...(local ? { link_mode: mode } : {}) };
      git(data.root, 'remote', 'set-url', 'origin', url);
      fs.writeFileSync(data.input, JSON.stringify(data.diagram));
      const artifactPath = path.join(data.root, `${mode}.html`);
      const result = run(['deliver', 'architecture', data.input, artifactPath, '--repo-root', data.root, '--json']);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      for (const theme of ['light', 'dark']) {
        await browser.inspect({ artifactPath, width: 1440, height: 900, theme });
        const sessionId = await browser.sessionPromise;
        const response = await browser.cdp.send('Runtime.evaluate', {
          expression: `(() => {
            document.querySelector('[data-node-id="users"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
            const panel = document.getElementById('focus-evidence');
            const rows = [...panel.querySelectorAll('.semantic-passport-source')];
            const input = document.getElementById('node-finder-input');
            input.value = 'src/router.js';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return {
              visible: !panel.hidden,
              links: rows.filter(row => row.tagName === 'A').map(row => row.getAttribute('href')),
              paths: rows.map(row => row.querySelector('small').textContent),
              locations: rows.map(row => row.querySelector('code').textContent),
              repositoryHref: document.getElementById('focus-repository').getAttribute('href'),
              scope: panel.title,
              badges: document.querySelectorAll('[data-source-evidence-beacon]').length,
              sourceCount: document.querySelector('[data-node-id="users"]').getAttribute('data-source-evidence-count'),
              sourceAria: document.querySelector('[data-node-id="users"]').getAttribute('aria-label'),
              invalidLinks: [...panel.querySelectorAll('a[href]')].some(a => /undefined|javascript:/.test(a.getAttribute('href'))),
              search: document.getElementById('node-finder-results').textContent
            };
          })()`, returnByValue: true,
        }, sessionId);
        assert.equal(response.exceptionDetails, undefined);
        const observed = response.result.value;
        assert.equal(observed.visible, true);
        assert.equal(observed.badges, 0);
        assert.equal(observed.sourceCount, '2');
        assert.match(observed.sourceAria, /2 verified source references/);
        assert.equal(observed.invalidLinks, false);
        assert.deepEqual(observed.paths, ['src/router.js', 'src/store.js']);
        assert.match(observed.scope, /local Git/);
        assert.match(observed.search, /Users/);
        assert.equal(observed.links.length, local ? 0 : 2);
        assert.equal(observed.locations[0], local ? 'L1–3' : 'L1–3 ↗');
        assert.equal(observed.repositoryHref, local ? null : `${url}/${mode === 'gitlab' ? '-/' : ''}tree/${data.revision}`);
      }
    }
  } finally { await browser.close(); }
});

test('browser announces verified source counts without visual marks and restores canonical export labels', {
  skip: process.env.ARCHIFY_CHROME ? false : 'Set ARCHIFY_CHROME to run evidence browser checks.',
  timeout: 30000,
}, async (t) => {
  const data = fixture();
  t.after(() => fs.rmSync(data.root, { recursive: true, force: true }));
  data.diagram.meta.locale = 'zh-CN';
  fs.writeFileSync(data.input, JSON.stringify(data.diagram));
  const artifactPath = path.join(data.root, 'source-aria.html');
  const delivered = run(['deliver', 'architecture', data.input, artifactPath, '--repo-root', data.root, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const html = fs.readFileSync(artifactPath, 'utf8');
  const initialization = html.match(/Archify\.sourceEvidence\s*=\s*\(function\s*\(\)\s*\{[\s\S]*?\}\)\(\);/)?.[0];
  assert.ok(initialization);
  const browser = new ChromeVisualBrowser(findChrome());
  try {
    await browser.inspect({ artifactPath, width: 1440, height: 900, theme: 'light' });
    const sessionId = await browser.sessionPromise;
    async function accessibleNodeName() {
      const remote = await browser.cdp.send('Runtime.evaluate', {
        expression: `document.querySelector('[data-node-id="users"]')`,
      }, sessionId);
      const tree = await browser.cdp.send('Accessibility.getPartialAXTree', {
        objectId: remote.result.objectId, fetchRelatives: false,
      }, sessionId);
      const name = tree.nodes.find(node => !node.ignored)?.name?.value;
      assert.equal(typeof name, 'string', JSON.stringify(tree));
      return name;
    }
    assert.match(await accessibleNodeName(), /2 个已验证来源引用/);
    const response = await browser.cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const reinitialize = () => { ${initialization} };
        const svg = document.querySelector('.diagram-container > svg');
        const node = svg.querySelector('[data-node-id="users"]');
        const element = document.getElementById('archify-source-evidence-data');
        const payload = JSON.parse(element.textContent);
        const originalSources = payload.nodes.users.slice();
        const authoredLabel = node.getAttribute('data-source-evidence-original-label');
        const geometry = [...svg.querySelectorAll('rect,path,line,polyline,text')].map(el => el.outerHTML).join('');
        const initial = node.getAttribute('aria-label');
        reinitialize();
        const repeated = node.getAttribute('aria-label');
        const noVisualMarks = !svg.querySelector('[data-source-evidence-beacon], .source-evidence-beacon');
        const geometryPreserved = geometry === [...svg.querySelectorAll('rect,path,line,polyline,text')].map(el => el.outerHTML).join('');
        Archify.focus.set('users', { toggle: false });
        const passportLinks = document.querySelectorAll('#focus-evidence a[href]').length;
        const before = svg.outerHTML;
        const originalCreate = URL.createObjectURL;
        let exportedBlob;
        URL.createObjectURL = function(blob) {
          if (blob.type.startsWith('image/svg+xml')) exportedBlob = blob;
          return originalCreate.call(URL, blob);
        };
        let exportPreservesLive;
        try {
          const pending = Archify.exportMenu.run('svg');
          exportPreservesLive = before === svg.outerHTML;
          await pending;
        } finally { URL.createObjectURL = originalCreate; }
        const exported = new DOMParser().parseFromString(await exportedBlob.text(), 'image/svg+xml');
        const exportedLabel = exported.querySelector('[data-node-id="users"]').getAttribute('aria-label');
        const exportClean = !exported.querySelector('[data-source-evidence-count], [data-source-evidence-original-label], [data-reader-legend-corner], [data-source-evidence-beacon]');
        // The download anchor can clear Focus through its existing outside-click
        // behavior. Reopen via the public interface to verify sources survive.
        Archify.focus.set('users', { toggle: false });
        const passportLinksAfter = document.querySelectorAll('#focus-evidence a[href]').length;
        payload.nodes.users = [];
        element.textContent = JSON.stringify(payload);
        reinitialize();
        const zeroRestored = node.getAttribute('aria-label') === authoredLabel && !node.hasAttribute('data-source-evidence-count');
        const results = [];
        for (const label of [null, '', 'Authored focus label']) {
          node.removeAttribute('data-source-evidence-count');
          node.removeAttribute('data-source-evidence-original-label');
          if (label === null) node.removeAttribute('aria-label'); else node.setAttribute('aria-label', label);
          payload.nodes.users = [originalSources[0]];
          payload.verified = true;
          element.textContent = JSON.stringify(payload);
          reinitialize();
          const once = node.getAttribute('aria-label');
          reinitialize();
          const twice = node.getAttribute('aria-label');
          let labelBlob;
          URL.createObjectURL = function(blob) {
            if (blob.type.startsWith('image/svg+xml')) labelBlob = blob;
            return originalCreate.call(URL, blob);
          };
          try { await Archify.exportMenu.run('svg'); }
          finally { URL.createObjectURL = originalCreate; }
          const exportedNode = new DOMParser().parseFromString(await labelBlob.text(), 'image/svg+xml').querySelector('[data-node-id="users"]');
          payload.nodes.users = [];
          element.textContent = JSON.stringify(payload);
          reinitialize();
          const zeroRestored = node.getAttribute('aria-label');
          payload.nodes.users = [originalSources[0]];
          element.textContent = JSON.stringify(payload);
          reinitialize();
          payload.verified = false;
          element.textContent = JSON.stringify(payload);
          reinitialize();
          results.push({ once, twice, zeroRestored, exportedLabel: exportedNode.getAttribute('aria-label'), restored: node.getAttribute('aria-label'), count: node.getAttribute('data-source-evidence-count') });
        }
        return { initial, repeated, noVisualMarks, geometryPreserved, authoredLabel, exportedLabel,
          exportClean, exportPreservesLive, passportLinks, passportLinksAfter,
          zeroRestored, results };
      })()`, returnByValue: true, awaitPromise: true,
    }, sessionId);
    assert.equal(response.exceptionDetails, undefined);
    const observed = response.result.value;
    assert.match(observed.initial, /2 个已验证来源引用/);
    assert.equal(observed.repeated, observed.initial);
    for (const key of ['noVisualMarks', 'geometryPreserved', 'exportClean', 'exportPreservesLive', 'zeroRestored']) assert.equal(observed[key], true, key);
    assert.equal(observed.exportedLabel, observed.authoredLabel);
    assert.equal(observed.passportLinks, 3);
    assert.equal(observed.passportLinksAfter, 3);
    for (const [index, result] of observed.results.entries()) {
      assert.match(result.once, /1 个已验证来源引用/);
      assert.equal(result.twice, result.once);
      assert.equal(result.restored, [null, '', 'Authored focus label'][index]);
      assert.equal(result.zeroRestored, [null, '', 'Authored focus label'][index]);
      assert.equal(result.exportedLabel, [null, '', 'Authored focus label'][index]);
      assert.equal(result.count, null);
    }
    const restored = await browser.cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const element = document.getElementById('archify-source-evidence-data');
        const payload = JSON.parse(element.textContent);
        payload.verified = true;
        element.textContent = JSON.stringify(payload);
        ${initialization}
        return document.querySelector('[data-node-id="users"]').getAttribute('aria-labelledby');
      })()`, returnByValue: true,
    }, sessionId);
    assert.equal(restored.exceptionDetails, undefined);
    assert.equal(restored.result.value, null, 'node has no competing aria-labelledby');
    assert.equal(await accessibleNodeName(), 'Authored focus label, 1 个已验证来源引用');
  } finally { await browser.close(); }
});

test('reordered Workflow arrows show only their authored detail and verified citations', {
  skip: !process.env.ARCHIFY_CHROME,
  timeout: 90000,
}, async t => {
  const { root, revision, diagram } = fixture();
  const workflow = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/agent-tool-call.workflow.json'), 'utf8'));
  workflow.meta.repository = diagram.meta.repository;
  workflow.nodes[0].sources = diagram.components[0].sources;
  const request = workflow.edges[0];
  assert.equal(request.id, 'request-chat');
  request.detail = 'Route the initial chat request';
  request.citations = [{ path: 'src/router.js', line: 2 }];
  const input = path.join(root, 'claims.workflow.json');
  fs.writeFileSync(input, JSON.stringify(workflow));
  const artifactPath = path.join(root, 'workflow.html');
  const delivered = run(['deliver', 'workflow', input, artifactPath, '--repo-root', root, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const browser = new ChromeVisualBrowser(findChrome());
  t.after(() => browser.close());
  await browser.inspect({ artifactPath, width: 1440, height: 900, theme: 'light' });
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    expression: '(' + inspect.toString() + ')()', returnByValue: true,
  }, await browser.sessionPromise);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const [chat, approval] = result.value;
  assert.notEqual(chat.key, '0');
  assert.equal(approval.key, '0');
  assert.equal(chat.detail, request.detail);
  assert.deepEqual(chat.links, [`https://github.com/example/evidence-repo/blob/${revision}/src/router.js#L2`]);
  assert.equal(approval.detail, '');
  assert.deepEqual(approval.links, []);

  function inspect() {
    return ['request-chat', 'approval-check'].map(id => {
      const target = document.querySelector('[data-relationship-hit-key][data-relationship-id="' + id + '"]');
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return {
        key: target.dataset.relationshipHitKey,
        detail: document.querySelector('#focus-detail').textContent,
        links: [...document.querySelectorAll('#focus-evidence-links a[href]')].filter(a => a.getClientRects().length).map(a => a.href),
      };
    });
  }
});

test('Finder locates verified nodes and parallel arrows by file or line, even after routing reorders them', {
  skip: !process.env.ARCHIFY_CHROME,
  timeout: 30000,
}, async t => {
  const { root, diagram } = fixture();
  fs.writeFileSync(path.join(root, 'store.js'), 'export { store } from "./src/store.js";\n');
  git(root, 'add', 'store.js');
  git(root, 'commit', '-m', 'Add a second store.js at the root');
  const revision = git(root, 'rev-parse', 'HEAD');
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Parallel requests', output: 'parallel.html', repository: { ...diagram.meta.repository, revision } },
    lanes: [{ id: 'main', label: 'Requests' }],
    nodes: [
      { id: 'start', lane: 'main', col: 0, type: 'frontend', label: 'Start', sources: [diagram.components[0].sources[0]] },
      { id: 'end', lane: 'main', col: 2, type: 'backend', label: 'Finish', sources: [{ path: 'store.js', line: 1 }] },
    ],
    // The second authored arrow is drawn first. Neither has an ID.
    edges: [
      { from: 'start', to: 'end', label: 'Queued', detail: 'See also src/router.js:4' },
      { from: 'start', to: 'end', label: 'Direct', citations: [{ path: 'src/router.js', line: 2 }, { path: 'src/store.js', line: 1 }] },
    ],
  };
  const input = path.join(root, 'parallel.workflow.json');
  fs.writeFileSync(input, JSON.stringify(workflow));
  const artifactPath = path.join(root, workflow.meta.output);
  const delivered = run(['deliver', 'workflow', input, artifactPath, '--repo-root', root, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const browser = new ChromeVisualBrowser(findChrome());
  t.after(() => browser.close());
  await browser.inspect({ artifactPath, width: 1440, height: 900, theme: 'light' });
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    expression: '(' + inspect.toString() + ')()', returnByValue: true,
  }, await browser.sessionPromise);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const { middle, end, outside, reversed, file, store, names, picked, queued, links, drawn, bare, atRoot } = result.value;
  assert.equal(drawn, '0');
  assert.deepEqual(queued, ['#2']);
  assert.deepEqual(middle, ['start', '#1']);
  assert.match(names[0], /start.+src\/router\.js.+L1–3/);
  assert.match(names[1], /start → end.+#1.+src\/router\.js.+L2/);
  assert.deepEqual(picked, ['start']);
  assert.deepEqual(end, ['start']);
  assert.deepEqual(outside, []); // The detail mentions this line but no source spans it.
  assert.deepEqual(reversed, []);
  assert.deepEqual(file, ['#1']);
  assert.deepEqual(bare, ['end', '#1']);
  assert.deepEqual(atRoot, ['end']);
  assert.deepEqual(store, ['#1']);
  assert.deepEqual(links, ['src/router.js#L2', 'src/store.js#L1'].map(path => `https://github.com/example/evidence-repo/blob/${revision}/${path}`));

  function inspect() {
    const input = document.getElementById('node-finder-input');
    const rows = () => [...document.querySelectorAll('#node-finder-results button')];
    function search(query) {
      input.value = query;
      input.dispatchEvent(new Event('input'));
      return rows().map(b => b.dataset.nodeId);
    }
    Archify.finder.open({ context: { allowedIds: ['start'] } });
    const picked = search('router.js:2');
    Archify.finder.open();
    const middle = search('src/router.js:2');
    const names = rows().map(b => b.getAttribute('aria-label'));
    const queued = search('queued');
    const end = search('router.js:3-4');
    const outside = search('src/router.js:4');
    const reversed = search('router.js:3-1');
    const file = search('src/store.js');
    const bare = search('store.js:1');
    const atRoot = search('./store.js:1');
    const store = search('./src/store.js:1');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const links = [...document.querySelectorAll('#focus-evidence-links a[href]')].map(a => a.href);
    const drawn = document.querySelector('.diagram-container svg').dataset.relationshipPinActive;
    return { middle, end, outside, reversed, file, store, names, picked, queued, links, drawn, bare, atRoot };
  }
});

test('pinning an arrow shows its own claim and pinned links, then clears them on an uncited arrow', {
  skip: !process.env.ARCHIFY_CHROME,
  timeout: 90000,
}, async t => {
  const data = fixture();
  const { diagram, root, revision } = data;
  diagram.meta.repository.url = 'git@github.com:example/evidence-repo.git';
  const node = diagram.components[0];
  node.detail = '实际条件 <raw> & "quoted" $&';
  const edge = diagram.connections[0];
  const other = diagram.components.find(item => item.id === diagram.connections[1].from);
  other.sources = [{ path: 'src/store.js', line: 1 }];
  delete edge.id;
  edge.detail = 'Only if the worker is ready & x < 3';
  edge.citations = [{ path: 'src/router.js', line: 2 }];
  fs.writeFileSync(data.input, JSON.stringify(diagram));
  const artifactPath = path.join(root, 'claims.html');
  const delivered = run(['deliver', 'architecture', data.input, artifactPath, '--repo-root', root, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const browser = new ChromeVisualBrowser(findChrome());
  t.after(() => browser.close());
  await browser.inspect({ artifactPath, width: 1440, height: 900, theme: 'light' });
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    expression: '(' + inspect.toString() + ')()', returnByValue: true, awaitPromise: true,
  }, await browser.sessionPromise);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const observed = result.value;
  const href = 'https://github.com/example/evidence-repo/blob/' + revision + '/src/router.js#L2';
  assert.deepEqual(observed.pinned, { detail: edge.detail, links: [href], visible: true });
  assert.deepEqual(observed.clean, { detail: '', links: [], visible: false });
  assert.equal(observed.node.links.length, 2);
  assert.ok(observed.node.detail.endsWith(node.detail));
  assert.equal(observed.hoverBubble, false);
  assert.equal(observed.nodeMatches, 1);
  assert.equal(observed.matches, 1);
  assert.deepEqual(observed.found, observed.pinned);
  assert.equal(observed.png, true);
  for (const item of observed.exports) {
    assert.ok(item.list.includes(edge.detail) && item.list.includes(node.detail));
    assert.equal(item.list.split(edge.detail).length, 2);
    assert.ok(item.grew && !item.leaked);
  }

  async function inspect() {
    await document.fonts.ready;
    const svg = document.querySelector('.diagram-container svg');
    const panel = document.querySelector('#focus-evidence');
    function clickable(link) {
      const box = link.getBoundingClientRect();
      const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return link.contains(target) && link.target === '_blank' && link.referrerPolicy === 'no-referrer';
    }
    const passport = () => ({
      detail: document.querySelector('#focus-detail').textContent,
      links: [...panel.querySelectorAll('a.semantic-passport-source[href]')].filter(clickable).map(a => a.href),
      visible: Boolean(panel.getClientRects().length),
    });
    function clickArrow(key) {
      svg.querySelector('[data-relationship-hit-key="' + key + '"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return passport();
    }
    const pinned = clickArrow(0);
    const clean = clickArrow(1);
    const selected = svg.querySelector('[data-node-detail]');
    selected.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    const hoverBubble = Boolean(document.querySelector('.claim-preview'));
    Archify.focus.set(selected.dataset.nodeId, { toggle: false });
    const node = passport();
    Archify.finder.open();
    function search(query) {
      const input = document.querySelector('#node-finder-input');
      input.value = query;
      input.dispatchEvent(new Event('input'));
      return document.querySelectorAll('#node-finder-results button');
    }
    const nodeMatches = search('实际条件').length;
    const buttons = search('worker is ready');
    const matches = buttons.length;
    buttons[0].click();
    const found = passport();
    const create = URL.createObjectURL.bind(URL);
    let blob;
    URL.createObjectURL = value => { blob = value; return create(value); };
    HTMLAnchorElement.prototype.click = () => {};
    const exports = [];
    for (const format of ['svg-light', 'svg-dark']) {
      await Archify.exportMenu.run(format);
      const exported = await blob.text();
      const doc = new DOMParser().parseFromString(exported, 'image/svg+xml');
      const box = doc.documentElement.viewBox.baseVal;
      exports.push({ grew: box.height > svg.viewBox.baseVal.height, leaked: exported.includes('src/router.js'),
        list: Array.from(doc.querySelectorAll('text')).filter(el => +el.getAttribute('y') > svg.viewBox.baseVal.y + svg.viewBox.baseVal.height)
          .map(el => el.textContent).join('') });
    }
    await Archify.exportMenu.run('png');
    return { node, pinned, clean, found, hoverBubble, nodeMatches, matches, exports, png: blob.type === 'image/png' && blob.size > 0 };
  }
});

test('comment-only evidence remains advisory through all four finalize gates', {
  skip: !process.env.ARCHIFY_CHROME,
  timeout: 120000,
}, () => {
  const data = fixture('web-app-auto.architecture.json');
  fs.writeFileSync(path.join(data.root, 'notes.js'), '// verify against the implementation\n');
  git(data.root, 'add', 'notes.js');
  git(data.root, 'commit', '-qm', 'add notes');
  data.diagram.meta.repository.revision = git(data.root, 'rev-parse', 'HEAD');
  data.diagram.connections[0].citations = [{ path: 'notes.js', line: 1 }];
  fs.writeFileSync(data.input, JSON.stringify(data.diagram));
  const output = path.join(data.root, 'warning.html');
  const result = run(['finalize', 'architecture', data.input, output, '--repo-root', data.root, '--quality', 'showcase', '--json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.gates, { validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass' });
  assert.deepEqual(report.diagnostics.map(d => [d.code, d.severity]), [['repository-evidence/comment-only-citation', 'warning']]);
});
