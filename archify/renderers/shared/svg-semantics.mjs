import { rendererEnv } from './renderer-context.mjs';
import { escapeHtml as esc, resolveLocale, translateMessage } from './i18n.mjs';

// Accessible name for the generated diagram SVG.
export function svgRootAttrEntries(meta, explicitQualityProfile, envQualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE) {
  const entries = [
    ['role', 'img'],
    ['lang', resolveLocale(meta.locale)],
    ['aria-labelledby', 'archify-diagram-title archify-diagram-description'],
    // Motion is a Viewer capability for every diagram; Live/Still controls playback.
    ['data-animation', 'trace'],
    ['data-preset', meta.visual_preset || 'classic'],
  ];
  if (meta.engineering_profile) {
    entries.push(['data-engineering-profile', String(meta.engineering_profile)]);
  }
  // 子图返回上一级：作者写在 meta.parentHref；Viewer 也会读 URL ?from= 作兜底
  // 再过一遍同目录规则，避免未走 schema 的调用把 ../ 或协议写进 SVG。
  const parentHrefRaw = meta.parentHref != null ? String(meta.parentHref).trim() : '';
  if (parentHrefRaw && isSiblingHtmlHref(parentHrefRaw)) {
    entries.push(['data-parent-href', parentHrefRaw]);
  }
  const requestedProfile = explicitQualityProfile || envQualityProfile || meta.quality_profile;
  const qualityProfile = requestedProfile === 'showcase' ? 'showcase' : 'standard';
  entries.push(['data-quality-profile', qualityProfile]);
  if (!requestedProfile) {
    entries.push(['data-quality-gates', 'advisory']);
  }
  return entries;
}

export function svgRootAttrs(meta, explicitQualityProfile, envQualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE) {
  return svgRootAttrEntries(meta, explicitQualityProfile, envQualityProfile)
    .map(([name, value]) => `${name}="${esc(value)}"`)
    .join(' ');
}

// Keep the accessible name inside the SVG so it survives standalone SVG
// export and embedding. The fixed IDs are deterministic because an Archify
// artifact intentionally contains one primary diagram SVG.
export function svgAccessibleText(meta, kind) {
  const description = meta.subtitle || translateMessage(meta.locale, `diagram.description.${kind}`);
  return `        <title id="archify-diagram-title">${esc(meta.title)}</title>\n        <desc id="archify-diagram-description">${esc(description)}</desc>`;
}

export function animateAttr(meta, kind, step) {
  // Ambient trace must finish inside the fixed six-second WebM capture. The
  // cap affects visual delay only; authored order and semantic identity stay
  // untouched in the JSON, DOM, and relationship contracts.
  const safeStep = Number.isFinite(step) && step >= 0 ? Math.min(12, Math.floor(step)) : 0;
  return ` data-animate="${kind}" style="--step:${safeStep}"`;
}

// Stable semantic hooks for the standalone HTML explorer. IDs already pass
// the schema's conservative identifier pattern; escape again at the markup
// boundary so these helpers remain safe if that contract expands later.

/**
 * 同目录 HTML 目标：文件名.html，可选 ?query / #fragment。
 * 拒绝协议、`//`、`/` 路径段和 `..`，避免跳出产物目录。
 */
export function isSiblingHtmlHref(value) {
  if (typeof value !== 'string') return false;
  const href = value.trim();
  if (!href || href.length > 512) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.html(?:\?[A-Za-z0-9._~/=&%+!?$-]*)?(?:#[A-Za-z0-9._~/=&%+!?$-]*)?$/.test(href);
}

/**
 * 规范化节点上的 drilldowns 数组，供 SVG data-node-drilldowns 与 Passport 共用。
 * 只保留同目录 .html 目标；顺序即 Passport 展示顺序，首项为 Ctrl/双击默认跳转。
 */
export function normalizeDrilldowns(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const href = entry.href != null ? String(entry.href).trim() : '';
      const label = entry.label != null ? String(entry.label).trim() : '';
      if (!href || !label || !isSiblingHtmlHref(href)) return null;
      const out = { href, label };
      if (entry.diagram_type != null && String(entry.diagram_type).trim() !== '') {
        out.diagram_type = String(entry.diagram_type).trim();
      }
      return out;
    })
    .filter(Boolean);
}

/**
 * 解析节点最终子图列表：`drilldowns` 优先；否则把节点 `href` 收成一项，label 默认用节点名。
 * 两边都写时必须忽略 href，避免作者以为简写会覆盖数组。
 */
export function resolveNodeDrilldowns(node = {}) {
  const fromArray = normalizeDrilldowns(node.drilldowns);
  if (fromArray.length) return fromArray;
  const href = node.href != null ? String(node.href).trim() : '';
  if (!isSiblingHtmlHref(href)) return [];
  const label = node.label != null && String(node.label).trim() !== ''
    ? String(node.label).trim()
    : href.replace(/\.html(?:[?#].*)?$/i, '');
  return [{ href, label }];
}

/**
 * 单目标节点包一层原生 SVG `<a>`，导出/无 Viewer JS 时单击仍能跳。
 * 多目标不包，避免浏览器把整节点当成唯一链接。
 */
export function wrapSingleChildAnchor(markup, targets) {
  if (!Array.isArray(targets) || targets.length !== 1) return markup;
  const target = targets[0];
  return `<a class="archify-drilldown-link" data-archify-drilldown="1" href="${esc(target.href)}" aria-label="${esc(target.label)}">\n        ${markup}\n        </a>`;
}

/**
 * 节点角标：提示「可下钻」。放在盒内右下，避开左上 sigil / 右上 brand。
 * 必须画进 SVG，canonical 导出后标记仍在。
 */
export function renderDrilldownMark(box) {
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y) || !Number.isFinite(box.width) || !Number.isFinite(box.height)) {
    return '';
  }
  const mx = box.x + box.width - 11;
  const my = box.y + box.height - 11;
  return `<g class="archify-drilldown-mark" data-detail="fine" transform="translate(${mx} ${my})" aria-hidden="true">
          <circle r="6" class="archify-drilldown-mark-disc"/>
          <path d="M-1.8 -1.6 L2.4 0 L-1.8 1.6" fill="none" class="archify-drilldown-mark-arrow"/>
        </g>`;
}

export function focusNodeAttrs(id, label, metadata = {}, locale) {
  const optional = [
    ['data-node-kind', metadata.kind],
    ['data-node-sublabel', metadata.sublabel],
    ['data-node-tag', metadata.tag],
    ['data-node-context', metadata.context],
    ['data-node-brand', metadata.brand],
    ['data-node-brand-id', metadata.brandId],
    ['data-node-brand-status', metadata.brandStatus],
    ['data-node-brand-source', metadata.brandSource],
  ].filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([name, value]) => ` ${name}="${esc(String(value))}"`)
    .join('');
  // 多目标下钻：JSON 写入属性；Viewer 在 Passport 列链接，Ctrl/双击走首项。
  // 单目标时同时包 <a>，所以这里仍写出数组，Alt-click / Passport 才能读到同一份契约。
  const drilldowns = resolveNodeDrilldowns({
    drilldowns: metadata.drilldowns,
    href: metadata.href,
    label,
  });
  const drilldownAttr = drilldowns.length
    ? ` data-node-drilldowns="${esc(JSON.stringify(drilldowns))}"`
    : '';
  const detail = [metadata.sublabel, metadata.context, metadata.brand]
    .filter((value) => value !== undefined && value !== null && String(value).trim() !== '')
    .join(', ');
  const aria = detail
    ? translateMessage(locale, 'node.focus.detail', { label, detail })
    : translateMessage(locale, 'node.focus', { label });
  return `id="node-${esc(id)}" data-node-id="${esc(id)}" data-node-label="${esc(label)}" tabindex="0" role="button" aria-label="${esc(aria)}" aria-pressed="false"${optional}${drilldownAttr}`;
}

// Native SVG titles preserve a compact details-on-demand fallback when the
// canonical SVG is embedded inline outside the full Archify viewer.
export function focusNodeTitle(label, metadata = {}) {
  const parts = [label, metadata.sublabel, metadata.context, metadata.tag, metadata.brand]
    .filter((value) => value !== undefined && value !== null && String(value).trim() !== '');
  return `<title>${esc(parts.join(' · '))}</title>`;
}

// Keep one full-size mask for layout and export. Read hides the bottom row
// and centers the remaining plate on the same text anchor.
export function readLabelClipAttr({ width, height }, read, offset) {
  // Move the complete label with the same read/focus switch as its pill.
  const shift = offset && (offset.x || offset.y)
    ? `;translate:calc(${offset.x}px * var(--archify-read-pill, 0)) calc(${offset.y}px * var(--archify-read-pill, 0))` : '';
  const side = Number(((width - read.width) / 2).toFixed(2));
  return ` style="--archify-read-clip:inset(0px ${side}px ${height - read.height}px round ${read.height / 2}px) fill-box${shift}"`;
}

// A connector pill redraws at the read size instead of being clipped, so its
// outline stays a complete pill. The clip above remains the fallback.
export function readLabelPillAttr({ x, y, width, height }, read) {
  const round = (value) => Number(value.toFixed(2));
  const side = round((width - read.width) / 2);
  return ` data-read-pill="" style="--archify-pill-x:${x}px;--archify-pill-y:${y}px;--archify-pill-w:${width}px;--archify-pill-h:${height}px;--archify-read-dx:${side}px;--archify-read-dh:${round(height - read.height)}px"`;
}

export function focusEdgeAttrs(from, to, label, key, id) {
  const named = label ? ` data-edge-label="${esc(label)}"` : '';
  const keyed = key !== undefined && key !== null ? ` data-edge-key="${esc(String(key))}"` : '';
  const identified = id !== undefined && id !== null && String(id).trim() !== ''
    ? ` data-edge-id="${esc(String(id))}"`
    : '';
  return `data-edge-from="${esc(from)}" data-edge-to="${esc(to)}"${named}${keyed}${identified}`;
}
