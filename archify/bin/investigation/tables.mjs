// Inspect requires complete declarations. Draft reports unsupported statements separately.
const unquote = name => name.startsWith('"') ? name.slice(1, -1) : name;
const sqlKey = name => name.startsWith('"') ? unquote(name) : name.toLowerCase();

// Only unquoted SQL references fold case. SQL declarations are indexed by
// their canonical PostgreSQL identifiers (folded when unquoted, preserved when
// quoted), while non-SQL models (Prisma/Python) always preserve exact case.
function identifiers(rows, field, preserveCase = false) {
  const exact = new Map(), folded = new Map();
  for (const row of rows) {
    const name = row[field];
    const identifier = preserveCase || row.sql === false || row.quoted ? name : name.toLowerCase();
    const key = identifier.toLowerCase();
    exact.set(identifier, exact.has(identifier) ? null : row);
    folded.set(key, folded.has(key) ? null : row);
  }
  return (name, sql) => {
    if (!sql) return exact.get(name);
    return name.startsWith('"') ? exact.get(unquote(name)) : folded.get(name.toLowerCase());
  };
}

function migrationTargets(kind, body) {
  const clean = body.replace(/^(?:\s+(?:if\s+exists|only)\b)+/i, '').trim();
  if (!clean) return { targets: [], unknown: true };
  if (kind === 'drop') {
    const list = clean.replace(/\s+(?:cascade|restrict)\b[\s\S]*$/i, '').trim();
    if (!list) return { targets: [], unknown: true };
    const targets = [];
    let unknown = false;
    for (const part of list.split(',')) {
      const m = /^(?:(?:"\w+"|\w+)\s*\.)?("\w+"|\w+)$/.exec(part.trim());
      if (m) targets.push(m[1]);
      else unknown = true;
    }
    return { targets, unknown };
  }
  if (kind === 'rename') {
    const targets = [];
    let unknown = false;
    for (const part of clean.split(',')) {
      const m = /^(?:(?:"\w+"|\w+)\s*\.)?("\w+"|\w+)\s+to\s+(?:(?:"\w+"|\w+)\s*\.)?("\w+"|\w+)$/i.exec(part.trim());
      if (m) targets.push(m[1], m[2]);
      else unknown = true;
    }
    return { targets, unknown };
  }
  const m = /^(?:(?:"\w+"|\w+)\s*\.)?("\w+"|\w+)(?=\s|$)/.exec(clean);
  if (!m) return { targets: [], unknown: true };
  const targets = [m[1]];
  const renamed = /\brename\s+to\s+(?:(?:"\w+"|\w+)\s*\.)?("\w+"|\w+)(?=\s|$)/i.exec(clean);
  if (renamed) targets.push(renamed[1]);
  return { targets, unknown: false };
}

function sqlParts(body) {
  const parts = [];
  let start = 0, depth = 0, quote;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === quote && body[i + 1] === quote) i++;
      else if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      if (--depth < 0) return null;
    } else if (c === ',' && !depth) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (depth || quote) return null;
  parts.push(body.slice(start));
  return parts;
}

const columnConstraint = /(?:^|\s)(?:not\s+null|null|primary|unique|references|default|check|constraint|generated|collate|identity|auto_increment|comment|on\s+update)\b/i;

function sqlColumns(body) {
  const columns = new Map();
  const constraints = [];
  const parts = sqlParts(body);
  if (!parts) return null;
  for (const part of parts) {
    const line = part.trim().replace(/^CONSTRAINT\s+\w+\s+/i, '');
    if (/^(?:PRIMARY|FOREIGN|UNIQUE)\b/i.test(line)) {
      constraints.push(line);
      continue;
    }
    const match = /^("\w+"|\w+)\s+(.+)$/s.exec(line);
    if (!match || /^(?:CHECK|INDEX|KEY|EXCLUDE)$/i.test(match[1])) return null;
    const [, name, declaration] = match;
    const boundary = declaration.search(columnConstraint);
    const type = (boundary < 0 ? declaration : declaration.slice(0, boundary)).trim();
    const rest = boundary < 0 ? '' : declaration.slice(boundary);
    if (!/^[a-z_]\w*(?:\s+[a-z_]\w*|\s*\(\s*(?:\d+(?:\s+[a-z_]\w*)?|[a-z_]\w*)(?:\s*,\s*(?:\d+(?:\s+[a-z_]\w*)?|[a-z_]\w*))*\s*\))*(?:\s*\[\])*$/i.test(type)
        || columns.has(sqlKey(name))) return null;
    const col = { name: unquote(name), quoted: name.startsWith('"'), type,
      pk: /primary\s+key/i.test(rest), uk: /\bunique\b/i.test(rest), nullable: !/not\s+null/i.test(rest) };
    if (/\breferences\b/i.test(rest)) {
      const ref = /\breferences\s+("\w+"|\w+)\s*\(\s*("\w+"|\w+)\s*\)/i.exec(rest);
      if (!ref) return null;
      col.target = ref.slice(1);
    }
    columns.set(sqlKey(name), col);
  }
  if (!constraints.length) return [...columns.values()];
  const field = identifiers(columns.values(), 'name');
  for (const line of constraints) {
    const match = /^(primary\s+key|unique|foreign\s+key)\s*\(\s*("\w+"|\w+)\s*\)(?:\s+references\s+("\w+"|\w+)\s*\(\s*("\w+"|\w+)\s*\))?$/i.exec(line);
    if (!match) return null;
    const column = field(match[2], true);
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
    if (models.has(type) || /@relation\b/.test(rest)) {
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

export function tables(sources, add, link, gaps, offset, migrations = []) {
  const records = new Map(), changed = new Set(), models = new Set();
  for (const source of sources) {
    const prisma = /\.prisma$/i.test(source.path);
    const pattern = prisma ? /^[ \t]*model\s+(\w+)\s*\{([^{}]*)\}/gm
      : /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?("\w+"|\w+)\s*\(([^;]*)\)\s*;/gi;
    const lineAt = i => source.text.slice(0, i).split('\n').length;
    // Mask literals as well as comments so quoted DDL never becomes evidence.
    const input = source.text.replace(prisma ? /\/\/[^\n]*/g : /'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\//g,
      part => part.replace(/[^\n]/g, ' '));
    const matches = [...input.matchAll(pattern)];
    const starts = new Set(matches.map(m => m.index));
    const statements = prisma ? /^[ \t]*model\b/gm : /\b(create|alter|drop|rename)\s+table\s+("\w+"|\w+)?/gi;
    for (const m of input.matchAll(statements)) {
      if (starts.has(m.index)) continue;
      if (!gaps) return null;
      gaps.push(source.path + ':' + lineAt(m.index) + ' unsupported ' + m[0].trim());
      if (m[2]) changed.add(sqlKey(m[2]));
    }
    for (const match of matches) {
      const [, name, body] = match;
      const label = unquote(name);
      const line = lineAt(match.index);
      const id = prisma ? 'model:' + label : sqlKey(name);
      if (records.has(id) || (!gaps && (match[0].length > 6000 || offset + records.size >= 40))) {
        if (!gaps) return null;
        gaps.push(source.path + ':' + line + ' duplicate ' + label);
        changed.add(id);
        continue;
      }
      const text = source.text.slice(match.index, match.index + match[0].length);
      const evidence = { path: source.path, line, end_line: line + text.split('\n').length - 1, text };
      if (prisma) models.add(label);
      records.set(id, { label, body, evidence, sql: !prisma, quoted: name.startsWith('"') });
    }
  }
  if (migrations.length && records.size) {
    const sqlIds = new Set([...records].filter(([, row]) => row.sql).map(([id]) => id));
    if (sqlIds.size) {
      const migrationRe = /\b(alter|drop|rename)\s+table\b([^;]*)/gi;
      for (const source of migrations) {
        const lineAt = i => source.text.slice(0, i).split('\n').length;
        const input = source.text.replace(/'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\//g,
          part => part.replace(/[^\n]/g, ' '));
        for (const m of input.matchAll(migrationRe)) {
          const { targets, unknown } = migrationTargets(m[1].toLowerCase(), m[2]);
          const affected = [...new Set(targets.map(sqlKey).filter(id => sqlIds.has(id)))];
          if (!unknown && !affected.length) continue;
          if (!gaps) return null;
          gaps.push(source.path + ':' + lineAt(m.index) + ' unsupported ' + m[1].toUpperCase() + ' TABLE'
            + (affected.length ? ' ' + affected.join(', ') : ''));
          for (const id of affected) changed.add(id);
        }
      }
    }
  }
  const formats = new Set();
  for (const [id, row] of records) {
    row.columns = row.sql ? sqlColumns(row.body) : prismaColumns(row.body, models);
    if (changed.has(id)) row.inferred = true;
    if (!row.columns?.length) {
      if (!gaps) return null;
      gaps.push(row.evidence.path + ':' + row.evidence.line + ' unsupported columns in ' + row.label);
      records.delete(id);
    } else formats.add(row.sql ? 'SQL CREATE TABLE declarations' : 'Prisma models');
  }
  return emitTables(records, add, link, [...formats].join(' + '), gaps, offset);
}

export function emitTables(records, add, link, source, gaps, offset) {
  const allTables = identifiers(records.values(), 'label');
  const modelTables = identifiers([...records.values()].filter(row => !row.sql), 'label', true);
  const links = [];
  let index = offset ?? 0;
  for (const row of records.values()) row.id = 'I' + (++index);
  for (const row of records.values()) {
    row.attributes = [];
    for (const { name, type, pk, uk, target, nullable, many, location } of row.columns) {
      const attribute = { name, type };
      if (target) {
        const other = row.sql ? allTables(target[0], true) : modelTables(target[0], false);
        if (other && !many) other.field ??= identifiers(other.columns, 'name', !other.sql);
        const column = !many && other?.field(target[1], row.sql);
        if (!other || other === row || (!many && !column?.pk && !column?.uk)) {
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
