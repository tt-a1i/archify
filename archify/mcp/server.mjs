#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import {
  captureAtomicOutput,
  captureRegularFileBinding,
  publishRegularFileBinding,
  releaseRegularFileBinding,
  removeOwnedRegularFile,
} from '../renderers/shared/atomic-output.mjs';
import { ALL_DIAGRAM_TYPES, NATIVE_DIAGRAM_TYPES } from '../renderers/shared/diagram-types.mjs';
import { resolveOutputPath } from '../renderers/shared/output-path.mjs';
import { sameEntry } from '../renderers/shared/path-semantics.mjs';
import { BAKE_PRESETS, BAKE_THEMES } from '../renderers/shared/svg-bake.mjs';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(moduleDir, '..');
const cliPath = path.join(skillRoot, 'bin', 'archify.mjs');
const pkgPath = path.join(skillRoot, 'package.json');

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;
const QUALITIES = ['standard', 'showcase'];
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
    name: 'archify_validate',
    description: 'Validate an Archify diagram JSON specification against the official schema and deterministic layout/render checks.',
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
          description: 'Path to an Archify diagram JSON file (provide either inputPath or diagram).',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (provide either diagram or inputPath).',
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
    description: 'Render a validated Archify diagram JSON specification to standalone interactive HTML, with optional SVG export for native diagram types.',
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
          description: 'Path to an Archify diagram JSON file (provide either inputPath or diagram).',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (provide either diagram or inputPath).',
        },
        outputPath: {
          type: 'string',
          description: 'Destination path for the standalone interactive HTML artifact.',
        },
        svgOutputPath: {
          type: 'string',
          description: 'Optional destination .svg path or stem (native diagram types only).',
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
    name: 'archify_export_excalidraw',
    description: 'Export an Archify diagram JSON specification or rendered Archify HTML artifact to an editable native .excalidraw scene file.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['outputPath'],
      properties: {
        type: {
          type: 'string',
          enum: [...NATIVE_DIAGRAM_TYPES],
          description: 'Native diagram type (required for JSON input or inline diagram; omit for HTML artifact input).',
        },
        inputPath: {
          type: 'string',
          description: 'Path to a diagram JSON file or rendered Archify HTML artifact (provide either inputPath or diagram).',
        },
        diagram: {
          type: 'object',
          description: 'Inline Archify diagram JSON object (requires type).',
        },
        outputPath: {
          type: 'string',
          description: 'Destination .excalidraw file path.',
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
    description: 'Run deterministic local static Code Analysis (ts/py/go/java/kotlin/rust/c/cpp; ts covers both JS and TS) on a local repository directory path and return structured findings.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['repoPath'],
      properties: {
        repoPath: {
          type: 'string',
          description: 'Local path to the repository directory to analyze.',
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
    description: 'Export an Archify Story/choreography JSON (or a native HTML artifact with a brief/plan JSON) to an editable .pptx presentation deck.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['outputPath'],
      properties: {
        inputPath: {
          type: 'string',
          description: 'Path to a Story, choreography, or brief/plan JSON file (provide either inputPath or story).',
        },
        story: {
          type: 'object',
          description: 'Inline Story, choreography, or brief/plan JSON object (provide either story or inputPath).',
        },
        nativeHtmlPath: {
          type: 'string',
          description: 'Optional rendered native Archify HTML artifact path (for native HTML + brief/plan mode).',
        },
        outputPath: {
          type: 'string',
          description: 'Destination .pptx file path.',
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
    description: 'Compare two Archify architecture diagram snapshots (base and head) and return structured semantic deltas, optionally writing an interactive HTML diff.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        basePath: {
          type: 'string',
          description: 'Path to the baseline architecture JSON file (provide either basePath or base).',
        },
        base: {
          type: 'object',
          description: 'Inline baseline architecture JSON object (provide either base or basePath).',
        },
        headPath: {
          type: 'string',
          description: 'Path to the head architecture JSON file (provide either headPath or head).',
        },
        head: {
          type: 'object',
          description: 'Inline head architecture JSON object (provide either head or headPath).',
        },
        outputPath: {
          type: 'string',
          description: 'Optional destination path for the interactive comparison HTML artifact.',
        },
        receiptPath: {
          type: 'string',
          description: 'Optional destination path for the JSON comparison receipt.',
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

function runArchifyCli(args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [cliPath, ...args],
      {
        cwd,
        env,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: DEFAULT_MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout = '', stderr = '') => {
        if (!error) {
          resolve({ status: 0, stdout, stderr });
          return;
        }
        if (error.killed) {
          // Partial stdout can look like a successful receipt. Never return it on timeout.
          resolve({ status: 1, stdout: '', stderr: `Archify CLI timed out after ${timeoutMs} ms.` });
          return;
        }
        const status = typeof error.code === 'number' ? error.code : 1;
        resolve({ status, stdout, stderr, error: error.message });
      },
    );
  });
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

export function prepareReceiptTarget(requestedReceiptPath, inputPaths, cwd) {
  const request = {
    requestedOutput: requestedReceiptPath,
    requiredExtension: '.json',
    inputPaths,
    cwd,
  };
  const { outputPath: safeReceiptPath } = resolveOutputPath(request);
  fs.mkdirSync(path.dirname(safeReceiptPath), { recursive: true });
  const capture = captureAtomicOutput(safeReceiptPath);
  if (capture.status !== 'captured') {
    throw new ToolInputError(`Could not capture compare receipt output safely (${capture.reason?.code || capture.status}).`);
  }
  return { request, safeReceiptPath, capture };
}

export function publishStagedReceipt(stagedReceiptPath, target) {
  const { request, safeReceiptPath, capture } = target;
  const bytes = fs.readFileSync(stagedReceiptPath);
  const candidate = path.join(path.dirname(capture.commitPath), `.archify-mcp-receipt-${randomUUID()}.json`);
  let binding;
  let owned;
  try {
    fs.writeFileSync(candidate, bytes, { flag: 'wx', ...(capture.mode === null ? {} : { mode: capture.mode }) });
    const stat = fs.lstatSync(candidate, { bigint: true });
    owned = { device: stat.dev, inode: stat.ino };
    if (capture.mode !== null) fs.chmodSync(candidate, capture.mode);
    const staged = captureRegularFileBinding(candidate, {
      expectedIdentity: owned,
      expectedSha256: createHash('sha256').update(bytes).digest('hex'),
      expectedBytes: bytes.length,
    });
    if (staged.status !== 'captured') {
      throw new ToolInputError(`Could not bind compare receipt candidate (${staged.reason?.code || staged.status}).`);
    }
    binding = staged.binding;
    resolveOutputPath(request);
    const publication = publishRegularFileBinding(binding, candidate, capture.snapshot, { subject: 'compare-receipt' });
    if (!['committed', 'committed-with-warning'].includes(publication.status)) {
      throw new ToolInputError(`Could not publish compare receipt (${publication.reason?.code || publication.status}).`);
    }
    return safeReceiptPath;
  } finally {
    if (binding) releaseRegularFileBinding(binding);
    if (owned) removeOwnedRegularFile(candidate, owned, { subject: 'compare-receipt' });
  }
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
  async archify_validate(rawArgs, { cwd, runCli }) {
    const args = requireObject(rawArgs);
    rejectUnknownKeys(args, ['type', 'inputPath', 'diagram', 'withLayout', 'quality', 'repoRoot'], 'archify_validate');
    const type = requireEnum(args.type, ALL_DIAGRAM_TYPES, 'type');
    const withLayout = optionalBoolean(args.withLayout, 'withLayout');
    if (withLayout && type === 'explainer') {
      throw new ToolInputError('withLayout is only supported for native diagram types, not "explainer".');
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
    const outputPath = resolvePath(args.outputPath, 'outputPath', cwd);
    const hasSvg = args.svgOutputPath !== undefined;
    const svgOutputPath = hasSvg ? resolvePath(args.svgOutputPath, 'svgOutputPath', cwd) : undefined;
    if (hasSvg && !NATIVE_DIAGRAM_TYPES.includes(type)) {
      throw new ToolInputError('svgOutputPath is only supported for native diagram types, not "explainer".');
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
      }

      return toolResult(response);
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
      const receiptOnly = receiptPath !== undefined && outputPath === undefined;
      const receiptTarget = receiptOnly
        ? prepareReceiptTarget(receiptPath, [baseFile, headFile], cwd)
        : undefined;
      // The CLI always validates and writes the pair, defaulting the receipt beside the HTML.
      const targetOutput = outputPath ?? path.join(tempDir, 'architecture-delta.html');
      const targetReceipt = receiptOnly ? path.join(tempDir, 'architecture-delta.receipt.json') : receiptPath;
      const cliArgs = ['compare', 'architecture', baseFile, headFile, targetOutput];
      if (targetReceipt) cliArgs.push('--receipt', targetReceipt);
      cliArgs.push('--json');
      appendCommonFlags(cliArgs, args, cwd);
      const result = await runCli(cliArgs);
      if (result.status === 0 && receiptOnly) {
        const publishedReceipt = publishStagedReceipt(targetReceipt, receiptTarget);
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
          instructions: 'Archify deterministic diagram and local code analysis server. Supports validating, rendering standalone HTML/SVG, exporting editable .excalidraw and .pptx Story decks, comparing architecture snapshots, and running local multi-language code analysis.',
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
