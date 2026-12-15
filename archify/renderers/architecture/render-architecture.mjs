import { automaticChoice } from '../shared/composition-choice.mjs';
import { rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagramWithBrandMarks, writeDiagram } from '../shared/cli.mjs';
import { recordDiagnostic, rendererFailure, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { isLayoutDiagnostic, usesAutomaticLayout } from '../shared/automatic-layout.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { compileArchitecture } from './architecture-compiler.mjs';
import { layeredPlans } from './layered-placement.mjs';
import { validateWithRepairs } from './architecture-repairs.mjs';

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: arch, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'architecture',
    defaultExample: 'web-app.architecture.json',
    argv: cliArgs,
  });

  let compiled;
  const validatePlan = compiled => validateWithRepairs({
    arch, compiled, template, sourceEvidence, layoutJsonMode, compileArchitecture,
  });
  function validate() {
    compiled = compileArchitecture(arch);
    if (arch.layout?.mode !== 'auto' || !usesAutomaticLayout(arch)
        || arch.components.length > 40 || arch.connections?.length > 64) return validatePlan(compiled);
    // One alternate packing, with the same input, routing and validation.
    // Discard speculative diagnostics and keep the original failure on exhaustion.
    try {
      return withIsolatedDiagnosticRecording(() => validatePlan(compiled), { capture: true });
    } catch (original) {
      if (original.archifyDiagnostics?.length && original.archifyDiagnostics.every(isLayoutDiagnostic)) {
        try {
          return withIsolatedDiagnosticRecording(() => {
            const alternate = compileArchitecture(arch, { alternateAxis: true });
            const svg = validatePlan(alternate);
            compiled = alternate;
            return svg;
          }, { capture: true });
        } catch (error) {
          if (!error.archifyDiagnostics?.length || !error.archifyDiagnostics.every(isLayoutDiagnostic)) throw error;
        }
      }
      for (const entry of original.archifyDiagnostics ?? []) recordDiagnostic(entry);
      throw original;
    }
  }
  const buildLayoutReport = () => compiled.buildLayoutReport();

  const context = { diagram: arch, template, sourceEvidence };
  function candidate(options) {
    const plan = compileArchitecture(arch, { discoverFixes: false, ...options });
    if (!plan) return;
    plan.validateArchitecture();
    return { plan, svg: plan.renderSvg() };
  }
  // The small tree and chain planners can already place their spine
  // directly. Dense graphs also need to plan the intervening corridors.
  const layered = arch.connections?.length >= Math.max(8, arch.components.length) ? layeredPlans(arch) : [];
  const preferred = await automaticChoice({ ...context, primary: true },
    layered.map(([name, place]) => [name, () => {
      const prepared = place();
      if (prepared) return candidate({ prepared });
    }]), () => null);

  if (layoutJsonMode) {
    try {
      if (preferred) compiled = preferred.plan;
      else validate();
    } catch (error) {
      // A rejected layout is still useful repair evidence. Input/implementation
      // failures must retain their existing failure boundary, not partial geometry.
      if (!compiled || !error.archifyDiagnostics?.length) throw error;
      runtime.stdout.write(JSON.stringify({
        ...buildLayoutReport(),
        ...rendererFailure(error),
        contract: 'archify-architecture-layout-v1',
      }, null, 2) + '\n');
      runtime.exitCode = 1;
    }
    if (!runtime.exitCode) runtime.stdout.write(JSON.stringify(buildLayoutReport(), null, 2) + '\n');
  } else {
    const banks = arch.components.length >= 4 && arch.connections?.length && arch.connections.every(e => e.from !== e.to)
      ? ['paired-banks', 'ordered-banks', 'compact-banks'] : [];
    const strategies = arch.layout?.mode === 'auto' ? [
      'ranked', 'alternate-axis', 'median-ranks', 'compact-layers', 'balanced-hub', ...(arch.boundaries?.length ? ['packed-frames'] : []),
      ...(!layered.length ? banks : []),
      ...(!arch.boundaries?.length && arch.components.length > 3 ? ['wrapped-ranks'] : []),
    ] : [];
    const proposals = names => names.map(placementStrategy => [placementStrategy, () =>
      candidate({ placementStrategy, alternateAxis: placementStrategy === 'alternate-axis' })]);
    const choice = preferred
      ?? (layered.length ? await automaticChoice(context, proposals(banks), () => null) : null)
      ?? await automaticChoice(context, proposals(strategies), () => ({ svg: validate(), plan: compiled }));
    compiled = choice.plan;
    const svg = choice.svg;
    writeDiagram({
      outPath,
      template,
      diagramType: 'architecture',
      meta: arch.meta,
      svg,
      cards: arch.cards,
      sourceEvidence,
      diagram: arch,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
