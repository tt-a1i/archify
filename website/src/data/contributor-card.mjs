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

export const CARD_COPY = {
  en: {
    contributor: 'CONTRIBUTOR', since: 'SINCE', prs: 'MERGED PRS', releases: 'RELEASES',
    built: 'WHAT I BUILT FOR ARCHIFY', more: n => `+${n} more`, timeline: 'MERGE TIMELINE',
  },
  zh: {
    contributor: '贡献者', since: '始于', prs: '合并 PR', releases: '版本',
    built: '我为 Archify 做的', more: n => `还有 ${n} 项`, timeline: '合并时间线',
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

const mark = (x, y, scale) => `<g transform="translate(${x} ${y}) scale(${scale})"><path d="M151 94 81 164C67 178 60 191 60 212V248H97V212C97 204 100 199 106 193L179 120Z" fill="#0856F5"/><path d="M238 135C252 132 261 126 270 116L321 167C334 180 339 194 339 213V248H303V213C303 204 300 199 294 193Z" fill="#1DBBB7"/><rect x="146" y="16" width="110" height="104" rx="30" fill="#0856F5"/><rect x="18" y="238" width="110" height="104" rx="28" fill="#0856F5"/><rect x="274" y="238" width="108" height="104" rx="28" fill="#1DBBB7"/></g>`;

function base(id, accent, gridCx) {
  return `<defs>
<linearGradient id="${id}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0E172B"/><stop offset=".55" stop-color="#060C1C"/><stop offset="1" stop-color="#020617"/></linearGradient>
<pattern id="${id}grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#1E293B" stroke-width="1"/></pattern>
<radialGradient id="${id}fade" cx="${gridCx}" cy=".46" r=".62"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="${id}mask"><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#${id}fade)"/></mask>
<radialGradient id="${id}glow" cx="${gridCx}" cy=".46" r=".5"><stop offset="0" stop-color="${accent}" stop-opacity=".16"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".4" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#fff" stop-opacity=".02"/></linearGradient>
<clipPath id="${id}clip"><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="28"/></clipPath>
</defs>
<g clip-path="url(#${id}clip)"><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#${id}bg)"/><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#${id}grid)" mask="url(#${id}mask)" opacity=".6"/><rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#${id}glow)"/></g>
<rect x=".75" y=".75" width="854.5" height="538.5" rx="27.5" fill="none" stroke="url(#${id}edge)" stroke-width="1.5"/>`;
}

// `avatar` is an image URL (or data URL); without one the card shows an initial.
export function frontSvgBody(person, { lang = 'en', avatar = '', animate = false, id = 'f' } = {}) {
  const copy = CARD_COPY[lang];
  const domains = sortedDomains(person);
  const primary = DOMAINS[domains[0][0]];
  const [titleMain, titleAlt] = lang === 'zh' ? [primary.title[1], primary.title[0]] : [primary.title[0].toUpperCase(), primary.title[1]];
  const loginSize = fitSize(person.login.toUpperCase(), 'grotesk', 38, 22, 392);
  // Up to 39 characters fit GitHub's limit; the longest still need truncating at the minimum size.
  const login = fitText(person.login.toUpperCase(), 'grotesk', loginSize, 392);
  const zh = lang === 'zh';

  const shown = domains.slice(0, 5);
  const rest = domains.length - shown.length;
  const hubX = 478, hubW = 104, hubH = 40, hubY = 262;
  const nodeX = 640, nodeW = 168, nodeH = 34, gap = 48;
  const top = hubY - ((shown.length - 1) * gap) / 2;
  const maxCount = shown[0][1];
  let map = '';
  shown.forEach(([key, count], index) => {
    const domain = DOMAINS[key];
    const y = top + index * gap;
    const startX = hubX + hubW, midX = 612, radius = Math.min(10, Math.abs(y - hubY) / 2);
    const dir = y > hubY ? 1 : -1;
    const route = Math.abs(y - hubY) < 1
      ? `M${startX} ${hubY} H${nodeX}`
      : `M${startX} ${hubY} H${midX - radius} Q${midX} ${hubY} ${midX} ${hubY + dir * radius} V${y - dir * radius} Q${midX} ${y} ${midX + radius} ${y} H${nodeX}`;
    const delay = (0.15 + index * 0.09).toFixed(2);
    map += `<path d="${route}" fill="none" stroke="${domain.color}" stroke-opacity=".28" stroke-width="1.5"${animate ? ` class="cc-draw" style="animation-delay:${delay}s"` : ''}/>`;
    map += `<path d="${route}" fill="none" stroke="${domain.color}" stroke-opacity=".9" stroke-width="1.5" stroke-dasharray="3 7"${animate ? ' class="cc-flow"' : ''}/>`;
    map += `<g${animate ? ` class="cc-pop" style="animation-delay:${(Number(delay) + 0.25).toFixed(2)}s"` : ''}>`
      + `<rect x="${nodeX}" y="${y - nodeH / 2}" width="${nodeW}" height="${nodeH}" rx="9" fill="#0B1222" stroke="${domain.color}" stroke-opacity="${index === 0 ? 0.85 : 0.4}"/>`
      + `<rect x="${nodeX + 1}" y="${y + nodeH / 2 - 3}" width="${((nodeW - 2) * count / maxCount).toFixed(1)}" height="2" rx="1" fill="${domain.color}" opacity=".7"/>`
      + `<circle cx="${nodeX + 15}" cy="${y}" r="3.5" fill="${domain.color}"/>`
      + `<text x="${nodeX + 27}" y="${y + 4}" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escapeXml((zh ? domain.zh : domain.en).toUpperCase())}</text>`
      + `<text x="${nodeX + nodeW - 13}" y="${y + 4}" text-anchor="end" font-family="${MONO}" font-size="11" fill="${domain.color}">${count}</text></g>`;
  });
  if (rest > 0) map += `<text x="${nodeX + nodeW}" y="${top + shown.length * gap - 8}" text-anchor="end" font-family="${MONO}" font-size="10" fill="#475569">+${rest}</text>`;
  map += `<rect x="${hubX}" y="${hubY - hubH / 2}" width="${hubW}" height="${hubH}" rx="11" fill="#0B1222" stroke="#3B82F6" stroke-opacity=".7"/>${mark(hubX + 13, hubY - 9, 0.05)}<text x="${hubX + 40}" y="${hubY + 4}" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1" fill="#fff">CORE</text>`;

  const total = domains.reduce((sum, [, count]) => sum + count, 0);
  const barWidth = 760 - (domains.length - 1) * 3;
  let barX = 48, bar = '';
  for (const [key, count] of domains) {
    const width = Math.max(4, (count / total) * barWidth);
    bar += `<rect x="${barX.toFixed(1)}" y="502" width="${width.toFixed(1)}" height="4" rx="2" fill="${DOMAINS[key].color}"/>`;
    barX += width + 3;
  }

  const initial = `<rect x="48" y="112" width="72" height="72" rx="16" fill="#0F172A"/><text x="84" y="157" text-anchor="middle" font-family="${GROTESK}" font-size="28" font-weight="600" fill="#94A3B8">${escapeXml(login[0])}</text>`;
  const avatarImage = avatar ? `<image data-cc-avatar href="${escapeXml(avatar)}" x="48" y="112" width="72" height="72" clip-path="url(#${id}av)" preserveAspectRatio="xMidYMid slice"/>` : '';
  const labelSize = zh ? 11 : 10, labelSpacing = zh ? 0.5 : 2;
  const label = (x, text) => `<text x="${x}" y="444" font-family="${MONO}" font-size="${labelSize}" font-weight="700" letter-spacing="${labelSpacing}" fill="#475569">${escapeXml(text)}</text>`;
  const value = (x, text) => `<text x="${x}" y="470" font-family="${MONO}" font-size="16" fill="#F1F5F9">${escapeXml(text)}</text>`;

  return `${base(id, primary.color, '.74')}
<defs><clipPath id="${id}av"><rect x="48" y="112" width="72" height="72" rx="16"/></clipPath></defs>
${mark(48, 46, 0.075)}<text x="85" y="66" font-family="${GROTESK}" font-size="22" font-weight="600" fill="#fff">archify</text>
<text x="808" y="64" text-anchor="end" font-family="${MONO}" font-size="${zh ? 12 : 11}" font-weight="700" letter-spacing="${zh ? 1 : 2.6}" fill="#94A3B8">${escapeXml(copy.contributor)}</text>
${initial}${avatarImage}<rect x="48.5" y="112.5" width="71" height="71" rx="15.5" fill="none" stroke="#fff" stroke-opacity=".14"/>
<text x="48" y="264" font-family="${MONO}" fill="#F8FAFC"><tspan font-size="22" fill="#475569">No.</tspan><tspan dx="12" font-size="40" letter-spacing="7">${padNumber(person.no)}</tspan></text>
<text x="48" y="320" font-family="${GROTESK}" font-size="${loginSize}" font-weight="600" letter-spacing=".5" fill="#fff">${escapeXml(login)}</text>
<text x="48" y="352" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing="1" fill="${primary.color}">${escapeXml(titleMain)}<tspan font-weight="400" fill="#64748B" letter-spacing="0">  ·  ${escapeXml(titleAlt)}</tspan></text>
${label(48, copy.since)}${value(48, person.since)}${label(178, copy.prs)}${value(178, String(person.prs))}${label(298, copy.releases)}${value(298, String(person.releases))}
<text x="808" y="470" text-anchor="end" font-family="${MONO}" font-size="13" fill="#94A3B8">@${escapeXml(person.login)}</text>
${map}${bar}`;
}

/** @param {{ lang?: string, timeline: { start: string, end: string }, site?: string, path?: string, id?: string }} options */
export function backSvgBody(person, { lang = 'en', timeline, site = 'archify.si', path = '', id = 'b' }) {
  const copy = CARD_COPY[lang];
  const zh = lang === 'zh';
  const primary = primaryDomain(person);
  const start = Date.parse(timeline.start), end = Date.parse(timeline.end);
  const span = Math.max(1, end - start);
  const xOf = time => 48 + ((time - start) / span) * 760;
  let months = '';
  const first = new Date(timeline.start);
  for (let date = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)); date.getTime() <= end; date.setUTCMonth(date.getUTCMonth() + 1)) {
    const x = xOf(date.getTime()).toFixed(1);
    months += `<line x1="${x}" x2="${x}" y1="48" y2="98" stroke="#fff" stroke-opacity=".06"/>`;
  }
  const ticks = person.list.map(item => `<rect x="${(xOf(Date.parse(item.date)) - 1).toFixed(1)}" y="54" width="2" height="38" rx="1" fill="${DOMAINS[item.domain].color}" opacity=".9"/>`).join('');
  const rows = person.list.slice(0, 5).map((item, index) => {
    const y = 214 + index * 40;
    const color = DOMAINS[item.domain].color;
    return `<text x="48" y="${y}" font-family="${MONO}" font-size="12" fill="#475569">#${item.number}</text>`
      + `<rect x="112" y="${y - 14}" width="72" height="20" rx="10" fill="none" stroke="${color}" stroke-opacity=".5"/>`
      + `<text x="148" y="${y}" text-anchor="middle" font-family="${MONO}" font-size="10" fill="${color}">${escapeXml(item.release)}</text>`
      + `<text x="200" y="${y}" font-family="${SANS}" font-size="15" fill="#E2E8F0">${escapeXml(fitText(item.title, 'inter', 15, 606))}</text>`;
  }).join('');
  const shownRows = Math.min(5, person.list.length);
  const more = person.list.length - shownRows;
  const sectionLabel = (x, anchor, text) => `<text x="${x}" y="128"${anchor ? ` text-anchor="${anchor}"` : ''} font-family="${MONO}" font-size="${zh ? 11 : 10}" font-weight="700" letter-spacing="${zh ? 1 : 2}" fill="#475569">${escapeXml(text)}</text>`;
  return `${base(id, primary.color, '.3')}
<rect x="0" y="40" width="${CARD_WIDTH}" height="66" fill="#000" opacity=".5"/>${months}${ticks}
<text x="48" y="128" font-family="${MONO}" font-size="10" fill="#475569">${timeline.start.slice(0, 7)}</text>
${sectionLabel(428, 'middle', copy.timeline)}
<text x="808" y="128" text-anchor="end" font-family="${MONO}" font-size="10" fill="#475569">${timeline.end.slice(0, 7)}</text>
<text x="48" y="176" font-family="${MONO}" font-size="${zh ? 13 : 11}" font-weight="700" letter-spacing="${zh ? 0.5 : 2}" fill="#94A3B8">${escapeXml(copy.built)}</text>
${rows}${more > 0 ? `<text x="48" y="${214 + shownRows * 40}" font-family="${MONO}" font-size="11" fill="#475569">${escapeXml(copy.more(more))}</text>` : ''}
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
