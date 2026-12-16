import { rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagramWithBrandMarks, writeDiagram } from '../shared/cli.mjs';
import { rendererFailure } from '../shared/diagnostics.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { compileArchitecture } from './architecture-compiler.mjs';
import { validateWithRepairs } from './architecture-repairs.mjs';

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: arch, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'architecture',
    defaultExample: 'web-app.architecture.json',
    argv: cliArgs,
  });

  const compiled = compileArchitecture(arch);
  const { buildLayoutReport } = compiled;
  const validate = () => validateWithRepairs({
    arch, compiled, template, sourceEvidence, layoutJsonMode, compileArchitecture,
  });

  if (layoutJsonMode) {
    try {
      validate();
    } catch (error) {
      // A rejected layout is still useful repair evidence. Input/implementation
      // failures must retain their existing failure boundary, not partial geometry.
      if (!error.archifyDiagnostics?.length) throw error;
      runtime.stdout.write(JSON.stringify({
        ...buildLayoutReport(),
        ...rendererFailure(error),
        contract: 'archify-architecture-layout-v1',
      }, null, 2) + '\n');
      runtime.exitCode = 1;
    }
    if (!runtime.exitCode) runtime.stdout.write(JSON.stringify(buildLayoutReport(), null, 2) + '\n');
  } else {
    const svg = validate();
    writeDiagram({
      warnings: sourceWarnings,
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
