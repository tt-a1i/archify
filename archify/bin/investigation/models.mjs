import { analyzeFile } from '../../modules/code-analysis/extract/py/analyze.mjs';
import { emitTables } from './tables.mjs';

function pythonClasses(source) {
  const { record, tree } = analyzeFile(source.path, Buffer.from(source.text), '3.14');
  if (record.error) throw new Error('Cannot parse ' + source.path);
  const slice = node => source.text.slice(node.start, node.start + node.length);
  return tree.d.statements.filter(node => node.nodeType === 10 /* Class */).map(node => {
    const line = source.text.slice(0, node.start).split('\n').length;
    const text = slice(node);
    return { label: node.d.name.d.value, bases: node.d.arguments.map(slice),
      members: node.d.suite.d.statements.map(child => slice(child).trim()),
      evidence: { path: source.path, line, end_line: line + text.split('\n').length - 1, text } };
  });
}

export function pythonModels(sources, add, link) {
  const records = new Map();
  for (const source of sources) {
    for (const { label, bases, members, evidence } of pythonClasses(source)) {
      if (!bases.some(base => /^(?:models\.Model|Model|Base|db\.Model)$/.test(base))) continue;
      if (bases.length !== 1 || records.has(label)) return null;
      const columns = [];
      let table = label;
      for (const member of members) {
        const name = /^__tablename__\s*=\s*['"](\w+)['"]$/.exec(member);
        if (name) { table = name[1]; continue; }
        if (/^(?:async )?def |^pass$/.test(member)) continue;
        const field = /^(\w+)(?:\s*:\s*Mapped\[[^=]+\])?\s*=\s*(?:models\.|db\.)?(\w+)\((.*)\)$/s.exec(member);
        if (!field) return null;
        const [, key, kind, args] = field;
        const sql = /^(Column|mapped_column)$/.test(kind);
        if (!sql && !/^(?:\w+Field|ForeignKey)$/.test(kind)) return null;
        if (/ManyToManyField|through\s*=|db_column|to_field/.test(member)) return null;
        const ref = sql ? /ForeignKey\(\s*['"](\w+)\.(\w+)['"]/.exec(args)
          : /^(?:ForeignKey|OneToOneField)$/.test(kind) && /^\s*['"]?(\w+)['"]?\s*(?:,|$)/.exec(args);
        if (!ref && /ForeignKey|OneToOneField/.test(member)) return null;
        const type = sql ? /^\s*(?:db\.)?(\w+(?:\(\d+\))?)/.exec(args)?.[1] : kind;
        if (!type || (sql && type === 'ForeignKey')) return null;
        columns.push({ name: key, type, pk: /primary_key\s*=\s*True/.test(args),
          uk: kind === 'OneToOneField' || /unique\s*=\s*True/.test(args),
          nullable: sql ? !/nullable\s*=\s*False/.test(args) : /null\s*=\s*True/.test(args),
          ...(ref ? { target: [ref[1], ref[2]] } : {}) });
      }
      if (columns.filter(c => c.pk).length !== 1) return null;
      records.set(label, { id: 'I' + (records.size + 1), label, table, columns, evidence });
    }
  }
  for (const { columns } of records.values()) {
    for (const column of columns.filter(c => c.target)) {
      const [name, key] = column.target;
      const targets = [...records.values()].filter(row => (key ? row.table : row.label) === name);
      if (targets.length !== 1) return null;
      column.target = [targets[0].label, key ?? targets[0].columns.find(c => c.pk).name];
    }
  }
  return emitTables(records, add, link, 'Python models with explicit primary keys');
}

export function pythonTypes(sources, add, link) {
  for (const source of sources) {
    const classes = pythonClasses(source);
    const names = new Map();
    for (const { label, members, evidence } of classes) {
      if (names.has(label)) return null;
      const attributes = [], methods = [];
      for (const member of members) {
        if (/^(?:pass|\.\.\.)$|^['"]/.test(member)) continue;
        const method = /^(?:async )?def\s+(\w+)\s*\(([^()]*)\)\s*(?:->\s*([^:]+))?:/s.exec(member);
        if (method) {
          methods.push({ name: method[1], parameters: method[2].trim(), ...(method[3] ? { returns: method[3] } : {}) });
          continue;
        }
        const field = /^(\w+)\s*(?::\s*([^=]+))?(?:=.*)?$/s.exec(member);
        if (!field) return null;
        attributes.push({ name: field[1], ...(field[2] ? { type: field[2].trim() } : {}) });
      }
      names.set(label, add({ label, kind: 'class', attributes, methods }, evidence));
    }
    for (const { label, bases } of classes) {
      for (const base of bases) {
        if (base === 'object') continue;
        if (!names.has(base)) return null;
        link({ from: names.get(label), to: names.get(base), kind: 'inheritance' });
      }
    }
  }
  return { source: 'Python top-level declarations and same-file bases' };
}

// Restrict the Go grammar to simple non-embedded fields and method signatures.
export function goTypes(sources, add) {
  const types = new Map();
  for (const { path, text } of sources) {
    if (/\/\*|`|^type\s+\(/m.test(text)) return null;
    const matches = [...text.matchAll(/^type\s+(\w+)\s+(struct|interface)\s*\{([^{}]*)\}/gm)];
    if (matches.length !== (text.match(/^type\s+/gm) || []).length) return null;
    for (const match of matches) {
      const [body, label, kind, fields] = match;
      const line = text.slice(0, match.index).split('\n').length;
      const item = { label, kind: kind === 'struct' ? 'record' : 'interface', attributes: [], methods: [] };
      if (types.has(label)) return null;
      types.set(label, { item, path, line, end: line + body.split('\n').length - 1 });
      for (const field of fields.replace(/\/\/[^\n]*/g, '').split(/[;\n]/).map(s => s.trim()).filter(Boolean)) {
        const attr = /^(\w+)\s+([^,]+)$/.exec(field);
        const method = /^(\w+)\(([^()]*)\)\s*(.*)$/.exec(field);
        if (kind === 'struct' && attr) item.attributes.push({ name: attr[1], type: attr[2] });
        else if (kind === 'interface' && method) item.methods.push(signature(method));
        else return null;
      }
    }
  }
  for (const { path, text } of sources) {
    const methods = [...text.matchAll(/^func\s+\((?:\w+\s+)?\*?(\w+)\)\s+(\w+)\(([^()]*)\)\s*([^\n{]*)\{/gm)];
    if (methods.length !== (text.match(/^func\s+\(/gm) || []).length) return null;
    for (const match of methods) {
      const row = types.get(match[1]);
      // path-contract-allow: git-path -- Require the receiver and method in one Git entry.
      if (!row || row.path !== path) return null;
      row.item.methods.push(signature(match.slice(1)));
      const line = text.slice(0, match.index).split('\n').length;
      row.line = Math.min(row.line, line);
      row.end = Math.max(row.end, line + match[0].split('\n').length - 1);
    }
  }
  for (const { item, path, line, end } of types.values()) {
    // path-contract-allow: git-path -- Read the captured source by its exact Git key.
    add(item, { path, line, end_line: end, text: sources.find(s => s.path === path).text.split('\n').slice(line - 1, end).join('\n') });
  }
  return { source: 'Go structs, interfaces and same-file methods' };
}

function signature([, name, parameters, returns]) {
  return { name, parameters, ...(returns.trim() ? { returns: returns.trim() } : {}) };
}
