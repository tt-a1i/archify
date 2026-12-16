// Cross-runtime links are lexical leads. They never enter the type-resolved
// calls table, even when a route or event key has only one matching handler.
const route = /\b([\w.]+)\.(get|post|put|patch|delete|options|any|handlefunc|handle|group|route)\s*\(\s*["'`]([^"'`\n]*)["'`]/i;
const client = /\b(?:fetch|request|(?:axios|http|client|api|requests)\.(get|post|put|patch|delete))\s*\(\s*["'`]([^"'`\n]+)["'`]/i;
const django = /\b(?:rest_path|re_path|url|path)\(\s*r?["']([^"']+)["']/;
const topic = /\b(subscribe|on|once|process|worker|consume|assign_queue|publish|dispatch|enqueue|emit|queue_json_publish|send_task|add_task|add|push)\s*\(\s*["'`]([\w.:/-]+)["'`]/i;
const consumer = /^(?:subscribe|on|once|process|worker|consume|assign_queue)$/i;
const verb = /^(get|post|put|patch|delete|options)$/i;
const normalized = s => s.replace(/^https?:\/\/[^/]+/, '').split('?')[0].replace(/^\/+|\/+$/g, '')
  .replace(/\$?\{[^}]+\}|<[^>]+>|:[\w]+/g, '*');

export function dispatchSites(path, lines) {
  if (!/\.(?:go|py|[cm]?[jt]sx?)$/.test(path)) return [];
  const sites = [], groups = [];
  const go = path.endsWith('.go'), python = path.endsWith('.py');
  for (const [i, line] of lines.entries()) {
    if (line.length > 1500 || /^\s*(?:#|\/\/)/.test(line)) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (go && /^\s*}/.test(line)) while (groups.length && groups.at(-1).indent >= indent) groups.pop();
    if (!/\(|\bcase\s+["']|@\w+task\b|\bname\s*:\s*["']/.test(line)) continue;
    const head = /\(\s*$/.test(line) ? lines.slice(i, i + 7).join(' ').slice(0, 650) : line;
    const add = (kind, key, handler, method) => {
      if (key && key.length <= 160) sites.push({ kind, key, line: i + 1, handler, method });
    };
    const next = () => /^\s*(?:async\s+)?(?:def|class)\s+(\w+)/.exec(lines[i + 1] ?? '')?.[1];
    const receiver = /@receiver\(\s*([\w.]+)/.exec(head);
    const delay = /\b(\w+)\.(?:delay|apply_async)\(/.exec(head);
    const signal = /\b(\w+)\.send(?:_robust)?\(/.exec(head);
    const connect = /\b(\w+)\.connect\(\s*([\w.]+)/.exec(head);
    if (python && connect) add('subscriber', connect[1], connect[2].split('.').at(-1));
    if (python && receiver) add('subscriber', receiver[1].split('.').at(-1), next());
    if (python && delay) add('publish', delay[1]);
    if (python && signal) add('publish', signal[1]);
    if (python && /@(?:[\w.]+\.)?(?:shared_)?task\b/.test(head)) add('subscriber', /name\s*=\s*["']([^"']+)/.exec(head)?.[1] ?? next(), next());
    const event = /\b(case\s+|name\s*:\s*)["']([\w-]+\.[\w.-]+)["']/.exec(line);
    if (event) add(event[1].startsWith('case') ? 'subscriber' : 'publish', event[2]);
    const channel = topic.exec(head);
    if (channel) {
      const handler = /^\s*,\s*(?:[\w.]+\.)?(\w+)/.exec(head.slice(channel.index + channel[0].length))?.[1];
      add(consumer.test(channel[1]) ? 'subscriber' : 'publish', channel[2], handler ?? next());
    }
    const view = python && django.exec(head);
    if (view) {
      const tail = head.slice(view.index + view[0].length).split(')')[0];
      const handlers = [...tail.matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\s*=\s*([\w.]+)/g)];
      for (const [, method, handler] of handlers) add('route', normalized(view[1]), handler.split('.').at(-1), method);
      if (!handlers.length) add('route', normalized(view[1]), /,\s*([\w.]+)/.exec(tail)?.[1]?.split('.').at(-1));
    }
    const registration = route.exec(head);
    if (registration && (go ? /^(?:http|m|r|e|g|s|mux|router|app|group|routes)$/i.test(registration[1]) || /handle/i.test(registration[2]) : /router|app|server|routes/i.test(registration[1]))) {
      const [, , action, part] = registration;
      const key = normalized([groups.at(-1)?.key, normalized(part)].filter(Boolean).join('/'));
      const tail = head.slice(registration.index + registration[0].length);
      if (go && /^(group|route)$/i.test(action) && /func\s*\(/.test(tail)) groups.push({ key, indent });
      else {
        const handler = [...tail.split(')')[0].matchAll(/,\s*(?:[\w.]+\.)?(\w+)/g)].at(-1)?.[1];
        add('route', key, handler, verb.test(action) ? action.toUpperCase() : undefined);
      }
    } else {
      const call = client.exec(head);
      if (call) add('client', normalized(call[2]), undefined, call[1]?.toUpperCase());
    }
  }
  return sites;
}

export function linkDispatch(docs, byFile, sites) {
  const names = new Map(), receivers = new Map(), routes = new Map(), links = [];
  const insert = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const [id, d] of docs.entries()) if (d.name) insert(names, d.name, id);
  const owner = site => byFile[site.file].findLast(id => docs[id].line <= site.line && docs[id].end >= site.line);
  for (const site of sites) {
    if (!['route', 'subscriber'].includes(site.kind)) continue;
    if (site.kind === 'route') insert(routes, site.key.split('/').length, site);
    insert(receivers, site.kind + ':' + site.key, site);
    const from = owner(site);
    if (from === undefined) continue;
    const handlers = names.get(site.handler) ?? [];
    const inline = byFile[site.file].find(id => docs[id].line >= site.line && docs[id].line <= site.line + 10 && docs[id].name?.startsWith('<callback'));
    if (!handlers.length && inline !== undefined && inline !== from) links.push([from, inline, site]);
    if (handlers.length <= 4) for (const to of handlers) if (to !== from) links.push([from, to, site]);
  }
  for (const site of sites) {
    if (!['publish', 'client'].includes(site.kind)) continue;
    const dest = site.kind === 'client' ? 'route' : 'subscriber';
    const compatible = match => !site.method || !match.method || site.method === match.method;
    let matches = (receivers.get(dest + ':' + site.key) ?? []).filter(compatible);
    if (!matches.length && dest === 'route') {
      const parts = site.key.split('/');
      matches = (routes.get(parts.length) ?? []).filter(route => compatible(route) &&
        route.key.split('/').every((part, i) => part === '*' || parts[i] === '*' || parts[i] === part));
    }
    if (matches.length > 12) continue;
    const from = owner(site);
    for (const match of matches) {
      const to = owner(match);
      if (from !== undefined && to !== undefined && from !== to) links.push([from, to, site, match.line]);
    }
  }
  return links;
}

// Keep a matched request and its specific registration together, even in
// files with dozens of other routes. The handler body supplies the return
// path. Only ordinary bindings can supply a resolved downstream call.
export function traceRequests(index, { allowed, ranked }) {
  const links = index.dispatch.filter(([a, b]) => allowed[index.docs[a].file] && allowed[index.docs[b].file]);
  const registrations = new Map();
  for (const [from, to, site] of links) {
    if (site.kind !== 'route') continue;
    const key = from + ':' + site.line;
    if (!registrations.has(key)) registrations.set(key, []);
    registrations.get(key).push(to);
  }
  const anchors = new Set(ranked.slice(0, 10));
  const trail = new Set();
  for (const [client, registration, site, line] of links) {
    if (site.kind !== 'client') continue;
    const handlers = registrations.get(registration + ':' + line) ?? [];
    if (!anchors.has(client) && !anchors.has(registration) && !handlers.some(id => anchors.has(id))) continue;
    trail.add(client).add(registration);
    for (const handler of handlers.length ? handlers : [registration]) {
      trail.add(handler);
      for (const [callee] of index.docs[handler].calls ?? []) {
        if (allowed[index.docs[callee].file]) trail.add(callee);
        if (trail.size >= 8) break;
      }
    }
    if (trail.size >= 8) break;
  }
  return [...new Set([...ranked.slice(0, 3), ...trail, ...ranked])];
}
