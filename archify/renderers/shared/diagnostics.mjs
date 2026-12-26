import { rendererContext } from './renderer-context.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDiagnosticsRuntime,
  duplicateDeclarationDiagnostics,
  formatDiagnostics,
  normalizeCardDot,
  withoutCardMessage,
  withoutCardRepairs,
} from './diagnostics-core.mjs';

export {
  duplicateDeclarationDiagnostics,
  formatDiagnostics,
  normalizeCardDot,
  withoutCardMessage,
  withoutCardRepairs,
};

const DIAGNOSTIC_MODE = process.env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json';
let isolatedRecording = null;
const boundaryKey = Symbol.for('archify.renderer-diagnostic-boundary');
let asyncSuppression = null;

const runtime = createDiagnosticsRuntime({
  getContext: () => rendererContext() ?? process,
  isDiagnosticMode: () => DIAGNOSTIC_MODE,
  getIsolated: () => isolatedRecording?.getStore(),
  runIsolated: (recording, callback) => (isolatedRecording ??= new AsyncLocalStorage()).run(recording, callback),
  isAsyncSuppressed: () => asyncSuppression?.getStore(),
  runSuppressedAsync: (callback) => (asyncSuppression ??= new AsyncLocalStorage()).run(true, callback),
  resolveInputPath: (active) => (active.argv[2] ? path.resolve(active.cwd(), active.argv[2]) : undefined),
});

export const {
  recordDiagnostic,
  withAsyncDiagnosticSuppression,
  withDiagnosticRecordingSuppressed,
  withIsolatedDiagnosticRecording,
  throwDiagnosticError,
  throwDiagnosticProblems,
  rendererFailure,
} = runtime;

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
