import { ParseOptions, Parser } from './upstream/parser/parser.js';
import { ParseNode, ParseNodeType } from './upstream/parser/parseNodes.js';
import { convertOffsetsToRange } from './upstream/common/positionUtils.js';
import { TextRange } from './upstream/common/textRange.js';
import { TextRangeCollection } from './upstream/common/textRangeCollection.js';
import { DiagnosticSink } from './upstream/common/diagnosticSink.js';
import { DiagnosticCategory } from './upstream/common/diagnostic.js';
import { PythonVersion } from './upstream/common/pythonVersion.js';
import { validateStringVersion } from './upstream/parser/stringVersionChecks.js';

export function parsePython(text: string, targetVersion = '3.14') {
    if (!/^3\.(?:[8-9]|1[0-5])$/.test(targetVersion)) throw new Error(`Unsupported target Python version: ${targetVersion}`);
    const options = new ParseOptions();
    options.pythonVersion = PythonVersion.create(...targetVersion.split('.').map(Number) as [number, number]);
    const sink = new DiagnosticSink();
    const { parseTree, tokenizerOutput: { tokens, lines } } = new Parser().parseSourceFile(text, options, sink);
    const minor = Number(targetVersion.split('.')[1]);
    if (minor < 12)
        for (const node of walk(parseTree)) validateStringVersion(node, lines, sink);
    // Below 3.15 Pyright already rejects every lazy statement.
    if (minor >= 15)
        for (const node of walk(parseTree)) validateLazyImport(node, text, lines, sink);
    const errors = sink.fetchAndClear().filter(error => error.category === DiagnosticCategory.Error);
    return { parseTree, tokens, errors };
}

// PEP 810 placement rules that Pyright 1.1.414 does not enforce. Messages match
// CPython 3.15; Pyright already reports lazy wildcard imports.
const lazyScopes = new Map<ParseNodeType, string>([
    [ParseNodeType.Function, 'lazy import not allowed inside functions'],
    [ParseNodeType.Lambda, 'lazy import not allowed inside functions'],
    [ParseNodeType.Class, 'lazy import not allowed inside classes'],
    [ParseNodeType.Try, 'lazy import not allowed inside try/except blocks'],
]);
export const isLazyImport = (node: ParseNode, text: string) =>
    (node.nodeType === ParseNodeType.Import || node.nodeType === ParseNodeType.ImportFrom) && /^lazy\b/.test(text.slice(node.start, node.start + 5));
function validateLazyImport(node: ParseNode, text: string, lines: TextRangeCollection<TextRange>, sink: DiagnosticSink) {
    if (!isLazyImport(node, text)) return;
    const range = convertOffsetsToRange(node.start, node.start + 4, lines);
    for (let parent = node.parent; parent; parent = parent.parent) {
        const message = lazyScopes.get(parent.nodeType);
        if (message) { sink.addError(message, range); return; }
    }
    if (node.nodeType === ParseNodeType.ImportFrom && !node.d.module.d.leadingDots
        && node.d.module.d.nameParts.map(part => part.d.value).join('.') === '__future__')
        sink.addError('lazy from __future__ import is not allowed', range);
}

// Raw parser children only. Quoted annotations are strings, not extra executed
// syntax, and parent/analyzer metadata never participates in this traversal.
export function children(node: ParseNode): ParseNode[] {
    const out: ParseNode[] = [];
    const append = (value: unknown): void => {
        if (Array.isArray(value)) { for (const child of value) append(child); }
        else if (value && typeof value === 'object' && 'nodeType' in value && 'start' in value) out.push(value as ParseNode);
    };
    for (const [key, value] of Object.entries(node.d))
        if (!['annotationComment', 'chainedAnnotationComment', 'funcAnnotationComment'].includes(key)) append(value);
    return out;
}

export function* walk(node: ParseNode): Generator<ParseNode> {
    const pending = [node];
    while (pending.length) {
        const current = pending.pop()!;
        yield current;
        const next = children(current);
        for (let i = next.length - 1; i >= 0; i--) pending.push(next[i]);
    }
}
