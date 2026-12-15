import fs from 'node:fs';
import path from 'node:path';
import { createOwnedTempDirectory } from '../../renderers/shared/owned-temp-directory.mjs';
import { validSourceRange } from '../../modules/code-analysis/core/source-range.mjs';
import { questionCallNavigator } from '../../modules/code-analysis/lib/question-calls.mjs';

// The adapter sees a private, bounded projection of the commit. No checkout
// tsconfig, installed SDK, build script or target node_modules is loaded.
async function capture(sources, language) {
  if (language === 'go') {
    const { extractCaptured } = await import('../../modules/code-analysis/extract/go/index.mjs');
    return extractCaptured(new Map(sources.map(s => [s.path, Buffer.from(s.text)])));
  }
  const temporary = createOwnedTempDirectory('archify-inspect-');
  try {
    for (const { path: name, text } of sources) {
      const file = path.join(temporary.path, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { flag: 'wx' });
    }
    const { extract } = language === 'ts' ? await import('../../modules/code-analysis/extract/ts/index.mjs')
      : await import('../../modules/code-analysis/extract/py/index.mjs');
    return extract(temporary.path, { include: ['**'], roles: {}, typescript: { sdk: 'bundled' } }, { capturedOnly: true, lexicalOnly: true });
  } finally {
    await temporary.cleanup();
  }
}

export async function analyze(sources, language = 'ts') {
  const facts = await capture(sources, language);
  const errors = new Map((facts.parse_errors || []).map(error => [error.path, [error]]));
  const inspect = file => ({ file, factsStatus: 'valid', parseErrors: errors.get(file) || [] });
  const declarations = [...facts.functions, ...facts.symbols].filter(row => !errors.has(row.file));
  const imports = facts.imports.filter(edge => edge.resolved && edge.to);
  const parseErrors = [...errors.keys()];
  if (language === 'go') {
    // Check the same unique target ranges as questionCallNavigator in
    // one file-ordered pass, avoiding a scan of every function per call.
    const text = new Map(sources.map(s => [s.path, s.text]));
    const valid = new Map(), calls = [];
    const key = (file, name, line, column) => JSON.stringify([file, name, line, column]);
    for (const fn of declarations) {
      const id = key(fn.file, fn.name, fn.line, fn.sourceRange.column);
      valid.set(id, !valid.has(id) && validSourceRange(text.get(fn.file), fn, language));
    }
    for (const { file, line, resolution, target } of facts.calls) {
      if (!target || errors.has(file)) continue;
      const dest = target.file || file;
      if (valid.get(key(dest, target.name, target.line, target.column))) {
        calls.push({ file, line, resolution, target: { ...target, file: dest } });
      }
    }
    return { calls, declarations, imports, parseErrors, implementations: facts.interfaceImplementations };
  }
  const navigate = questionCallNavigator({ facts, inspect, capturedRangeModel: true });
  const calls = [];
  for (const fact of facts.calls) {
    if (!fact.target || errors.has(fact.file)) continue;
    const { targetNavigation } = navigate({ fact });
    if (targetNavigation.status !== 'valid') continue;
    const { file, line, resolution } = fact;
    calls.push({ file, line, resolution, target: targetNavigation.location });
  }
  return { calls, imports, declarations, parseErrors };
}

export async function boundCalls(sources) {
  return (await analyze(sources)).calls;
}
