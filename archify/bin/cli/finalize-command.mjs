import path from 'node:path';
import {
  extractExplainerWritingArgs,
  cliConsole,
  cliCwd,
  extractOutDirArgs,
  extractQualityArgs,
  extractRepoRootArgs,
  fail,
  formatDiagnostics,
  prepareExplainerInput,
  rendererPath,
  rejectCliArgument,
  setCliExitCode,
  usage,
} from './runtime.mjs';
import {
  DELIVERY_DIRECTORY_LOCK,
  deliveryPendingPath,
  deliveryProvenancePath,
  deliverySidecarPath,
} from './delivery-paths.mjs';
import {
  inspectArtifactDeliveryProvenance,
  loadPathIdentityRuntime,
} from './delivery-provenance.mjs';
import { executeBrowserEvidence } from './browser-evidence.mjs';

function extractFinalizeReceiptArgs(args) {
  const rest = [];
  let receiptPath;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--receipt') {
      receiptPath = args[index + 1];
      if (!receiptPath || receiptPath.startsWith('--')) rejectCliArgument('--receipt requires a JSON output path.', {
        code: 'cli/missing-option-value',
        subject: { option: '--receipt' },
        supportedFixes: ['provide one .json path after --receipt'],
      });
      index += 1;
      continue;
    }
    if (arg.startsWith('--receipt=')) {
      receiptPath = arg.slice('--receipt='.length);
      if (!receiptPath) rejectCliArgument('--receipt requires a JSON output path.', {
        code: 'cli/missing-option-value',
        subject: { option: '--receipt' },
        supportedFixes: ['provide one .json path after --receipt'],
      });
      continue;
    }
    rest.push(arg);
  }
  return { rest, receiptPath };
}

function extractCandidateSha256Args(args) {
  const rest = [];
  let candidateSha256;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--candidate-sha256') {
      candidateSha256 = args[index + 1];
      if (!candidateSha256 || candidateSha256.startsWith('--')) rejectCliArgument('--candidate-sha256 requires a SHA-256 digest.', {
        code: 'cli/missing-option-value',
        subject: { option: '--candidate-sha256' },
        supportedFixes: ['provide the candidate sha256 from the passing validate receipt'],
      });
      index += 1;
      continue;
    }
    if (arg.startsWith('--candidate-sha256=')) {
      candidateSha256 = arg.slice('--candidate-sha256='.length);
      if (!candidateSha256) rejectCliArgument('--candidate-sha256 requires a SHA-256 digest.', {
        code: 'cli/missing-option-value',
        subject: { option: '--candidate-sha256' },
        supportedFixes: ['provide the candidate sha256 from the passing validate receipt'],
      });
      continue;
    }
    rest.push(arg);
  }
  if (candidateSha256 !== undefined && !/^[0-9a-f]{64}$/.test(candidateSha256)) {
    rejectCliArgument('--candidate-sha256 must be 64 lowercase hexadecimal characters.', {
      code: 'cli/invalid-option-value',
      subject: { option: '--candidate-sha256' },
      evidence: { value: candidateSha256 },
      supportedFixes: ['copy candidate.sha256 from the passing validate receipt without modification'],
    });
  }
  return { rest, candidateSha256 };
}

async function commandFinalize(rawArgs, cliPath) {
  const qualityArgs = extractQualityArgs(rawArgs);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const outDirArgs = extractOutDirArgs(repoArgs.rest, { structured: true });
  const receiptArgs = extractFinalizeReceiptArgs(outDirArgs.rest);
  const candidateArgs = extractCandidateSha256Args(receiptArgs.rest);
  const writingArgs = extractExplainerWritingArgs(candidateArgs.rest);
  candidateArgs.rest = writingArgs.rest;
  const json = candidateArgs.rest.includes('--json');
  const knownOptions = new Set(['--json','--browser-check','--no-update-notice']);
  const unknown = candidateArgs.rest.filter((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown.length) rejectCliArgument(`Unknown finalize option "${unknown[0]}".`, {
    code: 'cli/unknown-option',
    subject: { option: unknown[0] },
    supportedFixes: ['remove the unknown option and retry'],
  });
  const positional = candidateArgs.rest.filter((arg) => !knownOptions.has(arg));
  const [type, input, output] = positional;
  if (!type || !input || !output || positional.length !== 3) rejectCliArgument(usage(), {
    code: 'cli/usage',
    supportedFixes: ['use: archify finalize <type> <input.json> <output.html> [options]'],
  });
  rendererPath(type);

  let runFinalize;
  try {
    ({ runFinalize } = await import('../finalize.mjs'));
  } catch (error) {
    fail(`Could not load finalize: ${error.message}`, 1);
  }

  let result;
  let explainerTemporary;
  try {
    const prepareCandidate = type === 'explainer' ? async (bytes, inputPath) => {
      const preparedExplainer = await prepareExplainerInput(bytes, inputPath, {
        repoRoot: repoArgs.repoRoot, quality: qualityArgs.quality || 'showcase', writingMode: writingArgs.writingMode,
      });
      const { createOwnedTempDirectory } = await import('../../renderers/shared/owned-temp-directory.mjs');
      const { writePreparedBundle } = await import('../../explainer/prepare.mjs');
      explainerTemporary = createOwnedTempDirectory('archify-explainer-finalize-');
      const preparedBundlePath = writePreparedBundle(explainerTemporary.path, preparedExplainer);
      return { preparedExplainer, env: { ARCHIFY_EXPLAINER_PREPARED: preparedBundlePath } };
    } : undefined;
    const pathIdentityRuntime = await loadPathIdentityRuntime();
    result = await runFinalize({
      prepareCandidate,
      cliPath,
      type,
      input,
      output,
      quality: qualityArgs.quality || 'showcase',
      repoRoot: repoArgs.repoRoot,
      writingMode: writingArgs.writingMode,
      browserCheck: candidateArgs.rest.includes('--browser-check'),
      updateNotice: !candidateArgs.rest.includes('--no-update-notice'),
      candidateSha256: candidateArgs.candidateSha256,
      outDir: outDirArgs.outDir,
      receiptPath: receiptArgs.receiptPath,
      inspectDelivery: artifact => inspectArtifactDeliveryProvenance(artifact, true, pathIdentityRuntime),
      deliveryPaths: artifact => ({
        provenance: deliveryProvenancePath(artifact),
        pending: deliveryPendingPath(artifact),
        lock: deliverySidecarPath(artifact, '.delivery-lock.json'),
        directoryLock: path.join(path.dirname(deliveryProvenancePath(artifact)), DELIVERY_DIRECTORY_LOCK),
      }),
      runBrowserCheck: options => executeBrowserEvidence({
        ...options, command: 'browser-check', capture: false, requireProvenance: true,
      }),
    });
  } catch (error) {
    const failure = {
      schemaVersion: 1,
      ok: false,
      command: 'finalize',
      status: 'fail',
      type,
      quality: qualityArgs.quality || 'showcase',
      specification: { path: path.resolve(cliCwd(), input) },
      artifact: { path: path.resolve(cliCwd(), output) },
      gates: Object.fromEntries(['validate', 'deliver', 'check', 'browser-check'].map((stage) => [stage, 'not-run'])),
      browserCheck: {requested:type !== 'explainer' || candidateArgs.rest.includes('--browser-check'),ran:false},
      diagnostics: error.archifyDiagnostics || [{
        code: error.finalizeCode || 'finalize/runtime',
        severity: 'error',
        message: error.message,
        ...(error.finalizeEvidence ? { evidence: error.finalizeEvidence } : {}),
      }],
      visualReview: 'not-requested',
    };
    if (json) cliConsole().log(JSON.stringify(failure));
    else cliConsole().error(formatDiagnostics('finalize could not start', failure.diagnostics));
    setCliExitCode(1);
    return;
  } finally {
    if (explainerTemporary) await explainerTemporary.cleanup();
  }

  if (json) {
    cliConsole().log(JSON.stringify(result.summary));
  } else {
    cliConsole().log(`finalize ${result.summary.status}: ${result.summary.artifact.path}`);
    cliConsole().log(`gates ${Object.entries(result.summary.gates).map(([stage, status]) => `${stage}:${status}`).join(' ')}`);
    cliConsole().log(`receipt ${result.summary.evidence.receipt}`);
    cliConsole().log(`perceptual visual review ${result.summary.visualReview}`);
    if (result.summary.delivery) cliConsole().log(result.summary.delivery);
    const errors = (result.summary.diagnostics || []).filter((entry) => entry.severity !== 'warning');
    if (errors.length) {
      cliConsole().error(formatDiagnostics('finalize failed', errors));
      const defect = errors.find(entry => entry.code === 'engine/layout-defect');
      if (defect) {
        const { specification, quality, failedStage } = result.summary;
        cliConsole().error(`${type} ${quality} ${failedStage} (${defect.evidence.codes.join(', ')}) — ${specification.path} sha256 ${specification.sha256}`);
      }
    }
    for (const entry of result.summary.diagnostics || []) {
      if (entry.severity === 'warning') cliConsole().error(`warning [${entry.code}] ${entry.message}`);
    }
    const offer = result.summary.codeAnalysisOffer;
    if (offer) {
      const { nodeCommand } = await import('../../modules/code-analysis/lib/task-command.mjs');
      const installNotice = offer.dependencies === 'missing' ? ' (analysis components are missing; reinstall Archify first)' : '';
      cliConsole().log(`Architecture Diagnosis available (not run)${installNotice}: ${nodeCommand(offer.start.argv.slice(1))}`);
    }
    if (result.summary.update?.noticeRequired) cliConsole().log(result.summary.update.noticeText);
  }
  setCliExitCode(result.exitCode);
}

export { extractCandidateSha256Args, commandFinalize };
