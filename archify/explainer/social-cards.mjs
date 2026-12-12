import fs from 'node:fs';
import { BAKE_PRESETS, BAKE_THEMES, assertCamoSafeSvg, bakeSvg, loadViewerStyles, resolveThemeVariables } from '../renderers/shared/svg-bake.mjs';
import { softwareNoticesHtml } from '../renderers/shared/software-notices.mjs';
import { fitPortraitText, portraitLines } from '../story/portrait-text.mjs';
import { changePreviewCss, changeTargetName } from './diagram-changes.mjs';
import { compileExplainerChart } from './charts.mjs';
import { escapeHtml, parseInline } from './inline.mjs';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1440;
const LEFT = 68;
const WIDTH = CARD_WIDTH - 2 * LEFT;
const BOTTOM = 1296;
const pad = n => String(n).padStart(2, '0');
const escape = value => escapeHtml(value).replaceAll('://', '&#58;//');
const json = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).replaceAll('://', ':\\u002f\\u002f');
const asset = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const runtime = asset('social-cards-runtime.js');
const css = asset('social-cards.css');
const mark = asset('../story/brand.svg').match(/<path[\s\S]*?(?=<\/svg>)/)[0];

const words = {
  en: {
    deck: 'Knowledge cards', cover: 'EXPLAINER', summary: 'Takeaways', sources: 'Sources', scope: 'Scope',
    panels: 'Sections', steps: 'Steps', limit: 'Limit', typical: 'Typical value',
    good: 'Favorable', caution: 'Tradeoff', bad: 'Unfavorable', added: 'Added', removed: 'Removed', modified: 'Modified',
    prev: 'Previous', next: 'Next', theme: 'Theme', light: 'Light', dark: 'Dark', preset: 'Preset',
    png: 'Download PNG', all: 'All PNGs (.zip)', saving: 'Exporting',
  },
  zh: {
    deck: '知识卡片', cover: '图解', summary: '要点回顾', sources: '来源', scope: '适用范围',
    panels: '个主题', steps: '个步骤', limit: '上限', typical: '典型值',
    good: '有利', caution: '有代价', bad: '不利', added: '新增', removed: '删除', modified: '修改',
    prev: '上一张', next: '下一张', theme: '主题', light: '浅色', dark: '深色', preset: '预设',
    png: '下载 PNG', all: '全部下载 (.zip)', saving: '正在导出',
  },
};

// Social images retain the visible labels and numbered citations. Link targets,
// raw source files and the interactive child Viewer never travel with the deck.
function plainReader(document) {
  const sources = new Map(document.sources.map(({ id }, i) => [id, i + 1]));
  const plain = tokens => tokens.map(token => {
    if (token.children) return plain(token.children);
    if (token.type !== 'link') return token.value;
    const ref = token.reference;
    if (ref.kind === 'source') return token.label + '[' + sources.get(ref.id) + ']';
    if (ref.kind === 'typical') return token.label + ' (' + ref.text + ')';
    return token.label;
  }).join('');
  return text => plain(parseInline(text).tokens);
}

function figure(block, bundle, read, media) {
  const { preparedDiagrams, preparedSources } = bundle;
  let title, svg, dataUrl;
  if (block.type === 'diagram') {
    const diagram = preparedDiagrams.diagrams[block.id];
    title = diagram.spec?.meta?.title || block.id;
    svg = bakeSvg(diagram.svg, { theme: 'light', preset: 'classic', switchable: true });
    if (block.changes?.length) {
      const styles = `svg{--good:#13834b;--caution:#b26a00;--bad:#c4321f}
svg[data-theme="dark"]{--good:#5cc98d;--caution:#e9b04f;--bad:#f2806f}
${changePreviewCss('svg')}`;
      svg = svg.replace(/<\/svg>\s*$/, `<style>${styles}</style></svg>`);
    }
  } else if (block.type === 'chart') {
    const chart = compileExplainerChart(block.text ?? preparedSources.charts?.[block.id]);
    if (chart.error) throw new Error(chart.error);
    title = read(block.title);
    svg = chart.svg;
  } else {
    title = read(block.caption) || block.alt;
    dataUrl = preparedSources.assets[block.id]?.dataUrl;
    if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)) throw new Error(`Invalid image: ${block.id}`);
  }
  let ratio = 1.4;
  if (svg) {
    assertCamoSafeSvg(svg, { maxBytes: Infinity });
    const [, w, h] = svg.match(/viewBox="[-.\d]+[ ,]+[-.\d]+[ ,]+([.\d]+)[ ,]+([.\d]+)"/) || [];
    if (w > 0 && h > 0) ratio = w / h;
    // Even a frozen SVG from an imported page stays in an image context.
    dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  }
  return { kind: block.type, title, ratio, media: media.push(dataUrl) - 1 };
}

function blockRows(block, bundle, read, media, labels) {
  const row = (body, label, marker) => ({ body: read(body), label: read(label), marker });
  switch (block.type) {
    case 'prose': return block.text.split(/\n\s*\n/).map(text => row(text));
    case 'callout': return [row(block.text, block.title, '!')];
    case 'list': return block.items.map((text, i) => row(text, '', block.ordered ? pad(i + 1) : block.checklist ? '□' : '•'));
    case 'steps': return block.items.map((item, i) => ({ ...row(item.detail, item.text, pad(i + 1)), step: true }));
    case 'facts': return block.entries.map(entry => row(entry.value, entry.key));
    case 'comparison': return block.rows.map(item => ({
      label: [read(block.labelColumn), read(item.label)].filter(Boolean).join(' · '),
      body: item.cells.map((cell, i) => {
        const details = new Set([labels[cell.assessment], read(cell.verdict), read(cell.text)].filter(Boolean));
        return [read(block.columns[i]), ...details].join('  ·  ');
      }).join('\n'),
    }));
    case 'metric': {
      const unit = block.unit || '';
      const value = block.value === undefined ? labels.limit + ' ' + block.limit + unit
        : block.value + unit + (block.limit === undefined ? '' : ' / ' + block.limit + unit);
      const label = [read(block.label), block.typical && labels.typical].filter(Boolean).join(' · ');
      return [{ label, stat: value, body: read(block.note) }];
    }
    case 'chart': case 'diagram': case 'image': {
      const art = figure(block, bundle, read, media);
      const changes = (block.changes || []).map(({ target, change }) => {
        const { name, ambiguous } = changeTargetName(bundle.preparedDiagrams.diagrams[block.id].semantic, target);
        return { body: labels[change] + ' · ' + name + (ambiguous ? ' ' + target : '') };
      });
      // A full image description belongs in the reading flow, where it can
      // paginate, rather than shrinking to fit the figure's two-line header.
      if (portraitLines(art.title, WIDTH - 56, 24).length > 2) {
        return [{ ...art, title: '' }, { body: art.title }, ...changes];
      }
      return [art, ...changes];
    }
    case 'code': {
      const source = bundle.preparedSources.sources[block.source];
      return [{ label: read(`[](source:${block.source})`) + ' ' + source.path + ':' + source.lines.join('–'), code: source.text }];
    }
    case 'snippet': case 'diff': return [{ label: read(block.title || block.caption) || block.language, code: block.text }];
    default: throw new Error(`Unsupported Explainer block: ${block.type}`);
  }
}

function line(text, x, y, size, role, width = WIDTH) {
  return `<text class="${role}" x="${x}" y="${y}" font-size="${size}" data-width="${width}">${escape(text)}</text>`;
}

function textBox(layout, x, y, role, width = WIDTH) {
  return layout.lines.map((text, i) => line(text, x, y + layout.size + i * layout.gap, layout.size, role, width)).join('');
}

function mediaBox(art, y, height) {
  const title = art.title ? fitPortraitText(art.title, WIDTH - 56, 82, 30) : null;
  const inset = title ? title.height + 38 : 20;
  return `<g class="figure" data-figure="${art.kind}"><rect class="paper" x="${LEFT}" y="${y}" width="${WIDTH}" height="${height}" rx="24"/>`
    + (title ? textBox(title, LEFT + 28, y + 20, 'figure-title', WIDTH - 56) : '')
    + `<image data-media="${art.media}" x="${LEFT + 20}" y="${y + inset}" width="${WIDTH - 40}" height="${height - inset - 20}" preserveAspectRatio="xMidYMid meet"/></g>`;
}

function rowLines(row, scale = 1) {
  const width = WIDTH - (row.marker ? 92 : 0);
  const lines = [];
  function append(text, baseSize, leading, role) {
    if (!text) return;
    const size = Math.round(baseSize * scale), gap = Math.ceil(size * leading);
    const literal = role === 'code';
    for (const paragraph of text.split(/\r\n?|\n/)) {
      for (const part of portraitLines(paragraph.replace(/\t/g, '  '), width, size, { literal })) {
        lines.push({ text: part, size, gap, role });
      }
    }
  }
  append(row.label, 42, 1.4, 'row-title');
  append(row.stat, 60, 1.33, 'stat');
  append(row.body, 36, 1.5, 'body');
  append(row.code, 30, 1.45, 'code');
  return lines;
}

function renderRow(row, y) {
  if (row.media !== undefined) return mediaBox(row, y, row.height);
  const x = LEFT + (row.marker ? 92 : 0);
  let markup = '';
  if (row.marker) {
    markup += `<rect class="marker" x="${LEFT}" y="${y - 3}" width="68" height="62" rx="19"/>`
      + line(row.marker, LEFT + 34, y + 39, 32, 'marker-text', 58);
  }
  for (const item of row.lines) {
    markup += line(item.text, x, y + item.size, item.size, item.role, WIDTH + LEFT - x);
    y += item.gap;
  }
  return markup;
}

// Keep small rows together, but split long prose, snippets and tables by
// measured lines. A card has a fixed content budget independent of the browser.
function paginate(title, rows, kind) {
  const heading = fitPortraitText(title, WIDTH, 222, 64, 1.22);
  const start = 180 + heading.height;
  const capacity = BOTTOM - start;
  const pages = [];
  let page;
  function next() {
    page = { kind, title, heading, start, rows: [], used: 0 };
    pages.push(page);
  }
  next();
  function add(row) {
    if (page.used && page.used + 32 + row.height > capacity) next();
    page.used += (page.used ? 32 : 0) + row.height;
    page.rows.push(row);
    if (row.media !== undefined) page.kind = row.kind;
  }
  for (const row of rows) {
    if (row.media !== undefined) {
      add({ ...row, height: Math.min(capacity, Math.max(350, Math.ceil((WIDTH - 40) / row.ratio) + 118)) });
      continue;
    }
    const lines = rowLines(row);
    let chunk = [], height = 0;
    for (const item of lines) {
      if (height + item.gap > capacity) {
        add({ marker: row.marker, lines: chunk, height });
        chunk = [];
        height = 0;
      }
      chunk.push(item);
      height += item.gap;
    }
    if (chunk.length) add({ marker: row.marker, lines: chunk, height, whole: chunk.length === lines.length ? row : null });
  }
  // Avoid leaving a single small item on a nearly blank continuation.
  for (let i = pages.length - 1; i > 0; i--) {
    const prior = pages[i - 1], last = pages[i];
    while (prior.rows.length > 1) {
      const row = prior.rows.at(-1);
      const cost = row.height + 32;
      if (!row.whole || cost >= prior.used - last.used) break;
      last.rows.unshift(prior.rows.pop());
      last.used += cost;
      prior.used -= cost;
    }
  }
  for (const page of pages) {
    if (page.used > capacity * .85 || page.rows.some(row => !row.whole)) continue;
    for (const factor of [1.55, 1.35, 1.2, 1.1]) {
      const larger = page.rows.map(row => {
        const lines = rowLines(row.whole, factor);
        return { ...row, lines, height: lines.reduce((sum, item) => sum + item.gap, 0) };
      });
      const used = larger.reduce((sum, row) => sum + row.height + 32, -32);
      if (used > capacity) continue;
      page.used = used;
      page.rows = larger;
      break;
    }
  }
  return pages;
}

function pageBody(page) {
  let markup = textBox(page.heading, LEFT, 126, 'card-title');
  const free = BOTTOM - page.start - page.used;
  const gap = 32 + Math.min(54, Math.floor(free / (page.rows.length + 1)));
  let y = page.start + Math.floor((free - (gap - 32) * (page.rows.length - 1)) / 3);
  for (const [index, row] of page.rows.entries()) {
    if (index) markup += `<path class="rule" d="M${LEFT} ${y - gap / 2}h${WIDTH}"/>`;
    markup += renderRow(row, y);
    y += row.height + gap;
  }
  return markup;
}

function coverBody(title, summary, sections, sources, labels) {
  const heading = fitPortraitText(title, WIDTH, 320, 83, 1.2);
  const top = 146;
  const answerY = top + heading.height + 60;
  // Keep the opening thought intact when possible. The closing cards retain
  // the complete conclusion, including qualifications, reasons and sources.
  const first = summary.match(/^.*?(?:[。！？]|[.?!](?=\s|$))/su)?.[0];
  let takeaway = portraitLines(summary, WIDTH, 42);
  if (takeaway.length > 4 && first) takeaway = portraitLines(first, WIDTH, 42);
  if (takeaway.length > 5) {
    takeaway.length = 5;
    takeaway[4] = portraitLines(takeaway[4], WIDTH - 42, 42)[0] + '…';
  }
  const answer = { lines: takeaway, gap: 60, size: 42 };
  let markup = textBox(heading, LEFT, top, 'card-title')
    + `<path class="accent" d="M${LEFT} ${answerY - 33}h138" stroke-width="10" stroke-linecap="round"/>`
    + textBox(answer, LEFT, answerY, 'takeaway');
  const y = answerY + answer.gap * answer.lines.length + 44;
  const rows = sections.flatMap(section => section.rows);
  const hero = rows.find(row => row.media !== undefined && (BOTTOM - y - 118) * row.ratio >= WIDTH * .52);
  if (hero) return markup + mediaBox(hero, y, BOTTOM - y);
  const stats = rows.filter(row => row.stat).slice(0, 3);
  const steps = rows.filter(row => row.step);
  if (!stats.length && steps.length > 1 && steps.length <= 3) {
    for (const step of steps) stats.push({ stat: step.marker, label: step.label });
  }
  // Only use pills that are legible at sharing size. Keep verbose units or
  // step explanations in the content cards, and show section counts here.
  const pillWidth = count => (WIDTH + 20) / count - 20;
  if (stats.some(item => portraitLines(item.label, pillWidth(stats.length) - 60, 22).length > 3
    || portraitLines(item.stat, pillWidth(stats.length) - 60, 30).length > 3)) stats.length = 0;
  if (!stats.length) {
    stats.push({ stat: sections.length, label: labels.panels });
    if (steps.length) stats.push({ stat: steps.length, label: labels.steps });
    if (sources.length) stats.push({ stat: sources.length, label: labels.sources });
  }
  const w = pillWidth(stats.length);
  const h = Math.min(290, BOTTOM - y);
  const topY = y + Math.floor((BOTTOM - y - h) / 2);
  for (const [i, item] of stats.entries()) {
    const x = LEFT + i * (w + 20);
    const value = fitPortraitText(item.stat, w - 60, 120, 88);
    const label = fitPortraitText(item.label, w - 60, 90, 32);
    markup += `<rect class="stat-pill" x="${x}" y="${topY}" width="${w}" height="${h}" rx="40"/>`
      + textBox(value, x + 30, topY + 30, 'stat', w - 60)
      + textBox(label, x + 30, topY + 164, 'figure-title', w - 60);
  }
  return markup;
}

function renderPage(page, index, total, labels) {
  const progress = Math.round(700 * (index + 1) / total);
  const section = page.kind === 'cover' ? labels.cover : page.section;
  return `<svg class="social-card" data-kind="${page.kind}" data-page="${index + 1}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" role="img" aria-label="${escape(page.title)}"${index ? ' hidden' : ''}>
<rect class="background" width="1080" height="1440"/>
<defs><pattern id="grid-${index}" width="48" height="48" patternUnits="userSpaceOnUse"><path class="grid-line" d="M0 48V0H48"/><circle class="dot" r="2.8" cx="3" cy="3"/></pattern></defs>
<rect width="1080" height="1440" fill="url(#grid-${index})"/>
<g transform="translate(68 55) scale(.12)">${mark}</g>
${line('Archify', 132, 90, 32, 'brand')}${line(section, 1012, 90, 29, 'section', 680)}
${page.markup ?? pageBody(page)}
<path class="rule" d="M68 1364h700"/><path class="accent" d="M68 1364h${progress}" stroke-width="7" stroke-linecap="round"/>
${line(pad(index + 1) + ' / ' + pad(total), 1012, 1375, 31, 'page-number', 212)}
</svg>`;
}

function paletteCss(styles) {
  return BAKE_PRESETS.flatMap(preset => BAKE_THEMES.map(theme => {
    const vars = resolveThemeVariables(styles.rules, { theme, preset });
    const declarations = [...vars].map(([key, value]) => key + ':' + value).join(';');
    return `:root[data-theme="${theme}"][data-preset="${preset}"]{color-scheme:${theme};${declarations}}`;
  })).join('\n');
}

/** Build an offline deck from the same immutable bundle used by the Explainer reader. */
export function buildSocialCards(bundle, { theme = 'light', preset = 'classic' } = {}) {
  if (!BAKE_THEMES.includes(theme) || !BAKE_PRESETS.includes(preset)) throw new Error('Unsupported card theme or preset.');
  const { document } = bundle;
  const locale = document.meta.locale || 'zh-CN';
  const labels = words[locale.startsWith('zh') ? 'zh' : 'en'];
  const media = [];
  const read = plainReader(document);
  const title = read(document.meta.title);
  const summary = read(document.answer.summary);
  const sections = document.panels.map(panel => ({
    title: read(panel.title),
    rows: panel.blocks.flatMap(block => blockRows(block, bundle, read, media, labels)),
  }));
  const pages = [{ kind: 'cover', title, markup: coverBody(title, summary, sections, document.sources, labels) }];
  for (const [i, section] of sections.entries()) {
    const cards = paginate(section.title, section.rows, 'content');
    for (const card of cards) pages.push({ ...card, section: labels.deck + '  /  ' + pad(i + 1) });
  }
  const closing = [{ body: summary }];
  for (const reason of document.answer.reasons || []) closing.push({ body: read(reason), marker: '•' });
  if (document.answer.scope) closing.push({ label: labels.scope, body: read(document.answer.scope) });
  for (const [i, source] of document.sources.entries()) {
    const path = source.path ? source.path + (source.lines ? ':' + source.lines.join('–') : '') : '';
    const location = path || source.url?.replace(/^https?:\/\//i, '') || '';
    closing.push({ label: (i ? '' : labels.sources + '   ') + '[' + (i + 1) + '] ' + source.title, body: location });
  }
  for (const card of paginate(labels.summary, closing, 'summary')) pages.push({ ...card, section: labels.deck });
  const styles = loadViewerStyles();
  const notices = [];
  const fonts = styles.fontCss.replace(/\/\*[\s\S]*?\*\//g, comment => { notices.push(comment); return ''; });
  const options = BAKE_PRESETS.map(name => `<option value="${name}"${name === preset ? ' selected' : ''}>${name.replace(/(^|-)[a-z]/g, s => s.replace('-', ' ').toUpperCase())}</option>`).join('');
  const html = `<!doctype html>
<html lang="${escape(locale)}" data-theme="${theme}" data-preset="${preset}" data-archify-artifact="social-cards">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'">
<title>${escape(title)} · Archify</title>
${softwareNoticesHtml.replaceAll('://', ':\\u002f\\u002f')}
<script type="application/json" id="card-font-notices">${json(notices)}</script>
<style id="card-fonts">${fonts}</style>
<style id="card-colors">${paletteCss(styles)}</style>
<style id="card-styles">${css}</style>
</head>
<body>
<header class="toolbar">
  <h1>${labels.deck}</h1>
  <select id="cards-preset" aria-label="${labels.preset}">${options}</select>
  <button id="cards-theme" aria-label="${labels.theme}" aria-pressed="${theme === 'dark'}">${labels[theme]}</button>
</header>
<main id="cards" aria-label="${escape(title)}">
${pages.map((page, i) => renderPage(page, i, pages.length, labels)).join('\n')}
</main>
<nav aria-label="${labels.deck}">
  <button id="cards-prev" aria-label="${labels.prev}" aria-keyshortcuts="ArrowLeft" disabled>←</button>
  <output id="cards-count" aria-live="polite">1 / ${pages.length}</output>
  <button id="cards-next" aria-label="${labels.next}" aria-keyshortcuts="ArrowRight">→</button>
</nav>
<footer>
  <button id="cards-png">${labels.png}</button>
  <button id="cards-all">${labels.all}</button>
</footer>
<div id="cards-status" role="status"></div>
<script type="application/json" id="card-data">${json({ labels, media })}</script>
<script>${runtime}</script>
</body>
</html>
`;
  return { html, cardCount: pages.length, width: CARD_WIDTH, height: CARD_HEIGHT, theme, preset };
}
