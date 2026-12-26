// Pure JavaScript diagnostic runtime (no node:* imports, no process globals).
import { rendererContext as defaultRendererContext, rendererEnv as defaultRendererEnv } from './renderer-context-core.mjs';

const CARD_DOT_ALIASES = new Map([
  ['blue', 'cyan'], ['green', 'emerald'], ['red', 'rose'], ['yellow', 'amber'],
  ['purple', 'violet'], ['gray', 'slate'], ['grey', 'slate'],
]);

export function normalizeCardDot(dot) {
  return typeof dot === 'string' ? CARD_DOT_ALIASES.get(dot.trim().toLowerCase()) ?? dot : dot;
}

export const diagnosticKey = ({ code, message, subject }) => `${code}\u0000${message}\u0000${JSON.stringify(subject)}`;

export function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

export function normalizedDiagnostic(diagnostic) {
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

export function duplicateDeclarationDiagnostics(diagramType, collection, declarations, messageForId) {
  const firstIndices = new Map();
  const diagnostics = [];
  for (const [index, { id }] of declarations.entries()) {
    if (firstIndices.has(id)) {
      const pointer = `/${collection}/${index}/id`;
      diagnostics.push({
        code: 'layout/constraint', severity: 'error', message: messageForId(id),
        subject: { diagramType, path: pointer },
        evidence: { duplicateId: id, firstPath: `/${collection}/${firstIndices.get(id)}/id`, duplicatePath: pointer },
      });
    } else {
      firstIndices.set(id, index);
    }
  }
  return diagnostics;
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
    const removedCardFix = revised?.some((fix, i) => fix !== entry.supportedFixes[i]);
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

export function createDiagnosticsRuntime({
  getContext = defaultRendererContext,
  isDiagnosticMode = () => defaultRendererEnv().ARCHIFY_DIAGNOSTIC_FORMAT === 'json',
  getIsolated,
  runIsolated,
  isAsyncSuppressed,
  runSuppressedAsync,
  resolveInputPath = (runtime) => runtime?.argv?.[2],
} = {}) {
  const defaultRecording = { entries: [], keys: new Set(), byMessage: new Map() };
  const isolatedStack = [];
  let recordingSuppressionDepth = 0;
  let asyncSuppressionDepth = 0;

  const currentRecording = () => (
    getIsolated ? getIsolated() : isolatedStack[isolatedStack.length - 1]
  ) ?? getContext?.()?.diagnostics ?? defaultRecording;

  function resetDiagnosticRecording() {
    const active = currentRecording();
    active.entries.length = 0;
    active.keys.clear();
    active.byMessage.clear();
  }

  const suppressedAsync = () => (isAsyncSuppressed ? Boolean(isAsyncSuppressed()) : asyncSuppressionDepth > 0);

  function recordDiagnostic(diagnostic) {
    const { capture, entries, keys, byMessage } = currentRecording();
    if ((!isDiagnosticMode() && !capture) || recordingSuppressionDepth > 0 || suppressedAsync()) return;
    const normalized = normalizedDiagnostic(diagnostic);
    // Identical messages can describe different subjects; only exact repeats dedupe.
    const key = diagnosticKey(normalized);
    if (keys.has(key)) return;
    keys.add(key);
    entries.push(normalized);
    if (!byMessage.has(normalized.message)) byMessage.set(normalized.message, normalized);
  }

  function runWithCleanup(callback, cleanup) {
    let pendingAsync = false;
    try {
      const result = callback();
      if (result && typeof result.then === 'function') {
        pendingAsync = true;
        return Promise.resolve(result).finally(cleanup);
      }
      return result;
    } finally {
      if (!pendingAsync) cleanup();
    }
  }

  function withAsyncDiagnosticSuppression(callback) {
    if (runSuppressedAsync) return runSuppressedAsync(callback);
    asyncSuppressionDepth += 1;
    return runWithCleanup(callback, () => { asyncSuppressionDepth -= 1; });
  }

  function withDiagnosticRecordingSuppressed(callback) {
    recordingSuppressionDepth += 1;
    try {
      return callback();
    } finally {
      recordingSuppressionDepth -= 1;
    }
  }

  // Speculative work needs typed message lookup without publishing
  // its discarded diagnostics into the caller's eventual renderer failure.
  function withIsolatedDiagnosticRecording(callback, { capture = false, diagnostics = [] } = {}) {
    const recording = {
      entries: diagnostics,
      keys: new Set(),
      byMessage: new Map(),
      capture: capture || currentRecording().capture,
    };
    if (runIsolated) return runIsolated(recording, callback);
    isolatedStack.push(recording);
    return runWithCleanup(callback, () => {
      const idx = isolatedStack.lastIndexOf(recording);
      if (idx >= 0) isolatedStack.splice(idx, 1);
    });
  }

  function throwDiagnosticError(message, diagnostics) {
    for (const diagnostic of diagnostics || []) recordDiagnostic(diagnostic);
    const error = new Error(message);
    error.archifyDiagnostics = (diagnostics || []).map(normalizedDiagnostic);
    throw error;
  }

  function throwDiagnosticProblems(prefix, problems, {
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
    const runtime = getContext();
    const input = resolveInputPath(runtime);
    return normalizedDiagnostic({
      code: 'internal/unclassified',
      severity: 'error',
      message: error?.message || 'Renderer failed without a diagnostic.',
      subject: { input },
      evidence: { errorName: error?.name || 'Error' },
      supportedFixes: [],
    });
  }

  function rendererFailure(error) {
    const { entries: recorded } = currentRecording();
    const attached = Array.isArray(error?.archifyDiagnostics)
      ? error.archifyDiagnostics.map(normalizedDiagnostic)
      : [];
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

    function rebaseRepairIndex(diagnostic) {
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

  return {
    recordDiagnostic,
    resetDiagnosticRecording,
    withAsyncDiagnosticSuppression,
    withDiagnosticRecordingSuppressed,
    withIsolatedDiagnosticRecording,
    throwDiagnosticError,
    throwDiagnosticProblems,
    rendererFailure,
  };
}

const defaultRuntime = createDiagnosticsRuntime();

export const {
  recordDiagnostic,
  resetDiagnosticRecording,
  withAsyncDiagnosticSuppression,
  withDiagnosticRecordingSuppressed,
  withIsolatedDiagnosticRecording,
  throwDiagnosticError,
  throwDiagnosticProblems,
  rendererFailure,
} = defaultRuntime;
