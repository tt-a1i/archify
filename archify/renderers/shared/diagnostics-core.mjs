let recorded = [];
let recordedKeys = new Set();
let recordedByMessage = new Map();
let recordingSuppressionDepth = 0;
let diagnosticMessageLookup = true;

// Legacy Node callers used message-index enrichment only in JSON mode.
// Only the active detailed policy accumulates diagnostics.
export function setDiagnosticMessageLookup(enabled) { diagnosticMessageLookup = enabled; }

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
  if (!diagnosticMessageLookup || recordingSuppressionDepth > 0) return;
  const normalized = normalizedDiagnostic(diagnostic);
  // Identical messages can describe different subjects; only exact repeats dedupe.
  const key = `${normalized.code}\0${normalized.message}\0${JSON.stringify(normalized.subject)}`;
  if (recordedKeys.has(key)) return;
  recordedKeys.add(key);
  recorded.push(normalized);
  if (!recordedByMessage.has(normalized.message)) recordedByMessage.set(normalized.message, normalized);
}

export function withDiagnosticRecordingSuppressed(callback) {
  recordingSuppressionDepth += 1;
  try {
    return callback();
  } finally {
    recordingSuppressionDepth -= 1;
  }
}

// Speculative synchronous work needs typed message lookup without publishing
// its discarded diagnostics into the caller's eventual renderer failure.
export function withIsolatedDiagnosticRecording(callback, { messageLookup = diagnosticMessageLookup } = {}) {
  const previousRecorded = recorded;
  const previousKeys = recordedKeys;
  const previousByMessage = recordedByMessage;
  const previousSuppression = recordingSuppressionDepth;
  const previousMessageLookup = diagnosticMessageLookup;
  diagnosticMessageLookup = messageLookup;
  recordingSuppressionDepth = 0;
  recorded = [];
  recordedKeys = new Set();
  recordedByMessage = new Map();
  try {
    return callback();
  } finally {
    recorded = previousRecorded;
    recordedKeys = previousKeys;
    recordedByMessage = previousByMessage;
    recordingSuppressionDepth = previousSuppression;
    diagnosticMessageLookup = previousMessageLookup;
  }
}

export function throwDiagnosticError(message, diagnostics) {
  for (const diagnostic of diagnostics || []) recordDiagnostic(diagnostic);
  const error = new Error(message);
  error.archifyDiagnostics = (diagnostics || []).map(normalizedDiagnostic);
  throw error;
}

export function throwDiagnosticProblems(prefix, problems, { code = 'layout/constraint', subject = {}, diagnostics: details = [] } = {}) {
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
    const entry = queue?.length ? queue.shift() : diagnosticMessageLookup ? recordedByMessage.get(message) : undefined;
    return normalizedDiagnostic(entry || {
      code,
      severity: 'error',
      message,
      subject,
      evidence: {},
      supportedFixes: [],
    });
  });
  throwDiagnosticError(`${prefix}:\n- ${messages.join('\n- ')}`, diagnostics);
}


export function recordedDiagnostics() { return [...recorded]; }
export { normalizedDiagnostic };
