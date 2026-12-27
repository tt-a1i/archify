import { rendererEnv, rendererContext } from './renderer-context.mjs';
import { softwareNoticesHtml } from './software-notices.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withElementDetails } from './element-details.mjs';
import { applyTemplate, renderCards } from './utils.mjs';
import { validateSchema } from './validator.mjs';
import { verifyRepositoryEvidence } from './repository-evidence.mjs';
import { installRendererDiagnosticBoundary, throwDiagnosticError, recordDiagnostic } from './diagnostics.mjs';
import { validateEngineeringProfile, validateShowcaseSourceText } from './engineering-profiles.mjs';
import { resolveOutputPath, validateAuthoredOutputPath } from './output-path.mjs';
import {
  captureAtomicOutput,
  captureRegularFileBinding,
  publishRegularFileBinding,
  releaseRegularFileBinding,
  removeOwnedRegularFile,
  verifyAtomicOutput,
} from './atomic-output.mjs';
import { registerLocale, localeDiagnostics } from './i18n.mjs';
import { prepareDiagramBrandMarks } from './brand-marks.mjs';
import { SVG_DIAGRAM_TYPES } from './diagram-types.mjs';
import {
  collectExplanations,
  collectPayloads,
  normalizeReturnLink,
  validateCrossCollectionContracts,
  validateReturnLink,
} from './diagram-semantics.mjs';

// Preserve the original module entry point for programmatic renderer callers.
export * from './svg-semantics.mjs';
export * from './diagram-semantics.mjs';

const defaultOutputGuards = new Map();
const outputPathGuards = () => rendererContext()?.outputGuards ?? defaultOutputGuards;
let renderCandidateSequence = 0;

// meta.locale is renderer-owned Viewer UI, not authored content. Each message
// resolves as: valid meta.translations value → bundled catalog enrolled in
// locales/manifest.json → English (see i18n.mjs). Every fallback is disclosed
// by human renderers on stderr. Diagnostic JSON mode records warnings without
// mixing text into failure receipts; validate/deliver disclose them publicly.
function applyLocaleTranslations(diagramType, diagram) {
  const locale = diagram.meta?.locale;
  if (!locale) return;
  registerLocale(locale, diagram.meta.translations);
  for (const diagnostic of localeDiagnostics(diagramType, diagram.meta)) {
    recordDiagnostic(diagnostic);
    if (rendererEnv().ARCHIFY_DIAGNOSTIC_FORMAT !== 'json') {
      (rendererContext() ?? process).stderr.write(`archify: ${diagnostic.message}\n`);
    }
  }
}

export function validateDiagramInput(diagramType, diagram, cwd, qualityProfile) {
  validateShowcaseSourceText(diagramType, diagram, qualityProfile);
  const authoredOutput = diagram?.meta?.output;
  if (authoredOutput !== undefined) validateAuthoredOutputPath(authoredOutput, { cwd });
  validateSchema(diagramType, diagram);
  applyLocaleTranslations(diagramType, diagram);
  validateCrossCollectionContracts(diagramType, diagram);
  validateReturnLink(diagramType, diagram);
  validateEngineeringProfile(diagramType, diagram);
}

export function diagramTemplate(skillRoot) {
  return fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8').replace('</head>', `${softwareNoticesHtml}\n</head>`);
}

// Common CLI head: node render-<type>.mjs [input.json] [output.html]
// Keep this synchronous because callers also use it to establish the guarded
// output path before testing a last-moment filesystem alias change.
export function loadDiagram({
  rendererDir, diagramType, defaultExample, argv = rendererContext()?.argv ?? process.argv,
  cwd = rendererContext()?.cwd() ?? process.cwd(), installProcessBoundary = !rendererContext(), qualityProfile,
}) {
  if (installProcessBoundary) installRendererDiagnosticBoundary();
  const skillRoot = path.resolve(rendererDir, '../..');
  const inputPath = path.resolve(cwd, argv[2] || path.join(skillRoot, 'examples', defaultExample));
  let input;
  try {
    input = fs.readFileSync(inputPath, 'utf8');
  } catch (error) {
    if (!isFilesystemError(error)) throw error;
    const message = `Input could not be read: ${error.message}`;
    throwDiagnosticError(message, [{
      code: 'input/read', message,
      subject: { input: inputPath },
      evidence: { systemCode: error.code, reason: error.message },
      supportedFixes: ['provide one readable JSON input file'],
    }]);
  }
  let diagram;
  try {
    diagram = JSON.parse(input);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const message = `Input JSON could not be parsed: ${error.message}`;
    throwDiagnosticError(message, [{
      code: 'input/json-parse', message,
      subject: { input: inputPath },
      evidence: { reason: error.message },
      supportedFixes: ['repair the JSON syntax and run validation again'],
    }]);
  }
  validateDiagramInput(diagramType, diagram, cwd, qualityProfile);
  const sourceWarnings = [];
  const sourceEvidence = verifyRepositoryEvidence(diagramType, diagram, rendererEnv().ARCHIFY_REPO_ROOT, { warnings: sourceWarnings });
  for (const warning of sourceWarnings) recordDiagnostic(warning);
  const template = diagramTemplate(skillRoot);
  const outputRequest = {
    requestedOutput: argv[3],
    authoredOutput: diagram.meta?.output,
    defaultOutput: `${diagramType}.html`,
    inputPaths: [inputPath],
    cwd,
  };
  let outPath;
  try {
    ({ outputPath: outPath } = resolveOutputPath(outputRequest));
  } catch (error) {
    throwOutputError(error, path.resolve(cwd, outputRequest.requestedOutput || outputRequest.authoredOutput || outputRequest.defaultOutput));
  }
  outputPathGuards().set(outPath, outputRequest);
  return { diagram, template, outPath, sourceEvidence, sourceWarnings };
}

// Brand URL capture is the only asynchronous authoring step. Typed renderers
// opt into it through this wrapper without changing loadDiagram's long-lived
// synchronous safety contract.
export async function loadDiagramWithBrandMarks(options) {
  const loaded = loadDiagram(options);
  await prepareDiagramBrandMarks(options.diagramType, loaded.diagram);
  return loaded;
}

const START_TYPES = new Set(SVG_DIAGRAM_TYPES);

function isFilesystemError(error) {
  return typeof error?.code === 'string'
    && typeof error?.syscall === 'string'
    && typeof error?.errno === 'number';
}

function throwOutputError(error, output) {
  if (error?.archifyDiagnostics || !isFilesystemError(error)) throw error;
  const message = `Output could not be written: ${error.message}`;
  throwDiagnosticError(message, [{
    code: 'output/write', message,
    subject: { output },
    evidence: { systemCode: error.code, reason: error.message },
    supportedFixes: ['choose a writable HTML file path and ensure its parent directories can be created'],
  }]);
}

function throwAtomicOutputFailure(result, output) {
  const reason = result.reason || { code: 'unclassified' };
  const changed = result.status === 'different';
  const candidate = reason.code.startsWith('candidate-');
  const nonRegular = ['target-not-regular-file', 'candidate-not-regular-file'].includes(reason.code);
  const hardlinked = ['target-hardlinked', 'candidate-hardlinked'].includes(reason.code);
  const message = changed
    ? 'Output target changed while the rendered artifact was being prepared.'
    : nonRegular
      ? candidate
        ? 'Temporary output candidate is no longer a regular file.'
        : 'Output already exists and is not a regular file.'
      : hardlinked
        ? candidate
          ? 'Temporary output candidate has multiple hard-link names.'
          : 'Output already exists through multiple hard-link names.'
        : 'Output target stability could not be determined safely before commit.';
  throwDiagnosticError(message, [{
    code: changed
      ? 'output/target-changed'
      : nonRegular
        ? 'output/target-not-regular-file'
        : hardlinked
          ? 'output/target-hardlinked'
          : 'output/target-indeterminate',
    message,
    subject: { output },
    evidence: { relation: reason },
    supportedFixes: [hardlinked
      ? 'choose a non-hardlinked output path; atomic replacement cannot update every hard-link name'
      : 'retry after other processes stop replacing or redirecting the output path'],
  }]);
}

function stageRenderedHtml(outputPath, html, mode) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    renderCandidateSequence += 1;
    const candidatePath = path.join(
      path.dirname(outputPath),
      `.archify-render-${process.pid}-${Date.now().toString(36)}-${renderCandidateSequence}.tmp`,
    );
    let descriptor;
    let identity;
    try {
      const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0);
      descriptor = fs.openSync(
        candidatePath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow,
        mode ?? 0o666,
      );
      let metadata;
      try {
        metadata = fs.fstatSync(descriptor, { bigint: true });
      } catch (error) {
        // A transient first inspection failure must not strand the exclusive
        // candidate. A successful retry binds cleanup to the still-open file;
        // if both inspections fail, preserving the unknown entry is safer.
        try {
          const retry = fs.fstatSync(descriptor, { bigint: true });
          if (retry.isFile() && retry.ino !== 0n) {
            identity = { device: retry.dev, inode: retry.ino };
          }
        } catch {}
        throw error;
      }
      if (!metadata.isFile() || metadata.ino === 0n) {
        throw new Error('Temporary render candidate identity could not be verified safely.');
      }
      identity = { device: metadata.dev, inode: metadata.ino };
      fs.writeFileSync(descriptor, html);
      // Creation modes are filtered through the process umask. An atomic
      // replacement must retain the exact permissions of an existing target,
      // while a brand-new target should keep normal umask behavior.
      if (mode !== null) fs.fchmodSync(descriptor, mode);
      fs.closeSync(descriptor);
      descriptor = undefined;
      return { candidatePath, identity };
    } catch (error) {
      if (descriptor !== undefined) {
        try { fs.closeSync(descriptor); } catch {}
      }
      if (error.code === 'EEXIST') continue;
      if (identity) {
        const cleanup = removeOwnedRegularFile(candidatePath, identity);
        if (!['removed', 'absent', 'preserved'].includes(cleanup.status)) {
          const cleanupError = new Error(`${error.message}; temporary render candidate cleanup also failed.`);
          cleanupError.cause = error;
          throw cleanupError;
        }
      }
      throw error;
    }
  }
  const error = new Error(`Could not reserve a temporary render candidate beside "${outputPath}".`);
  error.code = 'EEXIST';
  error.errno = -17;
  error.syscall = 'open';
  throw error;
}

export function renderDiagramHtml({ template, diagramType, meta, svg, cards, sourceEvidence = null, diagram = null, canvasSourceMap = null }) {
  return applyTemplate(template, {
    title: meta.title,
    subtitle: meta.subtitle,
    svg: withElementDetails(svg, diagramType, diagram),
    cards: renderCards(cards),
    locale: meta.locale,
    visualPreset: meta.visual_preset || 'classic',
    diagramButton: diagramType === 'architecture' && Boolean(meta.repository),
    feedbackLinks: meta.feedback_links !== false,
    returnLink: normalizeReturnLink(meta.return),
    sourceEvidence,
    explanations: diagram ? collectExplanations(diagramType, diagram) : null,
    payloads: diagram ? collectPayloads(diagramType, diagram) : null,
    canvasSourceMap,
  });
}

// Common CLI tail: fill the template and write the standalone HTML file.
export function writeDiagram({ outPath, layoutReport = null, warnings = [], ...content }) {
  if (!START_TYPES.has(content.diagramType)) throw new Error(`writeDiagram: unknown diagram type ${JSON.stringify(content.diagramType)}`);
  publishOutputAtomically(outPath, renderDiagramHtml(content));
  // The CLI supplies this private path only for an owned validation directory.
  const layoutReportPath = rendererEnv().ARCHIFY_LAYOUT_REPORT_PATH;
  if (layoutReportPath) {
    if (typeof layoutReport !== 'function') throw new Error(`writeDiagram: ${content.diagramType} provides no layout report`);
    fs.writeFileSync(layoutReportPath, `${JSON.stringify(layoutReport(), null, 2)}\n`, { flag: 'wx' });
  }
  const runtime = rendererContext() ?? process;
  // The CLI expects a single success envelope, even when the compiler and
  // repository verifier both have advice. Keep it out of the HTML payload.
  if (warnings.length && rendererEnv().ARCHIFY_DIAGNOSTIC_FORMAT === 'json') {
    runtime.stderr.write(`${JSON.stringify({ schemaVersion: 1, ok: true, source: 'renderer', diagnostics: warnings })}\n`);
  } else {
    for (const warning of warnings) runtime.stderr.write(`archify: ${warning.message}\n`);
  }
  runtime.stdout.write(`${outPath}\n`);
}

// Publishes any text artifact (HTML, SVG, receipts) through the same
// alias-safe staging and commit sequence the renderers use.
export function publishOutputAtomically(outPath, content) {
  const outputGuard = outputPathGuards().get(outPath);
  let candidatePath;
  let candidateIdentity;
  let candidateBinding;
  try {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const outputCapture = captureAtomicOutput(outPath);
    if (outputCapture.status !== 'captured') throwAtomicOutputFailure(outputCapture, outPath);
    const beforeStage = verifyAtomicOutput(outputCapture.snapshot);
    if (beforeStage.status !== 'match') throwAtomicOutputFailure(beforeStage, outPath);
    ({ candidatePath, identity: candidateIdentity } = stageRenderedHtml(
      outputCapture.commitPath,
      content,
      outputCapture.mode,
    ));

    // The renderer may spend substantial time building HTML after loadDiagram
    // establishes the guard. Re-run it after staging so a last-moment alias
    // cannot redirect the commit onto an input file.
    if (outputGuard) resolveOutputPath(outputGuard);
    const candidateCapture = captureRegularFileBinding(candidatePath, {
      subject: 'candidate',
      expectedSha256: createHash('sha256').update(content).digest('hex'),
      expectedBytes: Buffer.byteLength(content),
      expectedIdentity: candidateIdentity,
      ...(outputCapture.mode === null ? {} : { expectedMode: outputCapture.mode }),
    });
    if (candidateCapture.status !== 'captured') throwAtomicOutputFailure(candidateCapture, outPath);
    candidateBinding = candidateCapture.binding;
    const beforeCommit = verifyAtomicOutput(outputCapture.snapshot);
    if (beforeCommit.status !== 'match') throwAtomicOutputFailure(beforeCommit, outPath);
    const publication = publishRegularFileBinding(
      candidateBinding,
      candidatePath,
      outputCapture.snapshot,
      { subject: 'candidate' },
    );
    if (!['committed', 'committed-with-warning'].includes(publication.status)) {
      throwAtomicOutputFailure(publication, outPath);
    }
    const releasedCandidate = releaseRegularFileBinding(candidateBinding);
    candidateBinding = undefined;
    if (releasedCandidate.status !== 'released') throwAtomicOutputFailure(releasedCandidate, outPath);
    candidatePath = undefined;
    candidateIdentity = undefined;
  } catch (error) {
    throwOutputError(error, outPath);
  } finally {
    outputPathGuards().delete(outPath);
    if (candidateBinding) releaseRegularFileBinding(candidateBinding);
    if (candidatePath && candidateIdentity) {
      const cleanup = removeOwnedRegularFile(candidatePath, candidateIdentity);
      if (!['removed', 'absent', 'preserved'].includes(cleanup.status)) {
        throwAtomicOutputFailure(cleanup, outPath);
      }
    }
  }
}
