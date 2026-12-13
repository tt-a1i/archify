import { rendererContext } from './renderer-context.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';

const DIAGNOSTIC_MODE = process.env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json';
const defaultRecording = { entries: [], keys: new Set(), byMessage: new Map() };
let isolatedRecording = null;
const currentRecording = () => isolatedRecording?.getStore() ?? defaultRecording;
const boundaryKey = Symbol.for('archify.renderer-diagnostic-boundary');
let recordingSuppressionDepth = 0;
let asyncSuppression = null;

const diagnosticKey = ({ code, message, subject }) => `${code}\u0000${message}\u0000${JSON.stringify(subject)}`;

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

function normalizedDiagnostic(diagnostic) {
  const message = String(diagnostic?.message || 'Archify could not classify this failure.').trim();
  return {
    code: String(diagnostic?.code || 'internal/unclassified'),
    severity: diagnostic?.severity === 'warning' ? 'warning' : 'error',
    message,
    subject: plainObject(diagnostic?.subject),
    evidence: plainObject(diagnostic?.evidence),
    supportedFixes: Array.isArray(diagnostic?.supportedFixes)
      ? [...new Set(diagnostic.supportedFixes.map((fix) => String(fix).trim()).filter(Boolean))]
      : [],
    ...(Array.isArray(diagnostic?.suppresses) ? {
      suppresses: [...new Set(diagnostic.suppresses.map((code) => String(code).trim()).filter(Boolean))],
    } : {}),
  };
}

export function recordDiagnostic(diagnostic) {
  const { capture, entries, keys, byMessage } = currentRecording();
  if ((!DIAGNOSTIC_MODE && !capture) || recordingSuppressionDepth > 0 || asyncSuppression?.getStore()) return;
  const normalized = normalizedDiagnostic(diagnostic);
  // Identical messages can describe different subjects; only exact repeats dedupe.
  const key = diagnosticKey(normalized);
  if (keys.has(key)) return;
  keys.add(key);
  entries.push(normalized);
  if (!byMessage.has(normalized.message)) byMessage.set(normalized.message, normalized);
}

export function withAsyncDiagnosticSuppression(callback) {
  return (asyncSuppression ??= new AsyncLocalStorage()).run(true, callback);
}

export function withDiagnosticRecordingSuppressed(callback) {
  recordingSuppressionDepth += 1;
  try {
    return callback();
  } finally {
    recordingSuppressionDepth -= 1;
  }
}

// Speculative work needs typed message lookup without publishing
// its discarded diagnostics into the caller's eventual renderer failure.
export function withIsolatedDiagnosticRecording(callback, { capture = false, diagnostics = [] } = {}) {
  const recording = { entries: diagnostics, keys: new Set(), byMessage: new Map(),
    capture: capture || currentRecording().capture };
  return (isolatedRecording ??= new AsyncLocalStorage()).run(recording, callback);
}

export function throwDiagnosticError(message, diagnostics) {
  for (const diagnostic of diagnostics || []) recordDiagnostic(diagnostic);
  const error = new Error(message);
  error.archifyDiagnostics = (diagnostics || []).map(normalizedDiagnostic);
  throw error;
}

export function duplicateDeclarationDiagnostics(diagramType, collection, declarations, messageForId) {
  const firstIndices = new Map();
  const diagnostics = [];
  for (const [index, { id }] of declarations.entries()) {
    if (firstIndices.has(id)) {
      const path = `/${collection}/${index}/id`;
      diagnostics.push({
        code: 'layout/constraint', severity: 'error', message: messageForId(id),
        subject: { diagramType, path },
        evidence: { duplicateId: id, firstPath: `/${collection}/${firstIndices.get(id)}/id`, duplicatePath: path },
      });
    } else {
      firstIndices.set(id, index);
    }
  }
  return diagnostics;
}

export function throwDiagnosticProblems(prefix, problems, {
  code = 'layout/constraint', subject = {}, diagnostics: details = [], enrichDiagnostics,
} = {}) {
  const messages = (problems || []).map((problem) => String(problem));
  // Consume matching details in emission order: repeated messages map to
  // different subjects, so a single lookup would attribute every occurrence to
  // the last detail entry.
  const queuesByMessage = new Map();
  for (const entry of details) {
    const queue = queuesByMessage.get(entry.message);
    if (queue) queue.push(entry);
    else queuesByMessage.set(entry.message, [entry]);
  }
  const diagnostics = messages.map((message) => {
    const queue = queuesByMessage.get(message);
    // Without a queued detail, reuse the structured diagnostic already
    // recorded under this message rather than attaching a bare fallback.
    const entry = queue?.length ? queue.shift() : currentRecording().byMessage.get(message);
    return normalizedDiagnostic(entry || {
      code,
      severity: 'error',
      message,
      subject,
      evidence: {},
      supportedFixes: [],
    });
  });
  enrichDiagnostics?.(diagnostics);
  throwDiagnosticError(`${prefix}:\n- ${messages.join('\n- ')}`, diagnostics);
}

function fallbackDiagnostic(error) {
  const runtime = rendererContext() ?? process;
  const input = runtime.argv[2] ? path.resolve(runtime.cwd(), runtime.argv[2]) : undefined;
  return normalizedDiagnostic({
    code: 'internal/unclassified',
    severity: 'error',
    message: error?.message || 'Renderer failed without a diagnostic.',
    subject: { input },
    evidence: { errorName: error?.name || 'Error' },
    supportedFixes: [],
  });
}
export function rendererFailure(error) {
  const { entries: recorded } = currentRecording();
  const attached = Array.isArray(error?.archifyDiagnostics)
    ? error.archifyDiagnostics.map(normalizedDiagnostic)
    : [];
  // Composition checks record a finding as soon as they measure it. A
  // verified repair may only be available once the entire scene is known.
  // Keep the original order and other subjects when the exact finding recurs.
  const repairs = new Map();
  for (const entry of attached) {
    const { verifiedRepair, verifiedRepairAt, verifiedRepairIndex } = entry.evidence;
    if (verifiedRepair || verifiedRepairAt || Number.isInteger(verifiedRepairIndex)) {
      repairs.set(diagnosticKey(entry), entry);
    }
  }
  // Earlier diagnostics do not classify a later, unrelated implementation error.
  const diagnostics = attached.length
    ? (recorded.length ? recorded.map(rebaseRepairIndex) : attached)
    : [fallbackDiagnostic(error)];
  return {
    schemaVersion: 1,
    ok: false,
    source: 'renderer',
    error: error?.message || 'Renderer failed without a diagnostic.',
    diagnostics,
  };

  function rebaseRepairIndex(record) {
    const diagnostic = repairs.size ? repairs.get(diagnosticKey(record)) ?? record : record;
    const originalIndex = diagnostic.evidence.verifiedRepairIndex;
    if (!Number.isInteger(originalIndex)) return diagnostic;
    const primary = attached[originalIndex];
    if (!primary?.evidence.verifiedRepair) return diagnostic;
    // Earlier warnings and deduplicated entries can shift the primary in the receipt.
    const key = diagnosticKey(primary);
    const index = recorded.findIndex(entry => diagnosticKey(entry) === key);
    if (index < 0 || index === originalIndex) return diagnostic;
    return {
      ...diagnostic,
      evidence: { ...diagnostic.evidence, verifiedRepairIndex: index },
      supportedFixes: diagnostic.supportedFixes.map(fix =>
        fix.replace(`verifiedRepair bundle in diagnostics[${originalIndex}]`, `verifiedRepair bundle in diagnostics[${index}]`)),
    };
  }
}

// Match the public CLI's text format without making its standalone doctor
// bootstrap depend on this renderer runtime being present.
export function formatDiagnostics(error, diagnostics = []) {
  if (!diagnostics.length) return error;
  return [
    error,
    ...diagnostics.map((entry) => {
      const fix = entry.supportedFixes?.length ? ` Fix: ${entry.supportedFixes.join('; ')}.` : '';
      return `[${entry.code}] ${entry.message}${fix}`;
    }),
  ].join('\n');
}

const readerSignal = new Int32Array(new SharedArrayBuffer(4));

function waitForReader() {
  // Sleep instead of spinning on EAGAIN. A retry budget looks like a safeguard
  // and behaves like a truncation gate: a spinning loop burns thousands of
  // attempts in a few milliseconds, so a reader that is merely slow to start
  // exhausts it and loses the tail of the receipt. Waiting costs nothing while
  // the reader catches up, and a reader that goes away raises EPIPE, which the
  // caller already treats as a real write failure.
  Atomics.wait(readerSignal, 0, 0, 1);
}

export function installRendererDiagnosticBoundary() {
  if (globalThis[boundaryKey]) return;
  globalThis[boundaryKey] = true;
  if (!DIAGNOSTIC_MODE) {
    process.once('uncaughtException', (error) => {
      // Only errors classified at their operation boundary are author-facing.
      // Preserve Node's debugging information for unexpected implementation errors.
      if (!error?.archifyDiagnostics?.length) {
        // The once-listener is already removed. Rethrow outside the exception
        // handler so Node retains its normal stack and exit code (not code 7).
        process.nextTick(() => { throw error; });
        return;
      }
      const payload = `${formatDiagnostics(error.message, error.archifyDiagnostics)}\n`;
      process.stderr.once('error', () => process.exit(1));
      process.stderr.write(payload, () => process.exit(1));
    });
    return;
  }
  process.on('uncaughtException', (error) => {
    const payload = `${JSON.stringify(rendererFailure(error))}\n`;
    try {
      // stderr may be a pipe. fs.writeSync performs a PARTIAL write once the
      // payload exceeds the OS pipe buffer (8KB on macOS) and returns the byte
      // count actually written. Ignoring that return value silently truncated
      // large diagnostic payloads mid-JSON, so the parent CLI's JSON.parse
      // failed and the fail-closed boundary reported internal/unclassified
      // instead of the diagnostics we had already computed. Loop until drained.
      // A full pipe also makes writeSync throw EAGAIN; wait for the reader
      // rather than treat it as a stream failure, otherwise the tail is
      // dropped just the same.
      const buffer = Buffer.from(payload, 'utf8');
      let written = 0;
      while (written < buffer.length) {
        try {
          written += fs.writeSync(process.stderr.fd, buffer, written, buffer.length - written);
        } catch (writeError) {
          if (writeError?.code === 'EAGAIN') {
            waitForReader();
            continue;
          }
          throw writeError;
        }
      }
    } catch {
      // The renderer is already failing. Avoid replacing its real error with a
      // secondary stream failure; the parent CLI still has the exit status.
    }
    process.exit(1);
  });
}

const cardAdvice = /\b(?:(?:in|into|to|or) a (?:detail )?card|in cards below the diagram)\b|\b(?:add|move|append)\b[^\n]*?\bto \/cards(?=\/|[\s.,;)]|$)/iu;
const cardAlternative = /,?\s+or\s+(?:(?:(?:move|put|place|keep|record|describe)\b[^;]*?\b)?(?:in|into|to) a (?:detail )?card|a (?:detail )?card)\b[^;.]*/iu;

function maskFixOperands(fix) {
  // Keep quote boundaries and 1:1 character offsets so splices preserve original wording.
  return fix.replace(/"(?:[^"\\]|\\.)*"|'[^']*'|\x60[^\x60]*\x60/gu, literal => '"' + ' '.repeat(Math.max(0, literal.length - 2)) + '"')
    .replace(/ at \/.*$/u, tail => ' '.repeat(tail.length));
}

function withoutCardAdvice(fix) {
  const masked = maskFixOperands(fix);
  if (!cardAdvice.test(masked)) return fix;
  if (fix.startsWith('If ')) return '';

  const clauses = [];
  let start = 0;
  for (const { index } of masked.matchAll(/; /gu)) {
    clauses.push(fix.slice(start, index));
    start = index + 2;
  }
  clauses.push(fix.slice(start));

  const remaining = clauses.map(clause => {
    const maskedClause = maskFixOperands(clause);
    if (!cardAdvice.test(maskedClause)) return clause;
    const alternative = cardAlternative.exec(maskedClause);
    if (!alternative || !maskedClause.slice(0, alternative.index).trim()) return '';
    const shortened = clause.slice(0, alternative.index) + clause.slice(alternative.index + alternative[0].length);
    return cardAdvice.test(maskFixOperands(shortened)) ? '' : shortened.trim();
  }).filter(Boolean).join('; ');
  return remaining && fix.endsWith('.') && !remaining.endsWith('.') ? remaining + '.' : remaining;
}

export function withoutCardMessage(message, diagnostics = []) {
  if (typeof message !== 'string') return message;
  if (diagnostics.length && diagnostics.every(entry => entry?.code?.startsWith('schema/'))) return message;
  return message.split('\n').map(line => withoutCardAdvice(line) || line).join('\n');
}

export function withoutCardRepairs(diagnostics, output) {
  // Native cards are outside SVG output. Also remove references to a suppressed bundle.
  const suppressedIndices = new Set();
  const suppressedPaths = new Set();
  for (const [index, { subject, evidence }] of diagnostics.entries()) {
    const repair = evidence?.verifiedRepair;
    if (repair?.kind === 'optional-card-backed-label' || repair?.kind === 'optional-card-backed-sublabel'
      || repair?.changes?.some(({ path: pointer }) => pointer === '/cards' || pointer.startsWith('/cards/'))) {
      suppressedIndices.add(index);
      if (subject?.path) suppressedPaths.add(subject.path);
    }
  }

  return diagnostics.map((entry, index) => {
    if (entry.code?.startsWith('schema/')) return entry;
    const suppressRepair = suppressedIndices.has(index) || suppressedIndices.has(entry.evidence?.verifiedRepairIndex)
      || suppressedPaths.has(entry.evidence?.verifiedRepairAt);
    const message = withoutCardMessage(entry.message);
    const changedMessage = message !== entry.message;
    const revised = entry.supportedFixes?.map(fix =>
      suppressRepair && /\bverifiedRepair\b/u.test(fix) ? '' : withoutCardAdvice(fix));
    const removedCardFix = revised?.some((fix, index) => fix !== entry.supportedFixes[index]);
    if (!suppressRepair && !removedCardFix && !changedMessage) return entry;
    let supportedFixes = revised ? revised.filter(Boolean) : entry.supportedFixes;
    const evidence = { ...entry.evidence };
    if (suppressRepair) {
      delete evidence.verifiedRepair;
      delete evidence.verifiedRepairAt;
      delete evidence.verifiedRepairIndex;
    }
    if (!supportedFixes?.length && (suppressRepair || removedCardFix)) {
      supportedFixes = [`Shorten the label or sublabel while preserving its meaning, or widen the element or canvas to keep the detail visible in ${output}.`];
    }
    return { ...entry, message, evidence, supportedFixes };
  });
}
