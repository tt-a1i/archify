// Only accept complete, simple declarations. A later ALTER, composite key,
// unknown target or unparsed column needs an evidence-backed manual answer.
function sqlColumns(body) {
  const columns = [];
  const constraints = [];
  for (const part of body.split(/,(?![^()]*\))/)) {
    const line = part.trim().replace(/^CONSTRAINT\s+\w+\s+/i, '');
    if (/^(?:PRIMARY|FOREIGN|UNIQUE)\b/i.test(line)) {
      constraints.push(line);
      continue;
    }
    const match = /^(\w+)\s+(\w+(?:\([^)]*\))?)(.*)$/is.exec(line);
    if (!match || /^(?:CHECK|INDEX|KEY|EXCLUDE)$/i.test(match[1])) return null;
    const [, name, type, rest] = match;
    const col = { name, type, pk: /primary\s+key/i.test(rest), uk: /\bunique\b/i.test(rest), nullable: !/not\s+null/i.test(rest) };
    if (/\breferences\b/i.test(rest)) {
      const ref = /\breferences\s+(\w+)\s*\(\s*(\w+)\s*\)/i.exec(rest);
      if (!ref) return null;
      col.target = ref.slice(1);
    }
    columns.push(col);
  }
  for (const line of constraints) {
    const match = /^(primary\s+key|unique|foreign\s+key)\s*\(\s*(\w+)\s*\)(?:\s+references\s+(\w+)\s*\(\s*(\w+)\s*\))?$/i.exec(line);
    if (!match) return null;
    const column = columns.find(col => col.name === match[2]);
    if (!column) return null;
    if (/^primary/i.test(line)) column.pk = true;
    else if (/^unique/i.test(line)) column.uk = true;
    else if (match[3]) column.target = match.slice(3);
    else return null;
  }
  return columns;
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

export function tables(sources, add, link) {
  const prisma = sources.some(s => s.path.endsWith('.prisma'));
  const selected = sources.filter(s => s.path.endsWith('.prisma') === prisma);
  const records = new Map();
  for (const source of selected) {
    const pattern = prisma ? /^\s*model\s+(\w+)\s*\{([^{}]*)\}/gm
      : /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)\s*\(([^;]*)\)\s*;/gi;
    if (!prisma && /\b(?:alter|drop|rename)\s+table\b|\/\*|--/i.test(source.text)) return null;
    const matches = [...source.text.matchAll(pattern)];
    if (!prisma && matches.length !== (source.text.match(/\bcreate\s+table\b/gi) || []).length) return null;
    for (const match of matches) {
      const [text, label, body] = match;
      if (records.has(label) || text.length > 6000 || records.size >= 40) return null;
      const line = source.text.slice(0, match.index).split('\n').length;
      const evidence = { path: source.path, line, end_line: line + text.split('\n').length - 1, text };
      records.set(label, { label, body, evidence, id: 'I' + (records.size + 1) });
    }
  }
  for (const row of records.values()) {
    row.columns = prisma ? prismaColumns(row.body, records) : sqlColumns(row.body);
    if (!row.columns?.length) return null;
  }
  return emitTables(records, add, link, prisma ? 'Prisma models' : 'Simple SQL CREATE TABLE statements');
}

export function emitTables(records, add, link, source) {
  const links = [];
  for (const row of records.values()) {
    row.attributes = [];
    for (const { name, type, pk, uk, target, nullable } of row.columns) {
      const attribute = { name, type };
      const keys = [pk && 'pk', uk && 'uk', target && 'fk'].filter(Boolean);
      if (keys.length) attribute.key = keys.length === 1 ? keys[0] : keys;
      if (target) {
        const other = records.get(target[0]);
        if (!other || other === row || !other.columns.some(c => c.name === target[1] && (c.pk || c.uk))) return null;
        attribute.references = other.id + '.' + target[1];
        links.push({ from: row.id, to: other.id, fromCardinality: pk || uk ? 'one' : 'many',
          toCardinality: 'one', fromOptional: true, toOptional: nullable && !pk, label: name });
      }
      row.attributes.push(attribute);
    }
  }
  for (const { label, attributes, evidence } of records.values()) add({ label, attributes }, evidence);
  for (const relation of links) link(relation);
  return { source };
}
