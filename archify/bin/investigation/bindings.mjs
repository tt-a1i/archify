import fs from 'node:fs';
import path from 'node:path';
import { createOwnedTempDirectory } from '../../renderers/shared/owned-temp-directory.mjs';
import { extract } from '../../modules/code-analysis/extract/ts/index.mjs';
import { questionCalls, questionCallNavigator } from '../../modules/code-analysis/lib/question-calls.mjs';
import { indexIncoming, questionIncoming } from '../../modules/code-analysis/lib/question-incoming.mjs';

// The adapter sees a private, bounded projection of the commit. No checkout
// tsconfig, installed SDK, build script or target node_modules is loaded.
export async function analyze(sources, language = 'ts') {
  const temporary = createOwnedTempDirectory('archify-inspect-');
  try {
    for (const { path: name, text } of sources) {
      const file = path.join(temporary.path, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { flag: 'wx' });
    }
    const adapter = language === 'ts' ? extract : language === 'py'
      ? (await import('../../modules/code-analysis/extract/py/index.mjs')).extract
      : (await import('../../modules/code-analysis/extract/go/index.mjs')).extract;
    const facts = adapter(temporary.path, { include: ['**'], roles: {}, go: { stdlib: false }, typescript: { sdk: 'bundled' } }, { capturedOnly: true });
    const errors = new Map((facts.parse_errors || []).map(error => [error.path, [error]]));
    const inspect = file => ({ file, factsStatus: 'valid', parseErrors: errors.get(file) || [] });
    const declarations = [...facts.functions, ...facts.symbols].filter(row => !errors.has(row.file));
    const imports = facts.imports.filter(edge => edge.resolved && edge.to);
    if (language === 'go') {
      // Package captures can have thousands of calls. Navigate each direct
      // target once, retaining every site and the adapter's range/hash checks.
      const navigate = questionCallNavigator({ facts, inspect, capturedRangeModel: true });
      const targets = new Map(), calls = [];
      for (const fact of facts.calls) {
        if (!fact.target || errors.has(fact.file)) continue;
        const key = JSON.stringify([fact.target.file || fact.file, fact.target]);
        if (!targets.has(key)) targets.set(key, navigate({ fact }).targetNavigation);
        const target = targets.get(key);
        if (target.status === 'valid') calls.push({ file: fact.file, line: fact.line, resolution: fact.resolution, target: target.location });
      }
      return { calls, declarations, imports };
    }
    const index = indexIncoming(facts);
    const bindings = new Map();
    for (const source of sources) {
      const entry = inspect(source.path);
      const calls = questionCalls({ facts, inspect, entry, text: source.text });
      const { callers } = questionIncoming({ facts, inspect, entry, calls, index });
      for (const record of [...calls.records, ...callers.records]) {
        if (record.targetNavigation.status !== 'valid' || inspect(record.fact.file).parseErrors.length) continue;
        const { file, line, resolution } = record.fact;
        bindings.set(record.factIndex, { file, line, resolution, target: record.targetNavigation.location });
      }
    }
    return { calls: [...bindings.values()], imports, declarations };
  } finally {
    await temporary.cleanup();
  }
}

export async function boundCalls(sources) {
  return (await analyze(sources)).calls;
}
