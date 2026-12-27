import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchSites, linkDispatch } from '../archify/bin/investigation/dispatch.mjs';

function links(files) {
  const docs = [], sites = [], byFile = [];
  for (const [file, [path, text]] of Object.entries(files).entries()) {
    const lines = text.split('\n');
    byFile.push(lines.map((line, i) => docs.push({ file, line: i + 1, end: i + 1,
      name: /(?:func|function|def) (\w+)/.exec(line)?.[1] }) - 1));
    for (const site of dispatchSites(path, lines)) sites.push({ ...site, file });
  }
  return linkDispatch(docs, byFile, sites).map(([from, to, site]) => [from, to, site.kind]);
}

test('Go group prefixes and parameterized routes connect compatible HTTP clients and handlers', () => {
  assert.deepEqual(links({
    'routes.go': 'r.Route("/orders", func(r chi.Router) {\n r.Get("/{id}", Show)\n})\nfunc Show() {}',
    'client.ts': 'client.get("/orders/42")\nclient.post("/orders/42")',
  }), [[1, 3, 'route'], [4, 1, 'client']]);
});

test('Django URL, signal and task leads and JavaScript queue subscribers use literal bindings', () => {
  assert.deepEqual(links({
    'urls.py': 'path("pay", views.pay)\ndef pay():\n    paid.send(sender)\n@receiver(paid)\ndef notify():\n    email.delay()\n@shared_task\ndef email():',
    'jobs.ts': 'queue.add("invoice", data)\nqueue.process("invoice", save)\nfunction save() {}',
  }), [[0, 1, 'route'], [3, 4, 'subscriber'], [6, 7, 'subscriber'], [9, 10, 'subscriber'],
    [2, 3, 'publish'], [5, 6, 'publish'], [8, 9, 'publish']]);
});

test('HTTP methods filter exact paths before parameterized route fallback', () => {
  assert.deepEqual(links({
    'routes.ts': 'router.get("/orders/42", show)\nrouter.post("/orders/:id", save)\nrouter.get("/orders/:id", find)',
    'client.ts': 'client.post("/orders/42")\nclient.get("/orders/42")',
  }), [[3, 1, 'client'], [4, 0, 'client']]);
});
