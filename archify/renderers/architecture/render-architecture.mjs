import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagramWithBrandMarks, writeDiagram } from '../shared/cli.mjs';
import { rendererFailure } from '../shared/diagnostics.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { compileArchitecture } from './architecture-compiler.mjs';
import { validateWithRepairs } from './architecture-repairs.mjs';

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = process.argv.includes('--layout-json');
  const cliArgs = process.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: arch, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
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
      console.log(JSON.stringify({
        ...buildLayoutReport(),
        ...rendererFailure(error),
        contract: 'archify-architecture-layout-v1',
      }, null, 2));
      process.exitCode = 1;
    }
    if (!process.exitCode) console.log(JSON.stringify(buildLayoutReport(), null, 2));
  } else {
    const svg = validate();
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
