import { chartSeriesPlan } from './chart-series.mjs';
import { PeleError, detectType, parse, register, render } from './vendor/pele/core.js';
import pie from './vendor/pele/diagrams/pie.js';
import xychart from './vendor/pele/diagrams/xychart.js';
import quadrantChart from './vendor/pele/diagrams/quadrantChart.js';
import sankey from './vendor/pele/diagrams/sankey.js';
import radar from './vendor/pele/diagrams/radar.js';
import venn from './vendor/pele/diagrams/venn.js';

register(pie, xychart, quadrantChart, sankey, radar, venn);

const NATIVE = { flowchart: 'workflow or architecture', sequence: 'sequence', class: 'class', er: 'erd', state: 'lifecycle', timeline: 'timeline', gantt: 'timeline', mindmap: 'tree', treeView: 'tree' };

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

// Pele widens its label stride when one name is wider than its band and drops every name it
// skipped. A dropped name is absent from the SVG, so it cannot be recovered by styling later.
// Keep the labels Pele drew well and rebuild only the missing or crowded ones.
const CJK = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u;
// Pele decodes authored entities with this table before it draws a label. A label this module
// rebuilds has to resolve them the same way, so the table is kept in step with the vendored renderer.
const ENTITY = new Map(('amp:38,lt:60,gt:62,quot:34,apos:39,nbsp:160,iexcl:161,cent:162,pound:163,curren:164,yen:165,'
  + 'sect:167,copy:169,laquo:171,not:172,reg:174,deg:176,plusmn:177,sup2:178,sup3:179,micro:181,para:182,middot:183,'
  + 'sup1:185,raquo:187,frac14:188,frac12:189,frac34:190,iquest:191,times:215,divide:247,ndash:8211,mdash:8212,'
  + 'lsquo:8216,rsquo:8217,sbquo:8218,ldquo:8220,rdquo:8221,bdquo:8222,dagger:8224,Dagger:8225,bull:8226,hellip:8230,'
  + 'permil:8240,prime:8242,Prime:8243,lsaquo:8249,rsaquo:8250,euro:8364,trade:8482,larr:8592,uarr:8593,rarr:8594,'
  + 'darr:8595,harr:8596,lArr:8656,uArr:8657,rArr:8658,dArr:8659,hArr:8660,forall:8704,part:8706,exist:8707,empty:8709,'
  + 'nabla:8711,isin:8712,notin:8713,ni:8715,prod:8719,sum:8721,minus:8722,radic:8730,infin:8734,and:8743,or:8744,'
  + 'cap:8745,cup:8746,int:8747,there4:8756,sim:8764,cong:8773,asymp:8776,ne:8800,equiv:8801,le:8804,ge:8805,sub:8834,'
  + 'sup:8835,sube:8838,supe:8839,oplus:8853,otimes:8855,perp:8869,sdot:8901,loz:9674,spades:9824,clubs:9827,'
  + 'hearts:9829,diams:9830,check:10003,cross:10007,equals:61,colon:58,semi:59,num:35,percnt:37,lpar:40,rpar:41,'
  + 'lbrack:91,rbrack:93,lbrace:123,rbrace:125,vert:124,sol:47,bsol:92,quest:63,excl:33,ast:42,plus:43,comma:44,'
  + 'period:46,dollar:36,commat:64,grave:96,hat:94,lowbar:95,tilde:126,Alpha:913,Beta:914,Gamma:915,Delta:916,'
  + 'Epsilon:917,Zeta:918,Eta:919,Theta:920,Iota:921,Kappa:922,Lambda:923,Mu:924,Nu:925,Xi:926,Omicron:927,Pi:928,'
  + 'Rho:929,Sigma:931,Tau:932,Upsilon:933,Phi:934,Chi:935,Psi:936,Omega:937,alpha:945,beta:946,gamma:947,delta:948,'
  + 'epsilon:949,zeta:950,eta:951,theta:952,iota:953,kappa:954,lambda:955,mu:956,nu:957,xi:958,omicron:959,pi:960,'
  + 'rho:961,sigmaf:962,sigma:963,tau:964,upsilon:965,phi:966,chi:967,psi:968,omega:969')
  .split(',').map(entry => [entry.slice(0, entry.indexOf(':')), String.fromCodePoint(Number(entry.slice(entry.indexOf(':') + 1)))]));
const XML_TEXT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
// Upper bounds in em, measured at 11px on the reader font stack, plus about 0.03em. A later
// estimate must stay above the real advance, or a wide label stays horizontal and overlaps.
const ADVANCE = [
  [1.42, 'ǄǅǆǊǱǲǳЉ'],
  [1.06, 'W%ÆæŒœŴƜƢǋǢǣǶǼǽȸȹϖϢЊЖШЩЫЮ'],
  [0.92, 'Mmw@ĄĦŵƊƕƝƣǇɊΜϓϣϺМљ'],
  [0.84, 'AOQY&€ÀÁÂÃÄÅÐÒÓÔÕÖØÝĀĂďĐĜĞĠĢĲŌŎŐŶŸƉƟƠƯƱǌǍǑǞǠǦǪǬǴǺǾȀȂȌȎȡȦȪȬȮȰȲȵȺɄͶΆΌΎΑΔΘΟΥΦΨΫωώϴАЛОФЪжфщюњ'],
  [0.79, 'G'],
  [0.77, 'BCDHKNRTUVXÇÑÙÚÛÜĆĈĊČĎĤĶŃŅŇŊŔŖŘŢŤŦŨŪŬŮŰŲƁƇƏƓƔƤƲƳƷǈǓǕǗǙǛǤǨǮǷǸȐȒȔȖȚȞȠȤȻȾɅɋɌΉΏΒΗΚΛΝΠΤΧΩφψϑϒϔϗϘϠϦϪϮϰϻЂЋЌЍЎЏБВДИЙКНПСТУХЦЬЭмшы'],
  [0.7, 'ELPSZxy4#_¥ÈÉÊËÞßýÿąđĒĔĖĘĚħĹĻĽŉŚŜŞŠŷŹŻŽƀƅƆƒƘƛơƬƮưƴƵƸǥȄȆȘȢȨȳȼɃɎɏΈΓΕΖΞΡΣάαγλπσχϏϕϚϞϡϧϨϬϼϽϾϿЀЁЄЕЗРЧЯухъђћў'],
  [0.47, 'rt'], [0.55, 'fsz'], [0.32, 'ilI|'], [0.38, " j',.;:`"],
];

function eastAsian(character) {
  if (CJK.test(character)) return true;
  const code = character.codePointAt(0);
  // Hangul is as wide as Han. It stays out of the upright path, which is only Han, Hiragana, and Katakana.
  if ((code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f) || (code >= 0xac00 && code <= 0xd7a3)) return true;
  return (code >= 0x3000 && code <= 0x303f) || (code >= 0xff01 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6);
}

function emAdvance(character) {
  if (eastAsian(character)) return 1.06;
  const code = character.codePointAt(0);
  if ((code >= 0x2600 && code <= 0x27bf) || (code >= 0x1f300 && code <= 0x1faff)) return 1.42;
  const bucket = ADVANCE.find(([, letters]) => letters.includes(character));
  return bucket ? bucket[0] : 0.62;
}

const measureWidth = (line, fontSize) => [...line].reduce((total, character) => total + emAdvance(character) * fontSize, 0);

// Parsing an authored `#36;` leaves Pele's own marker in the category, so `A #36;5` arrives as
// `A ﬂ°°36¶ß5`. This mirrors the renderer's unescape, including a named entity it does not know.
const unescapeMarker = text => {
  let restored = '', copied = 0;
  for (let at = text.indexOf('ﬂ°'); at !== -1;) {
    const close = text.indexOf('¶', at + 2);
    if (close === -1) break;
    if (text[close + 1] === 'ß') {
      const numeric = text[at + 2] === '°';
      const name = text.slice(at + (numeric ? 3 : 2), close);
      const code = Number(name);
      const fallback = text.slice(at, close + 2);
      restored += text.slice(copied, at) + (numeric
        ? (code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : fallback)
        : ENTITY.get(name) ?? `&${name};`);
      copied = close + 2;
    }
    at = text.indexOf('ﬂ°', close + 1);
  }
  return copied ? restored + text.slice(copied) : text;
};

// Written labels carry authored entities, and Pele decodes them before it writes SVG text. Reading
// a parsed category back needs the same decode. Split first, though: Pele splits authored breaks
// before decoding, so escaped data text (a literal backslash-n or br tag from a data file) stays
// in one line instead of breaking where the escape used to hide the character.
function labelLines(category, fontSize) {
  const decode = line => unescapeMarker(line).replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/gu, (entity, name) => {
    if (name[0] !== '#') return ENTITY.get(name) ?? entity;
    const code = /^#[xX]/u.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
  return category.split(/\r?\n|\\n|<br\s*\/?>/u).map(line => decode(line).replace(/[ \t]+/gu, ' ').trim()).filter(Boolean)
    .map(line => ({ text: line, width: measureWidth(line, fontSize) }));
}

const xmlText = text => text.replace(/[&<>"]/gu, character => XML_TEXT[character]);
const chartNumber = value => Number(value.toFixed(2));

// The x-axis title stays where Pele put it, inside the space a diagonal label now occupies.
// Drop it below those labels. It is the last direct child of pele-axis-titles; the y-axis title
// sits in a rotate wrapper or carries writing-mode, and the labels group ends the same way, so
// the search stays inside the titles group.
function placeCategoryTitle(svg, depth, fontSize) {
  const start = svg.indexOf('<g class="pele-axis-titles"');
  if (start < 0) return { svg, depth };
  const stop = Math.min(...['<g class="pele-data-labels"', '<g class="pele-point-labels"', '<g class="pele-legend"', '</svg>']
    .map(marker => svg.indexOf(marker, start)).filter(at => at >= 0));
  const group = svg.slice(start, stop);
  const body = group.endsWith('</g>') ? group.slice(0, -4) : group;
  const nested = body.lastIndexOf('</g>');
  const tail = nested < 0 ? body : body.slice(nested + 4);
  const match = [...tail.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" text-anchor="middle">([^<]*)<\/text>/gu)].at(-1);
  if (!match || Number(match[2]) - fontSize * 0.8 >= depth) return { svg, depth };
  const y = chartNumber(depth + fontSize * 0.9);
  const at = start + (nested < 0 ? 0 : nested + 4) + match.index;
  const text = `<text x="${match[1]}" y="${y}" text-anchor="middle">${match[3]}</text>`;
  return { svg: svg.slice(0, at) + text + svg.slice(at + match[0].length), depth: y + fontSize * 0.35 };
}

const CHART_RENDER_OPTIONS = { padding: 8, fontSize: 13, links: false, images: false, config: { xyChart: { width: 480, height: 260, showDataLabel: true }, quadrantChart: { chartWidth: 400, chartHeight: 400 } } };

function uprightCjkAxisTitle(svg) {
  return svg.replace(/<g transform="translate\(([\d.-]+),([\d.-]+)\) rotate\(-90\)"><text x="0" y="[\d.-]+" text-anchor="middle">([^<]*\p{Script=Han}[^<]*)<\/text><\/g>/gu, (_, x, y, label) => `<text x="${x}" y="${y}" text-anchor="middle" writing-mode="vertical-rl">${label}</text>`);
}

// Frontmatter comes first. An init directive may share the header line, and an existing direction word is replaced.
function forceVerticalHeader(text) {
  const frontMatter = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)/u.exec(text)?.[0].length ?? 0;
  const body = text.slice(frontMatter);
  const rewritten = body.replace(/^((?:\s*%%\{[\s\S]*?\}%%)*)(\s*)(xychart(?:-beta)?)(?:[ \t]+(?:horizontal|vertical))?/mu, '$1$2$3 vertical');
  return text.slice(0, frontMatter) + rewritten;
}

// `unknown` means the header could not be checked. That still skips the vertical fitter, and it
// does not count as a horizontal chart that should grow.
function chartDirection(svg, model, text) {
  if (model?.orientation === 'horizontal') return 'horizontal';
  if (model?.orientation === 'vertical') return 'vertical';
  const pinned = forceVerticalHeader(text);
  if (pinned === text) return 'unknown';
  try {
    return uprightCjkAxisTitle(render(pinned, CHART_RENDER_OPTIONS).svg) !== svg ? 'horizontal' : 'vertical';
  } catch (error) {
    // A rewritten header that no longer parses leaves the direction unknown, so leave the chart alone.
    if (!(error instanceof PeleError)) throw error;
    return 'unknown';
  }
}

function horizontalCategoryLabels(svg) {
  const group = /<g class="pele-axis-labels"[^>]*>[\s\S]*?<\/g>/u.exec(svg);
  if (!group) return [];
  return [...group[0].matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gu)].flatMap(match => {
    const lines = [...match[2].matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(line => line[1]);
    if (lines.length) return [lines.join('')];
    return /\btext-anchor="end"/u.test(match[1]) ? [match[2]] : [];
  });
}

// Pele wraps a long label at spaces into tspan lines, so wrapped and authored lines only match
// once all whitespace is ignored.
const labelKey = text => text.replace(/\s+/gu, '');

function horizontalCategoriesFit(svg, categories) {
  const fontSize = Number(/<g class="pele-axis-labels"[^>]*\bfont-size="([\d.]+)"/u.exec(svg)?.[1]);
  if (!fontSize) return true;
  const counts = new Map();
  for (const label of horizontalCategoryLabels(svg)) {
    const key = labelKey(label);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const category of categories) {
    const mark = labelKey(labelLines(category, fontSize).map(line => xmlText(line.text)).join(''));
    if (!mark) continue;
    const have = counts.get(mark) ?? 0;
    if (have < 1) return false;
    counts.set(mark, have - 1);
  }
  return true;
}

function chartOptions(height, width) {
  return {
    ...CHART_RENDER_OPTIONS,
    config: { ...CHART_RENDER_OPTIONS.config, xyChart: { ...CHART_RENDER_OPTIONS.config.xyChart, width, height } },
  };
}

// Pele drops every Rth category once a row is shorter than the label. Its stride test uses the
// whole plot, so R times that plot is much taller than the names need. Search the shortest height
// that puts every name back. The shared 260px chart size stays in place for charts that already fit.
function renderHorizontalRoom(text, svg, categories) {
  const axis = /<path class="pele-axis" d="M[\d.-]+,([\d.-]+)V([\d.-]+)/u.exec(svg);
  const height = Number(/<svg\b[^>]*\sheight="([\d.]+)"/u.exec(svg)?.[1]);
  const width = Number(/<svg\b[^>]*\swidth="([\d.]+)"/u.exec(svg)?.[1]);
  const drawn = horizontalCategoryLabels(svg).length;
  if (!axis || !Number.isFinite(height) || !Number.isFinite(width) || drawn < 1) return null;
  const plot = Number(axis[2]) - Number(axis[1]);
  const stride = Math.ceil(categories.length / drawn);
  if (stride < 2 || !(plot > 0)) return null;
  let low = Math.ceil(height) + 1;
  let high = Math.ceil(height + (stride - 1) * plot);
  let best = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const attempt = render(text, chartOptions(mid, width));
    const next = uprightCjkAxisTitle(attempt.svg);
    if (horizontalCategoriesFit(next, categories)) {
      best = { svg: next, width: attempt.width, height: attempt.height };
      high = mid - 1;
    } else low = mid + 1;
  }
  return best;
}

// A negative horizontal bar puts its value just left of the bar tip. When the tip reaches the
// axis minimum, that value runs into the category name ending at the same x. Shift every category
// name left by the widest overlap (plus a gap) and grow the viewBox left to hold them. The
// category-axis title, rotated or upright, moves by that same distance. The value-axis title,
// category rows, bars, and positive labels keep their places, and charts with no overlap stay untouched.
function separateNegativeBarLabels(svg) {
  const axisGroup = /<g class="pele-axis-labels"[^>]*>[\s\S]*?<\/g>/u.exec(svg);
  const dataGroup = /<g class="pele-data-labels"[^>]*>[\s\S]*?<\/g>/u.exec(svg);
  if (!axisGroup || !dataGroup) return null;
  const axisFont = Number(/font-size="([\d.]+)"/u.exec(axisGroup[0])?.[1]);
  const dataFont = Number(/font-size="([\d.]+)"/u.exec(dataGroup[0])?.[1]);
  if (!axisFont || !dataFont) return null;
  const textsIn = group => [...group.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gu)]
    .map(match => {
      const lines = [...match[2].matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(line => line[1]);
      const spans = [...match[2].matchAll(/<tspan\b([^>]*)>([^<]*)<\/tspan>/gu)]
        .map(line => ({ x: Number(/\bx="([\d.-]+)"/u.exec(line[1])?.[1]), y: Number(/\by="([\d.-]+)"/u.exec(line[1])?.[1]) }));
      // A wrapped category carries x and y on its tspans only, centered as a stack.
      const x = Number(/\bx="([\d.-]+)"/u.exec(match[1])?.[1]);
      const y = Number(/\by="([\d.-]+)"/u.exec(match[1])?.[1]);
      return {
        match,
        lines,
        x: Number.isFinite(x) ? x : spans[0]?.x,
        y: Number.isFinite(y) ? y : (spans.length ? spans.reduce((total, span) => total + span.y, 0) / spans.length : NaN),
        anchor: /\btext-anchor="([^"]+)"/u.exec(match[1])?.[1],
        text: lines.join('') || match[2].replace(/<[^>]*>/gu, ''),
      };
    })
    .filter(item => Number.isFinite(item.x) && Number.isFinite(item.y));
  // Horizontal categories are end-anchored, or a middle-anchored wrapped stack; tick labels stay middle-anchored and single-line.
  const categories = textsIn(axisGroup[0]).filter(item => item.anchor === 'end' || item.lines.length);
  if (!categories.length) return null;
  const rightEdge = item => (item.anchor === 'end'
    ? item.x
    : item.x + Math.max(0, ...item.lines.map(line => measureWidth(line, axisFont))) / 2);
  let shift = 0;
  for (const label of textsIn(dataGroup[0]).filter(item => item.anchor === 'end' && item.text.trim())) {
    const category = categories.reduce((best, item) => (Math.abs(item.y - label.y) < Math.abs(best.y - label.y) ? item : best));
    const left = label.x - measureWidth(label.text, dataFont);
    shift = Math.max(shift, rightEdge(category) + 6 - left);
  }
  if (!(shift > 0)) return null;
  shift = chartNumber(shift);
  let rebuilt = '', cursor = 0;
  for (const { match } of categories) {
    rebuilt += axisGroup[0].slice(cursor, match.index);
    rebuilt += match[0].replace(/\bx="([\d.-]+)"/gu, (_, x) => `x="${chartNumber(Number(x) - shift)}"`);
    cursor = match.index + match[0].length;
  }
  rebuilt += axisGroup[0].slice(cursor);
  let next = svg.slice(0, axisGroup.index) + rebuilt + svg.slice(axisGroup.index + axisGroup[0].length);
  const box = /viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/u.exec(next);
  if (!box) return null;
  const minX = chartNumber(Number(box[1]) - shift);
  const width = chartNumber(Number(box[1]) + Number(box[3]) - minX);
  next = next.replace(/^<svg\b[^>]*>/u, tag => tag
    .replace(/viewBox="[^"]*"/u, `viewBox="${minX} ${Number(box[2])} ${width} ${Number(box[4])}"`)
    .replace(/\swidth="[^"]*"/u, ` width="${width}"`));
  const titlesAt = next.indexOf('<g class="pele-axis-titles"');
  if (titlesAt >= 0) {
    let depth = 0;
    let cursor = titlesAt;
    let titlesEnd = -1;
    while (cursor < next.length) {
      if (next.startsWith('<g', cursor)) {
        depth += 1;
        cursor += 2;
      } else if (next.startsWith('</g>', cursor)) {
        depth -= 1;
        cursor += 4;
        if (depth === 0) {
          titlesEnd = cursor;
          break;
        }
      } else cursor += 1;
    }
    if (titlesEnd > titlesAt) {
      const block = next.slice(titlesAt, titlesEnd);
      let moved = '', cursor = 0;
      for (const tag of openingTags(block)) {
        const attributes = quotedAttributes(tag.raw);
        let raw = tag.raw;
        if (attributes.has('transform')) {
          const transform = attributes.get('transform')
            .replace(/translate\(([\d.-]+),([\d.-]+)\)/gu, (_, x, y) => `translate(${chartNumber(Number(x) - shift)},${y})`);
          raw = raw.replace(/(\s)transform="[^"]*"/u, `$1transform="${transform}"`);
        }
        if (attributes.has('x') && attributes.get('text-anchor') === 'middle' && attributes.get('writing-mode') === 'vertical-rl') {
          raw = raw.replace(/(\s)x="[^"]*"/u, `$1x="${chartNumber(Number(attributes.get('x')) - shift)}"`);
        }
        moved += block.slice(cursor, tag.start) + raw;
        cursor = tag.start + tag.raw.length;
      }
      moved += block.slice(cursor);
      next = next.slice(0, titlesAt) + moved + next.slice(titlesEnd);
    }
  }
  return { svg: next, width, height: Number(box[4]) };
}

// Wide CJK names stand upright so each character stays readable; wide Latin names hang away from
// the plot. The viewBox grows downward, and grows left when a diagonal would cross the left edge.
function fitXychartCategoryLabels(svg, model, text, direction = chartDirection(svg, model, text)) {
  if (model?.xAxis?.type !== 'band' || !model.xAxis.categories?.length || direction !== 'vertical') return null;
  const group = /<g class="pele-axis-labels"[^>]*>[\s\S]*?<\/g>/u.exec(svg);
  const axis = /<path class="pele-axis" d="M([\d.-]+),[\d.-]+V([\d.-]+)M[\d.-]+,([\d.-]+)H([\d.-]+)/u.exec(svg);
  const box = /viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/u.exec(svg);
  const font = group && /font-size="([\d.]+)"/u.exec(group[0]);
  if (!group || !axis || !box || !font) return null;
  const categories = model.xAxis.categories;
  const left = Number(axis[1]), baseline = Number(axis[2]), right = Number(axis[4]);
  const fontSize = Number(font[1]);
  const lineHeight = Math.round(fontSize * 1.5);
  // Pele puts a one-line label 8px below the axis, one half line further, plus its own descent.
  const textY = baseline + 8 + lineHeight / 2 + fontSize * 0.35;
  const band = (right - left) / categories.length;
  const centers = categories.map((_, index) => left + (index + 0.5) * band);
  const drawn = [], kept = new Map(), placed = new Set();
  for (const block of group[0].matchAll(/<text\b[^>]*text-anchor="middle"[^>]*>[\s\S]*?<\/text>/gu)) {
    const anchor = Number(/<text\b[^>]*?\bx="([\d.-]+)"/u.exec(block[0])?.[1] ?? /<tspan\b[^>]*?\bx="([\d.-]+)"/u.exec(block[0])?.[1]);
    const index = Number.isFinite(anchor) ? centers.findIndex(center => Math.abs(center - anchor) < band / 2) : -1;
    drawn.push({ index, start: block.index, raw: block[0] });
    if (index >= 0) { placed.add(index); kept.set(index, block[0]); }
  }
  const labels = new Map(), replaced = new Set();
  let ink = textY + fontSize * 0.25, edge = Number(box[1]);
  categories.forEach((category, index) => {
    const lines = labelLines(category, fontSize);
    const width = Math.max(0, ...lines.map(line => line.width));
    if (width <= band && placed.has(index)) return;
    replaced.add(index);
    if (!lines.length) return;
    const x = chartNumber(centers[index]);
    const top = chartNumber(textY);
    const rows = lines.map((line, row) => `<tspan x="${x}" y="${chartNumber(textY + row * lineHeight)}">${xmlText(line.text)}</tspan>`).join('');
    if (width <= band) {
      labels.set(index, lines.length === 1 ? `<text x="${x}" y="${top}" text-anchor="middle">${xmlText(lines[0].text)}</text>` : `<text text-anchor="middle" xml:space="preserve">${rows}</text>`);
      if (lines.length > 1) ink = Math.max(ink, textY + (lines.length - 1) * lineHeight + fontSize * 0.35);
      return;
    }
    if (lines.length === 1 && CJK.test(lines[0].text)) {
      labels.set(index, `<text x="${x}" y="${baseline + 8}" text-anchor="start" writing-mode="vertical-rl">${xmlText(lines[0].text)}</text>`);
      ink = Math.max(ink, baseline + 8 + width + fontSize * 0.25);
      return;
    }
    // One text per line: a tspan stack rotated around one baseline lifts the upper line into the plot.
    const step = lineHeight * Math.SQRT2;
    const hung = lines.map((line, row) => {
      const y = chartNumber(textY + row * step);
      return `<text x="${x}" y="${y}" text-anchor="end" transform="rotate(-45 ${x} ${y})">${xmlText(line.text)}</text>`;
    });
    labels.set(index, hung.join(''));
    const reach = Math.max(...lines.map(line => line.width)) * Math.SQRT1_2;
    ink = Math.max(ink, textY + (lines.length - 1) * step + reach + fontSize * 0.25);
    // The em box crosses x=0 about half a font past the baseline projection.
    edge = Math.min(edge, centers[index] - reach - fontSize * 0.5);
  });
  if (!replaced.size) return null;
  // Category labels are written in category order so assistive tech reads them along the axis;
  // labels that still fit keep their original markup byte for byte.
  const ordered = categories.map((_, index) => (replaced.has(index) ? labels.get(index) : kept.get(index))).filter(Boolean);
  let rebuilt = '', cursor = 0;
  for (const block of drawn) {
    rebuilt += group[0].slice(cursor, block.start) + (block.index < 0 ? block.raw : '');
    cursor = block.start + block.raw.length;
  }
  const head = rebuilt + group[0].slice(cursor);
  const nextGroup = `${head.endsWith('</g>') ? head.slice(0, -4) : head}${ordered.join('')}</g>`;
  let next = svg.slice(0, group.index) + nextGroup + svg.slice(group.index + group[0].length);
  ({ svg: next, depth: ink } = placeCategoryTitle(next, ink, fontSize));
  const bottom = Math.max(Number(box[2]) + Number(box[4]), ink);
  if (bottom <= Number(box[2]) + Number(box[4]) && edge >= Number(box[1])) return { svg: next, width: Number(box[3]), height: Number(box[4]) };
  const minX = Math.floor(edge * 100) / 100;
  const width = chartNumber(Number(box[1]) + Number(box[3]) - minX);
  const height = Math.ceil(bottom);
  next = next.replace(/^<svg\b[^>]*>/u, tag => tag
    .replace(/viewBox="[^"]*"/u, `viewBox="${minX} ${Number(box[2])} ${width} ${height}"`)
    .replace(/\swidth="[^"]*"/u, ` width="${width}"`)
    .replace(/\sheight="[^"]*"/u, ` height="${height}"`));
  return { svg: next, width, height };
}

const SERIES_CLASS = new Set(['pele-series', 'pele-slice', 'pele-curve']);

function quotedAttributes(tag) {
  const attributes = new Map();
  for (const match of tag.matchAll(/([^\s=<>]+)="([^"]*)"/g)) attributes.set(match[1], match[2]);
  return attributes;
}

function openingTags(svg) {
  const tags = [];
  for (let index = 0; index < svg.length; index++) {
    if (svg[index] !== '<' || svg[index + 1] === '/' || svg[index + 1] === '!' || svg[index + 1] === '?') continue;
    let end = index + 1, quote = '';
    for (; end < svg.length; end++) {
      const character = svg[end];
      if (quote) { if (character === quote) quote = ''; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === '>') break;
    }
    if (end >= svg.length) break;
    tags.push({ start: index, raw: svg.slice(index, end + 1) });
    index = end;
  }
  return tags;
}

// Pair a named series with its legend by a stable index. data-id already matches, but a later
// legend rewrite must not break the pair. Unnamed series have no legend and stay out of this.
function annotateChartSeries(svg) {
  const legends = [], seriesById = new Map();
  let rootEnd = 0;
  for (const tag of openingTags(svg)) {
    if (!rootEnd && tag.raw.startsWith('<svg')) rootEnd = tag.start + tag.raw.length;
    const attributes = quotedAttributes(tag.raw);
    const id = attributes.get('data-id');
    if (id === undefined || attributes.has('data-chart-series')) continue;
    const tokens = new Set((attributes.get('class') || '').split(/\s+/));
    if (tokens.has('pele-legend-item')) legends.push({ tag, id });
    else if ([...tokens].some(token => SERIES_CLASS.has(token))) {
      const series = seriesById.get(id);
      if (series) series.push(tag);
      else seriesById.set(id, [tag]);
    }
  }
  const edits = [];
  const paired = new Map();
  for (const legend of legends) {
    const series = seriesById.get(legend.id);
    if (!series?.length) continue;
    let index = paired.get(legend.id);
    if (index === undefined) {
      index = String(paired.size);
      paired.set(legend.id, index);
      for (const tag of series) edits.push([tag.start, tag.raw, ` data-chart-series="${index}"`]);
    }
    // The keyboard check accepts a non-native tab stop only as a button or link.
    edits.push([legend.tag.start, legend.tag.raw, ` data-chart-series="${index}" tabindex="0" role="button"`]);
  }
  if (!paired.size || !rootEnd) return svg;
  // Hover restores its own index only while the chart has no keyboard focus. A focused legend
  // otherwise stays bright together with whatever series is under the pointer.
  const selectors = [...paired.values()].flatMap(index => [
    `svg:not(:has([data-chart-series]:focus-visible)):has([data-chart-series="${index}"]:hover) [data-chart-series="${index}"]`,
    `svg:has([data-chart-series="${index}"]:focus-visible) [data-chart-series="${index}"]`,
  ]);
  let next = svg.slice(0, rootEnd) + `<style>@media screen{${selectors.join(',')}{opacity:1}}</style>` + svg.slice(rootEnd);
  const shift = next.length - svg.length;
  for (const [start, raw, extra] of edits.sort((left, right) => right[0] - left[0])) {
    const at = start + shift;
    const replacement = raw.endsWith('/>') ? raw.slice(0, -2) + extra + '/>' : raw.slice(0, -1) + extra + '>';
    next = next.slice(0, at) + replacement + next.slice(at + raw.length);
  }
  return next;
}

/** Render a Mermaid chart to SVG, or return a located diagnostic reason. */
export function compileExplainerChart(text) {
  const type = detectType(text);
  // Waterfall measures spans in us, ms or s, so it cannot hold a project schedule.
  if (type === 'gantt') return { error: 'Mermaid gantt has no native equivalent with duration bars yet. Draw its dated milestones with the native timeline shorthand, using calendar dates (YYYY-MM-DD), which Archify validates and lets readers explore.', example: '@timeline id=...' };
  if (type && NATIVE[type]) return { error: `Mermaid ${type} is drawn with the native ${NATIVE[type]} shorthand, which Archify validates and lets readers explore.`, example: `@${NATIVE[type].split(' ')[0]} id=...` };
  try {
    const input = type === 'pie' ? pieLegend(parse(pieInput(text))) : text;
    const result = render(input, CHART_RENDER_OPTIONS);
    // A rotated CJK axis title lies on its side; vertical writing keeps the characters upright.
    let svg = uprightCjkAxisTitle(result.svg);
    let width = result.width, height = result.height;
    if (type === 'xychart') {
      // The parsed model is read only here: rendering it instead of the text changes the layout.
      const model = parse(text);
      const categories = model?.xAxis?.type === 'band' ? model.xAxis.categories : null;
      const direction = categories?.length ? chartDirection(svg, model, text) : 'vertical';
      if (direction === 'horizontal' && !horizontalCategoriesFit(svg, categories)) {
        const room = renderHorizontalRoom(text, svg, categories);
        if (room) ({ svg, width, height } = room);
      }
      if (direction === 'horizontal') {
        const separated = separateNegativeBarLabels(svg);
        if (separated) ({ svg, width, height } = separated);
      }
      const fitted = direction === 'vertical' ? fitXychartCategoryLabels(svg, model, text, direction) : null;
      if (fitted) ({ svg, width, height } = fitted);
    }
    // Category repair rewrites the SVG, so the series index is applied to the SVG readers see.
    svg = annotateChartSeries(svg);
    return { svg, width, height, type: result.type };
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
export function chartFromData(bytes, filePath, { kind, x, y, unit, orientation, series }, { quality } = {}) {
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
  const plan = chartSeriesPlan({ kind, y, orientation, series });
  if (!plan.ok) return { error: plan.message, fix: plan.example };
  if (kind === 'pie') { const values = numbers(y[0]); return { text: `pie\n${labels.map((label, index) => `  ${label.text} : ${values[index]}`).join('\n')}` }; }
  const names = y.map(column => dataLabel(column, `Series column ${JSON.stringify(column)}`));
  const invalidName = names.find(label => label.error);
  if (invalidName) return invalidName;
  const axis = unit ? dataLabel(unit, 'Chart unit') : null;
  if (axis?.error) return axis;
  return { text: `xychart-beta${plan.horizontal ? ' horizontal' : ''}\n  x-axis [${labels.map(label => label.text).join(', ')}]\n${axis ? `  y-axis ${axis.text}\n` : ''}${y.map((column, index) => `  ${plan.kinds[index]} ${names[index].text} [${numbers(column).join(', ')}]`).join('\n')}` };
}
