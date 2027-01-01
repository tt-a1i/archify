// Gradle build scope for Kotlin source sets. Gradle builds are executable
// Kotlin/Groovy DSL and are never evaluated; this scope models only the
// conventional source-set visibility that is declaratively knowable:
//   - src/main/kotlin and src/main/java form the module's main source set
//   - src/test/kotlin and src/test/java form its test source set
//   - main source cannot bind declarations found only in test source;
//     test source can still see main source
//   - build modules are bounded by Gradle build/settings files or pom.xml
// Gradle dependency evidence is honestly unmodeled in v1, exactly the Java
// adapter's treatment of Gradle builds.
import path from 'node:path';
import { JVM_PROJECT_MARKERS } from '../shared/files.mjs';

export function projectScope(packageMarkers) {
  // Preserve the snapshot's sorted paths for comparison, independently of
  // the deepest-root-first order used to look up source-set owners.
  const markers = packageMarkers.filter(file => JVM_PROJECT_MARKERS.includes(path.posix.basename(file)));
  const roots = markers.map(file => file.slice(0, file.lastIndexOf('/') + 1))
    .sort((a, b) => b.length - a.length);
  const owner = file => roots.find(root => file.startsWith(root));

  function sourceSet(file, root) {
    const relative = file.slice(root.length);
    return relative.startsWith('src/main/kotlin/') || relative.startsWith('src/main/java/') ? 'main'
      : relative.startsWith('src/test/kotlin/') || relative.startsWith('src/test/java/') ? 'test' : null;
  }

  function sourceSetVisible(caller, targetFile) {
    const from = owner(caller), to = owner(targetFile);
    // An empty prefix is a marker at the repository root.
    if (from === undefined || to === undefined || sourceSet(targetFile, to) !== 'test') return true;
    // Test-only declarations are invisible to every main source, and to test
    // source of other modules: Gradle project dependencies expose the main
    // source set only — never a neighbor project's unit-test sources. Test
    // source keeps seeing its own module's test and every main.
    return from === to && sourceSet(caller, from) !== 'main';
  }

  const problems = [];
  for (const marker of markers) {
    if (path.posix.basename(marker) !== 'pom.xml') problems.push({ file: marker, reason: 'unmodeled-gradle-build' });
  }

  return {
    markers,
    sourceSetVisible,
    sameModule: (a, b) => owner(a) === owner(b),
    scope: {
      language: 'kotlin',
      build: { model: 'kotlin-source-sets-v1' },
      metadata: [],
      projects: [],
      unknowns: problems,
      limitations: [
        'Gradle builds are executable DSL and are not evaluated. Dependency edges come from source-level type resolution only; no build classpath, plugin-generated source or dependency constraint is modeled.',
        'Only conventional Gradle source-set visibility is modeled: main cannot see test declarations, test can see main. Files outside src/main|test/kotlin|java roots have no source-set identity.',
        'Mixed Kotlin/Java projects are analyzed one language at a time; cross-language references resolve only inside the selected language.',
      ],
    },
  };
}
