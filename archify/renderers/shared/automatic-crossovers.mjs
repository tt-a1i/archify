// One set per compiled scene. Only final validation records participants.
// Routing and placement probes still compare the unmasked paths.
export function automaticCrossovers(enabled) {
  const participants = new Set();
  return {
    resolve(left, right) {
      if (!enabled) return false;
      participants.add(left);
      participants.add(right);
      return true;
    },
    paint(relation, index, d, width, path) {
      if (!participants.has(relation)) return path;
      const edge = path.replace('<path ', '<path data-composition-crossover="halo" ');
      return `        <g data-graph-role="automatic-crossover" style="--step:${index}">
          <path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${width + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>
${edge}
        </g>`;
    },
  };
}
