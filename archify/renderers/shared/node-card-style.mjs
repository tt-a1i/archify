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
  const frameLabel = '[data-graph-role="structural-frame-label-mask"]';
  return `        <style>
          ${root} [data-frame-tone="database"] { --cloud-stroke: var(--database-stroke); }
          ${root} [data-frame-tone="external"] { --cloud-stroke: var(--messagebus-stroke); }
          ${root} [data-frame-tone="frontend"] { --cloud-stroke: var(--frontend-stroke); }
          ${root} [data-frame-tone="security"] { --cloud-stroke: var(--security-stroke); }
          ${modern} .c-region { fill: color-mix(in srgb, var(--cloud-stroke) 3.5%, transparent); stroke: color-mix(in srgb, var(--cloud-stroke) 44%, var(--lane-stroke)); stroke-dasharray: 5 4; stroke-width: 1.1px; }
          ${modern} ${frameLabel} { rx: 8px; fill: color-mix(in srgb, var(--cloud-stroke) 12%, var(--mask)); stroke: color-mix(in srgb, var(--cloud-stroke) 36%, var(--mask)); stroke-width: .9px; }
          ${light}:is([data-preset="classic"], [data-preset="signal-flow"]) ${frameLabel} { fill: color-mix(in srgb, var(--cloud-stroke) 9%, var(--mask)); stroke: color-mix(in srgb, var(--cloud-stroke) 32%, var(--mask)); }
          ${modern} [data-composition-frame-kind="security-group"] > ${frameLabel} { fill: color-mix(in srgb, var(--security-stroke) 10%, var(--mask)); stroke: color-mix(in srgb, var(--security-stroke) 36%, var(--mask)); }
${TONES.map((tone) => `          ${darkModern} [data-node-card][data-node-id] > rect.c-${tone}:not(.c-mask) { fill: color-mix(in srgb, var(--${tone}-stroke) 10%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 70%, var(--mask)); }`).join('\n')}
          ${root} [data-node-card] .semantic-sigil { stroke-width: 1.35; }
${TONES.map((tone) => `          ${dark} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 16%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 38%, transparent); stroke-width: .85px; vector-effect: non-scaling-stroke; }`).join('\n')}
${TONES.map((tone) => `          ${light} [data-node-card] .s-${tone} .sigil-badge { fill: color-mix(in srgb, var(--${tone}-stroke) 11%, var(--mask)); stroke: color-mix(in srgb, var(--${tone}-stroke) 28%, transparent); stroke-width: .85px; vector-effect: non-scaling-stroke; }`).join('\n')}
          ${modern} g[data-edge-from] > rect.c-pill { rx: 8px; stroke-width: .9px; stroke-opacity: .45; }
        </style>`;
}
