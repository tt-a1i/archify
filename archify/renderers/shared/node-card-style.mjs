// Shared card styling for the architecture and workflow renderers. Every
// preset gets the cleaner cards and label chips; blueprint keeps its drafting
// dash patterns and square corners.
const TONES = ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external'];

export const NODE_CARD_ATTR = 'data-node-ui=""';

export function nodeCardStyle() {
  const all = 'svg[data-node-ui]';
  const solid = `${all}:is([data-preset="classic"], [data-preset="signal-flow"], [data-preset="editorial"])`;
  const blueprint = `${all}[data-preset="blueprint"]`;
  const editorial = `${all}[data-preset="editorial"]`;
  const dark = `:is([data-theme="dark"] ${all}, ${all}[data-theme="dark"])`;
  const node = '[data-node-id] > rect:not(.c-mask)';
  const frameLabel = '[data-graph-role="structural-frame-label-mask"]';
  // Connector pill labels keep their own radius and tinted hairline.
  const edgeLabel = 'g[data-edge-from] > rect.c-mask:not(.c-pill)';
  return `        <style>
          ${all} ${node} { stroke-width: 1.25px; }
${TONES.map((tone) => `          ${dark} ${node}.c-${tone} { fill: color-mix(in srgb, var(--${tone}-stroke) 13%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 72%, var(--mask)); }`).join('\n')}
          ${solid} .c-region { fill: color-mix(in srgb, var(--cloud-stroke) 3%, transparent); stroke: color-mix(in srgb, var(--cloud-stroke) 42%, var(--lane-stroke)); stroke-dasharray: none; }
          ${all} .c-security-group { stroke: color-mix(in srgb, var(--security-stroke) 58%, var(--lane-stroke)); }
          ${solid} .c-security-group { stroke-dasharray: 4 3; }
          ${solid} .c-lane { stroke: var(--lane-stroke); stroke-dasharray: none; }
          ${all} ${frameLabel} { rx: 5px; fill: color-mix(in srgb, var(--cloud-stroke) 10%, var(--mask)); stroke: color-mix(in srgb, var(--cloud-stroke) 38%, var(--mask)); stroke-width: .8px; }
          ${all} [data-composition-frame-kind="security-group"] > ${frameLabel} { fill: color-mix(in srgb, var(--security-stroke) 9%, var(--mask)); stroke: color-mix(in srgb, var(--security-stroke) 36%, var(--mask)); }
          ${all} .phase-rule { opacity: .5; stroke-dasharray: none; }
          ${all} .phase-chip { stroke: var(--lane-stroke); stroke-width: .75px; }
          ${all} ${edgeLabel} { rx: 7px; stroke: var(--lane-stroke); stroke-width: .75px; }
          ${blueprint} :is(${frameLabel}, ${edgeLabel}, .phase-chip) { rx: 2px; }
          ${editorial} :is(${frameLabel}, ${edgeLabel}, .phase-chip) { rx: 3px; }
        </style>`;
}

export const GRID_CRAFT_ATTR = 'data-grid-craft=""';

// Studio visual-craft rules scoped exclusively to adaptive macro-grid
// architecture diagrams so legacy, fixed-layout, workflow, and golden SVGs
// remain byte-for-byte intact.
export function adaptiveGridStyle() {
  const root = 'svg[data-node-ui][data-grid-craft]';
  const modern = `${root}:is([data-preset="classic"], [data-preset="signal-flow"])`;
  const dark = `:is([data-theme="dark"] ${root}, ${root}[data-theme="dark"])`;
  const light = `:is([data-theme="light"] ${root}, ${root}[data-theme="light"])`;
  const darkModern = `:is([data-theme="dark"] ${modern}, ${modern}[data-theme="dark"])`;
  const lightModern = `:is([data-theme="light"] ${modern}, ${modern}[data-theme="light"])`;
  const frameLabel = '[data-graph-role="structural-frame-label-mask"]';
  const edgePill = 'g[data-edge-from] > rect.c-pill';
  return `        <style>
          ${darkModern} { --frontend-stroke: #38bdf8; --cloud-stroke: #f59e0b; --security-stroke: #fb7185; --canvas-dot: rgba(148,163,184,0.09); }
          ${root} [data-frame-tone="database"] { --cloud-stroke: var(--database-stroke); }
          ${root} [data-frame-tone="external"] { --cloud-stroke: var(--messagebus-stroke); }
          ${root} [data-frame-tone="frontend"] { --cloud-stroke: var(--frontend-stroke); }
          ${root} [data-frame-tone="security"] { --cloud-stroke: var(--security-stroke); }
          ${modern} .c-region { fill: color-mix(in srgb, var(--cloud-stroke) 3.5%, transparent); stroke: color-mix(in srgb, var(--cloud-stroke) 48%, var(--lane-stroke)); stroke-dasharray: 5 4; stroke-width: 1.15px; }
          ${modern} .c-region:is([data-frame-tone="database"], [data-frame-tone="frontend"], [data-frame-tone="security"]) { stroke: color-mix(in srgb, var(--cloud-stroke) 56%, var(--lane-stroke)); }
          ${modern} ${frameLabel} { rx: 8px; fill: color-mix(in srgb, var(--cloud-stroke) 14%, var(--mask)); stroke: color-mix(in srgb, var(--cloud-stroke) 44%, var(--mask)); stroke-width: .95px; }
          ${lightModern} ${frameLabel} { fill: color-mix(in srgb, var(--cloud-stroke) 10%, var(--mask)); stroke: color-mix(in srgb, var(--cloud-stroke) 36%, var(--mask)); }
          ${modern} [data-composition-frame-kind="security-group"] > ${frameLabel} { fill: color-mix(in srgb, var(--security-stroke) 12%, var(--mask)); stroke: color-mix(in srgb, var(--security-stroke) 42%, var(--mask)); }
${TONES.map((tone) => `          ${darkModern} [data-node-card][data-node-id] > rect.c-${tone}:not(.c-mask) { fill: color-mix(in srgb, var(--${tone}-stroke) 11%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 78%, var(--mask)); stroke-width: 1.3px; }`).join('\n')}
          ${darkModern} [data-node-card] > text[data-node-label] { fill: #f1f5f9; }
          ${darkModern} [data-node-card] > text[data-detail="context"] { fill: #a6b7cc; }
          ${root} [data-node-card] .semantic-sigil { stroke-width: 1.45; }
${TONES.map((tone) => `          ${dark} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 24%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 58%, transparent); stroke-width: 1px; vector-effect: non-scaling-stroke; }`).join('\n')}
${TONES.map((tone) => `          ${light} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 15%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 38%, transparent); stroke-width: 1px; vector-effect: non-scaling-stroke; }`).join('\n')}
          ${modern} .a-emphasis { stroke-width: 1.85px; }
          ${modern} .a-default { stroke-width: 1.25px; opacity: .88; }
          ${modern} .a-security { stroke-width: 1.55px; stroke-dasharray: 5 4; }
          ${modern} .a-dashed { stroke-width: 1.4px; stroke-dasharray: 4 4; }
          ${modern} ${edgePill} { rx: 11px; fill: color-mix(in srgb, var(--mask) 94%, var(--bg)); stroke: var(--arrow); stroke-width: .95px; stroke-opacity: .56; }
          ${modern} ${edgePill}[data-pill-multiline] { rx: 8px; fill: color-mix(in srgb, var(--mask) 94%, var(--bg)); stroke: var(--arrow); stroke-width: .95px; stroke-opacity: .56; }
          ${modern} :is(${edgePill}.c-pill-emphasis, ${edgePill}.c-pill-emphasis[data-pill-multiline]) { stroke: var(--arrow-emphasis); stroke-opacity: .64; }
          ${modern} :is(${edgePill}.c-pill-security, ${edgePill}.c-pill-security[data-pill-multiline]) { stroke: var(--arrow-security); stroke-opacity: .66; }
          ${modern} :is(${edgePill}.c-pill-dashed, ${edgePill}.c-pill-dashed[data-pill-multiline]) { stroke: var(--arrow-dashed); stroke-opacity: .62; }
          ${darkModern} g[data-edge-from] > text.t-edge-default { fill: #e2e8f0; }
          ${darkModern} [data-legend] g[data-legend-semantic-kind] > text { fill: #cbd5e1; font-size: 11.5px; }
          ${root} .grid-footer-rule { stroke: var(--panel-border); stroke-width: 1px; opacity: .85; }
        </style>`;
}

export const WORKFLOW_CRAFT_ATTR = 'data-workflow-craft=""';

const WORKFLOW_STROKES = { emphasis: 2.15, default: 1.5, security: 1.7, dashed: 1.6 };

export function workflowCraftStrokeWidth(variant, preset = 'classic') {
  if (preset === 'classic' || preset === 'signal-flow') return WORKFLOW_STROKES[variant ?? 'default'];
}

// Studio visual-craft rules scoped exclusively to unpinned v2 showcase
// workflow grids so legacy, fixed-layout, auto-reflow, and golden SVGs
// remain byte-for-byte intact.
export function workflowCraftStyle() {
  const root = 'svg[data-node-ui][data-workflow-craft]';
  const modern = `${root}:is([data-preset="classic"], [data-preset="signal-flow"])`;
  const blueprint = `${root}[data-preset="blueprint"]`;
  const editorial = `${root}[data-preset="editorial"]`;
  const dark = `:is([data-theme="dark"] ${root}, ${root}[data-theme="dark"])`;
  const light = `:is([data-theme="light"] ${root}, ${root}[data-theme="light"])`;
  const darkModern = `:is([data-theme="dark"] ${modern}, ${modern}[data-theme="dark"])`;
  const lightModern = `:is([data-theme="light"] ${modern}, ${modern}[data-theme="light"])`;
  const edgePill = 'g[data-edge-from] > rect.c-pill';
  return `        <style>
          ${darkModern} { --frontend-stroke: #38bdf8; --cloud-stroke: #f59e0b; --security-stroke: #fb7185; --canvas-dot: rgba(148,163,184,0.09); }
          ${modern} .c-lane { fill: color-mix(in srgb, var(--lane-stroke) 8%, transparent); stroke: color-mix(in srgb, var(--lane-stroke) 86%, transparent); stroke-width: 1.1px; }
          ${lightModern} .c-lane { fill: color-mix(in srgb, var(--lane-stroke) 14%, var(--mask)); }
          ${root} .c-lane-exception { fill: color-mix(in srgb, var(--security-stroke) 4.5%, transparent); stroke: color-mix(in srgb, var(--security-stroke) 56%, var(--lane-stroke)); stroke-dasharray: 5 4; stroke-width: 1.2px; }
          ${light} .c-lane-exception { fill: color-mix(in srgb, var(--security-stroke) 4%, var(--mask)); }
          ${root} .wf-lane-pill { rx: 6px; fill: color-mix(in srgb, var(--lane-stroke) 28%, var(--mask)); stroke: color-mix(in srgb, var(--lane-stroke) 68%, var(--mask)); stroke-width: .9px; }
          ${light} .wf-lane-pill { fill: color-mix(in srgb, var(--lane-stroke) 18%, var(--mask)); }
          ${root} .wf-lane-pill-exception { fill: color-mix(in srgb, var(--security-stroke) 16%, var(--mask)); stroke: color-mix(in srgb, var(--security-stroke) 54%, var(--mask)); }
          ${blueprint} .wf-lane-pill { rx: 2px; }
          ${editorial} .wf-lane-pill { rx: 3px; }
          ${darkModern} text.wf-lane-title { fill: #cbd5e1; }
          ${darkModern} text.wf-lane-title-exception { fill: #fda4af; }
${TONES.map((tone) => `          ${darkModern} [data-node-card][data-node-id] > rect.c-${tone}:not(.c-mask) { fill: color-mix(in srgb, var(--${tone}-stroke) 11%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 78%, var(--mask)); stroke-width: 1.3px; }`).join('\n')}
          ${darkModern} [data-node-card] > text[data-node-label] { fill: #f1f5f9; }
          ${darkModern} [data-node-card] > text[data-detail="context"] { fill: #a6b7cc; }
          ${root} [data-node-card] .semantic-sigil { stroke-width: 1.45; }
${TONES.map((tone) => `          ${dark} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 24%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 58%, transparent); stroke-width: 1px; vector-effect: non-scaling-stroke; }`).join('\n')}
${TONES.map((tone) => `          ${light} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 15%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 38%, transparent); stroke-width: 1px; vector-effect: non-scaling-stroke; }`).join('\n')}
          ${modern} .a-emphasis { stroke-width: ${WORKFLOW_STROKES.emphasis}px; }
          ${modern} .a-default { stroke-width: ${WORKFLOW_STROKES.default}px; opacity: .92; }
          ${modern} .a-security { stroke-width: ${WORKFLOW_STROKES.security}px; stroke-dasharray: 6 4; }
          ${modern} .a-dashed { stroke-width: ${WORKFLOW_STROKES.dashed}px; stroke-dasharray: 5 4; }
          ${modern} ${edgePill} { rx: 11px; fill: color-mix(in srgb, var(--mask) 94%, var(--bg)); stroke: var(--arrow); stroke-width: .95px; stroke-opacity: .56; }
          ${modern} ${edgePill}[data-pill-multiline] { rx: 8px; fill: color-mix(in srgb, var(--mask) 94%, var(--bg)); stroke: var(--arrow); stroke-width: .95px; stroke-opacity: .56; }
          ${modern} :is(${edgePill}.c-pill-emphasis, ${edgePill}.c-pill-emphasis[data-pill-multiline]) { stroke: var(--arrow-emphasis); stroke-opacity: .64; }
          ${modern} :is(${edgePill}.c-pill-security, ${edgePill}.c-pill-security[data-pill-multiline]) { stroke: var(--arrow-security); stroke-opacity: .66; }
          ${modern} :is(${edgePill}.c-pill-dashed, ${edgePill}.c-pill-dashed[data-pill-multiline]) { stroke: var(--arrow-dashed); stroke-opacity: .62; }
          ${darkModern} g[data-edge-from] > text.t-edge-default { fill: #e2e8f0; }
          ${darkModern} [data-legend] g[data-legend-semantic-kind] > text { fill: #cbd5e1; font-size: 11.5px; }
          ${root} .grid-footer-rule { stroke: var(--panel-border); stroke-width: 1px; opacity: .85; }
        </style>`;
}
