import { PeleError, detectType, parse, register, render } from './vendor/pele/core.js';
import pie from './vendor/pele/diagrams/pie.js';
import xychart from './vendor/pele/diagrams/xychart.js';
import quadrantChart from './vendor/pele/diagrams/quadrantChart.js';
import sankey from './vendor/pele/diagrams/sankey.js';
import radar from './vendor/pele/diagrams/radar.js';
import venn from './vendor/pele/diagrams/venn.js';

register(pie, xychart, quadrantChart, sankey, radar, venn);

const NATIVE = { flowchart: 'workflow or architecture', sequence: 'sequence', class: 'class', er: 'erd', state: 'lifecycle', timeline: 'timeline', gantt: 'timeline or waterfall', mindmap: 'tree', treeView: 'tree' };

// Retain the multiline pie tokens accepted by the original wrapper. Keep line breaks so
// a later parse error still points to the authored line; configuration prefixes need no rewrite.
function pieInput(text) {
  if (!/^\s*pie\b/u.test(text)) return text;
  return text.replace(/^(\s*pie)(\s+)showData\b/u, (_, pie, gap) => pie + ' showData' + gap.replace(/[^\r\n]/g, ''))
    .replace(/^(\s*)"((?:[^"\\]|\\.)*)"\s*:\s*(-?\d+(?:\.\d+)?)\s*$/gmu, (matched, indent, label, value) => {
      const breaks = matched.slice(indent.length + label.length + 2).replace(/[^\r\n]/g, '');
      return `${indent}"${label}" : ${value}${breaks}`;
    });
}

// Decorate parsed sections so configuration prefixes and accepted label syntax retain the
// same value/share legend. Rendering the same model also preserves its parsed configuration.
function pieLegend(model) {
  const total = [...model.sections.values()].reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return model;
  model.showData = false;
  model.sections = new Map([...model.sections].map(([label, value]) => {
    const share = Math.round(value / total * 100);
    return [`${label} · ${value}${/\p{Script=Han}/u.test(label) ? `（${share}%）` : ` (${share}%)`}`, value];
  }));
  return model;
}

// Link each plotted series and its legend entry with one stable index so the
// reader can isolate a series on hover or keyboard focus. Pele tags both with
// the same data-id; the index keeps the pair matched even if a label is
// rewritten, and legend items become focusable. Unnamed series stay untouched.
export function annotateChartSeries(svg) {
  const order = new Map();
  const index = (id) => {
    if (!order.has(id)) order.set(id, order.size);
    return order.get(id);
  };
  // Legend order defines the series index.
  for (const match of svg.matchAll(/<g[^>]*\bclass="[^"]*\bpele-legend-item\b[^"]*"[^>]*\bdata-id="([^"]*)"/g)) index(match[1]);
  return svg
    .replace(/<(g|path|polygon)([^>]*\bclass="[^"]*\bpele-(?:series|slice|curve|area)\b[^"]*"[^>]*\bdata-id="([^"]*)")/g,
      (whole, tag, attrs, id) => (whole.includes('data-chart-series') ? whole : `<${tag}${attrs} data-chart-series="${index(id)}"`))
    .replace(/<g([^>]*\bclass="[^"]*\bpele-legend-item\b[^"]*"[^>]*\bdata-id="([^"]*)")/g,
      (whole, attrs, id) => (whole.includes('data-chart-series')
        ? whole
        : `<g${attrs} data-chart-series="${index(id)}" tabindex="0"`));
}

/** Render a Mermaid chart to static SVG, or return a located diagnostic reason. */
export function compileExplainerChart(text) {
  const type = detectType(text);
  if (type && NATIVE[type]) return { error: `Mermaid ${type} is drawn with the native ${NATIVE[type]} shorthand, which Archify validates and lets readers explore.`, example: `@${NATIVE[type].split(' ')[0]} id=...` };
  try {
    const input = type === 'pie' ? pieLegend(parse(pieInput(text))) : text;
    const result = render(input, { padding: 8, fontSize: 13, links: false, images: false, config: { xyChart: { width: 480, height: 260, showDataLabel: true }, quadrantChart: { chartWidth: 400, chartHeight: 400 } } });
    // A rotated CJK axis title lies on its side; vertical writing keeps the characters upright.
    const svg = result.svg.replace(/<g transform="translate\(([\d.-]+),([\d.-]+)\) rotate\(-90\)"><text x="0" y="[\d.-]+" text-anchor="middle">([^<]*\p{Script=Han}[^<]*)<\/text><\/g>/gu, (_, x, y, label) => `<text x="${x}" y="${y}" text-anchor="middle" writing-mode="vertical-rl">${label}</text>`);
    return { svg: annotateChartSeries(svg), width: result.width, height: result.height, type: result.type };
  } catch (error) {
    if (!(error instanceof PeleError)) throw error;
    const supported = 'pie, xychart-beta (bar and line), quadrantChart, sankey-beta, radar-beta or venn-beta';
    return { error: error.code === 'unsupported-diagram' ? `A chart fence supports ${supported}.` : error.message.split('\n')[0], line: error.line, example: 'pie title Share\n  "A" : 60\n  "B" : 40' };
  }
}

// 引号内的换行属于字段，而非下一条记录；保留字段内容后再按列解释数据。
function csvRecords(text) {
  const records = [];
  let fields = [], field = '', state = 'plain', line = 1, startLine = 1, quoteLine = 1;
  let hasRecord = false;
  const error = message => ({ error: `CSV line ${line}, field ${fields.length + 1}: ${message}` });
  const endField = () => {
    fields.push(field);
    field = '';
    state = 'plain';
  };
  const endRecord = () => {
    if (hasRecord || fields.length || field.trim()) {
      endField();
      records.push({ fields, line: startLine });
    }
    fields = [];
    field = '';
    state = 'plain';
    hasRecord = false;
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (state === 'quoted') {
      if (character === '"') {
        if (text[index + 1] === '"') { field += '"'; index++; }
        else state = 'closed';
      } else if (character === '\r' || character === '\n') {
        // CSV 的 CRLF/CR 与 LF 在图内都表示一次换行，原数据字节仍由交付层冻结。
        field += '\n';
        if (character === '\r' && text[index + 1] === '\n') index++;
        line++;
      } else field += character;
      continue;
    }
    if (character === ',') { endField(); hasRecord = true; continue; }
    if (character === '\r' || character === '\n') {
      endRecord();
      if (character === '\r' && text[index + 1] === '\n') index++;
      line++;
      startLine = line;
      continue;
    }
    if (state === 'closed') {
      if (/\s/u.test(character)) continue;
      return error('Unexpected text after a closing quote. End the field with a comma or newline; double a literal quote inside the quoted field.');
    }
    if (character === '"') {
      if (field.trim()) return error('A quote must start a quoted field. Quote the whole field and write each literal quote as "".');
      field = '';
      state = 'quoted';
      quoteLine = line;
      hasRecord = true;
    } else field += character;
  }
  if (state === 'quoted') return error(`The quoted field opened on line ${quoteLine} is not closed. Add its closing quote; escape literal quotes as "".`);
  endRecord();
  return { records };
}

// Pele 的 xychart 不使用 JSON 字符串转义。命名实体既保留字符，也防止原文被
// 解释成 Mermaid 实体、注释、图标或内部标记；只在数据标签入口使用，不改 chart fence。
const DATA_LABEL_ENTITIES = {
  '&': '&amp;', '"': '&quot;', '\\': '&bsol;', '<': '&lt;', '>': '&gt;',
  '#': '&num;', '%': '&percnt;', ':': '&colon;', '¶': '&para;',
};

function dataLabel(value, subject) {
  if (value === null || value === undefined || !['string', 'number', 'boolean'].includes(typeof value)
      || (typeof value === 'number' && !Number.isFinite(value))) {
    return { error: `${subject} must be text, a finite number or a boolean. Supply an explicit category label.` };
  }
  let text = String(value).replace(/\r\n?/gu, '\n');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u.test(text)) {
    return { error: `${subject} contains a control character, Unicode line/paragraph separator or unpaired surrogate that the chart renderer cannot preserve. Use valid display text and LF line breaks.` };
  }
  // Ordinary label spacing is presentation, not a reason to reject a chart.
  // Keep line breaks and original data bytes; normalize only the display label.
  text = text.split('\n').map(line => line.replace(/[ \t]+/gu, ' ').trim()).join('\n').trim();
  if (!text) return { error: `${subject} is empty. Supply a nonblank category label.` };
  return { text: `"${text.replace(/[&"\\<>#%:¶]/gu, character => DATA_LABEL_ENTITIES[character])}"` };
}

// JSON.parse validates the input and supplies the rows. Keep just the numeric
// spellings at row depth for precision checks, since Node 18 discards them.
function jsonRowNumberTokens(text) {
  const rows = [];
  let depth = 0, numbers, key;
  const tokens = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[[\]{},:]/gu;
  for (const [token] of text.matchAll(tokens)) {
    if (depth === 2 && key !== undefined) {
      if (token === ':') continue;
      if (/^[-\d]/u.test(token)) numbers.set(key, token);
      else numbers.delete(key);
      key = undefined;
    } else if (depth === 2 && token[0] === '"') {
      key = JSON.parse(token);
    }
    if (depth === 1 && token === '{') {
      numbers = new Map();
      rows.push(numbers);
    }
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
  }
  return rows;
}

function losesPlotPrecision(rawLexeme, parsedNumber) {
  if (!Number.isFinite(parsedNumber)) return false;
  const decimal = rawLexeme.trim().replace(/,/gu, '');
  // Text cells can also use a leading or trailing decimal point.
  const parts = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u.exec(decimal);
  if (!parts) return false;
  const [, sign, intDigits, fraction = '', exponent = '0'] = parts;
  const digits = (intDigits + fraction).replace(/^0+/u, '');
  if (!digits) return false;
  if (parsedNumber === 0) return true;
  // Trailing zeros can cancel a negative exponent, including in an integer mantissa.
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const zeros = Number(exponent) - fraction.length + (digits.length - end);
  if (zeros < 0) return false;
  // A finite double cannot represent a nonzero decimal integer this large.
  if (zeros > 310) return true;
  const exact = (sign === '-' ? -1n : 1n) * BigInt(digits.slice(0, end) + '0'.repeat(zeros));
  return exact !== BigInt(parsedNumber);
}

// A data file becomes chart text: CSV with a header row, or JSON as an array of objects. Labels come
// from column x and one series from each column in y; a pie takes the first y column as its values.
export function chartFromData(bytes, filePath, { kind, x, y, unit }, { quality } = {}) {
  let rows;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/u, '');
  const isJson = /\.json$/iu.test(filePath);
  if (isJson) {
    try { rows = JSON.parse(text); } catch { return { error: 'The data file is not valid JSON.' }; }
    if (!Array.isArray(rows) || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) return { error: 'JSON chart data must be an array of objects.' };
  } else {
    const parsed = csvRecords(text);
    if (parsed.error) return parsed;
    const [heading, ...records] = parsed.records;
    if (!heading || !records.length) return { error: 'CSV chart data needs a header row and at least one data row.' };
    const header = heading.fields.map(name => name.trim());
    const duplicate = [x, ...y].find(column => header.filter(name => name === column).length > 1);
    if (duplicate !== undefined) return { error: `CSV header repeats selected column ${JSON.stringify(duplicate)}. Give the selected columns distinct names.` };
    const uneven = records.find(record => record.fields.length !== header.length);
    if (uneven) return { error: `CSV line ${uneven.line} has ${uneven.fields.length} fields; the header has ${header.length}. Supply one field per column, quoting commas and line breaks inside a field.` };
    rows = records.map(record => Object.fromEntries(record.fields.map((value, index) => [header[index], value])));
  }
  const columns = new Set(rows.flatMap(row => Object.keys(row)));
  const missing = [x, ...y].find(column => !columns.has(column));
  if (missing) return { error: `The data file has no column "${missing}". Columns: ${[...columns].join(', ')}.` };
  if (rows.length > (kind === 'pie' ? 12 : 60)) return { error: `A ${kind} chart takes at most ${kind === 'pie' ? 12 : 60} rows; this file has ${rows.length}.` };
  const numberTokens = isJson && quality === 'showcase' ? jsonRowNumberTokens(text) : null;
  // A blank cell is missing data, not zero: Number('') is 0, so blanks are rejected before conversion.
  const blank = value => value === undefined || value === null || String(value).trim() === '';
  const numbers = column => rows.map(row => blank(row[column]) ? NaN : Number(String(row[column]).replace(/,/gu, '')));
  for (const column of y) {
    const values = numbers(column);
    if (quality === 'showcase') {
      const ambiguous = rows.findIndex(row => {
        const value = row[column];
        if (blank(value) || typeof value === 'number') return false;
        return typeof value !== 'string'
          || (value.includes(',') && !/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u.test(value.trim()));
      });
      if (ambiguous >= 0) return {
        error: `Column "${column}" in data row ${ambiguous + 1} needs a single numeric value with unambiguous decimal and grouping separators.`,
        fix: 'Confirm the recorded number in the source and write it as a decimal scalar.',
      };
      const lexemes = rows.map((row, index) => typeof row[column] === 'string' ? row[column] : numberTokens?.[index].get(column));
      const imprecise = lexemes.findIndex((value, index) => value !== undefined && losesPlotPrecision(value, values[index]));
      if (imprecise >= 0) return {
        error: `Column "${column}" in data row ${imprecise + 1} loses numeric precision when converted for plotting: ${lexemes[imprecise]}.`,
        fix: 'Rescale the column into an exact unit (such as thousands, millions, or basis points) and name that unit in the chart.',
      };
    }
    const bad = values.findIndex(value => !Number.isFinite(value));
    if (bad < 0) continue;
    if (blank(rows[bad][column])) return { error: `Column "${column}" is empty in data row ${bad + 1}. A blank is missing data, not zero: fill in the value, or leave the row out and say so in the caption.` };
    return { error: `Column "${column}" has a non-numeric value in data row ${bad + 1}: ${rows[bad][column]}.` };
  }
  const labels = rows.map((row, index) => dataLabel(row[x], `Label column ${JSON.stringify(x)}, data row ${index + 1}`));
  const invalidLabel = labels.find(label => label.error);
  if (invalidLabel) return invalidLabel;
  if (kind === 'pie' && quality === 'showcase') {
    const firstRows = new Map();
    for (const [index, { text }] of labels.entries()) {
      const row = index + 1;
      const firstRow = firstRows.get(text);
      if (firstRow !== undefined) return {
        error: `Data rows ${firstRow} and ${row} have the same pie label after display normalization.`,
        fix: 'Confirm the intended categories, then distinguish their labels or supply one verified total for that category.',
      };
      firstRows.set(text, row);
    }
  }
  if (kind === 'pie') { const values = numbers(y[0]); return { text: `pie\n${labels.map((label, index) => `  ${label.text} : ${values[index]}`).join('\n')}` }; }
  const series = y.map(column => dataLabel(column, `Series column ${JSON.stringify(column)}`));
  const invalidSeries = series.find(label => label.error);
  if (invalidSeries) return invalidSeries;
  const axis = unit ? dataLabel(unit, 'Chart unit') : null;
  if (axis?.error) return axis;
  return { text: `xychart-beta\n  x-axis [${labels.map(label => label.text).join(', ')}]\n${axis ? `  y-axis ${axis.text}\n` : ''}${y.map((column, index) => `  ${kind} ${series[index].text} [${numbers(column).join(', ')}]`).join('\n')}` };
}
