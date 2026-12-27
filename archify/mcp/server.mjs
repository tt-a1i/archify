#!/usr/bin/env node

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import {
  compareReceiptPath,
  loadSidecarPathRuntime,
  setSidecarNamespaceComponentKeyRuntime,
} from '../bin/cli/delivery-paths.mjs';
import { captureAtomicOutput, verifyAtomicOutput } from '../renderers/shared/atomic-output.mjs';
import { ALL_DIAGRAM_TYPES, NATIVE_DIAGRAM_TYPES, SVG_DIAGRAM_TYPES } from '../renderers/shared/diagram-types.mjs';
import { canonicalFuturePath, OutputPathError, resolveOutputPath } from '../renderers/shared/output-path.mjs';
import { sameEntry, sameParent, sidecarNamespaceComponentKey } from '../renderers/shared/path-semantics.mjs';
import { BAKE_PRESETS, BAKE_THEMES } from '../renderers/shared/svg-bake.mjs';
import { publishStorySvgOutputs, writeStoryOutput } from '../renderers/shared/svg-output.mjs';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(moduleDir, '..');
const cliPath = path.join(skillRoot, 'bin', 'archify.mjs');
const pkgPath = path.join(skillRoot, 'package.json');

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;
const TEMPLATE_DETAILS = ['minimal', 'full'];
const QUALITIES = ['standard', 'showcase'];
const EXPLAINER_WRITING_MODES = ['warn', 'strict', 'off'];
const CODE_ANALYSIS_LANGUAGES = ['ts', 'py', 'java', 'kotlin', 'go', 'rust', 'c', 'cpp'];
const FAIL_ON_LEVELS = ['error', 'warning', 'info', 'never'];
const SVG_THEMES = ['both', ...BAKE_THEMES];

function readServerVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // Fall back to unknown only if package.json is unreadable in a damaged install.
  }
  return '0.0.0';
}

export const SERVER_NAME = 'archify-mcp';
export const SERVER_VERSION = readServerVersion();

export const TOOL_DEFINITIONS = [
  {
    name: 'archify_get_template',
    description: 'Return a valid starting JSON specimen, text budgets, authoring tips, and next-step call hints for a native Archify diagram type. Start here before authoring diagram JSON. Use detail="minimal" (default) to keep context compact, or detail="full" for the complete draft guide, checklist, JSON schema, and shared $defs.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['type'],
      properties: {
        type: {
          type: 'string',
          enum: [...NATIVE_DIAGRAM_TYPES],
          description: 'Native Archify diagram type (e.g., "workflow", "architecture", "sequence").',
        },
        detail: {
          type: 'string',
          enum: TEMPLATE_DETAILS,
          description: 'Detail level: "minimal" (default; compact valid specimen, text budgets, opening tips, and next-step hints) or "full" (complete draft guide, checklist, schema, and shared $defs).',
        },
      },
    },
  },
  {
    name: 'archify_validate',
    description: 'Validate an Archify diagram JSON specification against the official schema and deterministic layout/render checks. Provide exactly one of inputPath or diagram (mutually exclusive).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['type'],
      properties: {
        type: {
          type: 'string',
          enum: [...ALL_DIAGRAM_TYPES],
          description: 'Archify diagram type.',
        },
        inputPath: {
          type: 'string',
          description: 'Path to an Archify diagram JSON file, relative to server cwd or absolute. Mutually exclusive with diagram.',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (call archify_get_template first for a valid native specimen). Mutually exclusive with inputPath.',
        },
        withLayout: {
          type: 'boolean',
          description: 'Include layout geometry report for native diagram types.',
        },
        quality: {
          type: 'string',
          enum: QUALITIES,
          description: 'Rendering quality profile.',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for resolving verified source references.',
        },
      },
    },
  },
  {
    name: 'archify_render',
    description: 'Render a validated Archify diagram JSON specification to standalone interactive HTML, with optional SVG export for native diagram types. Provide exactly one of inputPath or diagram (mutually exclusive).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'outputPath'],
      properties: {
        type: {
          type: 'string',
          enum: [...ALL_DIAGRAM_TYPES],
          description: 'Archify diagram type.',
        },
        inputPath: {
          type: 'string',
          description: 'Path to an Archify diagram JSON file, relative to server cwd or absolute. Mutually exclusive with diagram.',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (call archify_get_template first for a valid native specimen). Mutually exclusive with inputPath.',
        },
        outputPath: {
          type: 'string',
          description: 'Destination path for the standalone interactive HTML artifact (relative to server cwd or absolute).',
        },
        svgOutputPath: {
          type: 'string',
          description: 'Optional destination .svg path or stem (native diagram types only; relative to server cwd or absolute).',
        },
        theme: {
          type: 'string',
          enum: SVG_THEMES,
          description: 'SVG export theme when svgOutputPath is provided.',
        },
        preset: {
          type: 'string',
          enum: [...BAKE_PRESETS],
          description: 'Visual preset when svgOutputPath is provided.',
        },
        animateFlow: {
          type: 'boolean',
          description: 'Enable animated flow dashes in exported SVG.',
        },
        quality: {
          type: 'string',
          enum: QUALITIES,
          description: 'Rendering quality profile.',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for resolving verified source references.',
        },
      },
    },
  },
  {
    name: 'archify_finalize',
    description: 'Run Archify\'s full verified delivery pipeline (validate, deliver, artifact check, and browser check for native types or optional for explainer) and return the structured JSON delivery receipt. Provide exactly one of inputPath, diagram, or markdown (mutually exclusive; markdown is for explainer only).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'outputPath'],
      properties: {
        type: {
          type: 'string',
          enum: [...ALL_DIAGRAM_TYPES],
          description: 'Archify diagram type (native or "explainer").',
        },
        inputPath: {
          type: 'string',
          description: 'Path to a diagram JSON or explainer JSON/Markdown file (relative to server cwd or absolute). Mutually exclusive with diagram and markdown.',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram or explainer JSON object. Mutually exclusive with inputPath and markdown.',
        },
        markdown: {
          type: 'string',
          description: 'Inline restricted explainer Markdown document (type="explainer" only). Mutually exclusive with inputPath and diagram.',
        },
        outputPath: {
          type: 'string',
          description: 'Destination path for the standalone interactive HTML artifact (relative to server cwd or absolute).',
        },
        quality: {
          type: 'string',
          enum: QUALITIES,
          description: 'Rendering quality profile (CLI default: "showcase").',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for resolving verified source references.',
        },
        outDir: {
          type: 'string',
          description: 'Optional directory for browser-check and default finalize receipts (relative to server cwd or absolute).',
        },
        receiptPath: {
          type: 'string',
          description: 'Optional destination .json path for the finalize receipt (relative to server cwd or absolute).',
        },
        candidateSha256: {
          type: 'string',
          pattern: '^[0-9a-f]{64}$',
          description: 'Optional 64-character lowercase hex SHA-256 digest from a passing validate receipt.',
        },
        browserCheck: {
          type: 'boolean',
          description: 'Run browser check for explainer documents (native diagram types always run browser check).',
        },
        writing: {
          type: 'string',
          enum: EXPLAINER_WRITING_MODES,
          description: 'Explainer writing check mode (type="explainer" only; CLI default: "warn").',
        },
        updateNotice: {
          type: 'boolean',
          description: 'Include delivery update notice when available (default: false for quiet MCP execution).',
        },
      },
    },
  },
  {
    name: 'archify_export_excalidraw',
    description: 'Export an Archify diagram JSON specification or rendered Archify HTML artifact to an editable native .excalidraw scene file. Provide exactly one of inputPath or diagram (mutually exclusive).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['outputPath'],
      properties: {
        type: {
          type: 'string',
          enum: [...NATIVE_DIAGRAM_TYPES],
          description: 'Native diagram type. Required for JSON inputPath or inline diagram; omit only when inputPath is a rendered .html/.htm artifact.',
        },
        inputPath: {
          type: 'string',
          description: 'Path to a diagram JSON file or rendered Archify HTML artifact (relative to server cwd or absolute). Mutually exclusive with diagram.',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (requires type; call archify_get_template first for a valid specimen). Mutually exclusive with inputPath.',
        },
        outputPath: {
          type: 'string',
          description: 'Destination .excalidraw file path (relative to server cwd or absolute).',
        },
        theme: {
          type: 'string',
          enum: [...BAKE_THEMES],
          description: 'Theme for the exported Excalidraw scene.',
        },
        preset: {
          type: 'string',
          enum: [...BAKE_PRESETS],
          description: 'Visual preset for the exported Excalidraw scene.',
        },
        style: {
          type: 'string',
          enum: ['sketch'],
          description: 'Optional hand-drawn sketch style override.',
        },
        quality: {
          type: 'string',
          enum: QUALITIES,
          description: 'Rendering quality profile when exporting from JSON.',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for resolving verified source references.',
        },
      },
    },
  },
  {
    name: 'archify_code_analysis',
    description: 'Run deterministic local static Code Analysis (ts/py/go/java/kotlin/rust/c/cpp; ts covers both JS and TS) on a local repository directory path and return structured findings. To turn results into a diagram, fetch a native template via archify_get_template, author evidence-backed IR JSON, then validate/render (optionally pass irPath back here to check alignment).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['repoPath'],
      properties: {
        repoPath: {
          type: 'string',
          description: 'Local path to the repository directory to analyze (relative to server cwd or absolute).',
        },
        language: {
          type: 'string',
          enum: CODE_ANALYSIS_LANGUAGES,
          description: 'Optional language adapter override (ts covers both JS and TS).',
        },
        irPath: {
          type: 'string',
          description: 'Optional architecture JSON path to align code modules against.',
        },
        mapPath: {
          type: 'string',
          description: 'Optional overlay map JSON path (requires irPath).',
        },
        configPath: {
          type: 'string',
          description: 'Optional analysis config JSON path.',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for raw-facts, module-graph, findings, review, and overview JSON files.',
        },
        failOn: {
          type: 'string',
          enum: FAIL_ON_LEVELS,
          description: 'Gate severity threshold (default: "never" so findings are returned cleanly without exiting nonzero).',
        },
      },
    },
  },
  {
    name: 'archify_story_pptx',
    description: 'Export an Archify Story/choreography JSON (or a native HTML artifact with a brief/plan JSON) to an editable .pptx presentation deck. Provide exactly one of inputPath or story (mutually exclusive).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['outputPath'],
      properties: {
        inputPath: {
          type: 'string',
          description: 'Path to a Story, choreography, or brief/plan JSON file (relative to server cwd or absolute). Mutually exclusive with story.',
        },
        story: {
          type: 'object',
          description: 'Inline Story, choreography, or brief/plan JSON object. Mutually exclusive with inputPath.',
        },
        nativeHtmlPath: {
          type: 'string',
          description: 'Optional rendered native Archify HTML artifact path (for native HTML + brief/plan mode).',
        },
        outputPath: {
          type: 'string',
          description: 'Destination .pptx file path (relative to server cwd or absolute).',
        },
        theme: {
          type: 'string',
          enum: [...BAKE_THEMES],
          description: 'Slide deck theme.',
        },
        preset: {
          type: 'string',
          enum: [...BAKE_PRESETS],
          description: 'Visual preset for rendered diagram slides.',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for verified code excerpts.',
        },
      },
    },
  },
  {
    name: 'archify_compare',
    description: 'Compare two Archify architecture diagram snapshots (base and head) and return structured semantic deltas, optionally writing an interactive HTML diff and JSON receipt. Provide exactly one of basePath/base and exactly one of headPath/head (each pair is mutually exclusive).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        basePath: {
          type: 'string',
          description: 'Path to the baseline architecture JSON file (relative to server cwd or absolute). Mutually exclusive with base.',
        },
        base: {
          type: 'object',
          description: 'Inline baseline architecture JSON object. Mutually exclusive with basePath.',
        },
        headPath: {
          type: 'string',
          description: 'Path to the head architecture JSON file (relative to server cwd or absolute). Mutually exclusive with head.',
        },
        head: {
          type: 'object',
          description: 'Inline head architecture JSON object. Mutually exclusive with headPath.',
        },
        outputPath: {
          type: 'string',
          description: 'Optional destination path for the interactive comparison HTML artifact (relative to server cwd or absolute).',
        },
        receiptPath: {
          type: 'string',
          description: 'Optional destination .json path for the comparison receipt. When outputPath is also set, receiptPath must be in the same physical directory as outputPath.',
        },
        quality: {
          type: 'string',
          enum: QUALITIES,
          description: 'Rendering quality profile.',
        },
        repoRoot: {
          type: 'string',
          description: 'Optional local repository root for resolving verified source references.',
        },
      },
    },
  },
];

class ToolInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolInputError';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(args, field = 'arguments') {
  if (!isPlainObject(args)) throw new ToolInputError(`${field} must be a JSON object.`);
  return args;
}

function requireString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolInputError(`${field} must be a non-empty string.`);
  }
  if (value.includes('\0')) {
    throw new ToolInputError(`${field} must not contain null bytes.`);
  }
  return value;
}

function resolvePath(value, field, cwd) {
  return path.resolve(cwd, requireString(value, field));
}

function requireEnum(value, allowed, field) {
  if (!allowed.includes(value)) {
    throw new ToolInputError(`${field} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

function optionalEnum(value, allowed, field) {
  if (value === undefined) return undefined;
  return requireEnum(value, allowed, field);
}

function optionalBoolean(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new ToolInputError(`${field} must be a boolean.`);
  return value;
}

function rejectUnknownKeys(args, allowedKeys, toolName) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      throw new ToolInputError(`Unknown argument "${key}" for ${toolName}.`);
    }
  }
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mcp-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    });
}

function writeInlineJson(dir, filename, value, field) {
  if (!isPlainObject(value)) {
    throw new ToolInputError(`${field} must be a JSON object.`);
  }
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

function resolveJsonInput({ inputPath, inlineValue, pathField, inlineField, tempDir, tempFilename, cwd }) {
  const hasPath = inputPath !== undefined;
  const hasInline = inlineValue !== undefined;
  if (hasPath === hasInline) {
    throw new ToolInputError(`Provide exactly one of "${pathField}" or "${inlineField}".`);
  }
  if (hasPath) return resolvePath(inputPath, pathField, cwd);
  return writeInlineJson(tempDir, tempFilename, inlineValue, inlineField);
}

async function terminateCliTree(child) {
  if (!child.pid) return;
  // The CLI may be blocked in spawnSync waiting for a worker that can still write outputs.
  if (process.platform === 'win32') {
    const taskkill = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    await new Promise(done => {
      execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5_000 }, done);
    });
    child.kill();
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      child.kill('SIGKILL');
    }
  }
  // A descendant can still hold an inherited pipe if tree termination failed.
  child.stdout.destroy();
  child.stderr.destroy();
}

async function runArchifyCli(args, { cwd, env, timeoutMs }) {
  const child = spawn(process.execPath, [cliPath, ...args], {
    cwd, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let failure;
  let termination;
  child.on('error', error => { failure ??= error.message; });
  function stop(message) {
    if (failure) return;
    failure = message;
    termination = terminateCliTree(child);
  }
  function capture(stream, name) {
    const chunks = [];
    let bytes = 0;
    stream.on('error', error => stop(error.message));
    stream.on('data', chunk => {
      if (failure) return;
      bytes += chunk.length;
      if (bytes > DEFAULT_MAX_BUFFER) stop(`Archify CLI ${name} exceeded ${DEFAULT_MAX_BUFFER} bytes.`);
      else chunks.push(chunk);
    });
    return chunks;
  }
  const stdout = capture(child.stdout, 'stdout');
  const stderr = capture(child.stderr, 'stderr');
  const timer = setTimeout(() => stop(`Archify CLI timed out after ${timeoutMs} ms.`), timeoutMs);
  // Keep the slot until the child has exited and its pipes are closed.
  const { status, signal } = await new Promise(resolve => {
    child.once('close', (status, signal) => resolve({ status, signal }));
  });
  clearTimeout(timer);
  if (termination) await termination;
  if (signal) failure ??= `Archify CLI terminated by ${signal}.`;
  // Partial stdout can look like a successful receipt.
  if (failure) return { status: 1, stdout: '', stderr: failure };
  return { status, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') };
}

function parseJsonOrText(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function toolResult(payload, { isError = false } = {}) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {}),
  };
}

function cliOutcomeToToolResult(result, { fallbackOk = {} } = {}) {
  const parsed = parseJsonOrText(result.stdout);
  if (result.status === 0) {
    if (parsed !== null && typeof parsed === 'object') {
      return toolResult(parsed);
    }
    return toolResult({
      ok: true,
      ...fallbackOk,
      ...(typeof parsed === 'string' ? { output: parsed } : {}),
      ...(result.stderr.trim() ? { stderr: result.stderr.trim() } : {}),
    });
  }
  if (parsed !== null && typeof parsed === 'object') {
    return toolResult(parsed, { isError: true });
  }
  return toolResult({
    ok: false,
    status: result.status,
    error: result.stderr.trim() || result.error || (typeof parsed === 'string' ? parsed : `Archify CLI exited with status ${result.status}.`),
  }, { isError: true });
}

function captureCompareOutput(file, label) {
  const capture = captureAtomicOutput(file);
  if (capture.status !== 'captured') {
    const reason = capture.reason?.code;
    const message = `Could not capture compare ${label} safely (${reason || capture.status}).`;
    throw new OutputPathError(message, {
      code: reason?.endsWith('-hardlinked') ? 'output/target-hardlinked'
        : reason === 'target-not-regular-file' ? 'output/target-not-regular-file' : 'output/target-indeterminate',
      message, subject: { output: file },
      supportedFixes: ['Choose an absent path or a regular file with one link.'],
    });
  }
  return capture;
}

export function prepareReceiptTarget(requestedReceiptPath, inputPaths, cwd, outputPath) {
  const request = {
    requestedOutput: requestedReceiptPath,
    requiredExtension: '.json',
    inputPaths,
    otherOutputPaths: outputPath ? [outputPath] : [],
    cwd,
  };
  const { outputPath: safeReceiptPath } = resolveOutputPath(request);
  const canonicalReceipt = canonicalFuturePath(safeReceiptPath);
  if (outputPath) {
    const parent = sameParent(canonicalFuturePath(outputPath), canonicalReceipt);
    if (parent.status !== 'match') {
      const message = 'The compare receipt must be written beside the HTML artifact.';
      throw new OutputPathError(message, {
        code: parent.status === 'unknown' ? 'delta/receipt-directory-identity-indeterminate' : 'delta/receipt-directory',
        message, subject: { output: safeReceiptPath }, evidence: { pathIdentity: parent.reason },
        supportedFixes: ['Choose a receipt path in the same physical directory as the HTML output.'],
      });
    }
  }
  fs.mkdirSync(path.dirname(canonicalReceipt), { recursive: true });
  return { request, safeReceiptPath, capture: captureCompareOutput(safeReceiptPath, 'receipt') };
}

export function publishStagedReceipt(stagedReceiptPath, { request, safeReceiptPath, capture }) {
  writeStoryOutput(safeReceiptPath, fs.readFileSync(stagedReceiptPath), () => resolveOutputPath(request), {
    expectedSnapshot: capture.snapshot, outputLabel: 'Compare receipt', codePrefix: 'delta',
  });
  return safeReceiptPath;
}

async function prepareComparePair(outputPath, receiptPath, inputPaths, cwd) {
  const request = { requestedOutput: outputPath, inputPaths, cwd, otherOutputPaths: receiptPath ? [receiptPath] : [] };
  resolveOutputPath(request);
  if (!receiptPath) {
    // Use the CLI's sidecar namespace, including symlink targets and bounded filenames.
    await loadSidecarPathRuntime();
    setSidecarNamespaceComponentKeyRuntime(sidecarNamespaceComponentKey);
    const canonical = canonicalFuturePath(outputPath);
    fs.mkdirSync(path.dirname(canonical), { recursive: true });
    receiptPath = compareReceiptPath(canonical);
    request.otherOutputPaths.push(receiptPath);
  }
  const receipt = prepareReceiptTarget(receiptPath, inputPaths, cwd, outputPath);
  const html = captureCompareOutput(outputPath, 'HTML artifact');
  const htmlSlot = html.snapshot.slot;
  const receiptSlot = receipt.capture.snapshot.slot;
  if (htmlSlot.parentDevice !== receiptSlot.parentDevice || htmlSlot.parentInode !== receiptSlot.parentInode) {
    throw new ToolInputError('Compare output directories changed during preparation.');
  }
  return new Map([[outputPath, { request, capture: html }], [receiptPath, receipt]]);
}

function publishComparePair(targets, stagedHtml, stagedReceipt) {
  const [outputPath, receiptPath] = targets.keys();
  const guard = file => resolveOutputPath(targets.get(file).request);
  const html = fs.readFileSync(stagedHtml);
  const receipt = fs.readFileSync(stagedReceipt);
  // The shared multi-file publisher accepts bytes and rolls back earlier writes.
  // Check the pre-CLI identities after it takes its own publication snapshots.
  publishStorySvgOutputs([outputPath, receiptPath], guard, publish => {
    for (const { capture } of targets.values()) {
      if (verifyAtomicOutput(capture.snapshot).status !== 'match') {
        const output = capture.snapshot.requestedPath;
        const message = `Compare target changed during generation: ${output}`;
        throw new OutputPathError(message, {
          code: 'output/target-changed', message, subject: { output },
          supportedFixes: ['Retry after other writers finish updating the output.'],
        });
      }
    }
    publish(outputPath, html);
    publish(receiptPath, receipt);
  }, { svgLabel: 'Compare output', outputLabel: 'Compare output', codePrefix: 'delta' });
}

function compareOutputFailure(error, stage) {
  // Retain compare's receipt format and the publisher's recovery details.
  let diagnostics = error.archifyDiagnostics;
  if (!diagnostics?.length) throw error;
  const [diagnostic] = diagnostics;
  const { restoration, cause, publication } = diagnostic.evidence ?? {};
  if (restoration === 'incomplete') {
    diagnostic.code = 'delta/commit-rollback-failed';
  } else if (error instanceof OutputPathError && Array.isArray(cause)) {
    diagnostics = cause;
  } else if (restoration === 'complete') {
    diagnostic.code = 'delta/commit-failed';
  } else if (publication === 'committed') {
    diagnostic.code = 'delta/recovery-cleanup';
    diagnostic.message = 'Compare outputs were published but recovery cleanup failed.';
  }
  return toolResult({
    schemaVersion: 1, ok: false, command: 'compare', type: 'architecture', stage,
    error: diagnostics[0].message, diagnostics,
  }, { isError: true });
}

function appendCommonFlags(cliArgs, { quality, repoRoot }, cwd) {
  if (quality !== undefined) {
    cliArgs.push('--quality', requireEnum(quality, QUALITIES, 'quality'));
  }
  if (repoRoot !== undefined) {
    cliArgs.push('--repo-root', resolvePath(repoRoot, 'repoRoot', cwd));
  }
}

const TOOL_HANDLERS = {
  async archify_get_template(rawArgs, { runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(args, ['type', 'detail'], 'archify_get_template');
    const type = requireEnum(args.type, NATIVE_DIAGRAM_TYPES, 'type');
    const detail = optionalEnum(args.detail, TEMPLATE_DETAILS, 'detail') ?? 'minimal';
    const result = await runCli(['guide', '--draft', type, '--json']);
    if (result.status !== 0) {
      return cliOutcomeToToolResult(result);
    }
    const parsed = parseJsonOrText(result.stdout);
    if (!isPlainObject(parsed) || parsed.ok !== true) {
      return toolResult({
        ok: false,
        command: 'guide',
        type,
        error: 'Unexpected output from "archify guide --draft".',
      }, { isError: true });
    }
    const nextStep = {
      validate: { tool: 'archify_validate', arguments: { type, diagram: '<authored-json>' } },
      render: { tool: 'archify_render', arguments: { type, diagram: '<authored-json>', outputPath: '<output-path>.html' } },
      ...(detail === 'minimal'
        ? { fullSchema: { tool: 'archify_get_template', arguments: { type, detail: 'full' } } }
        : {}),
    };
    if (detail === 'full') {
      return toolResult({
        ...parsed,
        detailLevel: 'full',
        nextStep,
      });
    }
    const authoringTips = typeof parsed.checklist === 'string'
      ? parsed.checklist.split(/\r?\n\r?\n/).slice(0, 2)
      : [];
    return toolResult({
      ok: true,
      mode: parsed.mode ?? 'draft',
      type,
      detailLevel: 'minimal',
      examplePath: parsed.examplePath,
      template: parsed.example,
      textBudgets: parsed.textBudgets,
      ...(typeof parsed.detail === 'string' ? { detailGuidance: parsed.detail } : {}),
      ...(authoringTips.length ? { authoringTips } : {}),
      schemaPath: parsed.schemaPath,
      nextStep,
    });
  },

  async archify_validate(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(args, ['type', 'inputPath', 'diagram', 'withLayout', 'quality', 'repoRoot'], 'archify_validate');
    const type = requireEnum(args.type, ALL_DIAGRAM_TYPES, 'type');
    const withLayout = optionalBoolean(args.withLayout, 'withLayout');
    if (withLayout && (type === 'explainer' || type === 'canvas')) {
      throw new ToolInputError(`withLayout is only supported for native diagram types, not "${type}".`);
    }
    if (args.repoRoot !== undefined && type === 'canvas') {
      throw new ToolInputError('repoRoot is not supported for "canvas" diagrams.');
    }
    return withTempDir(async (tempDir) => {
      const inputFile = resolveJsonInput({
        inputPath: args.inputPath,
        inlineValue: args.diagram,
        pathField: 'inputPath',
        inlineField: 'diagram',
        tempDir,
        tempFilename: `input.${type}.json`,
        cwd,
      });
      const cliArgs = ['validate', type, inputFile, '--json'];
      if (withLayout) cliArgs.push('--with-layout');
      appendCommonFlags(cliArgs, args, cwd);
      const result = await runCli(cliArgs);
      return cliOutcomeToToolResult(result, { fallbackOk: { command: 'validate', type } });
    });
  },

  async archify_render(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      ['type', 'inputPath', 'diagram', 'outputPath', 'svgOutputPath', 'theme', 'preset', 'animateFlow', 'quality', 'repoRoot'],
      'archify_render',
    );
    const type = requireEnum(args.type, ALL_DIAGRAM_TYPES, 'type');
    if (args.repoRoot !== undefined && type === 'canvas') {
      throw new ToolInputError('repoRoot is not supported for "canvas" diagrams.');
    }
    const outputPath = resolvePath(args.outputPath, 'outputPath', cwd);
    const hasSvg = args.svgOutputPath !== undefined;
    const svgOutputPath = hasSvg ? resolvePath(args.svgOutputPath, 'svgOutputPath', cwd) : undefined;
    if (hasSvg && !SVG_DIAGRAM_TYPES.includes(type)) {
      throw new ToolInputError('svgOutputPath is only supported for SVG diagram types (native + canvas), not "explainer".');
    }
    const theme = optionalEnum(args.theme, SVG_THEMES, 'theme');
    const preset = optionalEnum(args.preset, BAKE_PRESETS, 'preset');
    const animateFlow = optionalBoolean(args.animateFlow, 'animateFlow');

    return withTempDir(async (tempDir) => {
      const inputFile = resolveJsonInput({
        inputPath: args.inputPath,
        inlineValue: args.diagram,
        pathField: 'inputPath',
        inlineField: 'diagram',
        tempDir,
        tempFilename: `input.${type}.json`,
        cwd,
      });
      const renderArgs = ['render', type, inputFile, outputPath];
      appendCommonFlags(renderArgs, args, cwd);
      const renderResult = await runCli(renderArgs);
      if (renderResult.status !== 0) {
        return cliOutcomeToToolResult(renderResult);
      }

      const response = {
        ok: true,
        command: 'render',
        type,
        outputPath,
        artifacts: { html: outputPath },
        ...(renderResult.stdout.trim() ? { output: renderResult.stdout.trim() } : {}),
        ...(renderResult.stderr.trim() ? { stderr: renderResult.stderr.trim() } : {}),
      };

      if (svgOutputPath) {
        const svgArgs = ['export-svg', type, inputFile, svgOutputPath, '--json'];
        if (theme !== undefined) svgArgs.push('--theme', theme);
        if (preset !== undefined) svgArgs.push('--preset', preset);
        if (animateFlow) svgArgs.push('--animate-flow');
        appendCommonFlags(svgArgs, args, cwd);
        const svgResult = await runCli(svgArgs);
        const svgParsed = parseJsonOrText(svgResult.stdout);
        if (svgResult.status !== 0) {
          return toolResult({
            ...response,
            ok: false,
            htmlWritten: true,
            svgError: svgParsed ?? (svgResult.stderr.trim() || svgResult.error || `export-svg exited with status ${svgResult.status}.`),
          }, { isError: true });
        }
        response.svg = svgParsed ?? { ok: true, outputPath: svgOutputPath };
        const svgPaths = Array.isArray(svgParsed?.outputs)
          ? svgParsed.outputs.map(entry => entry?.path).filter(Boolean)
          : [svgOutputPath];
        if (svgPaths.length) response.artifacts.svg = svgPaths;
      }

      return toolResult(response);
    });
  },

  async archify_finalize(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      [
        'type',
        'inputPath',
        'diagram',
        'markdown',
        'outputPath',
        'quality',
        'repoRoot',
        'outDir',
        'receiptPath',
        'candidateSha256',
        'browserCheck',
        'writing',
        'updateNotice',
      ],
      'archify_finalize',
    );
    const type = requireEnum(args.type, ALL_DIAGRAM_TYPES, 'type');
    if (args.repoRoot !== undefined && type === 'canvas') {
      throw new ToolInputError('repoRoot is not supported for "canvas" diagrams.');
    }
    const outputPath = resolvePath(args.outputPath, 'outputPath', cwd);
    const browserCheck = optionalBoolean(args.browserCheck, 'browserCheck');
    const updateNotice = optionalBoolean(args.updateNotice, 'updateNotice');
    const writing = optionalEnum(args.writing, EXPLAINER_WRITING_MODES, 'writing');
    if (writing !== undefined && type !== 'explainer') {
      throw new ToolInputError('writing is only supported for "explainer", not native diagram types.');
    }
    let candidateSha256;
    if (args.candidateSha256 !== undefined) {
      candidateSha256 = requireString(args.candidateSha256, 'candidateSha256');
      if (!/^[0-9a-f]{64}$/.test(candidateSha256)) {
        throw new ToolInputError('candidateSha256 must be 64 lowercase hexadecimal characters.');
      }
    }
    const outDir = args.outDir !== undefined ? resolvePath(args.outDir, 'outDir', cwd) : undefined;
    const receiptPath = args.receiptPath !== undefined ? resolvePath(args.receiptPath, 'receiptPath', cwd) : undefined;

    const inputCount = [args.inputPath, args.diagram, args.markdown].filter((value) => value !== undefined).length;
    if (inputCount !== 1) {
      throw new ToolInputError('Provide exactly one of "inputPath", "diagram", or "markdown".');
    }
    if (args.markdown !== undefined && type !== 'explainer') {
      throw new ToolInputError('markdown is only supported for "explainer", not native diagram types.');
    }

    return withTempDir(async (tempDir) => {
      let inputFile;
      if (args.markdown !== undefined) {
        const markdown = requireString(args.markdown, 'markdown');
        inputFile = path.join(tempDir, 'input.explainer.md');
        fs.writeFileSync(inputFile, markdown, 'utf8');
      } else {
        inputFile = resolveJsonInput({
          inputPath: args.inputPath,
          inlineValue: args.diagram,
          pathField: 'inputPath',
          inlineField: 'diagram',
          tempDir,
          tempFilename: `input.${type}.json`,
          cwd,
        });
      }
      const cliArgs = ['finalize', type, inputFile, outputPath, '--json'];
      if (browserCheck) cliArgs.push('--browser-check');
      if (updateNotice !== true) cliArgs.push('--no-update-notice');
      if (writing !== undefined) cliArgs.push('--writing', writing);
      if (outDir !== undefined) cliArgs.push('--out-dir', outDir);
      if (receiptPath !== undefined) cliArgs.push('--receipt', receiptPath);
      if (candidateSha256 !== undefined) cliArgs.push('--candidate-sha256', candidateSha256);
      appendCommonFlags(cliArgs, args, cwd);
      const result = await runCli(cliArgs);
      return cliOutcomeToToolResult(result, { fallbackOk: { command: 'finalize', type, outputPath } });
    });
  },

  async archify_export_excalidraw(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      ['type', 'inputPath', 'diagram', 'outputPath', 'theme', 'preset', 'style', 'quality', 'repoRoot'],
      'archify_export_excalidraw',
    );
    const outputPath = resolvePath(args.outputPath, 'outputPath', cwd);
    const type = optionalEnum(args.type, NATIVE_DIAGRAM_TYPES, 'type');
    const theme = optionalEnum(args.theme, BAKE_THEMES, 'theme');
    const preset = optionalEnum(args.preset, BAKE_PRESETS, 'preset');
    const style = optionalEnum(args.style, ['sketch'], 'style');

    return withTempDir(async (tempDir) => {
      const inputFile = resolveJsonInput({
        inputPath: args.inputPath,
        inlineValue: args.diagram,
        pathField: 'inputPath',
        inlineField: 'diagram',
        tempDir,
        tempFilename: `input.${type || 'architecture'}.json`,
        cwd,
      });
      const isHtmlArtifact = args.inputPath !== undefined && /\.html?$/i.test(inputFile) && type === undefined;
      if (!type && !isHtmlArtifact) {
        throw new ToolInputError('type is required when exporting from diagram JSON (omit type only for .html/.htm artifact inputPath).');
      }

      const cliArgs = ['export-excalidraw', ...(type ? [type] : []), inputFile, outputPath, '--json'];
      if (theme !== undefined) cliArgs.push('--theme', theme);
      if (preset !== undefined) cliArgs.push('--preset', preset);
      if (style !== undefined) cliArgs.push('--style', style);
      appendCommonFlags(cliArgs, args, cwd);
      const result = await runCli(cliArgs);
      if (result.status === 0) {
        const parsed = parseJsonOrText(result.stdout);
        if (isPlainObject(parsed)) {
          return toolResult({
            ...parsed,
            ...(parsed.outputPath === undefined
              ? { outputPath: parsed.outputs?.[0]?.path ?? outputPath }
              : {}),
          });
        }
      }
      return cliOutcomeToToolResult(result, { fallbackOk: { command: 'export-excalidraw', outputPath } });
    });
  },

  async archify_code_analysis(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      ['repoPath', 'language', 'irPath', 'mapPath', 'configPath', 'outDir', 'failOn'],
      'archify_code_analysis',
    );
    const repoPath = resolvePath(args.repoPath, 'repoPath', cwd);
    let stat;
    try {
      stat = fs.statSync(repoPath);
    } catch (error) {
      throw new ToolInputError(`repoPath is not accessible: ${error.message}`);
    }
    if (!stat.isDirectory()) {
      throw new ToolInputError(`repoPath must be a directory: ${repoPath}`);
    }
    const language = optionalEnum(args.language, CODE_ANALYSIS_LANGUAGES, 'language');
    const failOn = optionalEnum(args.failOn, FAIL_ON_LEVELS, 'failOn') ?? 'never';
    if (args.mapPath !== undefined && args.irPath === undefined) {
      throw new ToolInputError('mapPath requires irPath.');
    }

    const cliArgs = ['code-analysis', 'check', repoPath, '--fail-on', failOn, '--json'];
    if (language !== undefined) cliArgs.push('--language', language);
    if (args.irPath !== undefined) cliArgs.push('--ir', resolvePath(args.irPath, 'irPath', cwd));
    if (args.mapPath !== undefined) cliArgs.push('--map', resolvePath(args.mapPath, 'mapPath', cwd));
    if (args.configPath !== undefined) cliArgs.push('--config', resolvePath(args.configPath, 'configPath', cwd));
    if (args.outDir !== undefined) cliArgs.push('--out', resolvePath(args.outDir, 'outDir', cwd));

    const result = await runCli(cliArgs);
    return cliOutcomeToToolResult(result, { fallbackOk: { command: 'code-analysis', repoPath } });
  },

  async archify_story_pptx(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      ['inputPath', 'story', 'nativeHtmlPath', 'outputPath', 'theme', 'preset', 'repoRoot'],
      'archify_story_pptx',
    );
    const outputPath = resolvePath(args.outputPath, 'outputPath', cwd);
    const theme = optionalEnum(args.theme, BAKE_THEMES, 'theme');
    const preset = optionalEnum(args.preset, BAKE_PRESETS, 'preset');
    const nativeHtmlPath = args.nativeHtmlPath !== undefined
      ? resolvePath(args.nativeHtmlPath, 'nativeHtmlPath', cwd)
      : undefined;

    return withTempDir(async (tempDir) => {
      const storyFile = resolveJsonInput({
        inputPath: args.inputPath,
        inlineValue: args.story,
        pathField: 'inputPath',
        inlineField: 'story',
        tempDir,
        tempFilename: 'story.json',
        cwd,
      });
      const cliArgs = ['story', 'pptx', ...(nativeHtmlPath ? [nativeHtmlPath] : []), storyFile, outputPath, '--json'];
      if (args.story !== undefined) cliArgs.push('--base-dir', cwd);
      if (theme !== undefined) cliArgs.push('--theme', theme);
      if (preset !== undefined) cliArgs.push('--preset', preset);
      if (args.repoRoot !== undefined) cliArgs.push('--repo-root', resolvePath(args.repoRoot, 'repoRoot', cwd));
      const result = await runCli(cliArgs);
      if (result.status === 0) {
        const parsed = parseJsonOrText(result.stdout);
        if (isPlainObject(parsed)) {
          return toolResult({
            ...parsed,
            ...(parsed.outputPath === undefined ? { outputPath: parsed.output ?? outputPath } : {}),
          });
        }
      }
      return cliOutcomeToToolResult(result, { fallbackOk: { command: 'story', action: 'pptx', outputPath } });
    });
  },

  async archify_compare(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(
      args,
      ['basePath', 'base', 'headPath', 'head', 'outputPath', 'receiptPath', 'quality', 'repoRoot'],
      'archify_compare',
    );
    const outputPath = args.outputPath !== undefined ? resolvePath(args.outputPath, 'outputPath', cwd) : undefined;
    const receiptPath = args.receiptPath !== undefined ? resolvePath(args.receiptPath, 'receiptPath', cwd) : undefined;

    return withTempDir(async (tempDir) => {
      const baseFile = resolveJsonInput({
        inputPath: args.basePath,
        inlineValue: args.base,
        pathField: 'basePath',
        inlineField: 'base',
        tempDir,
        tempFilename: 'base.architecture.json',
        cwd,
      });
      const headFile = resolveJsonInput({
        inputPath: args.headPath,
        inlineValue: args.head,
        pathField: 'headPath',
        inlineField: 'head',
        tempDir,
        tempFilename: 'head.architecture.json',
        cwd,
      });
      // A hard timeout can interrupt the CLI between backup and rollback. Its
      // path-independent HTML and receipt must stay private until it exits.
      const stagedHtml = path.join(tempDir, 'architecture-delta.html');
      const stagedReceipt = path.join(tempDir, 'architecture-delta.receipt.json');
      const cliArgs = ['compare', 'architecture', baseFile, headFile, stagedHtml, '--receipt', stagedReceipt, '--json'];
      appendCommonFlags(cliArgs, args, cwd);
      const inputPaths = [baseFile, headFile];
      const receiptTarget = !outputPath && receiptPath && prepareReceiptTarget(receiptPath, inputPaths, cwd);
      let pair;
      let result;
      try {
        if (outputPath) pair = await prepareComparePair(outputPath, receiptPath, inputPaths, cwd);
        result = await runCli(cliArgs);
        if (result.status === 0 && pair) publishComparePair(pair, stagedHtml, stagedReceipt);
      } catch (error) {
        return compareOutputFailure(error, pair ? 'commit' : 'prepare');
      }
      if (result.status === 0 && receiptTarget) {
        let publishedReceipt;
        try {
          publishedReceipt = publishStagedReceipt(stagedReceipt, receiptTarget);
        } catch (error) {
          if (!error?.archifyDiagnostics?.length) {
            const message = `Compare receipt publication failed: ${error?.message ?? error}`;
            error = Object.assign(new Error(message), {
              archifyDiagnostics: [{
                code: 'delta/output-publication',
                severity: 'error',
                message,
                subject: { output: receiptTarget.safeReceiptPath },
                evidence: { reason: { code: error?.code ?? 'unknown' } },
                supportedFixes: ['Inspect the receipt path before retrying.'],
              }],
            });
          }
          return compareOutputFailure(error, 'commit');
        }
        const parsed = parseJsonOrText(result.stdout);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return toolResult({ ...parsed, receiptPath: publishedReceipt });
        }
        return toolResult({
          ok: true,
          command: 'compare',
          type: 'architecture',
          receiptPath: publishedReceipt,
          ...(typeof parsed === 'string' ? { output: parsed } : {}),
        });
      }
      return cliOutcomeToToolResult(result, { fallbackOk: { command: 'compare', type: 'architecture' } });
    });
  },
};

function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function isValidRequestId(id) {
  return typeof id === 'string' || Number.isInteger(id);
}

function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id: isValidRequestId(id) ? id : null,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function checkLimit(name, value, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be an integer between 1 and ${max}.`);
  }
}

export function createMcpServer({
  cwd = process.cwd(),
  env = process.env,
  name = SERVER_NAME,
  version = SERVER_VERSION,
  timeoutMs = 120_000,
  maxConcurrency = 4,
} = {}) {
  checkLimit('timeoutMs', timeoutMs, 2 ** 31 - 1);
  checkLimit('maxConcurrency', maxConcurrency);
  const context = { cwd, runCli: args => runArchifyCli(args, { cwd, env, timeoutMs }) };
  const waiting = [];
  let active = 0;

  // Each tool runs at most one child at a time. Queue before creating temporary
  // inputs and share the slots across batches and independent stdio requests.
  async function callTool(handler, args) {
    if (active < maxConcurrency) active += 1;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      return await handler(args, context);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }

  async function handleSingleMessage(message) {
    if (!isPlainObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return jsonRpcError(isPlainObject(message) ? message.id : null, -32600, 'Invalid Request');
    }

    const hasId = Object.hasOwn(message, 'id') && message.id !== undefined;
    const { id, method, params } = message;

    // Notifications carry no id and must never receive a response.
    if (!hasId) {
      return null;
    }

    if (!isValidRequestId(id)) {
      return jsonRpcError(null, -32600, 'Invalid Request');
    }

    switch (method) {
      case 'initialize': {
        const requestedVersion = isPlainObject(params) ? params.protocolVersion : undefined;
        return jsonRpcResult(id, {
          protocolVersion: negotiateProtocolVersion(requestedVersion),
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name,
            version,
          },
          instructions: [
            'Archify deterministic diagram and local code analysis server.',
            'First diagram workflow: (1) call archify_get_template({ type, detail: "minimal" }) to get a valid starting specimen, text budgets, and opening tips (use detail: "full" for the complete schema and checklist); (2) author diagram JSON and call archify_validate; (3) call archify_render to write standalone HTML (and optional SVG), archify_finalize for the full verified delivery pipeline (validate, deliver, check, and browser check), or archify_export_excalidraw for .excalidraw.',
            'Mutually exclusive inputs: provide exactly one of a file path (inputPath / basePath / headPath) or inline content (diagram / markdown / story / base / head) — never more than one.',
            'Workspace paths: relative paths resolve against the server process working directory (cwd), and written artifact responses report resolved absolute paths.',
            'Code analysis to diagram: run archify_code_analysis({ repoPath }) for deterministic module-graph/findings evidence, fetch a native template with archify_get_template({ type: "architecture" }), author evidence-backed IR JSON, validate/render it, and optionally pass irPath back to archify_code_analysis to verify alignment.',
          ].join(' '),
        });
      }
      case 'ping':
        return jsonRpcResult(id, {});
      case 'tools/list':
        return jsonRpcResult(id, { tools: TOOL_DEFINITIONS });
      case 'tools/call': {
        if (!isPlainObject(params) || typeof params.name !== 'string') {
          return jsonRpcError(id, -32602, 'Invalid params: tools/call requires a string "name".');
        }
        if (!Object.hasOwn(TOOL_HANDLERS, params.name)) {
          return jsonRpcError(id, -32602, `Unknown tool: ${params.name}`);
        }
        try {
          const result = await callTool(TOOL_HANDLERS[params.name], params.arguments ?? {});
          return jsonRpcResult(id, result);
        } catch (error) {
          if (error instanceof ToolInputError) {
            return jsonRpcResult(id, toolResult({ ok: false, error: error.message }, { isError: true }));
          }
          if (Array.isArray(error?.archifyDiagnostics) && error.archifyDiagnostics.length > 0) {
            return jsonRpcResult(id, toolResult({
              ok: false,
              error: error.message,
              diagnostics: error.archifyDiagnostics,
            }, { isError: true }));
          }
          return jsonRpcResult(id, toolResult({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }, { isError: true }));
        }
      }
      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  async function handleMessage(message) {
    if (Array.isArray(message)) {
      if (message.length === 0) {
        return jsonRpcError(null, -32600, 'Invalid Request');
      }
      const replies = (await Promise.all(message.map((entry) => handleSingleMessage(entry))))
        .filter((reply) => reply !== null);
      return replies.length > 0 ? replies : null;
    }
    return handleSingleMessage(message);
  }

  return { handleMessage };
}

export function startMcpServer({
  input = process.stdin,
  output = process.stdout,
  errorOutput = process.stderr,
  cwd,
  env,
  timeoutMs,
  maxConcurrency,
  maxLineBytes = 16 * 1024 * 1024,
} = {}) {
  checkLimit('maxLineBytes', maxLineBytes);
  const server = createMcpServer({ cwd, env, timeoutMs, maxConcurrency });
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let lineBytes = 0;
  let closed = false;
  let ended = false;
  let settled = false;
  let writeCallbackErrored = false;
  let outputErrorSeen = false;
  let inFlight = 0;
  let pendingWrites = 0;
  let resolveDone;

  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const maybeFinish = () => {
    if ((ended || closed) && inFlight === 0 && pendingWrites === 0) {
      resolveDone();
    }
  };

  const writeMessage = (message) => {
    if (closed || !message) return;
    pendingWrites += 1;
    try {
      output.write(`${JSON.stringify(message)}\n`, (error) => {
        pendingWrites -= 1;
        if (error) {
          writeCallbackErrored = true;
          if (!closed) {
            closed = true;
            if (error.code !== 'EPIPE') {
              errorOutput.write(`archify-mcp write error: ${error?.message || error}\n`);
            }
          }
        }
        maybeFinish();
      });
    } catch (error) {
      pendingWrites -= 1;
      closed = true;
      errorOutput.write(`archify-mcp write error: ${error?.message || error}\n`);
      maybeFinish();
    }
  };

  const dispatchLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      writeMessage(jsonRpcError(null, -32700, 'Parse error'));
      return;
    }
    inFlight += 1;
    server.handleMessage(parsed)
      .then((response) => {
        if (response !== null) writeMessage(response);
      })
      .catch((error) => {
        errorOutput.write(`archify-mcp handler error: ${error?.stack || error?.message || error}\n`);
        if (isPlainObject(parsed) && Object.hasOwn(parsed, 'id') && parsed.id !== undefined) {
          writeMessage(jsonRpcError(parsed.id, -32603, 'Internal error'));
        }
      })
      .finally(() => {
        inFlight -= 1;
        maybeFinish();
      });
  };

  const finishLine = () => {
    const tail = decoder.end();
    if (buffer !== null) dispatchLine(buffer + tail);
    buffer = '';
    lineBytes = 0;
  };

  const onData = (chunk) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(0x0a, start);
      const end = newline === -1 ? bytes.length : newline;
      if (buffer !== null) {
        lineBytes += end - start;
        if (lineBytes > maxLineBytes) {
          // Drop the entire frame, including any later chunks up to its newline.
          buffer = null;
          writeMessage(jsonRpcError(null, -32700, `Input line exceeds ${maxLineBytes} bytes.`));
        } else {
          buffer += decoder.write(bytes.subarray(start, end));
        }
      }
      if (newline === -1) break;
      finishLine();
      start = newline + 1;
    }
  };

  const onEnd = () => {
    ended = true;
    finishLine();
    maybeFinish();
  };

  const onOutputError = (error) => {
    outputErrorSeen = true;
    closed = true;
    if (error?.code !== 'EPIPE') {
      errorOutput.write(`archify-mcp stdout error: ${error?.message || error}\n`);
    }
    if (settled) {
      output.off?.('error', onOutputError);
      output.off?.('close', onOutputClose);
      return;
    }
    maybeFinish();
  };

  const onOutputClose = () => {
    closed = true;
    if (settled) {
      output.off?.('error', onOutputError);
      output.off?.('close', onOutputClose);
      return;
    }
    maybeFinish();
  };

  const onInputError = (error) => {
    errorOutput.write(`archify-mcp stdin error: ${error?.message || error}\n`);
    ended = true;
    maybeFinish();
  };

  output.on('error', onOutputError);
  output.on?.('close', onOutputClose);
  input.on('error', onInputError);
  input.on('data', onData);
  input.on('end', onEnd);
  input.resume?.();

  return done.finally(() => {
    settled = true;
    input.off?.('error', onInputError);
    input.off?.('data', onData);
    input.off?.('end', onEnd);
    if (!writeCallbackErrored || outputErrorSeen) {
      output.off?.('error', onOutputError);
      output.off?.('close', onOutputClose);
    }
  });
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await startMcpServer();
}
