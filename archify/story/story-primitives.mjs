import { textUnits } from './component-stage.mjs';

export const CANVAS_WIDTH = 960;
export const CANVAS_HEIGHT = 560;
export const CAPTION_BAND_BOTTOM = 104;
export const VIEWPORT = { x: 18, y: 112, width: 924, height: 432 };
export const PLOT = { x: 38, y: 124, w: 884, h: 400 };
export const CODE_X = 530;
export const CODE_TEXT_X = CODE_X + 34;
export const CODE_Y = 144;
export const CODE_DIVIDER_X = 506;
export const CODE_WIDTH = 396;
export const CODE_FONT_FAMILY = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono CJK SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace";
export const STORY_FONT_FALLBACK = "'JetBrains Mono', system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

export function fitFontSize(text, maxWidth, preferred, minimum) {
  const units = Math.max(1, textUnits(text));
  const raw = maxWidth / units;
  return Math.max(minimum, Math.min(preferred, Math.floor(raw * 10) / 10));
}

export function fitCamera(box, area, maxScale = 2) {
  const scale = Math.min(maxScale, area.w / (box.width + 28), area.h / (box.height + 28));
  return {
    scale,
    x: area.x + area.w / 2 - (box.x + box.width / 2) * scale,
    y: area.y + area.h / 2 - (box.y + box.height / 2) * scale,
  };
}

export const formatTransform = (camera) => `translate(${camera.x.toFixed(3)}px,${camera.y.toFixed(3)}px) scale(${camera.scale.toFixed(5)})`;

function parseStyleDeclarations(styleText) {
  const decls = new Map();
  for (const part of String(styleText || '').split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    decls.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
  }
  return decls;
}

export function easedProgress(easing, progress) {
  if (progress <= 0 || progress >= 1) return progress;
  if (easing === 'step-end') return 0;
  const controls = /^cubic-bezier\(([^)]+)\)$/.exec(easing)?.[1].split(',').map(Number);
  if (!controls || controls.length !== 4 || !controls.every(Number.isFinite)) return progress;
  const curve = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (curve(mid, controls[0], controls[2]) < progress) low = mid;
    else high = mid;
  }
  return curve((low + high) / 2, controls[1], controls[3]);
}

function interpolateCssValue(prop, a, b, alpha, easing) {
  if (a === b || alpha <= 0) return a;
  if (alpha >= 1) return b;
  if (easing === 'step-end' || prop === 'marker-end') return a;
  const numA = Number(a);
  const numB = Number(b);
  if (Number.isFinite(numA) && Number.isFinite(numB)) {
    return String(Number((numA + (numB - numA) * alpha).toFixed(4)));
  }
  const pctA = /^(-?[\d.]+)%$/.exec(a);
  const pctB = /^(-?[\d.]+)%$/.exec(b);
  if (pctA && pctB) {
    return `${(Number(pctA[1]) + (Number(pctB[1]) - Number(pctA[1])) * alpha).toFixed(3)}%`;
  }
  if (prop === 'transform') {
    const numsA = a.match(/-?[\d.]+/g)?.map(Number);
    const numsB = b.match(/-?[\d.]+/g)?.map(Number);
    if (numsA && numsB && numsA.length === numsB.length && a.replace(/-?[\d.]+/g, '#') === b.replace(/-?[\d.]+/g, '#')) {
      let i = 0;
      return a.replace(/-?[\d.]+/g, () => {
        const va = numsA[i];
        const vb = numsB[i];
        i += 1;
        return Number((va + (vb - va) * alpha).toFixed(4));
      });
    }
  }
  return alpha < 0.5 ? a : b;
}

export class StoryTimeline {
  constructor(duration, iteration, theme, switchable) {
    this.duration = duration;
    this.iteration = iteration;
    this.theme = theme;
    this.root = switchable ? 'svg[data-story-switchable]' : `svg[data-theme="${theme}"][data-archify-bake]`;
    this.keyframesCss = [];
    this.tracks = new Map();
    this.index = 0;
  }

  add(selector, channel, points, ease = 'cubic-bezier(.65,0,.35,1)') {
    if (!this.tracks.has(selector)) this.tracks.set(selector, new Map());
    const channels = this.tracks.get(selector);
    const existing = channels.get(channel);
    if (!existing) {
      channels.set(channel, { points: [...points], ease });
      return;
    }
    // Preserve earlier keyframes when a later operation takes over the same channel.
    const anchor = points.find((p, idx) => idx > 0 && p.styleText !== points[0].styleText);
    const startIndex = anchor ? Math.max(0, points.indexOf(anchor) - 1) : 0;
    const anchorTime = points[startIndex].t;
    const kept = existing.points.filter((p) => p.t < anchorTime - 0.0001);
    const holdValue = kept.at(-1)?.styleText;
    const spliced = points.slice(startIndex).map((p, idx) => (idx === 0 && holdValue ? { ...p, styleText: holdValue } : p));
    existing.points = [...kept, ...spliced];
  }

  copyIdTracks(idMap) {
    for (const [selector, channels] of [...this.tracks]) {
      const mapped = selector.replace(/#([A-Za-z0-9_.:-]+)/g, (match, id) => idMap.has(id) ? `#${idMap.get(id)}` : match);
      if (mapped === selector) continue;
      for (const [channel, { points, ease }] of channels) this.add(mapped, channel, points, ease);
    }
  }

  emitCss() {
    const bindings = [];
    for (const [selector, channels] of this.tracks.entries()) {
      const anims = [];
      for (const { points, ease } of channels.values()) {
        const sorted = [...points].sort((a, b) => a.t - b.t);
        const name = `sf-${this.theme}-${this.index++}`;
        const stops = sorted.map(({ t, styleText, easing }) => {
          const pct = `${((Math.max(0, Math.min(this.duration, t)) / this.duration) * 100).toFixed(5)}%`;
          return `${pct}{${styleText};animation-timing-function:${easing || ease}}`;
        }).join('');
        this.keyframesCss.push(`@keyframes ${name}{${stops}}`);
        anims.push(`${name} ${this.duration}s linear ${this.iteration}`);
      }
      bindings.push(`${this.root} :is(${selector}){animation:${anims.join(',')}}`);
    }
    return [...this.keyframesCss, ...bindings];
  }

  // Evaluates every track at fixed timestamp `t` so static keyframe SVGs require zero animation.
  sampleCssAt(t) {
    const time = Math.max(0, Math.min(this.duration, t));
    const rules = [];
    for (const [selector, channels] of this.tracks.entries()) {
      const merged = new Map();
      for (const { points, ease } of channels.values()) {
        const sorted = [...points].sort((a, b) => a.t - b.t);
        if (!sorted.length) continue;
        let p0 = sorted[0];
        let p1 = sorted[sorted.length - 1];
        for (let i = 0; i < sorted.length - 1; i += 1) {
          if (time >= sorted[i].t && time <= sorted[i + 1].t) {
            p0 = sorted[i];
            p1 = sorted[i + 1];
            break;
          }
        }
        if (time <= sorted[0].t) p1 = p0;
        else if (time >= sorted.at(-1).t) p0 = sorted.at(-1);
        const span = p1.t - p0.t;
        const alpha = span > 0 ? Math.max(0, Math.min(1, (time - p0.t) / span)) : 1;
        const declA = parseStyleDeclarations(p0.styleText);
        const declB = parseStyleDeclarations(p1.styleText);
        const easing = p0.easing || ease;
        for (const prop of new Set([...declA.keys(), ...declB.keys()])) {
          const valA = declA.get(prop) ?? declB.get(prop);
          const valB = declB.get(prop) ?? declA.get(prop);
          merged.set(prop, interpolateCssValue(prop, valA, valB, easedProgress(easing, alpha), easing));
        }
      }
      if (merged.size) {
        rules.push(`${selector}{${[...merged.entries()].map(([k, v]) => `${k}:${v}!important`).join(';')}}`);
      }
    }
    return rules;
  }
}
