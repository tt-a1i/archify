// FREEZE & RETIREMENT CONTRACT
// This CSS-animated SVG story compiler is frozen:
// - Only P0 crash or security fixes are permitted.
// - Do NOT add new CSS pseudo-animation features or expand story-svg regression tests.
// - Delete/retire this module once ALL three triggers hold:
//   1. GitHub PR Artifacts reaches GA with default tab visibility.
//   2. `pr build` wires interactive Viewer/Story Artifacts and stays stable for >= 1 minor release.
//   3. GitLab is confirmed to require static overview images only.

import { layoutReportFromSvg } from '../renderers/shared/layout-report.mjs';
import { softwareNotices } from '../renderers/shared/software-notices.mjs';
import { assertCamoSafeSvg, loadViewerStyles, parseStylesheet, resolveThemeVariables, svgMetadata } from '../renderers/shared/svg-bake.mjs';
import {
  boundsOf, escapeCssAttr, escapeXml, textUnits,
} from '../story/component-stage.mjs';
import {
  CANVAS_HEIGHT, CANVAS_WIDTH, CAPTION_BAND_BOTTOM, PLOT, VIEWPORT,
  CODE_DIVIDER_X, CODE_FONT_FAMILY, CODE_TEXT_X, CODE_WIDTH, CODE_X, CODE_Y, STORY_FONT_FALLBACK,
  StoryTimeline, fitCamera, fitFontSize, formatTransform,
} from '../story/story-primitives.mjs';
import { failPrPack } from './errors.mjs';
import { assertNoRiskVerdict, packHasFeedbackLinks } from './markdown.mjs';
import {
  BADGE_FONT_SIZE, escapeRegex, findBalancedTag, parseAttributes,
  resolveStorySteps, upgradeSvgNodeBadges, validatePrStory,
} from './story-model.mjs';

export { resolveStorySteps, upgradeSvgNodeBadges, validatePrStory };

const LEFT_PLOT = { x: 40, y: 152, w: 422, h: 332 };
const CENTER_FOCUS = { x: 200, y: 150, w: 560, h: 360 };

// Primer Octicons git-pull-request-16 (MIT)
const PR_ICON_PATH = 'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z';
const OCTICON_NOTICE = '\n\nPrimer Octicons git-pull-request-16 icon (MIT License, GitHub, Inc.).';

function injectIntoNodeGroup(source, nodeId, markup) {
  const group = findBalancedTag(source, 'data-node-id', nodeId);
  if (!group) return null;
  return source.slice(0, group.end - 4) + markup + source.slice(group.end - 4);
}

function storyPalette(theme, preset, styles) {
  const vars = resolveThemeVariables(styles.rules, { theme, preset });
  const bg = vars.get('--bg') || (theme === 'dark' ? '#0f172a' : '#ffffff');
  const text = vars.get('--text') || (theme === 'dark' ? '#eef2f8' : '#172033');
  const muted = vars.get('--text-muted') || (theme === 'dark' ? '#a6b4c8' : '#647184');
  const accent = vars.get('--backend-stroke') || (theme === 'dark' ? '#34d399' : '#159f88');
  const amber = vars.get('--cloud-stroke') || (theme === 'dark' ? '#f3b64f' : '#ac7007');
  const removed = vars.get('--security-stroke') || (theme === 'dark' ? '#f291a4' : '#c64458');
  const line = vars.get('--lane-stroke') || vars.get('--grid') || (theme === 'dark' ? '#293548' : '#e3e8ee');
  return { bg, text, muted, accent, amber, removed, line };
}

function computeNativeContentBounds(svg, layout) {
  const boxes = [];
  const changedNodes = new Set(
    [...svg.matchAll(/<g\b[^>]*\bdata-node-id="([^"]+)"[^>]*>/g)]
      .filter((m) => /\bdata-change="(?:added|modified|removed)"/.test(m[0]))
      .map((m) => m[1]),
  );
  for (const node of layout.nodes) {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const badgeTop = changedNodes.has(node.id) ? 14 : 0;
    boxes.push({ x: node.x, y: node.y - badgeTop, width: node.width, height: node.height + badgeTop });
  }
  for (const edge of layout.edges) {
    for (const [px, py] of edge.points || []) {
      if (Number.isFinite(px) && Number.isFinite(py)) boxes.push({ x: px - 14, y: py - 14, width: 28, height: 28 });
    }
  }
  for (const match of svg.matchAll(/<rect\b([^>]*\bdata-composition-frame-kind="([^"]*)"[^>]*)>/g)) {
    const attrs = parseAttributes(match[1]);
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((k) => Number(attrs[k]));
    if ([x, y, width, height].every(Number.isFinite)) boxes.push({ x, y, width, height });
  }
  for (const match of svg.matchAll(/<g\b[^>]*\bdata-domain-band="[^"]*"[^>]*>[\s\S]*?<rect\b([^>]*)>/g)) {
    const attrs = parseAttributes(match[1]);
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((k) => Number(attrs[k]));
    if ([x, y, width, height].every(Number.isFinite)) boxes.push({ x, y: y - 10, width, height: height + 10 });
  }
  return boundsOf(boxes);
}

function stripNodeChangeBadge(markup) {
  let out = markup;
  const matches = [...out.matchAll(/<g\b[^>]*\bdata-change-badge="(?:added|modified|removed)"[^>]*>/g)];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const start = matches[i].index;
    const close = out.indexOf('</g>', start);
    if (close === -1) continue;
    const segment = out.slice(start, close + 4);
    if (/\bdata-story-node-badge=/.test(matches[i][0]) || /\bwidth="18"/.test(segment)) {
      out = out.slice(0, start) + out.slice(close + 4);
    }
  }
  return out;
}

function namespaceSubSvgIds(svg, key) {
  const ids = new Set();
  for (const match of svg.matchAll(/\sid="([^"]+)"/g)) ids.add(match[1]);
  if (!ids.size) return svg;
  return svg
    .replace(/\sid="([^"]+)"/g, (m, id) => (ids.has(id) ? ` id="${key}-${id}"` : m))
    .replace(/#([A-Za-z0-9_.:-]+)/g, (m, ref) => (ids.has(ref) ? `#${key}-${ref}` : m));
}

function scopeEmbeddedStyles(svg, key) {
  return svg.replace(/<style[^>]*>([\s\S]*?)<\/style>/g, (_, css) => {
    const clean = css.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '');
    const scoped = parseStylesheet(clean).map((rule) => {
      const decls = rule.declarations.map((d) => `${d.property}:${d.value}${d.important ? '!important' : ''}`).join(';');
      if (!decls) return '';
      const body = `[data-native-key="${key}"] :is(${rule.selector}){${decls}}`;
      return rule.media ? `${rule.media}{${body}}` : body;
    }).filter(Boolean).join('');
    return scoped ? `<style><![CDATA[${scoped}]]></style>` : '';
  });
}

function annotateEdgePaths(svg) {
  const paths = new Map();
  let tagIndex = 0;
  let out = svg.replace(/<path\b[^>]*>/g, (tag) => {
    const attrs = parseAttributes(tag);
    if (!attrs.d) return tag;
    const from = attrs['data-edge-from'] ?? attrs['data-composition-edge-from'];
    const to = attrs['data-edge-to'] ?? attrs['data-composition-edge-to'];
    const explicitId = attrs['data-edge-id'] ?? attrs['data-composition-edge-id'];
    const edgeKey = attrs['data-edge-key'];
    if (!explicitId && from === undefined && to === undefined) return tag;
    const canonicalId = explicitId || `${from}~${to}`;
    const info = { id: canonicalId, d: attrs.d, marker: attrs['marker-end'] || null, from, to, key: edgeKey };
    if (!paths.has(canonicalId)) paths.set(canonicalId, info);
    if (edgeKey !== undefined && !paths.has(`edge:${edgeKey}`)) paths.set(`edge:${edgeKey}`, info);
    if (from !== undefined && to !== undefined && !paths.has(`${from}~${to}`)) paths.set(`${from}~${to}`, info);
    tagIndex += 1;
    if (/\bdata-story-edge-id=/.test(tag)) return tag;
    const storyAttr = ` data-story-edge-id="${escapeXml(canonicalId)}" data-story-path-idx="${tagIndex}"`;
    return tag.endsWith('/>') ? `${tag.slice(0, -2)}${storyAttr}/>` : `${tag.slice(0, -1)}${storyAttr}>`;
  });
  // Also tag crossover wrapper <g> if it holds a path with data-edge-id / from~to
  out = out.replace(/<g\b([^>]*data-graph-role="automatic-crossover"[^>]*)>([\s\S]*?)<\/g>/g, (all, attrs, body) => {
    const id = /data-story-edge-id="([^"]+)"/.exec(body)?.[1];
    return id ? `<g${attrs} data-story-edge-wrap="${escapeXml(id)}">${body}</g>` : all;
  });
  return { svg: out, paths };
}

function prepareSubSvg({ view, rawSvg, nodeBadges, isZh }) {
  const layout = layoutReportFromSvg(rawSvg, view.type);
  const viewBoxMatch = rawSvg.match(/\bviewBox="([^"]+)"/);
  const viewBox = viewBoxMatch ? viewBoxMatch[1].trim().split(/[\s,]+/).map(Number) : [0, 0, ...(layout.viewBox || [800, 400])];
  let svg = rawSvg
    .replace(/<\?xml[^>]*>\s*/g, '')
    .replace(/<metadata\b[^>]*id="archify-(?:software-notices|generator)"[^>]*>[\s\S]*?<\/metadata>/g, '')
    .replace(/<rect\b[^>]*class="archify-bake-background"[^>]*\/>/g, '')
    .replace(/<rect\b[^>]*fill="url\(#grid\)"[^>]*\/>/g, '');
  svg = upgradeSvgNodeBadges(svg, view.type, { isZh, mode: nodeBadges, layout });
  const key = `native-${view.id}`;
  svg = namespaceSubSvgIds(svg, key);
  svg = scopeEmbeddedStyles(svg, key);
  const annotated = annotateEdgePaths(svg);
  svg = annotated.svg;
  const close = svg.indexOf('>');
  const openTag = svg.slice(0, close + 1)
    .replace(/\s(?:x|y|width|height)="[^"]*"/g, '')
    .replace(/>$/, ` x="${viewBox[0]}" y="${viewBox[1]}" width="${viewBox[2]}" height="${viewBox[3]}">`);
  svg = openTag + svg.slice(close + 1);
  return {
    id: view.id,
    key,
    type: view.type,
    svg,
    nodes: layout.nodes,
    edges: layout.edges,
    paths: annotated.paths,
    viewBox,
    contentBox: computeNativeContentBounds(svg, layout),
    extraBoxes: [],
  };
}

function wrapSourceLines(text, maxUnits = 27.5) {
  const rows = [];
  let remaining = String(text ?? '').replace(/\t/g, '  ');
  let first = true;
  while (textUnits(remaining) > maxUnits && remaining.length > 8) {
    let cut = 0;
    while (cut < remaining.length && textUnits(remaining.slice(0, cut + 1)) <= maxUnits) cut += 1;
    const boundary = Math.max(remaining.lastIndexOf(', ', cut), remaining.lastIndexOf(' ', cut));
    if (boundary > 8) cut = boundary + 1;
    if (cut <= 0) cut = 1;
    rows.push({ first, text: remaining.slice(0, cut) });
    first = false;
    remaining = `      ${remaining.slice(cut).trimStart()}`;
  }
  rows.push({ first, text: remaining });
  return rows;
}

function buildDetailMarkup(detail, detailModel, timeline, duration, palette) {
  const mode = detailModel?.mode || detail.mode || 'excerpt';
  const entries = detailModel?.entries || [];
  const wrapUnits = mode === 'diff' ? 26.5 : 27.5;
  const rows = [];
  for (const entry of entries) {
    for (const part of wrapSourceLines(entry.text, wrapUnits)) {
      rows.push({
        kind: entry.kind,
        oldLine: entry.oldLine,
        newLine: entry.newLine,
        displayNum: part.first ? (entry.kind === 'del' ? entry.oldLine : entry.newLine) : '',
        diffSign: mode === 'diff' && part.first ? (entry.kind === 'del' ? '−' : entry.kind === 'add' ? '+' : '') : '',
        text: part.text,
      });
    }
  }
  const font = rows.length > 14 ? 10.8 : rows.length > 10 ? 11.8 : 12.8;
  const gap = rows.length > 14 ? 19 : rows.length > 10 ? 22 : 25.5;
  const selections = detail.selections?.length
    ? detail.selections
    : [{ at: detail.start, lines: detail.highlight || [], baseLines: [] }];
  const selMatches = (sel, row) => (
    row.kind === 'del'
      ? (sel.baseLines || []).includes(row.oldLine)
      : (sel.lines || []).includes(row.newLine)
  );

  let content = `<line x1="${CODE_DIVIDER_X}" x2="${CODE_DIVIDER_X}" y1="125" y2="528" stroke="${palette.line}" stroke-width="1"/>`;
  content += `<text x="${CODE_X}" y="${CODE_Y}" font-size="${fitFontSize(detail.title, CODE_WIDTH, 15, 11)}" fill="${palette.text}" font-weight="600">${escapeXml(detail.title)}</text>`;
  if (detail.note) {
    content += `<text x="${CODE_X}" y="${CODE_Y + 25}" font-size="${fitFontSize(detail.note, CODE_WIDTH, 11.5, 9)}" fill="${palette.muted}">${escapeXml(detail.note)}</text>`;
  }

  const rowStartY = CODE_Y + (detail.note ? 66 : 44);
  const hlX = mode === 'diff' ? CODE_X + 22 : CODE_X + 29;
  const hlW = mode === 'diff' ? CODE_WIDTH - 22 : CODE_WIDTH - 29;
  const textX = mode === 'diff' ? CODE_X + 38 : CODE_TEXT_X;

  rows.forEach((row, index) => {
    const yy = rowStartY + index * gap;
    const rectTop = yy - Math.round(gap * 0.68);
    if (mode === 'diff' && (row.kind === 'del' || row.kind === 'add')) {
      const tint = row.kind === 'del' ? palette.removed : palette.accent;
      content += `<rect x="${CODE_X + 20}" y="${rectTop}" width="${CODE_WIDTH - 20}" height="${gap}" fill="${tint}" fill-opacity="0.08"/>`;
      content += `<rect x="${CODE_X + 20}" y="${rectTop}" width="2" height="${gap}" fill="${tint}" fill-opacity="0.72"/>`;
    }
    if (selections.some((sel) => selMatches(sel, row))) {
      const id = `story-source-hl-${index}`;
      const initialOpacity = selMatches(selections[0], row) ? 1 : 0;
      const hlColor = mode === 'diff' && row.kind === 'del' ? palette.removed : palette.accent;
      content += `<rect id="${id}" x="${hlX}" y="${rectTop}" width="${hlW}" height="${gap}" fill="${hlColor}" fill-opacity="${mode === 'diff' ? '0.13' : '0.1'}" style="opacity:${initialOpacity}"/>`;
      if (selections.length > 1) {
        let current = initialOpacity;
        const pts = [{ t: 0, styleText: `opacity:${current}` }];
        for (const sel of selections.slice(1)) {
          const next = selMatches(sel, row) ? 1 : 0;
          pts.push({ t: sel.at, styleText: `opacity:${current}` }, { t: Math.min(duration, sel.at + 0.45), styleText: `opacity:${next}` });
          current = next;
        }
        pts.push({ t: duration, styleText: `opacity:${current}` });
        timeline.add(`#${id}`, 'opacity', pts);
      }
    }
    if (row.displayNum !== '') content += `<text x="${CODE_X}" y="${yy}" font-size="10.5" fill="${palette.muted}">${row.displayNum}</text>`;
    if (row.diffSign) {
      const signColor = row.kind === 'del' ? palette.removed : palette.accent;
      content += `<text x="${CODE_X + 25}" y="${yy}" font-size="11.5" font-weight="700" fill="${signColor}">${row.diffSign}</text>`;
    }
    const textFill = mode === 'diff' && row.kind === 'del' ? palette.muted : palette.text;
    content += `<text x="${textX}" y="${yy}" font-size="${font}" fill="${textFill}" xml:space="preserve" style="font-family:${CODE_FONT_FAMILY};white-space:pre">${escapeXml(row.text)}</text>`;
  });

  const inAt = Math.min(duration, detail.start + 0.5);
  const inDone = Math.min(duration, detail.start + 1.5);
  const outAt = detail.end < duration ? detail.end : duration;
  const pts = [
    { t: 0, styleText: 'opacity:0;transform:translateX(22px)' },
    { t: inAt, styleText: 'opacity:0;transform:translateX(22px)' },
    { t: inDone, styleText: 'opacity:1;transform:translateX(0px)' },
    { t: outAt, styleText: 'opacity:1;transform:translateX(0px)' },
  ];
  if (detail.end < duration) {
    pts.push({ t: Math.min(duration, detail.end + 0.55), styleText: 'opacity:0;transform:translateX(12px)' });
  }
  pts.push({ t: duration, styleText: detail.end < duration ? 'opacity:0;transform:translateX(12px)' : 'opacity:1;transform:translateX(0px)' });
  timeline.add('#story-source-detail', 'motion', pts);
  return `<g id="story-source-detail" data-story-detail-mode="${mode}" style="opacity:0">${content}</g>`;
}

export function compilePrStorySvg({ story, pack, bakedViews, theme, preset = 'classic', styles = loadViewerStyles(), revisions, manifestDir }) {
  const { steps: resolvedSteps, detailModel } = validatePrStory(story, pack, { revisions, manifestDir, requireDetailSource: true });
  const duration = story.duration;
  const iteration = story.loop === false ? '2 both' : 'infinite';
  const palette = storyPalette(theme, preset, styles);
  const viewById = new Map(pack.views.map((v) => [v.id, v]));
  const storyLocale = pack.views.find((v) => v.diagram?.meta?.locale)?.diagram.meta.locale || '';

  const parts = {};
  for (const stage of story.stages) {
    const view = viewById.get(stage.view);
    const rawSvg = bakedViews.get(stage.view)?.get(theme);
    if (!rawSvg) {
      failPrPack('pr-story/missing-baked-view', 'export', `Baked ${theme} SVG for view "${stage.view}" was not generated before story compilation.`, {
        subject: { view: stage.view, theme },
        supportedFixes: [`ensure theme "${theme}" renders cleanly for view "${stage.view}"`],
      });
    }
    const viewIsZh = (view.diagram?.meta?.locale || storyLocale).toLowerCase().startsWith('zh');
    parts[stage.view] = prepareSubSvg({ view, rawSvg, nodeBadges: story.nodeBadges || 'labeled', isZh: viewIsZh });
  }

  const timeline = new StoryTimeline(duration, iteration, theme);
  const staticCss = [
    styles.fontCss,
    `svg{font-family:${STORY_FONT_FALLBACK}}`,
    `[data-native-key] [data-legend]{display:none}`,
    // A shared node can carry the after-view badge inside the before-view layer.
    ...Object.values(BADGE_FONT_SIZE).map(size => `[data-story-node-badge] text[font-size="${size}"]{font-size:${size}px!important}`),
  ];

  // Attach metric readouts directly under the node in its prepared sub-SVG.
  for (const [mi, item] of (story.metrics || []).entries()) {
    const part = parts[item.view];
    const node = part.nodes.find((n) => n.id === item.node);
    if (!node) {
      failPrPack('pr-story/unknown-node', 'views', `story metrics[${mi}] references unknown node "${item.node}" in view "${item.view}".`, {
        subject: { view: item.view, node: item.node },
        supportedFixes: ['cite a node id that renders in that view'],
      });
    }
    const x = node.x + node.width * (item.slot === 'left' ? 0.25 : item.slot === 'right' ? 0.75 : 0.5);
    const y = node.y + node.height + 24;
    const prefix = `story-measure-${item.id || `${item.view}-${item.node}-${mi}`}`;
    const afterColor = item.tone === 'neutral' ? palette.text : palette.accent;
    const beforeLabel = `${item.before}`;
    const afterLabel = `${item.before} → ${item.after}`;
    const markup = `<g id="${prefix}-before"><text x="${x}" y="${y}" font-size="11" fill="${palette.muted}" font-weight="500" text-anchor="middle">${escapeXml(item.label)}</text><text x="${x}" y="${y + 24}" font-size="20" fill="${palette.text}" font-weight="600" text-anchor="middle">${escapeXml(beforeLabel)}</text></g>`
      + `<g id="${prefix}-after" style="opacity:0"><text x="${x}" y="${y}" font-size="11" fill="${palette.muted}" font-weight="500" text-anchor="middle">${escapeXml(item.label)}</text><text x="${x}" y="${y + 24}" font-size="20" fill="${afterColor}" font-weight="650" text-anchor="middle">${escapeXml(afterLabel)}</text></g>`;
    const injected = injectIntoNodeGroup(part.svg, item.node, markup);
    if (injected) part.svg = injected;
    const transitionEnd = Math.min(duration, item.at + 0.8);
    timeline.add(`#${prefix}-before`, 'opacity', [
      { t: 0, styleText: 'opacity:1' },
      { t: item.at, styleText: 'opacity:1' },
      { t: transitionEnd, styleText: 'opacity:0' },
      { t: duration, styleText: 'opacity:0' },
    ]);
    timeline.add(`#${prefix}-after`, 'opacity', [
      { t: 0, styleText: 'opacity:0' },
      { t: item.at, styleText: 'opacity:0' },
      { t: transitionEnd, styleText: 'opacity:1' },
      { t: duration, styleText: 'opacity:1' },
    ]);
    const extraBox = { x: node.x, y: node.y, width: node.width, height: node.height + 62 };
    part.contentBox = boundsOf([part.contentBox, extraBox]);
    part.extraBoxes.push({ id: item.node, ...extraBox });
  }

  const pair = story.pair || null;
  let pairCamera = null;
  if (pair) {
    pairCamera = fitCamera(boundsOf([parts[pair.before].contentBox, parts[pair.after].contentBox]), PLOT, 1.5);
  }

  const cameras = {};
  const stageById = new Map(story.stages.map((s) => [s.view, s]));
  for (const stage of story.stages) {
    const part = parts[stage.view];
    const isPaired = pair && (stage.view === pair.before || stage.view === pair.after);
    cameras[stage.view] = isPaired ? pairCamera : fitCamera(part.contentBox, PLOT, 1.5);
  }

  // Stage visibility + shared node hiding
  const stageOpacity = {};
  for (const stage of story.stages) {
    if (pair && (stage.view === pair.before || stage.view === pair.after)) {
      if (stage.view === pair.before) {
        const outEnd = Math.min(duration, pair.at + 0.9);
        stageOpacity[stage.view] = 1;
        timeline.add(`#view-${stage.view}`, 'opacity', [
          { t: 0, styleText: 'opacity:1' },
          { t: pair.at, styleText: 'opacity:1' },
          { t: outEnd, styleText: 'opacity:0' },
          { t: duration, styleText: 'opacity:0' },
        ]);
      } else {
        const until = pair.until ?? stage.end ?? duration;
        const inEnd = Math.min(duration, pair.at + 1.15);
        stageOpacity[stage.view] = 0;
        const pts = [
          { t: 0, styleText: 'opacity:0' },
          { t: pair.at, styleText: 'opacity:0' },
          { t: inEnd, styleText: 'opacity:1' },
          { t: until, styleText: 'opacity:1' },
        ];
        if (until < duration) {
          const fadeEnd = Math.min(duration, until + 0.9);
          pts.push({ t: fadeEnd, styleText: 'opacity:0' }, { t: duration, styleText: 'opacity:0' });
        } else {
          pts.push({ t: duration, styleText: 'opacity:1' });
        }
        timeline.add(`#view-${stage.view}`, 'opacity', pts);
      }
      continue;
    }

    const start = stage.start ?? 0;
    const end = stage.end ?? duration;
    stageOpacity[stage.view] = start > 0 ? 0 : 1;
    if (start > 0 || end < duration) {
      const pts = start > 0
        ? [{ t: 0, styleText: 'opacity:0' }, { t: start, styleText: 'opacity:0' }, { t: Math.min(duration, start + 1.1), styleText: 'opacity:1' }]
        : [{ t: 0, styleText: 'opacity:1' }];
      pts.push({ t: end, styleText: 'opacity:1' });
      if (end < duration) pts.push({ t: Math.min(duration, end + 0.85), styleText: 'opacity:0' }, { t: duration, styleText: 'opacity:0' });
      else pts.push({ t: duration, styleText: 'opacity:1' });
      timeline.add(`#view-${stage.view}`, 'opacity', pts);
    }
  }

  // Camera pans from focus + detail
  const cameraMoves = Object.fromEntries(story.stages.map((s) => [s.view, [{ t: 0, camera: cameras[s.view] }]]));
  const focusOps = [
    ...(story.focus || []).map((f) => ({ ...f, kind: 'focus' })),
    ...(story.detail ? [{ view: story.detail.view, nodes: story.detail.nodes, at: story.detail.start, area: 'left', kind: 'detail' }] : []),
  ].sort((a, b) => a.at - b.at);

  for (const op of focusOps) {
    const part = parts[op.view];
    const selected = [];
    for (const nodeId of op.nodes) {
      const node = part.nodes.find((n) => n.id === nodeId);
      if (!node) {
        failPrPack('pr-story/unknown-node', 'views', `story ${op.kind} references unknown node "${nodeId}" in view "${op.view}".`, {
          subject: { view: op.view, node: nodeId },
          supportedFixes: ['cite node ids declared in that view'],
        });
      }
      selected.push({ x: node.x, y: node.y - 12, width: node.width, height: node.height + 12 });
      const extra = part.extraBoxes.find((b) => b.id === nodeId);
      if (extra) selected.push(extra);
    }
    const targetArea = op.area === 'left' ? LEFT_PLOT : CENTER_FOCUS;
    const nextCamera = fitCamera(boundsOf(selected), targetArea, 1.55);
    const prevCamera = cameraMoves[op.view].at(-1).camera;
    const panEnd = Math.min(duration, op.at + 1.45);
    if (op.at === 0 && cameraMoves[op.view].length === 1) {
      cameraMoves[op.view][0] = { t: 0, camera: nextCamera };
    } else {
      cameraMoves[op.view].push({ t: op.at, camera: prevCamera }, { t: panEnd, camera: nextCamera });
    }
  }

  for (const [viewId, points] of Object.entries(cameraMoves)) {
    if (points.length <= 1) continue;
    points.push({ t: duration, camera: points.at(-1).camera });
    timeline.add(`#camera-${viewId}`, 'transform', points.map((p) => ({ t: p.t, styleText: `transform:${formatTransform(p.camera)}` })));
  }

  // Shared pair node transitions
  const sharedLayers = [];
  const hiddenByView = new Map();
  if (pair) {
    const hiddenBefore = new Set();
    const hiddenAfter = new Set();
    hiddenByView.set(pair.before, hiddenBefore);
    hiddenByView.set(pair.after, hiddenAfter);
    const beforePart = parts[pair.before];
    const afterPart = parts[pair.after];
    const transitionDur = pair.duration ?? 1.6;
    const afterCameraLater = cameraMoves[pair.after].filter((p) => p.t > pair.at + transitionDur);

    for (const shared of pair.shared) {
      const a = beforePart.nodes.find((n) => n.id === shared.id);
      const b = afterPart.nodes.find((n) => n.id === shared.id);
      const original = findBalancedTag(beforePart.svg, 'data-node-id', shared.id);
      if (!a || !b || !original) {
        failPrPack('pr-story/unknown-node', 'views', `story.pair.shared node "${shared.id}" must exist in both "${pair.before}" and "${pair.after}".`, {
          subject: { node: shared.id, before: pair.before, after: pair.after },
          supportedFixes: ['include shared.id in both pair.before and pair.after views'],
        });
      }
      hiddenBefore.add(shared.id);
      hiddenAfter.add(shared.id);
      staticCss.push(`#view-${pair.before} [data-node-id="${escapeCssAttr(shared.id)}"]{visibility:hidden}`);
      staticCss.push(`#view-${pair.after} [data-node-id="${escapeCssAttr(shared.id)}"]{visibility:hidden}`);

      let markup = original.svg.replace(/\sid="[^"]*"/g, '');
      const openEnd = markup.indexOf('>');
      if (openEnd !== -1) {
        const cleanOpen = markup.slice(0, openEnd + 1)
          .replace(/\sdata-change-context="[^"]*"/g, '')
          .replace(/\sdata-change="(?:added|modified|removed|unchanged)"/g, '');
        markup = cleanOpen + markup.slice(openEnd + 1);
      }
      markup = stripNodeChangeBadge(markup);
      const poseFor = (camera) => {
        const scale = camera.scale * (b.width / a.width);
        return {
          scale,
          x: camera.x + (b.x + b.width / 2) * camera.scale - (a.x + a.width / 2) * scale,
          y: camera.y + (b.y + b.height / 2) * camera.scale - (a.y + a.height / 2) * scale,
        };
      };
      const midAt = Math.min(duration, pair.at + transitionDur * 0.5);
      const doneAt = Math.min(duration, pair.at + transitionDur);

      if (shared.label) {
        const tag = /<text\b[^>]*data-node-label[^>]*>/.exec(markup)?.[0] || '';
        const x = Number(/\bx="([^"]+)"/.exec(tag)?.[1] || a.x + a.width / 2);
        const y = Number(/\by="([^"]+)"/.exec(tag)?.[1] || a.y + a.height / 2 - 2);
        const fontSize = /\bfont-size="([^"]+)"/.exec(tag)?.[1] || '13';
        if (tag) {
          markup = markup.replace(tag, tag.replace(/>$/, ' data-story-shared-old-label="">'));
          timeline.add(`#story-shared-${shared.id} [data-story-shared-old-label]`, 'opacity', [
            { t: 0, styleText: 'opacity:1' }, { t: pair.at, styleText: 'opacity:1' }, { t: midAt, styleText: 'opacity:0' }, { t: duration, styleText: 'opacity:0' },
          ]);
        }
        markup = markup.replace(/<\/g>$/, `<text x="${x}" y="${y}" font-size="${fontSize}" fill="${palette.text}" font-weight="600" data-node-label="" id="story-shared-label-${shared.id}" text-anchor="middle" style="opacity:0">${escapeXml(shared.label)}</text></g>`);
        timeline.add(`#story-shared-label-${shared.id}`, 'opacity', [
          { t: 0, styleText: 'opacity:0' }, { t: midAt, styleText: 'opacity:0' }, { t: doneAt, styleText: 'opacity:1' }, { t: duration, styleText: 'opacity:1' },
        ]);
      }

      if (shared.subtitle) {
        const subTag = /<text\b[^>]*data-detail="context"[^>]*>/.exec(markup)?.[0] || '';
        const sx = Number(/\bx="([^"]+)"/.exec(subTag)?.[1] || a.x + a.width / 2);
        const sy = Number(/\by="([^"]+)"/.exec(subTag)?.[1] || a.y + a.height / 2 + 14);
        const fontSize = /\bfont-size="([^"]+)"/.exec(subTag)?.[1] || '10.5';
        markup = markup.replace(/<\/g>$/, `<text x="${sx}" y="${sy}" font-size="${fontSize}" fill="${palette.muted}" font-weight="400" id="story-shared-sub-${shared.id}" text-anchor="middle" style="opacity:0">${escapeXml(shared.subtitle)}</text></g>`);
        timeline.add(`#story-shared-${shared.id} [data-node-id="${escapeCssAttr(shared.id)}"] > text:not([data-node-label]):not(#story-shared-sub-${shared.id})`, 'opacity', [
          { t: 0, styleText: 'opacity:1' }, { t: pair.at, styleText: 'opacity:1' }, { t: doneAt, styleText: 'opacity:0' }, { t: duration, styleText: 'opacity:0' },
        ]);
        timeline.add(`#story-shared-sub-${shared.id}`, 'opacity', [
          { t: 0, styleText: 'opacity:0' }, { t: pair.at, styleText: 'opacity:0' }, { t: doneAt, styleText: 'opacity:1' }, { t: duration, styleText: 'opacity:1' },
        ]);
      }

      const targetGroup = findBalancedTag(afterPart.svg, 'data-node-id', shared.id);
      const targetState = targetGroup ? /\bdata-change="(added|modified|removed)"/.exec(targetGroup.svg.slice(0, targetGroup.svg.indexOf('>') + 1))?.[1] : null;
      const targetBadge = targetGroup && targetState
        ? ([...targetGroup.svg.matchAll(new RegExp(`<g\\b[^>]*data-change-badge="${targetState}"[^>]*>[\\s\\S]*?</g>`, 'g'))]
          .filter((m) => /\bwidth="18"|\bdata-story-node-badge=/.test(m[0]))
          .at(-1)?.[0] || null)
        : null;
      if (targetBadge && !/data-change-badge=/.test(markup)) {
        const map = `translate(${a.x} ${a.y}) scale(${(a.width / b.width).toFixed(5)}) translate(${-b.x} ${-b.y})`;
        markup = markup.replace(/<\/g>$/, `<g data-native-key="${afterPart.key}"><g id="story-shared-badge-${shared.id}" transform="${map}" style="opacity:0">${targetBadge}</g></g></g>`);
        timeline.add(`#story-shared-badge-${shared.id}`, 'opacity', [
          { t: 0, styleText: 'opacity:0' }, { t: pair.at, styleText: 'opacity:0' }, { t: doneAt, styleText: 'opacity:1' }, { t: duration, styleText: 'opacity:1' },
        ]);
      }

      sharedLayers.push(`<g data-native-key="${beforePart.key}"><g id="story-shared-${shared.id}" style="transform:${formatTransform(cameras[pair.before])};transform-origin:0 0">${markup}</g></g>`);
      const targetPose = poseFor(cameras[pair.after]);
      const movePts = [
        { t: 0, styleText: `transform:${formatTransform(cameras[pair.before])}` },
        { t: pair.at, styleText: `transform:${formatTransform(cameras[pair.before])}` },
        { t: doneAt, styleText: `transform:${formatTransform(targetPose)}` },
        ...afterCameraLater.map((p) => ({ t: p.t, styleText: `transform:${formatTransform(poseFor(p.camera))}` })),
      ];
      movePts.push({ t: duration, styleText: movePts.at(-1).styleText });
      timeline.add(`#story-shared-${shared.id}`, 'transform', movePts);

      if (pair.until && pair.until < duration) {
        const outEnd = Math.min(duration, pair.until + 0.85);
        timeline.add(`#story-shared-${shared.id}`, 'opacity', [
          { t: 0, styleText: 'opacity:1' },
          { t: pair.until, styleText: 'opacity:1' },
          { t: outEnd, styleText: 'opacity:0' },
          { t: duration, styleText: 'opacity:0' },
        ]);
      }
    }
  }

  // Relabel subtitle crossfades
  for (const [index, op] of (story.relabel || []).entries()) {
    const part = parts[op.view];
    const node = part.nodes.find((n) => n.id === op.node);
    if (!node) {
      failPrPack('pr-story/unknown-node', 'views', `story relabel[${index}] references unknown node "${op.node}" in view "${op.view}".`, {
        subject: { view: op.view, node: op.node },
        supportedFixes: ['cite an existing node id in that view'],
      });
    }
    const group = findBalancedTag(part.svg, 'data-node-id', op.node);
    const subMatch = group ? /(<text\b[^>]*data-detail="context"[^>]*>)([^<]*)(<\/text>)/.exec(group.svg) : null;
    if (!subMatch) {
      failPrPack('pr-story/unknown-node', 'views', `story relabel[${index}] node "${op.node}" has no sublabel text to relabel.`, {
        subject: { view: op.view, node: op.node },
        supportedFixes: ['give that node a sublabel or remove the relabel entry'],
      });
    }
    const oldId = `story-relabel-old-${index}`;
    const newId = `story-relabel-new-${index}`;
    const sx = Number(/\bx="([^"]+)"/.exec(subMatch[1])?.[1] || node.x + node.width / 2);
    const sy = Number(/\by="([^"]+)"/.exec(subMatch[1])?.[1] || node.y + node.height / 2 + 14);
    const updatedGroup = group.svg.replace(subMatch[0], `${subMatch[1].replace(/>$/, ` id="${oldId}">`)}${subMatch[2]}${subMatch[3]}`)
      .replace(/<\/g>$/, `<text x="${sx}" y="${sy}" font-size="11" fill="${palette.muted}" text-anchor="middle" id="${newId}" style="opacity:0">${escapeXml(op.subtitle)}</text></g>`);
    part.svg = part.svg.slice(0, group.start) + updatedGroup + part.svg.slice(group.end);
    const doneAt = Math.min(duration, op.at + 0.8);
    timeline.add(`#${oldId}`, 'opacity', [{ t: 0, styleText: 'opacity:1' }, { t: op.at, styleText: 'opacity:1' }, { t: doneAt, styleText: 'opacity:0' }, { t: duration, styleText: 'opacity:0' }]);
    timeline.add(`#${newId}`, 'opacity', [{ t: 0, styleText: 'opacity:0' }, { t: op.at, styleText: 'opacity:0' }, { t: doneAt, styleText: 'opacity:1' }, { t: duration, styleText: 'opacity:1' }]);
  }

  // Enter reveals
  for (const [oi, op] of (story.enter || []).entries()) {
    const part = parts[op.view];
    const stagger = op.stagger ?? 0.3;
    for (const [i, nodeId] of op.nodes.entries()) {
      const node = part.nodes.find((n) => n.id === nodeId);
      if (!node) {
        failPrPack('pr-story/unknown-node', 'views', `story enter[${oi}] references unknown node "${nodeId}" in view "${op.view}".`, {
          subject: { view: op.view, node: nodeId },
          supportedFixes: ['cite an existing node id in that view'],
        });
      }
      const start = Math.min(duration, op.at + i * stagger);
      const end = Math.min(duration, start + 1.05);
      const sel = `#view-${op.view} [data-node-id="${escapeCssAttr(nodeId)}"]`;
      staticCss.push(`${sel}{transform-origin:${node.x + node.width / 2}px ${node.y + node.height / 2}px}`);
      timeline.add(sel, 'opacity', [
        { t: 0, styleText: 'opacity:0' },
        { t: start, styleText: 'opacity:0' },
        { t: end, styleText: 'opacity:1' },
        { t: duration, styleText: 'opacity:1' },
      ], 'cubic-bezier(.2,.8,.25,1)');
      timeline.add(sel, 'transform', [
        { t: 0, styleText: 'transform:translateY(14px) scale(.96)' },
        { t: start, styleText: 'transform:translateY(14px) scale(.96)' },
        { t: end, styleText: 'transform:translateY(0px) scale(1)' },
        { t: duration, styleText: 'transform:translateY(0px) scale(1)' },
      ], 'cubic-bezier(.2,.8,.25,1)');
    }
  }

  // Connect stroke-dashoffset draws
  for (const [ci, op] of (story.connect || []).entries()) {
    const part = parts[op.view];
    const stagger = op.stagger ?? 0.4;
    for (const [i, edgeRef] of op.edges.entries()) {
      const route = part.paths.get(edgeRef);
      if (!route) {
        failPrPack('pr-story/unknown-edge', 'views', `story connect[${ci}] references unknown edge "${edgeRef}" in view "${op.view}".`, {
          subject: { view: op.view, edge: edgeRef },
          supportedFixes: ['pass an authored edge id or "from~to" endpoint key present in that view'],
        });
      }
      const start = Math.min(duration, op.at + i * stagger);
      const end = Math.min(duration, start + 1.1);
      const edgeKey = route.id;
      const escapedKey = escapeCssAttr(edgeKey);
      // Add pathLength="1" onto matching path(s) in this view
      part.svg = part.svg.replace(
        new RegExp(`(<path\\b[^>]*data-story-edge-id="${escapeRegex(escapeXml(edgeKey))}"[^>]*?)(/?>)`, 'g'),
        (m, open, close) => (/\bpathLength=/.test(open) ? m : `${open} pathLength="1"${close}`),
      );
      const wrapSel = `#view-${op.view} [data-story-edge-wrap="${escapedKey}"], #view-${op.view} [data-edge-id="${escapedKey}"], #view-${op.view} [data-story-edge-id="${escapedKey}"]`;
      const strokeSel = `#view-${op.view} path[data-story-edge-id="${escapedKey}"]`;
      timeline.add(wrapSel, 'opacity', [
        { t: 0, styleText: 'opacity:0' },
        { t: start, styleText: 'opacity:0' },
        { t: Math.min(duration, start + 0.15), styleText: 'opacity:1' },
        { t: duration, styleText: 'opacity:1' },
      ]);
      timeline.add(strokeSel, 'dash', [
        { t: 0, styleText: 'stroke-dasharray:1;stroke-dashoffset:1' },
        { t: start, styleText: 'stroke-dasharray:1;stroke-dashoffset:1' },
        { t: end, styleText: 'stroke-dasharray:1;stroke-dashoffset:0' },
        { t: duration, styleText: 'stroke-dasharray:1;stroke-dashoffset:0' },
      ]);
      if (route.marker) {
        timeline.add(strokeSel, 'marker', [
          { t: 0, styleText: 'marker-end:none', easing: 'step-end' },
          { t: Math.max(0, end - 0.02), styleText: 'marker-end:none', easing: 'step-end' },
          { t: end, styleText: `marker-end:${route.marker}`, easing: 'step-end' },
          { t: duration, styleText: `marker-end:${route.marker}`, easing: 'step-end' },
        ], 'step-end');
      }
    }
  }

  // Explicit fade operations
  for (const [fi, op] of (story.fade || []).entries()) {
    const part = parts[op.view];
    const doneAt = Math.min(duration, op.at + 1);
    for (const nodeId of op.nodes || []) {
      if (!part.nodes.some((n) => n.id === nodeId)) {
        failPrPack('pr-story/unknown-node', 'views', `story fade[${fi}] references unknown node "${nodeId}" in view "${op.view}".`, {
          subject: { view: op.view, node: nodeId },
          supportedFixes: ['cite node ids declared in that view'],
        });
      }
      timeline.add(`#view-${op.view} [data-node-id="${escapeCssAttr(nodeId)}"]`, 'opacity', [
        { t: 0, styleText: 'opacity:1' }, { t: op.at, styleText: 'opacity:1' }, { t: doneAt, styleText: `opacity:${op.to}` }, { t: duration, styleText: `opacity:${op.to}` },
      ]);
    }
    for (const edgeRef of op.edges || []) {
      const route = part.paths.get(edgeRef);
      if (!route) {
        failPrPack('pr-story/unknown-edge', 'views', `story fade[${fi}] references unknown edge "${edgeRef}" in view "${op.view}".`, {
          subject: { view: op.view, edge: edgeRef },
          supportedFixes: ['cite an authored edge id or "from~to" present in that view'],
        });
      }
      const ek = escapeCssAttr(route.id);
      timeline.add(`#view-${op.view} [data-story-edge-wrap="${ek}"], #view-${op.view} [data-edge-id="${ek}"], #view-${op.view} [data-story-edge-id="${ek}"]`, 'opacity', [
        { t: 0, styleText: 'opacity:1' }, { t: op.at, styleText: 'opacity:1' }, { t: doneAt, styleText: `opacity:${op.to}` }, { t: duration, styleText: `opacity:${op.to}` },
      ]);
    }
  }

  // Detail left-node + right-code reveal (fades unrelated view context while preserving focused node & its metrics)
  let detailMarkup = '';
  if (story.detail) {
    const { detail } = story;
    const part = parts[detail.view];
    const focused = new Set(detail.nodes);
    const hidden = hiddenByView.get(detail.view) || new Set();
    const fadeOutAt = Math.min(duration, detail.start + 0.95);
    const fadeBackAt = detail.end < duration ? detail.end : null;
    const addDetailFade = (selector) => {
      const pts = [{ t: 0, styleText: 'opacity:1' }, { t: detail.start, styleText: 'opacity:1' }, { t: fadeOutAt, styleText: 'opacity:0' }];
      if (fadeBackAt !== null) pts.push({ t: fadeBackAt, styleText: 'opacity:0' }, { t: Math.min(duration, fadeBackAt + 0.6), styleText: 'opacity:1' }, { t: duration, styleText: 'opacity:1' });
      else pts.push({ t: duration, styleText: 'opacity:0' });
      timeline.add(selector, 'opacity', pts);
    };
    for (const node of part.nodes) {
      if (focused.has(node.id) || hidden.has(node.id)) continue;
      addDetailFade(`#view-${detail.view} [data-node-id="${escapeCssAttr(node.id)}"]`);
    }
    const seenEdgeIds = new Set();
    for (const route of part.paths.values()) {
      if (seenEdgeIds.has(route.id)) continue;
      seenEdgeIds.add(route.id);
      if (focused.has(route.from) && focused.has(route.to)) continue;
      const ek = escapeCssAttr(route.id);
      addDetailFade(`#view-${detail.view} [data-story-edge-wrap="${ek}"], #view-${detail.view} [data-edge-id="${ek}"], #view-${detail.view} [data-story-edge-id="${ek}"]`);
    }
    addDetailFade(`#view-${detail.view} text.t-dim, #view-${detail.view} [data-graph-role="structural-frame"], #view-${detail.view} [data-domain-band]`);
    detailMarkup = buildDetailMarkup(detail, detailModel, timeline, duration, palette);
  }

  // Pure-CSS infinite offset-path tokens embedded inside their camera group so camera pans track automatically.
  const tokenMarkupByView = new Map();
  for (const [ti, trace] of (story.traces || []).entries()) {
    const part = parts[trace.view];
    const travel = trace.travel ?? 1.5;
    const hopCircles = [];
    for (let i = 0; i < trace.edges.length; i += 1) {
      const edgeRef = trace.edges[i];
      const hopStart = trace.times[i];
      const route = part.paths.get(edgeRef);
      if (!route) {
        failPrPack('pr-story/unknown-edge', 'views', `story trace[${ti}] references unknown edge "${edgeRef}" in view "${trace.view}".`, {
          subject: { view: trace.view, edge: edgeRef },
          supportedFixes: ['cite an authored edge id or "from~to" present in that view'],
        });
      }
      const tokenId = `story-token-${ti}-${i}`;
      const cleanPath = route.d.replace(/[^0-9A-Za-z.,\s+-]/g, ' ').trim();
      const hopMoveEnd = Math.min(duration, hopStart + travel);
      const nextStart = i + 1 < trace.times.length ? trace.times[i + 1] : null;
      const hopHideAt = nextStart !== null
        ? nextStart
        : Math.min(duration, trace.end ?? hopMoveEnd + 0.25);

      const opacityPts = [];
      if (i === 0 && hopStart === 0) {
        opacityPts.push({ t: 0, styleText: 'opacity:1' });
      } else {
        opacityPts.push({ t: 0, styleText: 'opacity:0' });
        if (i === 0) {
          const fadeIn = Math.max(0, hopStart - 0.25);
          if (fadeIn > 0) opacityPts.push({ t: fadeIn, styleText: 'opacity:0' });
          opacityPts.push({ t: hopStart, styleText: 'opacity:1' });
        } else {
          opacityPts.push({ t: Math.max(0, hopStart - 0.01), styleText: 'opacity:0' }, { t: hopStart, styleText: 'opacity:1' });
        }
      }
      opacityPts.push({ t: hopHideAt, styleText: 'opacity:1' });
      if (nextStart !== null) {
        opacityPts.push({ t: Math.min(duration, nextStart + 0.01), styleText: 'opacity:0' });
      } else {
        opacityPts.push({ t: Math.min(duration, hopHideAt + 0.3), styleText: 'opacity:0' });
      }
      opacityPts.push({ t: duration, styleText: 'opacity:0' });
      timeline.add(`#${tokenId}`, 'opacity', opacityPts);

      timeline.add(`#${tokenId}`, 'offsetDistance', [
        { t: 0, styleText: 'offset-distance:0%' },
        { t: hopStart, styleText: 'offset-distance:0%' },
        { t: hopMoveEnd, styleText: 'offset-distance:100%' },
        { t: duration, styleText: 'offset-distance:100%' },
      ], 'cubic-bezier(.4,0,.2,1)');

      staticCss.push(`#${tokenId}{offset-path:path("${escapeCssAttr(cleanPath)}");offset-rotate:0deg}`);
      hopCircles.push(`<circle id="${tokenId}" data-story-token="" cx="0" cy="0" r="5" fill="${palette.accent}" stroke="${palette.bg}" stroke-width="2" style="opacity:0"/>`);
    }
    const existing = tokenMarkupByView.get(trace.view) || '';
    tokenMarkupByView.set(trace.view, existing + hopCircles.join(''));
  }

  // Assemble stages inside clipped diagram viewport
  const stageLayers = [];
  for (const stage of story.stages) {
    const part = parts[stage.view];
    const tokens = tokenMarkupByView.get(stage.view) || '';
    const tokenWrap = tokens ? `<g data-story-tokens="">${tokens}</g>` : '';
    stageLayers.push(
      `<g id="view-${stage.view}" class="view-stage" data-native-key="${part.key}" style="opacity:${stageOpacity[stage.view]}">`
      + `<g id="camera-${stage.view}" style="transform:${formatTransform(cameras[stage.view])};transform-origin:0 0">${part.svg}${tokenWrap}</g></g>`,
    );
  }

  // Top caption band & countdown progress pills
  const totalSteps = resolvedSteps.length;
  const activeExtra = totalSteps > 7 ? 4 : 10;
  const pillPitch = totalSteps > 7 ? Math.floor((136 - activeExtra) / totalSteps) : 19;
  const pillW = Math.max(6, Math.min(13, pillPitch - 5));
  const activeW = pillW + activeExtra;
  const pillStartX = 930 - ((totalSteps - 1) * pillPitch + activeW);
  const headlineBudget = Math.max(240, pillStartX - 88);

  const captionLayers = resolvedSteps.map((step, index) => {
    const id = `story-caption-${index}`;
    const change = step.change || 'modified';
    const tone = change === 'added' ? palette.accent : change === 'removed' ? palette.removed : palette.text;
    const barColor = change === 'added' ? palette.accent : change === 'removed' ? palette.removed : palette.amber;
    const nextStepAt = index + 1 < totalSteps ? resolvedSteps[index + 1].at : duration;
    const end = index + 1 < totalSteps ? Math.max(step.at + 0.5, nextStepAt - 0.55) : duration;
    const headlineFont = fitFontSize(step.title, headlineBudget, 20, 14);
    const bodyFont = fitFontSize(step.body, 886, 14.5, 11.5);

    let inner = `<line x1="30" x2="30" y1="29" y2="96" stroke="${barColor}" stroke-width="2"/>`;
    inner += `<g transform="translate(44 35)" fill="${palette.muted}"><path d="${PR_ICON_PATH}"/></g>`;
    inner += `<text x="70" y="49" font-size="${headlineFont}" fill="${tone}" font-weight="650" class="caption-title">${escapeXml(step.title)}</text>`;
    inner += `<text x="44" y="79" font-size="${bodyFont}" fill="${palette.muted}" class="caption-body">${escapeXml(step.body)}</text>`;
    for (let p = 0; p < totalSteps; p += 1) {
      const px = pillStartX + p * pillPitch + (p > index ? activeExtra : 0);
      if (p === index) {
        const progId = `story-step-prog-${index}`;
        inner += `<rect x="${px}" y="41.5" width="${activeW}" height="4" rx="2" fill="${palette.line}"/>`;
        inner += `<rect id="${progId}" data-story-step-progress="${index}" x="${px}" y="41.5" width="${activeW}" height="4" rx="2" fill="${barColor}" style="transform-origin:${px}px 43.5px;transform:scaleX(0)"/>`;
        timeline.add(`#${progId}`, 'progress', [
          { t: 0, styleText: 'transform:scaleX(0)' },
          { t: step.at, styleText: 'transform:scaleX(0)' },
          { t: nextStepAt, styleText: 'transform:scaleX(1)' },
          { t: duration, styleText: 'transform:scaleX(1)' },
        ], 'linear');
      } else if (p < index) {
        inner += `<rect x="${px}" y="41.5" width="${pillW}" height="4" rx="2" fill="${palette.accent}" fill-opacity="0.48"/>`;
      } else {
        inner += `<rect x="${px}" y="41.5" width="${pillW}" height="4" rx="2" fill="${palette.line}"/>`;
      }
    }

    const pts = [];
    if (step.at === 0) {
      pts.push({ t: 0, styleText: 'opacity:1;transform:translateY(0px)' });
    } else {
      pts.push(
        { t: 0, styleText: 'opacity:0;transform:translateY(8px)' },
        { t: step.at, styleText: 'opacity:0;transform:translateY(8px)' },
        { t: Math.min(duration, step.at + 0.6), styleText: 'opacity:1;transform:translateY(0px)' },
      );
    }
    pts.push({ t: end, styleText: 'opacity:1;transform:translateY(0px)' });
    if (index + 1 < totalSteps) {
      const hiddenAt = Math.min(duration, end + 0.4);
      pts.push({ t: hiddenAt, styleText: 'opacity:0;transform:translateY(-6px)' }, { t: duration, styleText: 'opacity:0;transform:translateY(-6px)' });
    } else {
      pts.push({ t: duration, styleText: 'opacity:1;transform:translateY(0px)' });
    }
    timeline.add(`#${id}`, 'motion', pts, 'cubic-bezier(.22,.7,.2,1)');
    return `<g id="${id}" class="story-caption" style="opacity:${step.at === 0 ? 1 : 0}">${inner}</g>`;
  });

  const reducedMotionRule = '@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important}[data-story-tokens],[data-story-token]{display:none}[data-story-step-progress]{transform:scaleX(1)!important}.story-caption{opacity:0!important}.story-caption:first-of-type{opacity:1!important;transform:none!important}}';
  const css = [...staticCss, ...timeline.emitCss(), reducedMotionRule].join('\n');
  if (css.includes(']]>')) {
    throw new Error('story-svg: generated stylesheet contains forbidden CDATA terminator');
  }

  const storyTitle = story.title || pack.manifest.title;
  const storyDesc = `${storyTitle}: ${resolvedSteps.map((s) => s.title).join(' -> ')}`;
  const metadata = svgMetadata(escapeXml(softwareNotices + OCTICON_NOTICE), packHasFeedbackLinks(pack));

  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_WIDTH}" height="${CANVAS_HEIGHT}" viewBox="0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}" role="img" aria-labelledby="archify-story-title archify-story-desc" data-theme="${theme}" data-preset="${escapeXml(preset)}" data-archify-bake="story" data-story-loop="${story.loop === false ? 'finite' : 'infinite'}">`
    + `<title id="archify-story-title">${escapeXml(storyTitle)}</title>`
    + `<desc id="archify-story-desc">${escapeXml(storyDesc)}</desc>`
    + `<style><![CDATA[\n${css}\n]]></style>`
    + `<defs><clipPath id="story-diagram-viewport" clipPathUnits="userSpaceOnUse"><rect x="${VIEWPORT.x}" y="${VIEWPORT.y}" width="${VIEWPORT.width}" height="${VIEWPORT.height}"/></clipPath></defs>`
    + `<rect width="${CANVAS_WIDTH}" height="${CANVAS_HEIGHT}" fill="${palette.bg}"/>`
    + `<g data-story-layer="diagram" clip-path="url(#story-diagram-viewport)">${stageLayers.join('')}${sharedLayers.join('')}${detailMarkup}</g>`
    + `<g data-story-layer="captions">${captionLayers.join('')}</g>`
    + `${metadata}</svg>\n`;

  assertCamoSafeSvg(svg, { assert: true });
  return {
    svg,
    id: story.id || 'walkthrough',
    title: storyTitle,
    duration,
    loop: story.loop !== false,
    captionBandBottom: CAPTION_BAND_BOTTOM,
    viewportTop: VIEWPORT.y,
  };
}
