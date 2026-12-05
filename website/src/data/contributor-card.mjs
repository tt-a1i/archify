// Contributor card faces as SVG strings. Pure ESM with no DOM access: Astro
// renders them on the server, and scripts/refresh-contributors.mjs reuses the
// front face for each contributor's social preview image.

export const CARD_WIDTH = 856;
export const CARD_HEIGHT = 540;

export const DOMAINS = {
  analysis: { color: '#A78BFA', en: 'Code Analysis', zh: '代码分析', title: ['Atlas Cartographer', 'Atlas 制图师'] },
  renderers: { color: '#34D399', en: 'Renderers', zh: '渲染器', title: ['Renderer Smith', '渲染器铸造师'] },
  viewer: { color: '#22D3EE', en: 'Viewer & Site', zh: 'Viewer', title: ['Viewer Artisan', 'Viewer 打磨师'] },
  explainer: { color: '#FBBF24', en: 'Explainer', zh: 'Explainer', title: ['Explainer Storyteller', 'Explainer 讲述者'] },
  integrations: { color: '#FB923C', en: 'Integrations', zh: '集成', title: ['Bridge Builder', '集成架桥人'] },
  quality: { color: '#FB7185', en: 'Quality', zh: '质量', title: ['Gatekeeper', '质量守门人'] },
  docs: { color: '#1DBBB7', en: 'Docs', zh: '文档', title: ['Docs Curator', '文档策展人'] },
  cli: { color: '#60A5FA', en: 'CLI & Core', zh: 'CLI', title: ['CLI Mechanic', 'CLI 机械师'] },
};

// The maintainer's card (No. 0000) carries the brand accent and its own title.
export const AUTHOR = { color: '#FF6A2B', title: ['Creator', '创作者'] };

export const CARD_COPY = {
  en: {
    contributor: 'CONTRIBUTOR', author: 'AUTHOR', firstCommit: 'FIRST COMMIT', no: 'NO.', since: 'SINCE', prs: 'MERGED PRS', releases: 'RELEASES', first: 'FIRST MERGE',
    timeline: 'MERGE TIMELINE', latest: 'LATEST MERGES', merges: (n, r) => `${n} ${n === 1 ? 'MERGE' : 'MERGES'} · ${r} ${r === 1 ? 'RELEASE' : 'RELEASES'}`,
    more: (n) => `+${n} more`,
  },
  zh: {
    contributor: '贡献者', author: '作者', firstCommit: '首次提交', no: '编号', since: '始于', prs: '合并 PR', releases: '版本', first: '首次合并',
    timeline: '合并时间线', latest: '最近合并', merges: (n, r) => `${n} 次合并 · ${r} 个版本`,
    more: (n) => `还有 ${n} 项`,
  },
};

// Advance widths at 1000px for ASCII 32-126, measured from the bundled
// website fonts (Inter 400 and Space Grotesk 600). Other characters are
// estimated: CJK as a full em, everything else as 0.6em.
const INTER_400 = [281, 288, 466, 633, 642, 982, 644, 300, 365, 365, 501, 662, 288, 460, 288, 360, 631, 407, 610, 618, 646, 593, 620, 566, 619, 620, 288, 302, 662, 662, 662, 511, 966, 690, 654, 730, 722, 601, 590, 746, 743, 269, 571, 672, 565, 903, 753, 765, 639, 765, 644, 642, 646, 744, 690, 985, 682, 679, 629, 365, 360, 365, 471, 456, 323, 562, 612, 571, 612, 583, 370, 613, 591, 242, 242, 549, 242, 876, 591, 600, 612, 612, 376, 528, 327, 591, 562, 818, 546, 562, 552, 426, 333, 426, 662];
const SPACE_GROTESK_600 = [255, 287, 492, 634, 608, 761, 594, 284, 393, 387, 535, 620, 284, 438, 287, 384, 646, 444, 596, 607, 633, 600, 617, 556, 606, 617, 287, 287, 620, 620, 620, 579, 1017, 633, 663, 643, 665, 556, 535, 661, 656, 259, 606, 622, 543, 878, 668, 674, 603, 674, 632, 608, 588, 671, 618, 892, 642, 621, 576, 352, 384, 352, 620, 620, 292, 577, 639, 589, 639, 581, 437, 639, 615, 261, 263, 558, 261, 855, 615, 613, 639, 639, 391, 525, 457, 615, 546, 788, 592, 615, 519, 458, 253, 458, 620];
const FONTS = { inter: INTER_400, grotesk: SPACE_GROTESK_600 };

export function textWidth(text, font, size) {
  const table = FONTS[font];
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code >= 32 && code < 127) units += table[code - 32];
    else if (/[⺀-鿿가-힯豈-﫿＀-￯]/u.test(char)) units += 1000;
    else units += 600;
  }
  return (units * size) / 1000;
}

export function fitText(text, font, size, max) {
  if (textWidth(text, font, size) <= max) return text;
  const chars = [...text];
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, font, size) > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

export function fitSize(text, font, start, min, max) {
  let size = start;
  while (size > min && textWidth(text, font, size) > max) size -= 1;
  return size;
}

export const escapeXml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const padNumber = no => String(no).padStart(4, '0');
export const sortedDomains = person => Object.entries(person.domains).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
export const primaryDomain = person => DOMAINS[sortedDomains(person)[0][0]];
export const contributorTitle = (person, lang) => primaryDomain(person).title[lang === 'zh' ? 1 : 0];

const MONO = 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace';
const GROTESK = 'Space Grotesk, Inter, system-ui, sans-serif';
const SANS = 'Inter, -apple-system, PingFang SC, system-ui, sans-serif';
const W = CARD_WIDTH, H = CARD_HEIGHT;
const BLUE = '#0856F5', TEAL = '#1DBBB7';


const monoWidth = (text, size, spacing = 0) => [...text].reduce((sum, char) => sum + (/[⺀-鿿＀-￯]/u.test(char) ? size : size * 0.6) + spacing, 0);
const mark = (x, y, scale, opacity = 1) => `<g transform="translate(${x} ${y}) scale(${scale})" opacity="${opacity}"><path d="M151 94 81 164C67 178 60 191 60 212V248H97V212C97 204 100 199 106 193L179 120Z" fill="${BLUE}"/><path d="M238 135C252 132 261 126 270 116L321 167C334 180 339 194 339 213V248H303V213C303 204 300 199 294 193Z" fill="${TEAL}"/><rect x="146" y="16" width="110" height="104" rx="30" fill="${BLUE}"/><rect x="18" y="238" width="110" height="104" rx="28" fill="${BLUE}"/><rect x="274" y="238" width="108" height="104" rx="28" fill="${TEAL}"/></g>`;
const caps = (x, y, text, zh, { anchor = '', fill = '#475569', size } = {}) => `<text x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''} font-family="${MONO}" font-size="${size ?? (zh ? 11 : 10)}" font-weight="700" letter-spacing="${zh ? 0.6 : 2}" fill="${fill}">${escapeXml(text)}</text>`;

function base(id, accent, focus) {
  return `<defs>
<linearGradient id="${id}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0F1930"/><stop offset=".5" stop-color="#070D1F"/><stop offset="1" stop-color="#020617"/></linearGradient>
<pattern id="${id}minor" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" fill="none" stroke="#38BDF8" stroke-opacity=".05"/></pattern>
<pattern id="${id}major" width="60" height="60" patternUnits="userSpaceOnUse"><path d="M60 0H0V60" fill="none" stroke="#38BDF8" stroke-opacity=".09"/></pattern>
<radialGradient id="${id}fade" cx="${focus[0]}" cy="${focus[1]}" r=".55"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="${id}mask"><rect width="${W}" height="${H}" fill="url(#${id}fade)"/></mask>
<radialGradient id="${id}glow" cx="${focus[0]}" cy="${focus[1]}" r=".42"><stop offset="0" stop-color="${accent}" stop-opacity=".2"/><stop offset=".6" stop-color="${accent}" stop-opacity=".05"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="${id}glow2" cx=".1" cy=".05" r=".5"><stop offset="0" stop-color="${BLUE}" stop-opacity=".16"/><stop offset="1" stop-color="${BLUE}" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset=".4" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#fff" stop-opacity=".03"/></linearGradient>
<clipPath id="${id}clip"><rect width="${W}" height="${H}" rx="28"/></clipPath>
<marker id="${id}arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1.2 6.5 4 1 6.8" fill="none" stroke="context-stroke" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></marker>
</defs>
<g clip-path="url(#${id}clip)"><rect width="${W}" height="${H}" fill="url(#${id}bg)"/><g mask="url(#${id}mask)"><rect width="${W}" height="${H}" fill="url(#${id}minor)"/><rect width="${W}" height="${H}" fill="url(#${id}major)"/></g><rect width="${W}" height="${H}" fill="url(#${id}glow)"/><rect width="${W}" height="${H}" fill="url(#${id}glow2)"/></g>
<rect x=".75" y=".75" width="${W - 1.5}" height="${H - 1.5}" rx="27.5" fill="none" stroke="url(#${id}edge)" stroke-width="1.5"/>`;
}

// One segment per merged PR, grouped by module: the bar shows the count and
// the mix at once. Very large totals fall back to proportional segments.
function domainBar(domains, total) {
  const x0 = 48, span = 760, gap = total > 40 ? 2 : 3;
  let out = `<rect x="${x0}" y="502" width="${span}" height="4" rx="2" fill="#fff" fill-opacity=".04"/>`;
  if (total > 72) {
    const width = span - (domains.length - 1) * 3;
    let x = x0;
    for (const [key, count] of domains) {
      const w = Math.max(4, (count / total) * width);
      out += `<rect x="${x.toFixed(1)}" y="502" width="${w.toFixed(1)}" height="4" rx="2" fill="${DOMAINS[key].color}"/>`;
      x += w + 3;
    }
    return out;
  }
  const slots = Math.max(total, 12);
  const w = (span - (slots - 1) * gap) / slots;
  let i = 0;
  for (const [key, count] of domains) {
    for (let n = 0; n < count; n += 1, i += 1) {
      out += `<rect x="${(x0 + i * (w + gap)).toFixed(1)}" y="502" width="${w.toFixed(1)}" height="4" rx="${Math.min(2, w / 2).toFixed(1)}" fill="${DOMAINS[key].color}"/>`;
    }
  }
  return out;
}

// ---------- front ----------

export function frontSvgBody(person, { lang = 'en', avatar = '', animate = false, id = 'f' } = {}) {
  const zh = lang === 'zh';
  const copy = CARD_COPY[lang];
  const domains = sortedDomains(person);
  const isAuthor = person.no === 0;
  const primary = isAuthor ? AUTHOR : DOMAINS[domains[0][0]];
  const accent = primary.color;
  const [titleMain, titleAlt] = zh ? [primary.title[1], primary.title[0]] : [primary.title[0].toUpperCase(), primary.title[1]];
  const anim = (cls, delay) => (animate ? ` class="${cls}" style="animation-delay:${delay}ms"` : '');

  // hero number: leading zeros recede, significant digits carry the foil
  const padded = padNumber(person.no);
  // The author's 0000 is foil throughout: there are no leading zeros to recede.
  const lead = isAuthor ? '' : padded.match(/^0*/)[0].slice(0, 3);
  const digits = padded.slice(lead.length);
  const login = person.login.toUpperCase();
  const loginSize = fitSize(login, 'grotesk', 42, 22, 372);
  const loginText = fitText(login, 'grotesk', loginSize, 372);

  // title chip
  const chipText = titleMain;
  const chipW = monoWidth(chipText, zh ? 13 : 12, zh ? 0.6 : 1.2) + 36;

  // diagram: actor -> Archify boundary -> modules
  const ax = 482, ay = 262, ar = 36;
  const shown = domains.slice(0, 5);
  const rest = domains.length - shown.length;
  const nodeX = 606, nodeW = 202, nodeH = 38, gap = 12;
  const stackH = shown.length * nodeH + (shown.length - 1) * gap;
  const groupX = 588, groupW = 238, padTop = 40, padBottom = rest > 0 ? 34 : 18;
  const groupH = stackH + padTop + padBottom;
  const groupY = Math.max(92, Math.min(ay - padTop - stackH / 2, 432 - groupH));
  const top = groupY + padTop;
  const total = person.prs;
  const trunkX = 548, bendX = 570;

  let diagram = `<rect x="${groupX}" y="${groupY}" width="${groupW}" height="${groupH}" rx="16" fill="#0A1225" fill-opacity=".55" stroke="#334155" stroke-dasharray="4 4"/>`
    + `${mark(groupX + 14, groupY + 12, 0.042)}${caps(groupX + 38, groupY + 25, 'ARCHIFY', false, { fill: '#94A3B8', size: 10 })}`;
  diagram += `<path d="M${ax + ar + 6} ${ay}H${trunkX}" stroke="#E2E8F0" stroke-opacity=".5" stroke-width="2"${anim('cc-draw', 150)}/>`;
  shown.forEach(([key, count], index) => {
    const domain = DOMAINS[key];
    const y = top + index * (nodeH + gap) + nodeH / 2;
    const share = count / total;
    const r = Math.min(10, Math.abs(y - ay) / 2), dir = y > ay ? 1 : -1;
    const route = Math.abs(y - ay) < 1
      ? `M${trunkX} ${ay}H${nodeX - 3}`
      : `M${trunkX} ${ay}H${bendX - r}Q${bendX} ${ay} ${bendX} ${ay + dir * r}V${y - dir * r}Q${bendX} ${y} ${bendX + r} ${y}H${nodeX - 3}`;
    const width = (1.2 + share * 2.6).toFixed(2);
    diagram += `<path d="${route}" fill="none" stroke="${domain.color}" stroke-opacity=".55" stroke-width="${width}" marker-end="url(#${id}arrow)"${anim('cc-draw', 250 + index * 90)}/>`;
    diagram += `<path d="${route}" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="${width}" stroke-dasharray="1.5 13" stroke-linecap="round"${animate ? ' class="cc-flow"' : ''}/>`;
    diagram += `<g${anim('cc-pop', 350 + index * 90)}>`
      + `<rect x="${nodeX}" y="${y - nodeH / 2}" width="${nodeW}" height="${nodeH}" rx="10" fill="#0B1428"/>`
      + `<rect x="${nodeX}" y="${y - nodeH / 2}" width="${nodeW}" height="${nodeH}" rx="10" fill="${domain.color}" fill-opacity="${(0.06 + share * 0.22).toFixed(3)}" stroke="${domain.color}" stroke-opacity="${index === 0 ? 0.95 : 0.55}" stroke-width="${index === 0 ? 1.4 : 1}"/>`
      + `<rect x="${nodeX + 14}" y="${y - 4.5}" width="8" height="8" rx="2" fill="${domain.color}"/>`
      + `<text x="${nodeX + 30}" y="${y + 3}" font-family="${MONO}" font-size="${zh ? 12 : 11}" font-weight="700" letter-spacing="${zh ? 0.5 : 1}" fill="#E2E8F0">${escapeXml((zh ? domain.zh : domain.en).toUpperCase())}</text>`
      + `<text x="${nodeX + nodeW - 14}" y="${y + 3.5}" text-anchor="end" font-family="${MONO}" font-size="12" font-weight="600" fill="${domain.color}">${count}</text>`
      + `<rect x="${nodeX + 14}" y="${y + nodeH / 2 - 7}" width="${nodeW - 28}" height="2" rx="1" fill="#fff" fill-opacity=".07"/>`
      + `<rect x="${nodeX + 14}" y="${y + nodeH / 2 - 7}" width="${((nodeW - 28) * share).toFixed(1)}" height="2" rx="1" fill="${domain.color}"/></g>`;
  });
  if (rest > 0) diagram += `<text x="${nodeX + nodeW}" y="${groupY + groupH - 13}" text-anchor="end" font-family="${MONO}" font-size="10" fill="#64748B">${escapeXml(copy.more(rest))}</text>`;

  // actor node: the contributor
  const initial = `<text x="${ax}" y="${ay + 11}" text-anchor="middle" font-family="${GROTESK}" font-size="30" font-weight="600" fill="#94A3B8">${escapeXml(person.login[0].toUpperCase())}</text>`;
  const image = avatar ? `<image data-cc-avatar href="${escapeXml(avatar)}" x="${ax - ar}" y="${ay - ar}" width="${ar * 2}" height="${ar * 2}" clip-path="url(#${id}av)" preserveAspectRatio="xMidYMid slice"/>` : '';
  const handle = `@${fitText(person.login, 'inter', 11, 150)}`;
  const actor = `<circle cx="${ax}" cy="${ay}" r="${ar + 14}" fill="${accent}" fill-opacity=".08"/>`
    + `<circle cx="${ax}" cy="${ay}" r="${ar + 6}" fill="none" stroke="${accent}" stroke-opacity=".5"${animate ? ' class="cc-pulse"' : ''}/>`
    + `<circle cx="${ax}" cy="${ay}" r="${ar}" fill="#0F172A"/>${initial}${image}`
    + `<circle cx="${ax}" cy="${ay}" r="${ar + 2.5}" fill="none" stroke="url(#${id}ring)" stroke-width="2.5"/>`
    + `<text x="${ax}" y="${ay + ar + 30}" text-anchor="middle" font-family="${MONO}" font-size="11" fill="#94A3B8">${escapeXml(handle)}</text>`;

  const label = (x, text) => caps(x, 446, text, zh, { size: zh ? 11 : 10, fill: '#64748B' });
  const value = (x, text) => `<text x="${x}" y="476" font-family="${MONO}" font-size="19" fill="#F1F5F9">${escapeXml(text)}</text>`;
  const cells = [[copy.since, person.since], [copy.prs, String(person.prs)], [copy.releases, String(person.releases)], [isAuthor ? copy.firstCommit : copy.first, person.firstMerged]];
  const cellW = 190;
  const strip = cells.map(([key, val], i) => {
    const x = 48 + i * cellW;
    return (i ? `<line x1="${x - 18}" x2="${x - 18}" y1="434" y2="482" stroke="#1E293B"/>` : '') + label(x, key) + value(x, val);
  }).join('');

  return `${base(id, accent, ['.74', '.48'])}
<defs>
<clipPath id="${id}av"><circle cx="${ax}" cy="${ay}" r="${ar}"/></clipPath>
<linearGradient id="${id}ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BLUE}"/><stop offset=".55" stop-color="${TEAL}"/><stop offset="1" stop-color="${accent}"/></linearGradient>
<linearGradient id="${id}foil" data-cc-foil gradientUnits="userSpaceOnUse" x1="40" y1="150" x2="330" y2="250">
<stop offset="0" stop-color="#FFFFFF"/><stop offset=".28" stop-color="#9CC3FF"/><stop offset=".46" stop-color="${TEAL}"/><stop offset=".62" stop-color="#FFFFFF"/><stop offset=".8" stop-color="${accent}"/><stop offset="1" stop-color="#FFFFFF"/>
</linearGradient>
</defs>
${mark(48, 46, 0.075)}<text x="85" y="66" font-family="${GROTESK}" font-size="22" font-weight="600" fill="#fff">archify</text>
${caps(808, 64, isAuthor ? copy.author : copy.contributor, zh, { anchor: 'end', fill: '#94A3B8', size: zh ? 12 : 11 })}
${caps(50, 132, copy.no, zh, { fill: '#64748B', size: zh ? 12 : 11 })}
<text x="44" y="226" font-family="${MONO}" font-size="88" font-weight="500" letter-spacing="2"><tspan fill="#1E2A40">${lead}</tspan><tspan fill="url(#${id}foil)">${digits}</tspan></text>
<text x="48" y="290" font-family="${GROTESK}" font-size="${loginSize}" font-weight="600" letter-spacing=".5" fill="#fff">${escapeXml(loginText)}</text>
<rect x="48" y="312" width="${chipW.toFixed(1)}" height="28" rx="14" fill="${accent}" fill-opacity=".12" stroke="${accent}" stroke-opacity=".45"/>
<circle cx="64" cy="326" r="3.5" fill="${accent}"/>
<text x="76" y="330.5" font-family="${MONO}" font-size="${zh ? 13 : 12}" font-weight="700" letter-spacing="${zh ? 0.6 : 1.2}" fill="${accent}">${escapeXml(chipText)}</text>
<text x="${(48 + chipW + 12).toFixed(1)}" y="330.5" font-family="${MONO}" font-size="12" fill="#64748B">${escapeXml(titleAlt)}</text>
${strip}
${diagram}${actor}
${domainBar(domains, total)}`;
}

// ---------- back ----------

/** @param {{ lang?: string, timeline: { start: string, end: string }, eras: { label: string, end: string }[], site?: string, path?: string, id?: string }} options */
export function backSvgBody(person, { lang = 'en', timeline, eras, site = 'archify.si', path = '', id = 'b' }) {
  const zh = lang === 'zh';
  const copy = CARD_COPY[lang];
  const domains = sortedDomains(person);
  const accent = DOMAINS[domains[0][0]].color;
  const DAY = 86400000;
  const endDay = Date.parse(timeline.end);
  const firstDay = Math.min(Date.parse(person.firstMerged), endDay - 110 * DAY);
  const m = new Date(firstDay);
  const start = Math.max(Date.parse(timeline.start), Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1));
  const end = endDay + DAY;
  const x0 = 48, x1 = 784, base_ = 232, ceil = 112;
  const xOf = (t) => x0 + ((t - start) / (end - start)) * (x1 - x0);

  // release eras
  let out = '';
  let prev = start;
  eras.forEach((era, index) => {
    const eraEnd = Date.parse(era.end);
    const a = Math.max(x0, xOf(prev)), b = Math.min(x1, xOf(eraEnd));
    prev = eraEnd;
    if (b <= a) return;
    if (index % 2 === 0) out += `<rect x="${a.toFixed(1)}" y="${ceil - 18}" width="${(b - a).toFixed(1)}" height="${base_ - ceil + 18}" fill="#38BDF8" fill-opacity=".04"/>`;
    if (b < x1 - 1) out += `<line x1="${b.toFixed(1)}" x2="${b.toFixed(1)}" y1="${ceil - 18}" y2="${base_}" stroke="#334155" stroke-dasharray="2 3"/>`;
    if (b - a > monoWidth(era.label, 9, 0.5) + 8) out += `<text x="${((a + b) / 2).toFixed(1)}" y="${ceil - 5}" text-anchor="middle" font-family="${MONO}" font-size="9" letter-spacing=".5" fill="#64748B">${escapeXml(era.label)}</text>`;
  });

  // beeswarm: merges stack upward in buckets wide enough for a dot
  const pxPerDay = (x1 - x0) / ((end - start) / DAY);
  const bucketDays = Math.max(1, Math.ceil(10 / pxPerDay));
  const chrono = [...person.list].reverse();
  const buckets = new Map();
  for (const item of chrono) {
    const day = Math.floor((Date.parse(item.date) - start) / DAY);
    const key = Math.floor(day / bucketDays);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  const tallest = Math.max(...[...buckets.values()].map((b) => b.length));
  const step = Math.min(10, (base_ - ceil - 10) / Math.max(1, tallest - 1));
  const pos = new Map();
  for (const [key, items] of buckets) {
    const x = Math.min(x1 - 6, xOf(start + (key * bucketDays + bucketDays / 2) * DAY));
    items.forEach((item, i) => {
      const y = base_ - 8 - i * step;
      pos.set(item.number, { x, y });
      out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="${DOMAINS[item.domain].color}" stroke="#070D1F" stroke-width="1.4"/>`;
    });
  }
  out += `<line x1="${x0}" x2="${x1}" y1="${base_}" y2="${base_}" stroke="#475569"/>`;
  // months
  for (let d = new Date(Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), 1)); d.getTime() < end; d.setUTCMonth(d.getUTCMonth() + 1)) {
    const x = xOf(d.getTime());
    if (x < x0 - 0.5) continue;
    const name = zh ? `${d.getUTCMonth() + 1}月` : d.toLocaleString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase();
    out += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${base_}" y2="${base_ + 5}" stroke="#64748B"/><text x="${(x + 4).toFixed(1)}" y="${base_ + 16}" font-family="${MONO}" font-size="9" fill="#64748B">${name}</text>`;
  }

  // latest three: rings on the chart, numbered bubbles beside them
  const latest = person.list.slice(0, 3);
  // Bubbles read 1-2-3 top to bottom; merges that share a bucket get a column beside it.
  const spots = latest.map((item) => pos.get(item.number));
  const shared = spots.every((spot) => Math.abs(spot.x - spots[0].x) < 1);
  const columnTop = Math.min(...spots.map((spot) => spot.y)) - 8;
  const used = [];
  latest.forEach((item, i) => {
    const { x, y } = spots[i];
    let by = shared ? columnTop + i * 16 : y;
    while (!shared && used.some((u) => Math.abs(u - by) < 15)) by -= 15;
    used.push(by);
    const bx = x + 18;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7.5" fill="none" stroke="#fff" stroke-opacity=".8"/>`
      + `<path d="M${(x + 7.5).toFixed(1)} ${y.toFixed(1)}L${(bx - 7).toFixed(1)} ${by.toFixed(1)}" stroke="#fff" stroke-opacity=".5"/>`
      + `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="7" fill="#fff"/><text x="${bx.toFixed(1)}" y="${(by + 3.2).toFixed(1)}" text-anchor="middle" font-family="${MONO}" font-size="9" font-weight="700" fill="#070D1F">${i + 1}</text>`;
  });

  const rows = latest.map((item, i) => {
    const y = 330 + i * 40;
    const color = DOMAINS[item.domain].color;
    return `<circle cx="56" cy="${y - 5}" r="8" fill="none" stroke="#fff" stroke-opacity=".75"/><text x="56" y="${y - 1.6}" text-anchor="middle" font-family="${MONO}" font-size="9.5" font-weight="700" fill="#fff">${i + 1}</text>`
      + `<text x="78" y="${y}" font-family="${MONO}" font-size="12" fill="#64748B">#${item.number}</text>`
      + `<rect x="132" y="${y - 9.5}" width="8" height="8" rx="2" fill="${color}"/>`
      + `<text x="150" y="${y}" font-family="${SANS}" font-size="16" fill="#E2E8F0">${escapeXml(fitText(item.title, 'inter', 16, 520))}</text>`
      + `<text x="808" y="${y}" text-anchor="end" font-family="${MONO}" font-size="11" fill="#64748B">${escapeXml(item.release)} · ${item.date.slice(5)}</text>`;
  }).join('');

  return `${base(id, accent, ['.5', '.3'])}
${caps(48, 66, copy.timeline, zh, { fill: '#94A3B8', size: zh ? 12 : 11 })}
${caps(808, 66, copy.merges(person.prs, person.releases), zh, { anchor: 'end', size: zh ? 11 : 10 })}
${out}
${caps(48, 290, copy.latest, zh, { size: zh ? 11 : 10 })}
${rows}
<text x="48" y="494" font-family="${MONO}" font-size="12" fill="#64748B">${escapeXml(`${site}${path}`)}</text>
${mark(712, 480, 0.045)}<text x="808" y="494" text-anchor="end" font-family="${MONO}" font-size="12" fill="#94A3B8">No. ${padNumber(person.no)}</text>`;
}

export const svgDocument = (body, attributes = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}"${attributes}>${body}</svg>`;

// ---------- routes and page copy ----------

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38})$/;
export const contributorPath = (slug, lang = 'en') => `${lang === 'zh' ? '/zh' : ''}/c/${slug}`;
export const contributorsIndexPath = (lang = 'en') => `${lang === 'zh' ? '/zh' : ''}/contributors`;
export const contributorImagePath = slug => `/assets/contributors/${slug}.jpg`;
export const pullUrl = (repository, number) => `https://github.com/${repository}/pull/${number}`;

// Throws on data the pages must not render: duplicate numbers or slugs, or a
// slug that is not a plain GitHub login (it becomes a file path).
export function validateContributors(data) {
  const failures = [];
  const numbers = new Set(), slugs = new Set(), ids = new Set();
  if (!data || !Array.isArray(data.people) || !data.timeline?.start || !data.timeline?.end) throw new Error('contributors: missing people or timeline');
  if (!Array.isArray(data.eras) || !data.eras.length || data.eras.some((era, i) => typeof era?.label !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(era.end) || (i && era.end < data.eras[i - 1].end))) {
    throw new Error('contributors: release eras must be labelled dates in ascending order');
  }
  for (const person of data.people) {
    const where = `contributors: ${person?.login ?? '?'}`;
    // The slug is the permanent card URL; the login may later differ after an account rename.
    if (typeof person.slug !== 'string' || !SLUG_PATTERN.test(person.slug)) failures.push(`${where}: invalid slug "${person.slug}"`);
    if (typeof person.login !== 'string' || !SLUG_PATTERN.test(person.login.toLowerCase())) failures.push(`${where}: invalid login`);
    if (typeof person.id !== 'string' || !person.id || ids.has(person.id)) failures.push(`${where}: missing or duplicate account id`);
    ids.add(person.id);
    if (!Number.isInteger(person.no) || person.no < 1 || numbers.has(person.no)) failures.push(`${where}: invalid or duplicate number ${person.no}`);
    if (slugs.has(person.slug)) failures.push(`${where}: duplicate slug`);
    numbers.add(person.no); slugs.add(person.slug);
    if (!Array.isArray(person.list) || person.list.length !== person.prs || person.prs < 1) failures.push(`${where}: PR count does not match its list`);
    const domainTotal = Object.values(person.domains || {}).reduce((sum, count) => sum + count, 0);
    if (domainTotal !== person.prs) failures.push(`${where}: domain counts do not add up to ${person.prs}`);
    for (const item of person.list || []) {
      if (!DOMAINS[item.domain]) failures.push(`${where}: unknown domain "${item.domain}" on #${item.number}`);
      if (!Number.isInteger(item.number) || typeof item.title !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) failures.push(`${where}: malformed PR entry`);
    }
  }
  // The maintainer's card (homepage only): always No. 0000, counts without a PR list.
  if (data.author != null) {
    const author = data.author;
    if (author.no !== 0 || typeof author.slug !== 'string' || !SLUG_PATTERN.test(author.slug) || typeof author.login !== 'string') failures.push('contributors: author must be No. 0000 with a valid slug');
    if (!Number.isInteger(author.prs) || author.prs < 1 || Object.values(author.domains || {}).reduce((sum, count) => sum + count, 0) !== author.prs) failures.push('contributors: author domain counts do not add up');
    if (Object.keys(author.domains || {}).some(key => !DOMAINS[key])) failures.push('contributors: author has an unknown domain');
  }
  if (failures.length) throw new Error(failures.join('\n'));
  return data;
}

export function contributorMeta(person, lang) {
  const title = contributorTitle(person, lang);
  const domain = primaryDomain(person);
  const latest = person.list[0].title;
  if (lang === 'zh') {
    const description = `${title} · 在 Archify 的 ${person.releases} 个版本中合并了 ${person.prs} 个 PR，始于 ${person.since}，主要贡献在${domain.zh}。最近：${latest}`;
    return { pageTitle: `${person.login} · Archify 第 ${padNumber(person.no)} 号贡献者`, description: clip(description, 150), title };
  }
  const releases = person.releases === 1 ? '1 Archify release' : `${person.releases} Archify releases`;
  const prs = person.prs === 1 ? '1 merged pull request' : `${person.prs} merged pull requests`;
  const description = `${title}. ${prs} across ${releases} since ${person.since}, mostly in ${domain.en}. Latest: ${latest}`;
  return { pageTitle: `${person.login} — Archify Contributor No. ${padNumber(person.no)}`, description: clip(description, 200), title };
}

export function shareText(person, lang) {
  const title = contributorTitle(person, lang);
  return lang === 'zh' ? `我是 Archify 的第 ${padNumber(person.no)} 号贡献者：${title}。` : `I'm Archify contributor No. ${padNumber(person.no)} — ${title}.`;
}

function clip(text, max) {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

// Every indexable contributor route (index pages first), as canonical paths.
export function contributorRoutes(data) {
  return ['en', 'zh'].flatMap(lang => [contributorsIndexPath(lang), ...data.people.map(person => contributorPath(person.slug, lang))]);
}
