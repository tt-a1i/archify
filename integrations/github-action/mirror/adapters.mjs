// Snapshots always request an explicit language. The same inventory drives
// extraction and the counts of files in other supported languages.
import * as ts from './ts/index.mjs';
import * as py from './py/index.mjs';
import * as java from './java/index.mjs';
import * as kotlin from './kotlin/index.mjs';
import { fail } from './shared/diagnostics.mjs';
import { listFiles } from './shared/files.mjs';

const adapters = [ts, py, java, kotlin];

export function selectAdapter(root, config, requested) {
  const adapter = adapters.find(a => a.id === requested);
  if (!adapter) fail('extract/adapter-unknown', `Expected an Action language: ${adapters.map(a => a.id).join(', ')}.`);
  return adapter;
}

export function otherLanguageFiles(root, config, selectedId) {
  const files = listFiles(root, config);
  return adapters.filter(a => a.id !== selectedId)
    .map(a => ({ adapter: a.id, files: a.countSources(root, config, files) }))
    .filter(entry => entry.files > 0);
}
