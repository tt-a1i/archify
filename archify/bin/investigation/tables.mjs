// Inspect requires complete declarations. Draft reports unsupported statements separately.
const sqlKey = name => name.toLowerCase();
const columnConstraint = /(?:^|\s)(?:not\s+null|null|primary|unique|references|default|check|constraint|generated|collate|identity|auto_increment|comment|on\s+update)\b/i;

function sqlColumns(body) {
  const columns = new Map();
  const constraints = [];
  for (const part of body.split(/,(?![^()]*\))/)) {
    const line = part.trim().replace(/^CONSTRAINT\s+\w+\s+/i, '');
    if (/^(?:PRIMARY|FOREIGN|UNIQUE)\b/i.test(line)) {
      constraints.push(line);
      continue;
    }
    const match = /^(\w+)\s+(.+)$/s.exec(line);
    if (!match || /^(?:CHECK|INDEX|KEY|EXCLUDE)$/i.test(match[1])) return null;
    const [, name, declaration] = match;
    const boundary = declaration.search(columnConstraint);
    const type = (boundary < 0 ? declaration : declaration.slice(0, boundary)).trim();
    const rest = boundary < 0 ? '' : declaration.slice(boundary);
    if (!/^[a-z_]\w*(?:\s+[a-z_]\w*|\s*\(\s*\d+(?:\s*,\s*\d+)*\s*\))*(?:\s*\[\])*$/i.test(type)
        || columns.has(sqlKey(name))) return null;
    const col = { name, type, pk: /primary\s+key/i.test(rest), uk: /\bunique\b/i.test(rest), nullable: !/not\s+null/i.test(rest) };
    if (/\breferences\b/i.test(rest)) {
      const ref = /\breferences\s+(\w+)\s*\(\s*(\w+)\s*\)/i.exec(rest);
      if (!ref) return null;
      col.target = ref.slice(1);
    }
    columns.set(sqlKey(name), col);
  }
  for (const line of constraints) {
    const match = /^(primary\s+key|unique|foreign\s+key)\s*\(\s*(\w+)\s*\)(?:\s+references\s+(\w+)\s*\(\s*(\w+)\s*\))?$/i.exec(line);
    if (!match) return null;
    const column = columns.get(sqlKey(match[2]));
    if (!column) return null;
    if (/^primary/i.test(line)) column.pk = true;
    else if (/^unique/i.test(line)) column.uk = true;
    else if (match[3]) column.target = match.slice(3);
    else return null;
  }
  return [...columns.values()];
}

function prismaColumns(body, models) {
  const columns = [], references = [];
  for (const line of body.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const field = /^(\w+)\s+(\w+)(\?|\[\])?(.*)$/.exec(line);
    if (!field || /@map\b/.test(line)) return null;
    const [, name, type, suffix, rest] = field;
    if (models.has(type)) {
      if (/fields\s*:/.test(rest)) {
        const ref = /fields:\s*\[(\w+)\],\s*references:\s*\[(\w+)\]/.exec(rest);
        if (!ref) return null;
        references.push({ field: ref[1], target: [type, ref[2]] });
      }
    } else columns.push({ name, type: type + (suffix || ''), pk: /@id\b/.test(rest), uk: /@unique\b/.test(rest), nullable: suffix === '?' });
  }
  for (const ref of references) {
    const column = columns.find(c => c.name === ref.field);
    if (!column) return null;
    column.target = ref.target;
  }
  return columns;
}

const exactKey = name => name;

export function tables(lang, sources, add, link, gaps, offset) {
  const prisma = lang === 'prisma';
  const key = prisma ? exactKey : sqlKey;
  const records = new Map(), changed = new Set();
  for (const source of sources) {
    const pattern = prisma ? /^[ \t]*model\s+(\w+)\s*\{([^{}]*)\}/gm
      : /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)\s*\(([^;]*)\)\s*;/gi;
    const lineAt = i => source.text.slice(0, i).split('\n').length;
    // Mask literals as well as comments so quoted DDL never becomes evidence.
    const input = source.text.replace(prisma ? /\/\/[^\n]*/g : /'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\//g,
      part => part.replace(/[^\n]/g, ' '));
    const matches = [...input.matchAll(pattern)];
    const starts = new Set(matches.map(m => m.index));
    const statements = prisma ? /^[ \t]*model\b/gm : /\b(create|alter|drop|rename)\s+table\s+(\w+)?/gi;
    for (const m of input.matchAll(statements)) {
      if (starts.has(m.index)) continue;
      if (!gaps) return null;
      gaps.push(source.path + ':' + lineAt(m.index) + ' unsupported ' + m[0].trim());
      if (m[2]) changed.add(key(m[2]));
    }
    for (const match of matches) {
      const [, label, body] = match;
      const line = lineAt(match.index);
      const id = key(label);
      if (records.has(id) || (!gaps && (match[0].length > 6000 || offset + records.size >= 40))) {
        if (!gaps) return null;
        gaps.push(source.path + ':' + line + ' duplicate ' + label);
        changed.add(id);
        continue;
      }
      const text = source.text.slice(match.index, match.index + match[0].length);
      const evidence = { path: source.path, line, end_line: line + text.split('\n').length - 1, text };
      records.set(id, { label, body, evidence });
    }
  }
  for (const [id, row] of records) {
    row.columns = prisma ? prismaColumns(row.body, records) : sqlColumns(row.body);
    if (changed.has(id)) row.inferred = true;
    if (!row.columns?.length) {
      if (!gaps) return null;
      gaps.push(row.evidence.path + ':' + row.evidence.line + ' unsupported columns in ' + row.label);
      records.delete(id);
    }
  }
  return emitTables(records, add, link, prisma ? 'Prisma models' : 'SQL CREATE TABLE declarations', gaps, offset, key);
}

export function emitTables(records, add, link, source, gaps, offset, key = exactKey) {
  const links = [];
  let index = offset ?? 0;
  for (const row of records.values()) row.id = 'I' + (++index);
  for (const row of records.values()) {
    row.attributes = [];
    for (const { name, type, pk, uk, target, nullable, many, location } of row.columns) {
      const attribute = { name, type };
      if (target) {
        const other = records.get(key(target[0]));
        const column = !many && other?.columns.find(c => key(c.name) === key(target[1]) && (c.pk || c.uk));
        if (!other || other === row || (!many && !column)) {
          if (!gaps) return null;
          gaps.push((location ?? row.evidence.path + ':' + row.evidence.line) + ' unresolved reference ' + name);
        } else {
          if (!many) attribute.references = other.id + '.' + column.name;
          links.push({ from: row.id, to: other.id, fromCardinality: pk || uk ? 'one' : 'many',
            toCardinality: many ? 'many' : 'one', fromOptional: true, toOptional: nullable && !pk, label: name,
            ...(row.inferred || other.inferred ? { inferred: true } : {}) });
        }
      }
      if (many) continue;
      const keys = [pk && 'pk', uk && 'uk', attribute.references && 'fk'].filter(Boolean);
      if (keys.length) attribute.key = keys.length === 1 ? keys[0] : keys;
      row.attributes.push(attribute);
    }
  }
  for (const { label, attributes, evidence, inherited = [], inferred } of records.values()) {
    add({ label, attributes, ...(inferred ? { inferred } : {}) }, [evidence, ...inherited]);
  }
  for (const relation of links) link(relation);
  return { source };
}
