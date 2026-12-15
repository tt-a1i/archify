import { analyzeFile } from '../../modules/code-analysis/extract/py/analyze.mjs';
import { emitTables } from './tables.mjs';

function pythonClasses(source, gaps) {
  const { record, tree } = analyzeFile(source.path, Buffer.from(source.text), '3.14', true);
  if (record.error) {
    gaps.push(source.path + ':' + (/line (\d+)/.exec(record.error)?.[1] ?? 1) + ' Python parse error');
    return [];
  }
  const slice = node => source.text.slice(node.start, node.start + node.length);
  const lineAt = node => source.text.slice(0, node.start).split('\n').length;
  return tree.d.statements.filter(node => node.nodeType === 10 /* Class */).map(node => {
    const line = lineAt(node);
    const text = slice(node);
    return { label: node.d.name.d.value, bases: node.d.arguments.map(slice),
      location: source.path + ':' + line,
      members: node.d.suite.d.statements.map(child => ({ text: slice(child).trim(), location: source.path + ':' + lineAt(child) })),
      evidence: { path: source.path, line, end_line: line + text.split('\n').length - 1, text } };
  });
}

function modelField(text, location) {
  const field = /^(\w+)(?:\s*:\s*Mapped\[[^=]+\])?\s*=\s*(?:models\.|db\.)?(\w+)\((.*)\)$/s.exec(text);
  if (!field || /\b(?:through|db_column|to_field)\s*=/.test(text)) return;
  const [, name, kind, args] = field;
  const sql = /^(Column|mapped_column)$/.test(kind);
  if (!sql && !/^(?:\w+Field|ForeignKey)$/.test(kind)) return;
  const many = kind === 'ManyToManyField';
  const ref = sql ? /ForeignKey\(\s*['"](\w+)\.(\w+)['"]/.exec(args)
    : /^(?:ForeignKey|OneToOneField|ManyToManyField)$/.test(kind) && /^\s*(?:to\s*=\s*)?['"]?(\w+)['"]?\s*(?:,|$)/.exec(args);
  if (!ref && /ForeignKey|OneToOneField|ManyToManyField/.test(text)) return;
  const type = sql ? /^\s*(?:db\.)?(\w+(?:\(\d+\))?)/.exec(args)?.[1] : kind;
  if (!type || (sql && type === 'ForeignKey')) return;
  return { name, type, location, many, pk: /primary_key\s*=\s*True/.test(args),
    uk: kind === 'OneToOneField' || /unique\s*=\s*True/.test(args),
    nullable: sql ? !/nullable\s*=\s*False/.test(args) : (many ? /blank\s*=\s*True/ : /null\s*=\s*True/).test(args),
    ...(ref ? { target: [ref[1], ref[2]] } : {}) };
}

export function pythonModels(sources, add, link, gaps, offset) {
  const records = new Map();
  for (const source of sources) {
    const classes = pythonClasses(source, gaps);
    const local = new Map(classes.map(c => [c.label, c]));
    for (const row of classes) {
      const lineage = new Set();
      function visit(c) {
        if (!c || lineage.has(c)) return;
        lineage.add(c);
        for (const base of c.bases) visit(local.get(base));
      }
      visit(row);
      const family = [...lineage];
      const bases = family.flatMap(c => c.bases);
      const django = bases.some(base => /^(models\.Model|Model)$/.test(base));
      const sql = !django && bases.some(base => /^(Base|db\.Model)$/.test(base) && !local.has(base));
      const direct = row.members.some(m => /^\w+\s*=\s*models\.(?:\w+Field|ForeignKey)\(/.test(m.text));
      if (!django && !sql && !direct) continue;
      const abstract = c => c.members.some(m => /^class Meta\b/.test(m.text) && /\babstract\s*=\s*True/.test(m.text));
      if (abstract(row)) continue;
      if (records.has(row.label)) {
        gaps.push(row.location + ' duplicate model ' + row.label);
        records.get(row.label).inferred = true;
        continue;
      }
      const columns = new Map(), inherited = [];
      let table = row.label, inferred = !django && !sql;
      for (const c of family) {
        if (c !== row) {
          if (!abstract(c) || inherited.length >= 2) {
            gaps.push(row.location + ' unresolved inheritance from ' + c.label);
            inferred = true;
            continue;
          }
          inherited.push(c.evidence);
        }
        for (const { text, location } of c.members) {
          const name = /^__tablename__\s*=\s*['"](\w+)['"]$/.exec(text);
          if (name) { table = name[1]; continue; }
          if (/^class Meta\b/.test(text)) {
            if (/constraints|unique_together|db_table/.test(text)) gaps.push(location + ' model metadata requires review');
            continue;
          }
          if (!/^[\w]+(?:\s*:[^=]+)?\s*=/.test(text)) continue;
          const column = modelField(text, location);
          if (column && !columns.has(column.name)) columns.set(column.name, column);
          if (!column && /Field|ForeignKey|Column|mapped_column/.test(text)) gaps.push(location + ' unsupported model field');
        }
      }
      const fields = [...columns.values()];
      if (!fields.some(c => c.pk) && !sql && !columns.has('id')) {
        fields.unshift({ name: 'id', type: 'implicit', pk: true });
        inferred = true;
        gaps.push(row.location + ' confirm implicit Django id for ' + row.label);
      }
      if (fields.filter(c => c.pk).length !== 1) {
        gaps.push(row.location + ' missing or composite primary key');
        inferred = true;
      }
      if (fields.length) records.set(row.label, { ...row, table, columns: fields, inherited, inferred });
    }
  }
  for (const row of records.values()) {
    for (const column of row.columns.filter(c => c.target)) {
      const [name, key] = column.target;
      const targets = [...records.values()].filter(other => (key ? other.table : other.label) === name);
      if (targets.length === 1) column.target = [targets[0].label, key ?? targets[0].columns.find(c => c.pk)?.name];
    }
  }
  return emitTables(records, add, link, 'Python model declarations', gaps, offset);
}

export function pythonTypes(sources, add, link, gaps) {
  for (const source of sources) {
    const classes = pythonClasses(source, gaps);
    const names = new Map();
    for (const { label, members, evidence, location } of classes) {
      if (names.has(label)) { gaps.push(location + ' duplicate class ' + label); continue; }
      const attributes = [], methods = [];
      for (const { text, location } of members) {
        if (/^(?:pass|\.\.\.)$|^['"]/.test(text)) continue;
        const method = /^(?:@[^\n]+\n\s*)*(?:async )?def\s+(\w+)\s*\(([^()]*)\)\s*(?:->\s*([^:]+))?:/s.exec(text);
        if (method) {
          methods.push({ name: method[1], parameters: method[2].trim(), ...(method[3] ? { returns: method[3] } : {}) });
          continue;
        }
        const field = /^(\w+)\s*(?::\s*([^=]+))?(?:=.*)?$/s.exec(text);
        if (!field) { gaps.push(location + ' unsupported class member'); continue; }
        attributes.push({ name: field[1], ...(field[2] ? { type: field[2].trim() } : {}) });
      }
      names.set(label, add({ label, kind: 'class', attributes, methods }, evidence));
    }
    for (const { label, bases, location } of classes) {
      for (const base of bases) {
        if (base === 'object') continue;
        if (!names.has(base)) { gaps.push(location + ' unresolved base ' + base); continue; }
        link({ from: names.get(label), to: names.get(base), kind: 'inheritance' });
      }
    }
  }
  return { source: 'Python top-level declarations and same-file bases' };
}

// The Go binding adapter exposes calls and functions but no struct fields.
// Mask comments, literals and tags without changing source offsets.
export function goTypes(sources, add, link, gaps) {
  for (const { path, text } of sources) {
    const types = new Map();
    const lines = text.split('\n');
    const lineAt = i => text.slice(0, i).split('\n').length;
    const masked = text.replace(/\x60[^\x60]*\x60|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      token => token.replace(/[^\n]/g, ' '));
    const blocks = /^\s*type\s+(?:\(([\s\S]*?)^\s*\)|([^\n]+))/gm;
    for (const block of masked.matchAll(blocks)) {
      const start = block.index + block[0].indexOf(block[1] ?? block[2]);
      const body = block[1] ?? masked.slice(start);
      const pattern = /^[ \t]*(\w+)\s+(struct|interface)\s*\{([^{}]*)\}|^[ \t]*(\w+)[^\n]*/gm;
      for (const match of body.matchAll(pattern)) {
        const [declaration, label, kind, fields] = match;
        const line = lineAt(start + match.index);
        if (!label || types.has(label)) {
          gaps.push(path + ':' + line + ' unsupported or duplicate type ' + (label || match[4]));
        } else {
          const item = { label, kind: kind === 'struct' ? 'record' : 'interface', attributes: [], methods: [] };
          types.set(label, { item, line, end: line + declaration.split('\n').length - 1 });
          const fieldLine = line + declaration.slice(0, declaration.indexOf('{')).split('\n').length - 1;
          for (const [i, row] of fields.split('\n').entries()) {
            for (const field of row.split(';').map(s => s.trim()).filter(Boolean)) {
              const attr = /^(\w+(?:\s*,\s*\w+)*)\s+(.+)$/.exec(field);
              const method = /^(\w+)\(([^()]*)\)\s*(.*)$/.exec(field);
              if (kind === 'struct' && attr) {
                for (const name of attr[1].split(/\s*,\s*/)) item.attributes.push({ name, type: attr[2] });
              } else if (kind === 'interface' && method) item.methods.push(signature(method));
              else gaps.push(path + ':' + (fieldLine + i) + ' unsupported member ' + field);
            }
          }
        }
        if (!block[1]) break;
      }
    }
    for (const match of masked.matchAll(/^func\s+\((?:\w+\s+)?\*?(\w+)\)\s+(\w+)\(([^()]*)\)\s*([^\n{]*)\{/gm)) {
      const row = types.get(match[1]);
      const line = lineAt(match.index);
      if (!row) { gaps.push(path + ':' + line + ' unresolved receiver ' + match[1]); continue; }
      row.item.methods.push(signature(match.slice(1)));
      row.line = Math.min(row.line, line);
      row.end = Math.max(row.end, line + match[0].split('\n').length - 1);
    }
    for (const { item, line, end } of types.values()) {
      add(item, { path, line, end_line: end, text: lines.slice(line - 1, end).join('\n') });
    }
  }
  return { source: 'Go structs, interfaces and same-file methods' };
}

function signature([, name, parameters, returns]) {
  return { name, parameters, ...(returns.trim() ? { returns: returns.trim() } : {}) };
}
