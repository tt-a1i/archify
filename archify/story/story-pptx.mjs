import path from 'node:path/posix';
import { constants, deflateRawSync } from 'node:zlib';
import { fitCardText } from '../renderers/shared/text-fit.mjs';
import { attr, boundsOf, erCardinality, escapeXml, memberRows, textContent, visitAst } from './component-stage.mjs';
import { BAKE_PRESETS, BAKE_THEMES, GENERATOR_DESCRIPTION, loadViewerStyles, parseColor, resolveThemeVariables } from './svg-bake.mjs';

// ZIP32, like scripts/write-deterministic-zip.mjs, but entirely in memory and
// available in a standalone Skill installation (which doesn't ship scripts/).
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(parts) {
  if (parts.size >= 0xffff) throw Error('Too many parts for a ZIP32 presentation.');
  const files = [], directory = [];
  let offset = 0;
  for (const [filename, xml] of parts) {
    const name = Buffer.from(filename);
    const data = Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml);
    // Ignore short matches, whose selection varies between Node's zlib builds.
    const compressed = deflateRawSync(data, { level: 9, memLevel: 9, strategy: constants.Z_FILTERED });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6); // UTF-8
    local.writeUInt16LE(8, 8); // Deflate
    local.writeUInt16LE(0x21, 12); // 1980-01-01 00:00
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4); // identical fields from "version needed" through "extra length"
    central.writeUInt32LE(offset, 42);
    files.push(local, name, compressed);
    directory.push(central, name);
    offset += local.length + name.length + compressed.length;
    if (offset >= 0xffffffff) throw Error('Presentation exceeds the ZIP32 size limit.');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.size, 8);
  end.writeUInt16LE(parts.size, 10);
  end.writeUInt32LE(directory.reduce((n, bytes) => n + bytes.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
}

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const OPC = 'http://schemas.openxmlformats.org/package/2006';
const NS = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}"`;
const MIME = 'application/vnd.openxmlformats-officedocument.';
const COLOR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const LINE_END_TYPES = new Set(['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow']);
const xml = value => escapeXml(String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '\uFFFD'));
const solid = color => color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : '<a:noFill/>';

function emu(pt) {
  const value = Math.round(pt * 12700);
  if (!Number.isSafeInteger(value)) throw Error('Invalid Story slide geometry.');
  return value;
}

function palette(styles, theme, preset) {
  if (!BAKE_THEMES.includes(theme) || !BAKE_PRESETS.includes(preset)) throw Error('Unknown Story theme or preset.');
  const vars = resolveThemeVariables(styles.rules, { theme, preset });
  const background = parseColor(vars.get('--bg'));
  // Composite the Viewer's translucent fills onto the actual slide background.
  const color = (key, opacity = 1) => {
    const rgba = parseColor(vars.get('--' + key));
    const alpha = rgba[3] * opacity;
    return background.slice(0, 3).map((channel, i) =>
      Math.round(channel + (rgba[i] - channel) * alpha).toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  return {
    color, bg: color('bg'), text: color('text'), muted: color('text-muted'), panel: color('panel'),
    accent: color('arrow-emphasis'), line: color('lane-stroke'),
    kind: kind => vars.has(`--${kind}-fill`) && vars.has(`--${kind}-stroke`) ? kind : 'backend',
  };
}

function themeXml(colors, preset) {
  const { color, bg, text, muted, panel, accent } = colors;
  const scheme = {
    dk1: text, lt1: bg, dk2: muted, lt2: panel, accent1: accent, accent2: color('frontend-stroke'),
    accent3: color('database-stroke'), accent4: color('cloud-stroke'), accent5: color('security-stroke'),
    accent6: color('messagebus-stroke'), hlink: color('frontend-stroke'), folHlink: color('database-stroke'),
  };
  const entries = Object.entries(scheme).map(([key, value]) => `<a:${key}><a:srgbClr val="${value}"/></a:${key}>`).join('');
  const fonts = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const lines = [1, 2, 3].map(w => `<a:ln w="${emu(w)}">${fill}<a:prstDash val="solid"/></a:ln>`).join('');
  return `<a:theme ${NS} name="Archify ${preset}"><a:themeElements>
    <a:clrScheme name="${preset}">${entries}</a:clrScheme>
    <a:fontScheme name="Archify"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme>
    <a:fmtScheme name="Archify"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst>
      <a:lnStyleLst>${lines}</a:lnStyleLst>
      <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
      <a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst>
    </a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function slideData(content = '', background, title = '') {
  const bg = background ? `<p:bg><p:bgPr>${solid(background)}<a:effectLst/></p:bgPr></p:bg>` : '';
  return `<p:cSld name="${xml(title)}">${bg}<p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    ${content}</p:spTree></p:cSld>`;
}

function packageSlides(slides, colors, preset, feedbackLinks) {
  const files = new Map(), overrides = [];
  const master = 'ppt/slideMasters/slideMaster1.xml', layout = 'ppt/slideLayouts/slideLayout1.xml';
  const notesMaster = 'ppt/notesMasters/notesMaster1.xml', theme = 'ppt/theme/theme1.xml';
  const notesTheme = 'ppt/theme/theme2.xml', tableStyles = 'ppt/tableStyles.xml';
  const presentation = 'ppt/presentation.xml';
  const clrMapOvr = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
  const txStyles = '<p:txStyles>'
    + '<p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>'
    + '<p:bodyStyle><a:lvl1pPr algn="l"><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle>'
    + '<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr><a:lvl1pPr algn="l"><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle>'
    + '</p:txStyles>';
  const defaultTextStyle = '<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>'
    + '<a:lvl1pPr algn="l"><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>'
    + '</p:defaultTextStyle>';
  // Generate paths, relationship targets and content types from the same parts.
  function relationships(owner, links) {
    const dir = path.dirname(owner);
    const entries = links.map(([type, target, namespace = OFFICE], i) =>
      `<Relationship Id="rId${i + 1}" Type="${namespace}/${type}" Target="${path.relative(dir, target)}"/>`);
    files.set(path.join(dir, '_rels', path.basename(owner) + '.rels'),
      `<Relationships xmlns="${OPC}/relationships">${entries.join('')}</Relationships>`);
  }
  function add(file, type, content, links = []) {
    const mime = type === 'theme' ? 'theme' : 'presentationml.' + type;
    overrides.push(`<Override PartName="/${file}" ContentType="${MIME}${mime}+xml"/>`);
    files.set(file, content);
    if (links.length) relationships(file, links);
  }
  const officeDocument = ['officeDocument', presentation];
  if (feedbackLinks === false) {
    relationships('', [officeDocument]);
  } else {
    const coreProps = 'docProps/core.xml';
    relationships('', [officeDocument, ['metadata/core-properties', coreProps, `${OPC}/relationships`]]);
    files.set(coreProps,
      `<cp:coreProperties xmlns:cp="${OPC}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:creator>Archify (https://archify.si)</dc:creator>`
      + `<dc:description>${GENERATOR_DESCRIPTION}</dc:description>`
      + `</cp:coreProperties>`);
    overrides.push(`<Override PartName="/${coreProps}" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`);
  }
  const links = [['slideMaster', master], ['notesMaster', notesMaster], ['presProps', 'ppt/presProps.xml'], ['viewProps', 'ppt/viewProps.xml'], ['tableStyles', tableStyles]];
  const ids = slides.map((slide, index) => {
    const file = `ppt/slides/slide${index + 1}.xml`;
    const notes = `ppt/notesSlides/notesSlide${index + 1}.xml`;
    add(file, 'slide', `<p:sld ${NS}>${slide.data}${clrMapOvr}<p:transition spd="fast"><p:fade/></p:transition></p:sld>`,
      [['slideLayout', layout], ['notesSlide', notes]]);
    add(notes, 'notesSlide', `<p:notes ${NS}>${notesData(slide.notes)}${clrMapOvr}</p:notes>`,
      [['notesMaster', notesMaster], ['slide', file]]);
    links.push(['slide', file]);
    return `<p:sldId id="${256 + index}" r:id="rId${links.length}"/>`;
  });
  add(presentation, 'presentation.main', `<p:presentation ${NS}>
    <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
    <p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>
    <p:sldIdLst>${ids.join('')}</p:sldIdLst>
    <p:sldSz cx="${emu(960)}" cy="${emu(540)}"/>
    <p:notesSz cx="${emu(540)}" cy="${emu(720)}"/>${defaultTextStyle}</p:presentation>`, links);
  add('ppt/presProps.xml', 'presProps', `<p:presentationPr ${NS}/>`);
  add('ppt/viewProps.xml', 'viewProps', `<p:viewPr ${NS}/>`);
  add(tableStyles, 'tableStyles', '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>');
  add(master, 'slideMaster', `<p:sldMaster ${NS}>${slideData('', colors.bg)}${COLOR_MAP}
    <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>${txStyles}</p:sldMaster>`,
    [['slideLayout', layout], ['theme', theme]]);
  add(layout, 'slideLayout', `<p:sldLayout ${NS} type="blank" preserve="1">${slideData()}${clrMapOvr}</p:sldLayout>`,
    [['slideMaster', master]]);
  add(notesMaster, 'notesMaster', `<p:notesMaster ${NS}>${notesData([])}${COLOR_MAP}</p:notesMaster>`, [['theme', notesTheme]]);
  const themeDoc = themeXml(colors, preset);
  add(theme, 'theme', themeDoc);
  add(notesTheme, 'theme', themeDoc);
  files.set('[Content_Types].xml', `<Types xmlns="${OPC}/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`);
  return zip(files);
}

function paragraph(text, size, color, { align = 'l', bold = false, mono = false } = {}) {
  const font = mono ? 'Courier New' : 'Arial';
  return String(text).split(/\r\n?|\n/).map(line =>
    `<a:p><a:pPr algn="${align}"><a:buNone/></a:pPr><a:r><a:rPr sz="${Math.round(size * 100)}" b="${bold ? 1 : 0}">`
    + `${solid(color)}<a:latin typeface="${font}"/></a:rPr><a:t>${xml(line)}</a:t></a:r></a:p>`).join('');
}

function transform({ x, y, width, height }, flips = '') {
  return `<a:xfrm${flips}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm>`;
}

function shape(id, name, box, {
  fill, stroke, weight = 1, dashed = false, rounded = false, geometry, rotation = 0, text, pad = 0, top = false, placeholder = '',
} = {}) {
  const rotate = rotation ? ` rot="${Math.round(rotation * 60000)}"` : '';
  const body = text ? `<p:txBody><a:bodyPr anchor="${top ? 't' : 'ctr'}" lIns="${emu(pad)}" rIns="${emu(pad)}" tIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>${text}</p:txBody>` : '';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr>`
    + `<p:spPr>${transform(box, rotate)}<a:prstGeom prst="${geometry || (rounded ? 'roundRect' : 'rect')}"><a:avLst/></a:prstGeom>${solid(fill)}`
    + `<a:ln w="${emu(weight)}">${solid(stroke)}${dashed ? '<a:prstDash val="dash"/>' : ''}</a:ln></p:spPr>${body}</p:sp>`;
}

function notesData(lines) {
  const image = shape(2, 'Slide image', { x: 36, y: 36, width: 468, height: 263.25 }, {
    placeholder: '<p:ph type="sldImg" idx="2"/>',
  });
  const body = shape(3, 'Speaker notes', { x: 36, y: 322, width: 468, height: 362 }, {
    placeholder: '<p:ph type="body" idx="1"/>', top: true,
    text: lines.map(line => paragraph(line, 12, '171717')).join('') || '<a:p/>',
  });
  return slideData(image + body, 'FFFFFF');
}

function connector(id, name, [x, y], [u, v], { color, weight, arrow, dashed, ports = '' }) {
  if (arrow && !LINE_END_TYPES.has(arrow)) throw Error(`Invalid Story connector arrow "${arrow}".`);
  const box = { x: Math.min(x, u), y: Math.min(y, v), width: Math.abs(x - u), height: Math.abs(y - v) };
  const flips = (x > u ? ' flipH="1"' : '') + (y > v ? ' flipV="1"' : '');
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvCxnSpPr>${ports}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>`
    + `<p:spPr>${transform(box, flips)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${emu(weight)}" cap="rnd">${solid(color)}`
    + `${dashed ? '<a:prstDash val="dash"/>' : ''}<a:round/>${arrow ? `<a:tailEnd type="${arrow}" w="med" len="med"/>` : ''}</a:ln></p:spPr></p:cxnSp>`;
}

// Attach matching endpoints to roundRect's standard top, left, bottom and
// right connection sites. Keep offset ports and sequence lifelines in place.
function connection(tag, id, node, [x, y]) {
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2;
  const index = [[cx, node.y], [node.x, cy], [cx, node.y + node.height], [node.x + node.width, cy]]
    .findIndex(([u, v]) => Math.abs(u - x) < 0.001 && Math.abs(v - y) < 0.001);
  return index < 0 || node.row ? '' : `<a:${tag} id="${id}" idx="${index}"/>`;
}

function units(text) {
  return Array.from(text).reduce((sum, ch) => sum + (/[^\u0000-\u02ff]/u.test(ch) ? 1 : 0.57), 0);
}

function fit(text, width, height, preferred) {
  const lengths = String(text).split(/\r\n?|\n/).map(units);
  for (let size = preferred; size > 4; size -= 0.5) {
    const rows = lengths.reduce((n, length) => n + Math.max(1, Math.ceil(length * size / width)), 0);
    if (rows * size * 1.25 <= height) return size;
  }
  return 4;
}

// Card rows and their short captions each have just one baseline. Use
// glyph-aware advances, especially for uppercase acronyms such as HTTPS.
function fitLine(text, width, height, preferred) {
  return fitCardText(text, width, Math.min(preferred, height / 1.25), 4).font;
}

function excerptLines(detail) {
  return detail.lines.map(line => {
    if (typeof line !== 'number') return line;
    const text = detail.fileLines?.[line - 1];
    if (text === undefined) throw Error(`Missing source line ${line} in ${detail.path}.`);
    return { number: line, text, emphasis: detail.highlight?.includes(line) };
  });
}

// A Story scene can contain several annotated points. Preserve all of them in
// speaker notes without splitting the scene or using the SVG caption limits.
function storyShot(base) {
  const shot = { ...base, ...base.explain };
  const annotations = shot.annotations || [];
  const views = shot.views || [];
  const notes = [shot.caption, shot.narration, shot.body, ...(shot.captions || []).map(c => c.text)];
  for (const note of annotations) {
    notes.push(note.title, note.body, note.kindExplanation, note.figureCaption, note.scopeText);
  }
  return {
    view: 'main', title: shot.headline || shot.title || shot.label,
    caption: shot.caption || shot.narration || shot.body || annotations[0]?.body,
    nodes: [...(shot.nodes || []), ...views.flatMap(v => v.nodes || []), ...annotations.map(note => note.anchor).filter(Boolean)],
    edges: [...(shot.edges || []), ...views.flatMap(v => v.edges || []), ...annotations.flatMap(note => note.relations || [])],
    details: [shot.detail, ...annotations.map(note => note.excerpt)].filter(Boolean),
    notes: [...new Set(notes.filter(Boolean))],
  };
}

// A slide shows the resulting state of beats started before the step's
// exclusive end. Staggered items can belong to different steps.
function choreographyShot(plan, step, part) {
  const { view, at, tEnd, title, body } = step;
  const within = time => time >= at && time < tEnd;
  const active = op => op.view === view && within(op.at);
  const details = plan.details.filter(d => d.view === view && d.start < tEnd && d.end > at).map(d => ({
    ...d, highlight: d.selections?.filter(s => s.at < tEnd).at(-1)?.lines ?? d.highlight,
  }));
  const metrics = plan.metrics.filter(active);
  const nodeOpacity = new Map(), edgeOpacity = new Map();
  const nodes = [
    ...plan.focus.filter(active).flatMap(op => op.nodes),
    ...details.flatMap(d => d.nodes),
    ...metrics.map(op => op.node),
    ...plan.relabel.filter(active).map(op => op.node),
  ];
  const edges = [];
  const visibility = [];
  for (const op of plan.enter) {
    if (op.view !== view) continue;
    op.nodes.forEach((id, i) => {
      const start = op.at + i * (op.stagger ?? 0.3);
      nodeOpacity.set(id, 0);
      if (within(start)) nodes.push(id);
      if (start < tEnd) visibility.push({ at: start, nodes: [id], to: 1 });
    });
  }
  for (const op of plan.connect) {
    if (op.view !== view) continue;
    op.edges.forEach((ref, i) => {
      const start = op.at + i * (op.stagger ?? 0.4);
      edgeOpacity.set(part.paths.get(ref).id, 0);
      if (within(start)) edges.push(ref);
      if (start < tEnd) visibility.push({ at: start, edges: [ref], to: 1 });
    });
  }
  visibility.push(...plan.fade.filter(op => op.view === view && op.at < tEnd));
  for (const op of visibility.sort((a, b) => a.at - b.at)) {
    for (const id of op.nodes || []) nodeOpacity.set(id, op.to);
    for (const ref of op.edges || []) edgeOpacity.set(part.paths.get(ref).id, op.to);
  }
  for (const trace of plan.traces) {
    if (trace.view === view) edges.push(...trace.edges.filter((_, i) => within(trace.times[i])));
  }
  const labels = new Map();
  const changes = plan.relabel.filter(op => op.view === view && op.at < tEnd);
  for (const transition of plan.transitions) {
    if (transition.to !== view || transition.at >= tEnd || transition.until <= at) continue;
    for (const shared of transition.shared) {
      changes.push({ ...shared, node: shared.targetId || shared.id, at: transition.at });
    }
  }
  for (const op of changes.sort((a, b) => a.at - b.at)) {
    const value = labels.get(op.node) || {};
    if (op.label) value.label = op.label;
    if (op.subtitle) value.sublabel = op.subtitle;
    labels.set(op.node, value);
  }
  const notes = [body, ...metrics.map(m => `${m.label}  ${m.before} → ${m.after}`)];
  return { view, title, caption: body, notes, details, nodes, edges, labels, nodeOpacity, edgeOpacity };
}

function svgBox(rect) {
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Number(attr(rect, key))]));
}

function validBox({ x, y, width, height }) {
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
}

function diagramFrames(elements) {
  const segments = new Map(elements.filter(el => attr(el, 'data-segment-id') !== undefined)
    .map(el => [attr(el, 'data-segment-id'), textContent(el).trim()]));
  const frames = [];
  for (const el of elements) {
    if (el.tagName !== 'rect') continue;
    const domain = attr(el.parentNode, 'data-domain-band');
    const lane = attr(el.parentNode, 'data-timeline-lane');
    const kind = attr(el, 'data-composition-frame-kind');
    if (!kind && !domain && !lane) continue;
    // A domain also contains a label mask and pill after the frame rectangle.
    if (domain && el.parentNode.childNodes.find(child => child.tagName === 'rect') !== el) continue;
    const id = attr(el, 'data-composition-frame-id') ?? domain ?? lane;
    const siblings = el.parentNode.childNodes;
    const next = siblings.slice(siblings.indexOf(el) + 1).find(item => item.tagName === 'text');
    const label = domain || attr(el, 'data-composition-frame-label') || segments.get(id)
      || (kind === 'exception-lane' ? '' : textContent(next).replace(/^(?:\d+|EX)\s*\/\s*/, ''));
    // Workflow group captions may have moved into the lane header to
    // leave the first card clear. Retain that placement in the slide.
    const caption = kind === 'group' && next && {
      x: Number(attr(next, 'x')), y: Number(attr(next, 'y')) - 10,
      width: units(label) * 9 + 4, height: 14,
    };
    frames.push({ ...svgBox(el), id, kind, label, caption });
  }
  return frames;
}

function directRoute(a, b) {
  const center = node => [node.x + node.width / 2, node.y + node.height / 2];
  const [x, y] = center(a), [u, v] = center(b);
  const dx = u - x, dy = v - y;
  const factor = node => 0.5 / Math.max(Math.abs(dx) / node.width, Math.abs(dy) / node.height, 0.001);
  return [[x + dx * factor(a), y + dy * factor(a)], [u - dx * factor(b), v - dy * factor(b)]];
}

// A draft source map has no SVG coordinates. Leave a gutter of 60 units
// between cards so edges that skip a neighbour never run behind that card.
const CARD_WIDTH = 150, CARD_HEIGHT = 60, GAP = 60;
function gridRoute(a, b, message) {
  const x = a.x + CARD_WIDTH / 2, y = a.y + CARD_HEIGHT / 2;
  const u = b.x + CARD_WIDTH / 2, v = b.y + CARD_HEIGHT / 2;
  if (message !== undefined) {
    const row = CARD_HEIGHT + (message + 1) * 42;
    return [[x, row], [u, row]];
  }
  if (a !== b && Math.abs(x - u) <= CARD_WIDTH + GAP && Math.abs(y - v) <= CARD_HEIGHT + GAP) return directRoute(a, b);
  if (y === v && x !== u) {
    const track = a.y - GAP / 3;
    return [[x, a.y], [x, track], [u, track], [u, b.y]];
  }
  if (Math.abs(y - v) === CARD_HEIGHT + GAP) {
    const direction = Math.sign(v - y);
    const start = y + direction * CARD_HEIGHT / 2;
    const track = start + direction * GAP / 3;
    const end = u + Math.sign(x - u) * CARD_WIDTH / 6;
    return [[x, start], [x, track], [end, track], [end, v - direction * CARD_HEIGHT / 2]];
  }
  const direction = Math.sign(u - x) || 1;
  const start = x + direction * CARD_WIDTH / 2;
  const lane = start + direction * GAP / 2;
  const end = y <= v ? b.y : b.y + b.height;
  const track = end + (y <= v ? -1 : 1) * GAP * 2 / 3;
  return [[start, y], [lane, y], [lane, track], [u, track], [u, end]];
}

function edgeLabelBox(points, label, sequence) {
  // Prefer a horizontal run, leaving room for the terminal arrowhead.
  const segments = points.slice(1).map(([u, v], i) => {
    const [x, y] = points[i];
    return { x: (x + u) / 2, y: (y + v) / 2, width: Math.abs(x - u) };
  });
  const mid = segments.sort((a, b) => b.width - a.width)[0];
  const width = Math.min(180, units(label) * 12 + 8, mid.width > 30 ? mid.width - 10 : 180);
  return { x: mid.x - width / 2, y: mid.y - (sequence ? 21 : 9), width, height: 18 };
}

function waterfallRow(group) {
  // The first rectangle is the entire row's hit target, not the timed span.
  const bar = group.childNodes.find(el => /\bwf-(?:span|open|solid)\b/.test(attr(el, 'class')));
  const name = group.childNodes.find(el => el.tagName === 'text' && attr(el, 'data-node-label') !== undefined);
  const duration = group.childNodes.find(el => /\bwf-num\b/.test(attr(el, 'class')));
  if (!bar || !name || !duration) return;
  return {
    bar: svgBox(bar), labelX: Number(attr(name, 'x')),
    duration: textContent(duration), durationX: Number(attr(duration, 'x')),
  };
}

function nativeRoutes(part, elements) {
  if (!part.paths?.size) return part.edges || [];
  const routes = [];
  for (const el of elements) {
    if (el.tagName !== 'path' || !attr(el, 'data-story-edge-id')) continue;
    // Sequence messages may repeat the same endpoints. The enclosing group's
    // edge key identifies each individual route, including anonymous messages.
    const key = attr(el, 'data-edge-key') ?? attr(el.parentNode, 'data-edge-key');
    const edge = part.paths.get(key === undefined ? attr(el, 'data-story-edge-id') : 'edge:' + key);
    if (!edge) continue;
    let points = attr(el, 'data-composition-points')?.split(';').filter(Boolean).map(pair => pair.split(',').map(Number));
    if (attr(el, 'class') === 'wf-guide') {
      // Waterfall tree guides are routed in the name column with M V Q H.
      const [x, y, , , bottom, , , right] = edge.d.match(/-?\d*\.?\d+/g).map(Number);
      points = [[x, y], [x, bottom], [right, bottom]];
    }
    routes.push({
      ...edge, points, label: attr(el, 'data-edge-label'),
      // Composition points always run from source to target, even when
      // the SVG reverses a shared class bus and uses marker-start.
      kind: attr(el, 'data-class-relationship'), cardinality: erCardinality(el),
      dashed: Boolean(attr(el, 'stroke-dasharray')) || attr(el, 'class') === 'a-dashed',
      arrow: Boolean(edge.marker) && part.type !== 'erd',
    });
  }
  return routes;
}

function diagramGeometry(part) {
  if (!part?.nodes?.length) throw Error('Story PowerPoint export needs diagram nodes.');
  const elements = visitAst(part.svgNode);
  const content = new Map(), edgeLabels = new Map(), ticks = [];
  const structural = ['class', 'erd'].includes(part.type) || part.edges?.some(edge => edge.ends || edge.kind);
  for (const group of elements) {
    if (group.tagName === 'text' && /\btl-tick\b/.test(attr(group, 'class'))) {
      const label = textContent(group), width = units(label) * 11 + 6;
      ticks.push({ label, x: Number(attr(group, 'x')) - width / 2, y: Number(attr(group, 'y')) - 12, width, height: 16 });
    }
    if (group.tagName !== 'g') continue;
    const node = attr(group, 'data-node-id');
    if (node) {
      const labelEl = group.childNodes.find(el => el.tagName === 'text' && attr(el, 'data-node-label') !== undefined);
      const info = {
        sublabel: attr(group, 'data-node-sublabel'),
        card: attr(group, 'data-node-card') !== undefined,
        centered: attr(labelEl, 'text-anchor') === 'middle',
      };
      if (info.card) {
        const plate = group.childNodes.find(el => el.tagName === 'rect' && attr(el, 'class') !== 'c-mask');
        info.tone = attr(plate, 'class')?.replace(/^c-/, '');
      }
      if (part.type === 'waterfall') info.row = waterfallRow(group);
      if (structural) info.rows = memberRows(group);
      if (part.type === 'timeline') {
        const time = group.childNodes.find(el => /\btl-time\b/.test(attr(el, 'class')));
        info.at = textContent(time) || attr(group, 'data-timeline-at');
      }
      content.set(node, info);
    }
    const edge = attr(group, 'data-story-edge-id');
    if (edge && attr(group, 'data-edge-label')) {
      const box = svgBox(visitAst(group).find(el => el.tagName === 'rect'));
      if (validBox(box)) edgeLabels.set(attr(group, 'data-edge-key') ?? edge, { box, text: attr(group, 'data-edge-label') });
    }
  }
  const positioned = part.nodes.every(validBox);
  const sequence = part.type === 'sequence' || part.sequence;
  const columns = sequence ? part.nodes.length : Math.ceil(Math.sqrt(part.nodes.length * 1.5));
  const nodes = part.nodes.map((node, i) => ({
    ...content.get(node.id), ...node,
    // Older source maps have only a flat list of text after the header.
    ...(structural && !node.rows && node.details ? { rows: [node.details.slice(node.details.indexOf(node.label) + 1)] } : {}),
    ...(!positioned ? {
      x: (i % columns) * (CARD_WIDTH + GAP), y: Math.floor(i / columns) * (CARD_HEIGHT + GAP),
      width: CARD_WIDTH, height: CARD_HEIGHT,
    } : {}),
  }));
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (byId.size !== nodes.length || nodes.some(node => !node.id)) throw Error('Story diagram nodes need unique IDs.');
  const frames = positioned ? (part.frames || diagramFrames(elements)).filter(validBox) : [];
  const edges = nativeRoutes(part, elements).map((edge, index) => {
    const from = byId.get(edge.from), to = byId.get(edge.to);
    if (!from || !to) throw Error(`Missing endpoint for Story edge "${edge.id}".`);
    const nativeLabel = edgeLabels.get(edge.key ?? edge.id);
    const label = edge.label || nativeLabel?.text;
    const points = !positioned ? gridRoute(from, to, sequence ? index : undefined)
      : edge.points?.length >= 2 ? edge.points : directRoute(from, to);
    if (points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) throw Error('Invalid Story connector geometry.');
    const aliases = [edge.id, `${edge.from}~${edge.to}`];
    if (edge.key !== undefined) aliases.push('edge:' + edge.key);
    let arrow = (edge.arrow ?? (edge.animated !== false)) ? 'triangle' : null;
    if (edge.ends || edge.cardinality || edge.kind) arrow = null;
    if (['dependency', 'association'].includes(edge.kind)) arrow = 'arrow';
    return {
      ...edge, points, aliases, arrow, label, box: nativeLabel?.box || (label && edgeLabelBox(points, label, sequence)),
      dashed: edge.dashed || ['dependency', 'realization'].includes(edge.kind),
    };
  });
  const boxes = [...nodes, ...frames, ...ticks];
  for (const edge of edges) {
    if (edge.box) boxes.push(edge.box);
    for (const [x, y] of edge.points) boxes.push({ x, y, width: 0, height: 0 });
  }
  return { nodes, byId, edges, frames, ticks, bounds: boundsOf(boxes), sequence };
}

// Anchor notation at the semantic endpoint, following its adjacent segment.
function endpointGlyphs(edge, points, color, background, labels) {
  for (const [i, j, end] of [[0, 1, 'from'], [-1, -2, 'to']]) {
    const [x, y] = points.at(i), [u, v] = points.at(j);
    const angle = Math.atan2(v - y, u - x);
    const box = (width, height, distance) => ({
      x: x + Math.cos(angle) * distance - width / 2, y: y + Math.sin(angle) * distance - height / 2, width, height,
    });
    const name = edge.id + ' ' + end;
    const value = edge.cardinality?.at(i);
    if (value) {
      const width = units(value) * 8 + 2;
      labels.push(['Cardinality ' + name, box(width, 10, Math.abs(u - x) > Math.abs(v - y) ? width / 2 + 1 : 6), {
        fill: background, text: paragraph(value, 8, color, { align: 'ctr' }),
      }]);
    }
    const triangle = end === 'to' && ['inheritance', 'realization'].includes(edge.kind);
    const diamond = end === 'from' && ['aggregation', 'composition'].includes(edge.kind);
    if (triangle || diamond) {
      labels.push(['Relationship ' + name, box(10, 10, 5), {
        geometry: triangle ? 'triangle' : 'diamond', rotation: angle * 180 / Math.PI - 90,
        fill: edge.kind === 'composition' ? color : background, stroke: color,
      }]);
    }
  }
}

function drawDiagram(shapes, diagram, shot, colors, area) {
  const { byId, frames, bounds, sequence, ticks } = diagram;
  const visible = id => shot.nodeOpacity?.get(id) !== 0;
  const nodes = diagram.nodes.filter(node => visible(node.id));
  const edges = diagram.edges.filter(edge => visible(edge.from) && visible(edge.to) && shot.edgeOpacity?.get(edge.id) !== 0);
  const scale = Math.min(area.width / bounds.width, area.height / bounds.height, 2.1);
  const dx = area.x + (area.width - bounds.width * scale) / 2 - bounds.x * scale;
  const dy = area.y + (area.height - bounds.height * scale) / 2 - bounds.y * scale;
  const project = ({ x, y, width, height }) => ({
    x: dx + x * scale, y: dy + y * scale, width: width * scale, height: height * scale,
  });
  const focus = new Set(shot.nodes), active = new Set();
  for (const id of shot.edges) {
    const edge = diagram.edges.find(edge => edge.aliases.includes(id));
    if (!edge) throw Error(`Unknown Story edge "${id}".`);
    active.add(edge);
    focus.add(edge.from);
    focus.add(edge.to);
  }
  for (const id of focus) if (!byId.has(id)) throw Error(`Unknown Story node "${id}".`);
  // Reserve stable node IDs before drawing the background and connectors.
  let nextId = shapes.length + 2;
  const nodeIds = new Map(nodes.map(node => [node.id, nextId++]));
  const add = (name, box, style, id = nextId++) => shapes.push(shape(id, name, box, style));
  const line = (name, start, end, style) => shapes.push(connector(nextId++, name, start, end, style));
  for (const tick of ticks) {
    add('Time axis ' + tick.label, project(tick), {
      text: paragraph(tick.label, 10.5 * scale, colors.muted, { align: 'ctr' }),
    });
  }
  for (const frame of frames) {
    const box = project(frame);
    if (frame.caption) {
      const caption = project(frame.caption);
      add(`Boundary ${frame.id}`, box, { stroke: colors.line, dashed: true });
      add(`Group label ${frame.id}`, caption, {
        text: paragraph(frame.label, fitLine(frame.label, caption.width, caption.height, 7 * scale), colors.muted, { bold: true }),
      });
      continue;
    }
    const size = fit(frame.label || '', box.width - 12, 16 * scale, Math.min(12, 10 * scale));
    add(`Boundary ${frame.id}`, box, {
      stroke: colors.line, dashed: true, top: true, pad: 6 * scale,
      text: frame.label && paragraph(frame.label, size, colors.muted, { bold: true }),
    });
  }
  if (sequence) {
    for (const node of nodes) {
      const box = project(node), x = box.x + box.width / 2;
      line(`Lifeline ${node.id}`, [x, box.y + box.height], [x, dy + (bounds.y + bounds.height) * scale],
        { color: colors.line, weight: 1, dashed: true });
    }
  }
  const labels = [];
  const isActive = edge => active.has(edge) || (!active.size && focus.has(edge.from) && focus.has(edge.to));
  // Draw highlighted paths last so shared trunks stay visible.
  for (const edge of [...edges].sort((a, b) => isActive(a) - isActive(b))) {
    const selected = isActive(edge);
    const opacity = shot.edgeOpacity?.get(edge.id) ?? 1;
    const color = selected ? colors.color('arrow-emphasis', opacity) : colors.color('arrow', opacity * (focus.size ? 0.45 : 1));
    const points = edge.points.map(([x, y]) => [dx + x * scale, dy + y * scale]);
    // Native line segments preserve the route in readers that drop custom connector geometry.
    for (let i = 1; i < points.length; i++) {
      const last = i === points.length - 1;
      let ports = '';
      if (i === 1) ports += connection('stCxn', nodeIds.get(edge.from), byId.get(edge.from), edge.points[0]);
      if (last) ports += connection('endCxn', nodeIds.get(edge.to), byId.get(edge.to), edge.points.at(-1));
      line(`Edge ${edge.id}`, points[i - 1], points[i], {
        color, weight: selected ? 2.6 : 1.15, arrow: last ? edge.arrow : null, dashed: edge.dashed, ports,
      });
    }
    if (edge.kind || edge.cardinality) endpointGlyphs(edge, points, color, colors.bg, labels);
    if (edge.label) {
      const box = project(edge.box);
      const measure = byId.get(edge.from).card ? fitLine : fit;
      const size = measure(edge.label, box.width - 2, box.height, 12);
      const ink = colors.color(selected ? 'text' : 'text-muted', opacity);
      labels.push([`Edge label ${edge.id}`, box, {
        fill: colors.bg, text: paragraph(edge.label, size, ink, { align: 'ctr', bold: selected }),
      }]);
    }
  }
  for (const label of labels) add(...label);
  for (const node of nodes) {
    const { label, sublabel } = { ...node, ...shot.labels?.get(node.id) };
    const box = project(node);
    const selected = focus.has(node.id), dim = focus.size && !selected;
    const opacity = shot.nodeOpacity?.get(node.id) ?? 1;
    const kind = colors.kind(node.tone || node.kind || node.type);
    const style = {
      fill: colors.color(kind + '-fill', opacity * (dim ? 0.22 : 1)),
      stroke: colors.color(kind + '-stroke', opacity * (dim ? 0.3 : 1)), weight: selected ? 2.8 : 1, rounded: true,
    };
    const ink = colors.color(dim ? 'text-muted' : 'text', opacity);
    if (node.row) {
      const { bar, labelX, duration, durationX } = node.row;
      add(`Node ${node.id}`, project(bar), style, nodeIds.get(node.id));
      const labelBox = project({ ...node, x: labelX, width: bar.x - labelX - 6 });
      const durationBox = project({ ...node, x: durationX, width: node.x + node.width - durationX });
      add(`Span ${node.id}`, labelBox, {
        text: paragraph(label, fit(label, labelBox.width, box.height, 13 * scale), ink, { bold: !dim }),
      });
      add(`Duration ${node.id}`, durationBox, {
        text: paragraph(duration, fit(duration, durationBox.width, box.height, 12 * scale), ink),
      });
      continue;
    }
    const pad = Math.min(6, box.width * 0.05);
    if (node.rows?.length || node.at) {
      const lines = node.rows?.map(row => row.join('  ')) || [];
      const width = box.width - 2 * pad;
      const height = box.height * 0.9 / (1 + lines.length + Number(Boolean(node.at)) + Number(Boolean(sublabel)));
      const title = label || node.id;
      const centered = { align: 'ctr' };
      const detail = value => paragraph(value, fit(value, width, height, 12), ink, centered);
      add('Node ' + node.id, box, {
        ...style, pad,
        text: (node.at ? detail(node.at) : '')
          + paragraph(title, fit(title, width, height, 16), ink, { ...centered, bold: true })
          + (sublabel ? detail(sublabel) : '')
          + lines.map(line => paragraph(line, fit(line, width, height, 12), ink)).join(''),
      }, nodeIds.get(node.id));
      continue;
    }
    const showSub = sublabel && box.height >= 24;
    // Keep each node as a single editable PowerPoint shape. Use the padded
    // column for the text and fit each card paragraph to a single line.
    const leftCard = node.card && !node.centered;
    const align = leftCard ? 'l' : 'ctr';
    const measure = leftCard ? fitLine : fit;
    // DrawingML roundRect insets its text rectangle at both corners.
    // Leave a little room for per-glyph rounding in fallback CJK fonts.
    const column = box.width - 2 * pad;
    const width = leftCard ? (column - Math.min(box.width, box.height) * 0.1) * 0.98 : column;
    const size = measure(label || node.id, width, box.height * (showSub ? 0.52 : 0.86), Math.min(19, 17 * scale));
    const text = paragraph(label || node.id, size, ink, { align, bold: !dim });
    const subLimit = Math.min(13, size * 0.82);
    const subHeight = box.height * 0.4;
    const singleSub = showSub ? measure(sublabel, width, subHeight, subLimit) : 0;
    const sub = singleSub >= 6 ? singleSub : (showSub && leftCard ? fit(sublabel, width, subHeight, subLimit) : singleSub);
    add(`Node ${node.id}`, box, {
      ...style, pad,
      text: text + (sub >= 6 ? paragraph(sublabel, sub, colors.color('text-muted', opacity), { align }) : ''),
    }, nodeIds.get(node.id));
  }
}

function shorten(text, limit) {
  const chars = Array.from(text);
  return chars.length <= limit ? text : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}

function drawSource(add, { detail, lines }, colors, width) {
  const heading = detail.title || detail.path;
  const showFile = heading !== detail.path;
  const header = 44 + (showFile ? 18 : 0) + (detail.note ? 32 : 0);
  const size = Math.min(13, (280 - header) / (lines.length * 1.35));
  const height = header + lines.length * size * 1.35 + 16;
  const x = 924 - width + 16, y = 256 - height / 2, inner = width - 32;
  add('Source panel', x - 16, y, width, height, { fill: colors.panel, stroke: colors.line });
  add('Source', x, y + 10, inner, 24, {
    text: paragraph(heading, fit(heading, inner, 24, 13), colors.text, { bold: true }),
  });
  if (showFile) add('Source file', x, y + 34, inner, 16, {
    text: paragraph(shorten(detail.path, Math.floor(inner / 6)), 10, colors.muted, { mono: true }),
  });
  if (detail.note) add('Source note', x, y + header - 39, inner, 30, {
    text: paragraph(detail.note, fit(detail.note, inner, 30, 11), colors.muted),
  });
  const code = lines.map(line => {
    const text = line.text.replace(/\t/g, '  ').slice(detail.indent || 0);
    const row = String(line.number).padStart(3) + '  ' + text;
    return paragraph(shorten(row, Math.floor(inner / (size * 0.62))), size, line.emphasis ? colors.accent : colors.text,
      { bold: line.emphasis, mono: true });
  });
  add('Code', x, y + header, inner, height - header - 8, { text: code.join(''), top: true });
}

function drawSlide(plan, shot, diagram, colors, index, count) {
  const shapes = [];
  const add = (name, x, y, width, height, style) =>
    shapes.push(shape(shapes.length + 2, name, { x, y, width, height }, style));
  const title = shot.title || plan.title || 'Archify Story';
  const series = plan.title && plan.title !== title ? plan.title : plan.badge || plan.eyebrow || 'ARCHIFY';
  add('Story', 36, 16, 772, 18, { text: paragraph(shorten(series, 90), 11, colors.muted, { bold: true }) });
  add('Slide number', 818, 16, 106, 18, { text: paragraph(`${index + 1} / ${count}`, 12, colors.muted, { align: 'r' }) });
  add('Title', 36, 34, 888, 52, {
    text: paragraph(title, fit(title, 888, 52, 29), colors.text, { bold: true }),
  });
  add('Progress track', 36, 92, 888, 2, { fill: colors.line });
  add('Progress', 36, 92, 888 * (index + 1) / count, 2, { fill: colors.accent });

  const excerpts = shot.details.map(detail => ({ detail, lines: excerptLines(detail) }));
  const [first] = excerpts;
  const width = first ? Math.min(388, Math.max(280, ...first.lines.map(line => 76 + units(line.text) * 14))) : 0;
  drawDiagram(shapes, diagram, shot, colors, { x: 40, y: 114, width: first ? 862 - width : 880, height: 284 });
  if (first) drawSource(add, first, colors, width);
  // Additional excerpts and unclipped lines are retained in the speaker notes.
  const notes = [...shot.notes];
  for (const { detail, lines } of excerpts) {
    notes.push(detail.title !== detail.path && detail.title, detail.note, detail.path, ...lines.map(line => `${line.number}  ${line.text}`));
  }
  const narration = shot.caption || plan.caption || title;
  const caption = shorten(narration, 280);
  if (!notes.some(Boolean)) notes.push(narration);
  add('Narration', 36, 424, 888, 86, {
    fill: colors.panel, stroke: colors.line, pad: 20,
    text: paragraph(caption, fit(caption, 840, 70, 19), colors.text),
  });
  add('Narration accent', 36, 424, 4, 86, { fill: colors.accent });
  return { data: slideData(shapes.join(''), colors.bg, title), notes: notes.filter(Boolean) };
}

// Supply a compiled Story with its diagram facts, or a normalized choreography
// with the validated prepareStageSvg parts keyed by view. No browser is needed.
export function buildStoryPptx({
  plan, facts, parts = { main: facts }, theme = 'light', preset = 'classic', styles = loadViewerStyles(),
  feedbackLinks = (facts ?? parts.main)?.meta?.feedback_links !== false,
}) {
  const shots = plan.shots ? plan.shots.map(storyShot) : plan.steps.map(step => choreographyShot(plan, step, parts[step.view]));
  if (!shots.length) throw Error('A presentation needs at least one Story shot.');
  const colors = palette(styles, theme, preset);
  const diagrams = new Map();
  const slides = shots.map((shot, i) => {
    if (!diagrams.has(shot.view)) diagrams.set(shot.view, diagramGeometry(parts[shot.view]));
    return drawSlide(plan, shot, diagrams.get(shot.view), colors, i, shots.length);
  });
  return packageSlides(slides, colors, preset, feedbackLinks);
}
