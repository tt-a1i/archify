// Type names a file that did not parse appears to declare, as `package.Name`,
// or as `Name` when its package line is missing or unreadable.
// Such a file is missing from the source index, but a type it declares still
// outranks an on-demand import in its package, so the name must stay unresolved.
// Text matching is enough: a false match only leaves a reference unresolved.
export const mayDeclare = (unparsed, packageName, name) => unparsed.has(name) || unparsed.has(`${packageName}.${name}`);

export function unparsedTypeNames(files, parseErrors) {
  const failed = new Set(parseErrors.map(error => error.path)), names = new Set();
  for (const { path, sourceText } of files) if (failed.has(path)) {
    const pkg = /^\s*package\s+([\p{L}\p{N}_.$`]+)/mu.exec(sourceText)?.[1].replaceAll('`', '');
    for (const [, name] of sourceText.matchAll(/\b(?:class|interface|enum|record|object|typealias)\s+`?([\p{L}\p{N}_$]+)/gu)) {
      names.add(pkg ? `${pkg}.${name}` : name);
    }
  }
  return names;
}
