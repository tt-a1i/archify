import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  artifactCheckMaxBuffer,
  artifactIdentity,
  checkerDiagnostics,
  checkerOutputLimitDiagnostics,
  cliConsole,
  cliCwd,
  extractQualityArgs,
  extractRepoRootArgs,
  formatDiagnostics,
  rendererEnv,
  rendererFailure,
  rendererPath,
  rejectCliArgument,
  runArtifactStage,
  setCliExitCode,
  skillRoot,
  sourceEvidenceFromArtifact,
} from './runtime.mjs';
import {
  compareReceiptPath,
  loadSidecarPathRuntime,
  setSidecarNamespaceComponentKeyRuntime,
} from './delivery-paths.mjs';
import {
  captureOwnedStagingFile,
  cleanupOwnedStagingDirectory,
  createOwnedEmptyStagingDirectory,
  pathEntryExists,
  releaseOwnedStagingBindings,
} from './staging.mjs';

function reportCompareFailure({ json, stage, error, code = 'delta/internal', details = {}, status = 1, diagnostics }) {
  const receipt = {
    schemaVersion: 1,
    ok: false,
    command: 'compare',
    type: 'architecture',
    stage,
    error,
    diagnostics: diagnostics?.length ? diagnostics : [{
      code,
      severity: 'error',
      message: error,
      subject: details.side ? { side: details.side, ...(details.path ? { path: details.path } : {}) } : {},
      evidence: Object.fromEntries(Object.entries(details).filter(([key]) => !['side', 'path', 'supportedFixes'].includes(key))),
      supportedFixes: details.supportedFixes || [],
    }],
  };
  if (json) cliConsole().log(JSON.stringify(receipt, null, 2));
  else cliConsole().error(formatDiagnostics(error, receipt.diagnostics));
  setCliExitCode(status);
}

function extractCompareOptions(args) {
  const positional = [];
  let receipt;
  let json = false;
  let embedSnapshots = true;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--no-embed-snapshots') {
      embedSnapshots = false;
      continue;
    }
    const inlineReceipt = arg.startsWith('--receipt=');
    if (arg === '--receipt' || inlineReceipt) {
      receipt = inlineReceipt ? arg.slice('--receipt='.length) : args[index + 1];
      if (!receipt || (!inlineReceipt && receipt.startsWith('--'))) rejectCliArgument('--receipt requires a JSON output path.', {
        code: 'cli/missing-option-value',
        subject: { option: '--receipt' },
        supportedFixes: ['provide a JSON output path after --receipt'],
      });
      if (!inlineReceipt) index += 1;
      continue;
    }
    if (arg.startsWith('--')) rejectCliArgument(`Unknown compare option "${arg}".`, {
      code: 'cli/unknown-option',
      subject: { option: arg },
      supportedFixes: ['remove the unknown option and retry'],
    });
    positional.push(arg);
  }
  return { positional, receipt, json, embedSnapshots };
}

function compareCommitError(message, code, details = {}) {
  const error = new Error(message);
  error.compareStage = 'commit';
  error.compareCode = code;
  error.compareDetails = details;
  return error;
}

function compareAtomicOutputFailure(result, label, requestedPath, stage) {
  const reason = result.reason || { code: 'atomic-output-unknown' };
  let code = 'output/target-indeterminate';
  let message = `The compare ${label} target identity could not be verified safely.`;
  let supportedFixes = ['use an ordinary local filesystem path with stable file identity, then retry'];
  if (typeof reason.code === 'string' && reason.code.endsWith('-hardlinked')) {
    code = 'output/target-hardlinked';
    message = `The compare ${label} target has multiple hard links and cannot be replaced atomically.`;
    supportedFixes = [`choose a ${label} path that is absent or names a regular file with one link`];
  } else if (reason.code === 'target-not-regular-file') {
    code = 'output/target-not-regular-file';
    message = `The compare ${label} target is not a regular file.`;
    supportedFixes = [`choose an absent or regular-file path for the ${label}`];
  } else if (result.status === 'different') {
    code = 'output/target-changed';
    message = `The compare ${label} target changed while the artifact pair was being prepared.`;
    supportedFixes = ['retry after other processes stop creating, replacing, or redirecting compare outputs'];
  }
  return {
    stage,
    code,
    message,
    details: {
      side: label,
      path: requestedPath,
      atomicOutput: reason,
      supportedFixes,
    },
  };
}

function commitComparePair({
  htmlCandidate,
  htmlContent,
  receiptCandidate,
  receiptContent,
  outputCapture,
  receiptCapture,
  stagingDirectory,
  verifyAtomicOutput,
  fileBindingRuntime,
}) {
  const {
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  } = fileBindingRuntime || {};
  const targets = [
    {
      label: 'HTML artifact', capture: outputCapture, candidate: htmlCandidate, content: htmlContent, backup: path.join(stagingDirectory, '.previous-output'),
    },
    {
      label: 'receipt', capture: receiptCapture, candidate: receiptCandidate, content: receiptContent, backup: path.join(stagingDirectory, '.previous-receipt'),
    },
  ];
  const targetChanged = (item, result) => {
    const normalized = typeof result === 'string'
      ? { status: 'different', reason: { code: result } }
      : result;
    const failure = compareAtomicOutputFailure(
      normalized,
      item.label,
      item.capture.snapshot.requestedPath,
      'commit',
    );
    const error = compareCommitError(failure.message, failure.code, failure.details);
    error.compareFailure = failure;
    return error;
  };

  const backedUp = [];
  const committed = [];
  let retainSuccessfulBackupBindings = false;
  try {
    if (typeof backupPublicRegularFileBinding !== 'function'
      || typeof captureRegularFileBinding !== 'function'
      || typeof quarantineRemoveRegularFileBinding !== 'function'
      || typeof verifyRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw targetChanged(targets[0], {
        status: 'unknown',
        reason: { code: 'atomic-output-runtime-unavailable' },
      });
    }
    // Re-resolve and bind both requested write slots and candidate inodes
    // before moving either target. The held handles keep bytes, mode and
    // identity authoritative across every publish/finalize transition.
    for (const item of targets) {
      const verification = verifyAtomicOutput(item.capture.snapshot);
      if (verification.status !== 'match') throw targetChanged(item, verification);
      if (item.capture.mode !== null) fs.chmodSync(item.candidate, item.capture.mode);
      const candidate = captureRegularFileBinding(item.candidate, {
        subject: 'compare-candidate',
        expectedSha256: item.content.sha256,
        expectedBytes: item.content.bytes,
        ...(item.capture.mode === null ? {} : { expectedMode: item.capture.mode }),
        expectedLinks: 1,
      });
      if (candidate.status !== 'captured') throw targetChanged(item, candidate);
      item.candidateBinding = candidate.binding;
      item.candidatePresent = true;
      item.candidateIdentity = {
        dev: candidate.identity.device,
        ino: candidate.identity.inode,
      };
      item.candidateMode = candidate.mode;
      if (item.capture.snapshot.target.kind === 'file') {
        const expected = item.capture.snapshot.target;
        const previous = captureRegularFileBinding(item.capture.commitPath, {
          subject: 'previous-compare-target',
          expectedIdentity: { device: expected.device, inode: expected.inode },
          expectedMode: expected.mode,
          expectedLinks: 1,
        });
        if (previous.status !== 'captured') throw targetChanged(item, previous);
        item.previousBinding = previous.binding;
      }
    }
    for (const item of targets) {
      if (item.capture.snapshot.target.kind !== 'file') continue;
      const moved = backupPublicRegularFileBinding(
        item.previousBinding,
        item.capture.commitPath,
        item.backup,
        { subject: 'previous-compare-target' },
      );
      item.backupPresent = moved.backupCreated === true;
      item.backupVerified = moved.backupVerified === true;
      if (item.backupPresent) backedUp.push(item);
      if (moved.status === 'recovery-required' && moved.recoveryFile) {
        item.backupRecovery = moved.recoveryFile;
      }
      if (moved.status !== 'backed-up') throw targetChanged(item, moved);
    }
    for (const item of targets) {
      const candidate = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.candidate,
        expectedLinks: 1,
      });
      if (candidate.status !== 'match') throw targetChanged(item, candidate);
      try {
        // linkSync is the no-clobber publish primitive: unlike renameSync, it
        // fails with EEXIST if another writer claims an absent slot after the
        // final snapshot verification.
        fs.linkSync(item.candidate, item.capture.commitPath);
      } catch (error) {
        if (error?.code === 'EEXIST') {
          throw targetChanged(
            item,
            'target-claimed-during-publish',
          );
        }
        throw error;
      }
      item.committedIdentity = item.candidateIdentity;
      committed.push(item);
      const linked = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.capture.commitPath,
        expectedLinks: 2,
      });
      if (linked.status !== 'match') throw targetChanged(item, linked);
    }
    for (const item of committed) {
      const current = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.capture.commitPath,
        expectedLinks: 2,
      });
      if (current.status !== 'match') throw targetChanged(item, current);
    }
    // The target remains the durable link. Removing the staging links inside
    // the transaction keeps successful outputs at nlink=1 even if the outer
    // best-effort staging-directory cleanup later fails.
    for (const item of committed) {
      const staged = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.candidate,
        expectedLinks: 2,
      });
      if (staged.status !== 'match') throw targetChanged(item, staged);
      const retired = quarantineRemoveRegularFileBinding(
        item.candidateBinding,
        item.candidate,
        { subject: 'compare-candidate', expectedLinks: 2 },
      );
      if (retired.status !== 'removed') throw targetChanged(item, retired);
      item.candidatePresent = false;
    }
    for (const item of committed) {
      const finalized = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.capture.commitPath,
        expectedLinks: 1,
      });
      if (finalized.status !== 'match') throw targetChanged(item, finalized);
    }
    retainSuccessfulBackupBindings = true;
    return {
      ownedBackupEntries: backedUp
        .filter((item) => item.backupPresent)
        .map((item) => ({
          filePath: item.backup,
          binding: item.previousBinding,
          subject: 'previous-compare-backup',
          expectedLinks: 1,
        })),
    };
  } catch (cause) {
    const rollbackErrors = [];
    const recoveryFiles = targets
      .filter((item) => item.backupRecovery)
      .map((item) => ({
        backup: item.backupRecovery,
        target: item.capture.commitPath,
        verifiedPrevious: false,
      }));
    for (const item of [...committed].reverse()) {
      try {
        const removed = quarantineRemoveRegularFileBinding(
          item.candidateBinding,
          item.capture.commitPath,
          {
            subject: 'published-compare-target',
            expectedLinks: item.candidatePresent ? 2 : 1,
          },
        );
        if (removed.status !== 'removed') {
          if (removed.status === 'recovery-required') {
            recoveryFiles.push({
              backup: removed.recoveryFile,
              target: item.capture.commitPath,
            });
          }
          throw new Error(`the committed target could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
        }
      } catch (error) {
        rollbackErrors.push(`${item.label}: remove failed (${error.message})`);
      }
    }
    for (const item of [...backedUp].reverse()) {
      try {
        if (pathEntryExists(item.capture.commitPath)) {
          const current = item.candidateBinding
            ? verifyRegularFileBinding(item.candidateBinding, {
              filePath: item.capture.commitPath,
              expectedLinks: item.candidatePresent ? 2 : 1,
            })
            : { status: 'different' };
          if (current.status !== 'match') {
            throw new Error(`a changed target claimant prevents restoring the previous file (${current.reason?.code || 'unknown target state'})`);
          }
          const removed = quarantineRemoveRegularFileBinding(
            item.candidateBinding,
            item.capture.commitPath,
            {
              subject: 'published-compare-target',
              expectedLinks: item.candidatePresent ? 2 : 1,
            },
          );
          if (removed.status !== 'removed') {
            if (removed.status === 'recovery-required') {
              recoveryFiles.push({
                backup: removed.recoveryFile,
                target: item.capture.commitPath,
              });
            }
            throw new Error(`the committed target could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
          }
        }
        if (item.backupVerified !== true) {
          throw new Error('the backup entry was never verified as the previous file');
        }
        const currentBackup = verifyRegularFileBinding(item.previousBinding, {
          filePath: item.backup,
          expectedLinks: 1,
        });
        if (currentBackup.status !== 'match') {
          item.backupVerified = false;
          throw new Error('the recoverable backup was replaced before rollback');
        }
        // Publish the previous file without clobbering a claimant that appears
        // after the absence check. The backup remains the recovery source until
        // the restored hard link has been identity-verified.
        fs.linkSync(item.backup, item.capture.commitPath);
        for (const restoredPath of [item.capture.commitPath, item.backup]) {
          const restored = verifyRegularFileBinding(item.previousBinding, {
            filePath: restoredPath,
            expectedLinks: 2,
          });
          if (restored.status !== 'match') {
            throw new Error('the restored target identity could not be verified');
          }
        }
        const retired = quarantineRemoveRegularFileBinding(
          item.previousBinding,
          item.backup,
          { subject: 'previous-compare-target', expectedLinks: 2 },
        );
        if (retired.status !== 'removed') {
          throw new Error(`the restored backup could not be retired safely (${retired.reason?.code || 'unknown target state'})`);
        }
        item.backupPresent = false;
        const finalized = verifyRegularFileBinding(item.previousBinding, {
          filePath: item.capture.commitPath,
          expectedLinks: 1,
        });
        if (finalized.status !== 'match') {
          throw new Error('the restored target changed before rollback finalized');
        }
      } catch (error) {
        rollbackErrors.push(`${item.label}: restore failed (${error.message})`);
        // Track failed restoration rather than probing existence: a permission
        // error must not make cleanup discard a potentially recoverable backup.
        if (item.backupPresent !== false) {
          recoveryFiles.push({
            backup: item.backup,
            target: item.capture.commitPath,
            verifiedPrevious: item.backupVerified === true,
          });
        }
      }
    }
    if (!rollbackErrors.length && cause.compareFailure) {
      throw compareCommitError(
        cause.message,
        cause.compareFailure.code,
        {
          ...cause.compareFailure.details,
          reason: cause.message,
        },
      );
    }
    throw compareCommitError(
      (rollbackErrors.length
        ? 'Architecture Delta pair commit failed and its previous files could not be fully restored.'
        : 'Architecture Delta pair commit failed; the previous files were restored.')
        + (recoveryFiles.length
          ? ` Recovery directory retained at ${path.dirname(recoveryFiles[0].backup)}.`
          : ''),
      rollbackErrors.length ? 'delta/commit-rollback-failed' : 'delta/commit-failed',
      {
        reason: cause.message,
        ...(rollbackErrors.length ? { rollbackErrors } : {}),
        ...(recoveryFiles.length ? {
          recoveryDirectory: path.dirname(recoveryFiles[0].backup),
          recoveryDirectories: [...new Set(recoveryFiles.map(({ backup }) => path.dirname(backup)))],
          recoveryFiles,
        } : {}),
        supportedFixes: recoveryFiles.length
          ? [
            ...recoveryFiles.map(({ backup, target, verifiedPrevious }) => verifiedPrevious
              ? `resolve the filesystem error, inspect the current target, then restore ${JSON.stringify(backup)} to ${JSON.stringify(target)} before retrying`
              : `preserve and inspect the unverified entry at ${JSON.stringify(backup)}; do not treat it as the previous file for ${JSON.stringify(target)}`),
            'remove the recovery directory only after the previous files have been recovered and verified',
          ]
          : ['check that both output paths are writable regular files, then retry'],
      },
    );
  } finally {
    for (const item of targets) {
      if (item.candidateBinding) releaseRegularFileBinding(item.candidateBinding);
      if (item.previousBinding
        && !(retainSuccessfulBackupBindings && item.backupPresent)) {
        releaseRegularFileBinding(item.previousBinding);
      }
    }
  }
}

async function renderValidatedArchitecture(inputPath, outputPath, quality, repoRoot, captureStagingFile) {
  const render = await runArtifactStage([rendererPath('architecture'), inputPath, outputPath], {
    stdio: 'pipe',
    env: rendererEnv(quality, repoRoot, true),
  });
  if (render.status !== 0) {
    const failure = rendererFailure(render);
    const error = new Error(failure.error);
    error.compareStage = 'input';
    error.compareStatus = render.status ?? 1;
    error.diagnostics = failure.diagnostics;
    throw error;
  }
  let artifact;
  if (captureStagingFile) {
    artifact = fs.readFileSync(outputPath);
    captureStagingFile(outputPath, artifactIdentity(artifact));
  }
  const checkMaxBuffer = artifactCheckMaxBuffer();
  const check = await runArtifactStage([path.join(skillRoot, 'scripts/check-render-output.mjs'), outputPath], {
    stdio: 'pipe',
    maxBuffer: checkMaxBuffer,
  });
  if (check.status !== 0) {
    const error = new Error('Validated snapshot failed final artifact checks.');
    error.compareStage = 'check';
    error.compareStatus = check.status ?? 1;
    const outputLimit = checkerOutputLimitDiagnostics(check, checkMaxBuffer);
    if (outputLimit) {
      error.diagnostics = outputLimit;
    } else {
      try {
        error.checker = JSON.parse(check.stdout);
        error.diagnostics = checkerDiagnostics(error.checker);
      } catch {
        error.diagnostics = [];
      }
    }
    throw error;
  }
  artifact ||= fs.readFileSync(outputPath);
  return {
    artifact,
    html: artifact.toString('utf8'),
    checks: JSON.parse(check.stdout),
    sourceEvidence: sourceEvidenceFromArtifact(artifact),
  };
}

function parseCompareArguments(args) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const options = extractCompareOptions(repoArgs.rest);
  const [type, baseInput, headInput, requestedOutput] = options.positional;
  if (type && type !== 'architecture') {
    rejectCliArgument('compare is currently supported for architecture diagrams only.', {
      code: 'cli/unsupported-option',
      subject: { type },
      supportedFixes: ['use: archify compare architecture <base.json> <head.json> [output.html] [options]'],
    });
  }
  if (!type || !baseInput || !headInput || options.positional.length > 4) {
    rejectCliArgument('Use: archify compare architecture <base.json> <head.json> [output.html] [--json] [--no-embed-snapshots]', {
      code: 'cli/usage',
      supportedFixes: ['use: archify compare architecture <base.json> <head.json> [output.html] [options]'],
    });
  }
  return { qualityArgs, repoArgs, options, type, baseInput, headInput, requestedOutput };
}

async function commandCompare(args, { prepare = false } = {}) {
  if (prepare) {
    parseCompareArguments(args);
    return true;
  }
  const { qualityArgs, repoArgs, options, type, baseInput, headInput, requestedOutput } = parseCompareArguments(args);
  await loadSidecarPathRuntime();
  const {
    canonicalFuturePath,
    resolveOutputPath,
    validateAuthoredOutputPath,
  } = await import('../../renderers/shared/output-path.mjs');
  const {
    captureAtomicOutput,
    verifyAtomicOutput,
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  } = await import('../../renderers/shared/atomic-output.mjs');
  const fileBindingRuntime = {
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  };
  const {
    sameParent,
    sidecarNamespaceComponentKey,
  } = await import('../../renderers/shared/path-semantics.mjs');
  setSidecarNamespaceComponentKeyRuntime(sidecarNamespaceComponentKey);
  let deltaRuntime;
  try {
    deltaRuntime = await import(pathToFileURL(path.join(skillRoot, 'delta/architecture-delta.mjs')).href);
  } catch (error) {
    reportCompareFailure({ json: options.json, stage: 'prepare', error: 'Architecture compare runtime is unavailable.', code: 'delta/runtime-missing', details: { reason: error.message, supportedFixes: ['install the complete Archify skill package'] } });
    return;
  }
  const {
    ArchitectureDeltaError,
    annotateArchitectureSideSvg,
    buildDeltaSvg,
    canonicalArchitecture,
    canonicalArchitectureJson,
    compareArchitecture,
    extractArchitectureSvg,
    extractArtifactCss,
    renderArchitectureDeltaHtml,
    validateArchitectureDeltaHtml,
  } = deltaRuntime;

  const basePath = path.resolve(cliCwd(), baseInput);
  const headPath = path.resolve(cliCwd(), headInput);
  const explicitReceiptTarget = options.receipt ? path.resolve(cliCwd(), options.receipt) : undefined;
  const rawOutputTarget = requestedOutput || 'architecture-delta.html';
  const rawOutputExtension = path.extname(rawOutputTarget);
  // Preserve the established alias-first diagnostic for an already-invalid
  // CLI extension without letting this legacy spelling select the real
  // sidecar namespace for any valid compare output.
  const invalidOutputAliasPreflight = !explicitReceiptTarget
    && rawOutputExtension.toLowerCase() !== '.html'
    ? path.resolve(cliCwd(), rawOutputExtension
      ? `${rawOutputTarget.slice(0, -rawOutputExtension.length)}.receipt.json`
      : `${rawOutputTarget}.receipt.json`)
    : undefined;
  let outputPath;
  try {
    ({ outputPath } = resolveOutputPath({
      cwd: cliCwd(),
      requestedOutput,
      defaultOutput: 'architecture-delta.html',
      inputPaths: [basePath, headPath],
      otherOutputPaths: explicitReceiptTarget
        ? [explicitReceiptTarget]
        : (invalidOutputAliasPreflight ? [invalidOutputAliasPreflight] : []),
    }));
  } catch (error) {
    const outputDiagnostic = error.archifyDiagnostics?.[0];
    reportCompareFailure({
      json: options.json,
      stage: 'prepare',
      error: error.message,
      code: outputDiagnostic?.code || 'output/path-resolution',
      details: {
        ...(outputDiagnostic?.subject || {}),
        ...(outputDiagnostic?.evidence || {}),
        supportedFixes: outputDiagnostic?.supportedFixes || ['choose a safe output path and retry'],
      },
    });
    return;
  }
  const requestedOutputPath = outputPath;
  let receiptPath;
  let requestedReceiptPath;
  if (explicitReceiptTarget) {
    try {
      ({ outputPath: receiptPath } = resolveOutputPath({
        cwd: cliCwd(),
        requestedOutput: options.receipt,
        defaultOutput: options.receipt,
        requiredExtension: '.json',
        inputPaths: [basePath, headPath],
        otherOutputPaths: [outputPath],
      }));
      requestedReceiptPath = receiptPath;
    } catch (error) {
      const outputDiagnostic = error.archifyDiagnostics?.[0];
      reportCompareFailure({
        json: options.json,
        stage: 'prepare',
        error: error.message,
        code: outputDiagnostic?.code || 'output/path-resolution',
        details: {
          ...(outputDiagnostic?.subject || {}),
          ...(outputDiagnostic?.evidence || {}),
          supportedFixes: outputDiagnostic?.supportedFixes || ['choose a safe receipt path and retry'],
        },
      });
      return;
    }
  }
  try {
    outputPath = canonicalFuturePath(requestedOutputPath);
    if (requestedReceiptPath) receiptPath = canonicalFuturePath(requestedReceiptPath);
  } catch (error) {
    const outputDiagnostic = error.archifyDiagnostics?.[0];
    reportCompareFailure({
      json: options.json,
      stage: 'prepare',
      error: error.message,
      code: outputDiagnostic?.code || 'output/path-resolution',
      details: {
        ...(outputDiagnostic?.subject || {}),
        ...(outputDiagnostic?.evidence || {}),
        supportedFixes: outputDiagnostic?.supportedFixes || ['choose safe compare output paths and retry'],
      },
    });
    return;
  }
  let baseBuffer;
  let headBuffer;
  let base;
  let head;
  try {
    baseBuffer = fs.readFileSync(basePath);
    base = JSON.parse(baseBuffer.toString('utf8'));
  } catch (error) {
    reportCompareFailure({ json: options.json, stage: 'input', error: `Could not read base input: ${error.message}`, code: 'delta/base-input', details: { side: 'base', reason: error.message } });
    return;
  }
  try {
    headBuffer = fs.readFileSync(headPath);
    head = JSON.parse(headBuffer.toString('utf8'));
  } catch (error) {
    reportCompareFailure({ json: options.json, stage: 'input', error: `Could not read head input: ${error.message}`, code: 'delta/head-input', details: { side: 'head', reason: error.message } });
    return;
  }

  for (const [side, document] of [['base', base], ['head', head]]) {
    try {
      validateAuthoredOutputPath(document?.meta?.output, { cwd: cliCwd() });
    } catch (error) {
      const diagnosticEntry = error.archifyDiagnostics?.[0];
      reportCompareFailure({
        json: options.json,
        stage: 'input',
        error: `${side === 'base' ? 'Base' : 'Head'} snapshot failed validation: ${error.message}`,
        code: diagnosticEntry?.code || `delta/${side}-validation`,
        details: {
          side,
          ...(diagnosticEntry?.subject?.path ? { path: diagnosticEntry.subject.path } : {}),
          ...(diagnosticEntry?.evidence || {}),
          supportedFixes: diagnosticEntry?.supportedFixes || [],
        },
      });
      return;
    }
  }

  let outputDirectory = path.dirname(outputPath);
  if (receiptPath) {
    const explicitReceiptDirectoryIdentity = sameParent(outputPath, receiptPath);
    if (explicitReceiptDirectoryIdentity.status === 'unknown') {
      reportCompareFailure({
        json: options.json,
        stage: 'prepare',
        error: 'The compare receipt directory identity could not be verified.',
        code: 'delta/receipt-directory-identity-indeterminate',
        details: {
          artifactDirectory: outputDirectory,
          receiptDirectory: path.dirname(receiptPath),
          pathIdentity: explicitReceiptDirectoryIdentity.reason,
          supportedFixes: ['restore access to both output directories or choose paths in one verifiable directory'],
        },
      });
      return;
    }
    if (explicitReceiptDirectoryIdentity.status !== 'match') {
      reportCompareFailure({
        json: options.json,
        stage: 'prepare',
        error: 'The compare receipt must be written beside the HTML artifact.',
        code: 'delta/receipt-directory',
        details: {
          artifactDirectory: outputDirectory,
          receiptDirectory: path.dirname(receiptPath),
          pathIdentity: explicitReceiptDirectoryIdentity.reason,
          supportedFixes: ['choose a --receipt path in the same directory as output.html'],
        },
      });
      return;
    }
  }
  try {
    fs.mkdirSync(outputDirectory, { recursive: true });
  } catch (error) {
    reportCompareFailure({ json: options.json, stage: 'prepare', error: `Could not create compare output directory: ${error.message}`, code: 'delta/output-directory', details: { reason: error.message } });
    return;
  }

  if (!receiptPath) {
    try {
      const defaultReceiptPath = compareReceiptPath(outputPath);
      ({ outputPath: receiptPath } = resolveOutputPath({
        requestedOutput: defaultReceiptPath,
        defaultOutput: defaultReceiptPath,
        requiredExtension: '.json',
        inputPaths: [basePath, headPath],
        otherOutputPaths: [outputPath],
      }));
      requestedReceiptPath = receiptPath;
      receiptPath = canonicalFuturePath(requestedReceiptPath);
    } catch (error) {
      const outputDiagnostic = error.archifyDiagnostics?.[0];
      const namespaceIndeterminate = error?.code === 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE';
      reportCompareFailure({
        json: options.json,
        stage: 'prepare',
        error: error.message,
        code: namespaceIndeterminate
          ? 'delta/receipt-namespace-indeterminate'
          : outputDiagnostic?.code || 'output/path-resolution',
        details: {
          ...(outputDiagnostic?.subject || {}),
          ...(outputDiagnostic?.evidence || {}),
          ...(namespaceIndeterminate ? { pathIdentity: error.sidecarNamespaceReason } : {}),
          supportedFixes: outputDiagnostic?.supportedFixes
            || ['choose a safe receipt path beside the compare artifact and retry'],
        },
      });
      return;
    }
  }

  const receiptDirectoryIdentity = sameParent(outputPath, receiptPath);
  if (receiptDirectoryIdentity.status === 'unknown') {
    reportCompareFailure({
      json: options.json,
      stage: 'prepare',
      error: 'The compare receipt directory identity could not be verified.',
      code: 'delta/receipt-directory-identity-indeterminate',
      details: {
        artifactDirectory: outputDirectory,
        receiptDirectory: path.dirname(receiptPath),
        pathIdentity: receiptDirectoryIdentity.reason,
        supportedFixes: ['restore access to both output directories or choose paths in one verifiable directory'],
      },
    });
    return;
  }
  if (receiptDirectoryIdentity.status !== 'match') {
    reportCompareFailure({
      json: options.json,
      stage: 'prepare',
      error: 'The compare receipt must be written beside the HTML artifact.',
      code: 'delta/receipt-directory',
      details: {
        artifactDirectory: outputDirectory,
        receiptDirectory: path.dirname(receiptPath),
        pathIdentity: receiptDirectoryIdentity.reason,
        supportedFixes: ['choose a --receipt path in the same directory as output.html'],
      },
    });
    return;
  }

  const outputCapture = captureAtomicOutput(requestedOutputPath);
  const receiptCapture = captureAtomicOutput(requestedReceiptPath);
  for (const [capture, label, requestedPath] of [
    [outputCapture, 'HTML artifact', requestedOutputPath],
    [receiptCapture, 'receipt', requestedReceiptPath],
  ]) {
    if (capture.status === 'captured') continue;
    const failure = compareAtomicOutputFailure(capture, label, requestedPath, 'prepare');
    reportCompareFailure({
      json: options.json,
      stage: failure.stage,
      error: failure.message,
      code: failure.code,
      details: failure.details,
    });
    return;
  }
  const outputParent = outputCapture.snapshot.slot;
  const receiptParent = receiptCapture.snapshot.slot;
  if (outputParent.parentDevice !== receiptParent.parentDevice
    || outputParent.parentInode !== receiptParent.parentInode) {
    reportCompareFailure({
      json: options.json,
      stage: 'prepare',
      error: 'The compare receipt must be written beside the HTML artifact.',
      code: 'delta/receipt-directory',
      details: {
        artifactDirectory: outputParent.parentPath,
        receiptDirectory: receiptParent.parentPath,
        supportedFixes: ['choose a --receipt path in the same physical directory as output.html'],
      },
    });
    return;
  }
  outputPath = outputCapture.commitPath;
  receiptPath = receiptCapture.commitPath;
  outputDirectory = path.dirname(outputPath);

  let stagingDirectory;
  let stagingIdentity;
  try {
    const staging = createOwnedEmptyStagingDirectory(
      path.join(outputDirectory, '.archify-compare-'),
    );
    stagingDirectory = staging.directory;
    stagingIdentity = staging.identity;
  } catch (error) {
    reportCompareFailure({ json: options.json, stage: 'prepare', error: `Could not create compare candidate: ${error.message}`, code: 'delta/candidate-directory', details: { reason: error.message } });
    return;
  }

  const baseCandidate = path.join(stagingDirectory, 'base.html');
  const headCandidate = path.join(stagingDirectory, 'head.html');
  const rawBaseCandidate = path.join(stagingDirectory, 'base.raw.html');
  const rawHeadCandidate = path.join(stagingDirectory, 'head.raw.html');
  const rawBaseInput = path.join(stagingDirectory, 'base.snapshot.json');
  const rawHeadInput = path.join(stagingDirectory, 'head.snapshot.json');
  const canonicalBaseInput = path.join(stagingDirectory, 'base.architecture.json');
  const canonicalHeadInput = path.join(stagingDirectory, 'head.architecture.json');
  const htmlCandidate = path.join(stagingDirectory, path.basename(outputPath));
  const receiptCandidate = path.join(stagingDirectory, path.basename(receiptPath));
  let preserveRecoveryDirectory = false;
  const stagingOwnership = [];
  const captureCompareStagingFile = (filePath, content) => captureOwnedStagingFile(
    stagingOwnership,
    filePath,
    fileBindingRuntime,
    { subject: 'compare-staging-entry', content },
  );

  try {
    let baseResult;
    let headResult;
    for (const { side, snapshotPath, buffer } of [
      { side: 'base', snapshotPath: rawBaseInput, buffer: baseBuffer },
      { side: 'head', snapshotPath: rawHeadInput, buffer: headBuffer },
    ]) {
      try {
        fs.writeFileSync(snapshotPath, buffer, { flag: 'wx' });
        captureCompareStagingFile(snapshotPath, artifactIdentity(buffer));
      } catch (error) {
        const message = `Could not freeze ${side} compare snapshot: ${error.message}`;
        reportCompareFailure({
          json: options.json,
          stage: 'prepare',
          error: message,
          code: 'delta/freeze-snapshot',
          details: {
            side,
            ...(error?.code ? { systemCode: error.code } : {}),
            reason: error.message,
            supportedFixes: ['choose a writable compare output directory on the target filesystem'],
          },
        });
        return;
      }
    }
    for (const { side, input, frozenInput, candidate } of [
      { side: 'base', input: basePath, frozenInput: rawBaseInput, candidate: rawBaseCandidate },
      { side: 'head', input: headPath, frozenInput: rawHeadInput, candidate: rawHeadCandidate },
    ]) {
      try {
        await renderValidatedArchitecture(frozenInput, candidate, qualityArgs.quality, repoArgs.repoRoot, captureCompareStagingFile);
      } catch (error) {
        // The frozen snapshot has the same pointers as the authored input.
        // Preserve the entire array so repair links still reach the primary diagnostic.
        const diagnostics = error.diagnostics?.map(entry => ({
          ...entry, subject: { ...entry.subject, side, input },
        }));
        reportCompareFailure({
          json: options.json,
          stage: error.compareStage || 'validate',
          error: `${side === 'base' ? 'Base' : 'Head'} snapshot failed validation: ${error.message}`,
          code: `delta/${side}-validation`,
          details: { side },
          diagnostics,
          status: error.compareStatus || 1,
        });
        return;
      }
    }

    // Validate in authored order before sorting for deterministic SVG geometry.
    let canonicalBase;
    let canonicalHead;
    try {
      canonicalBase = canonicalArchitecture(base, 'base');
      canonicalHead = canonicalArchitecture(head, 'head');
    } catch (error) {
      if (!(error instanceof ArchitectureDeltaError)) throw error;
      reportCompareFailure({ json: options.json, stage: 'compare', error: error.message, code: error.code, details: error.details });
      return;
    }
    canonicalBase.meta.output = base.meta.output;
    canonicalHead.meta.output = head.meta.output;
    const canonicalBaseBytes = Buffer.from(JSON.stringify(canonicalBase));
    const canonicalHeadBytes = Buffer.from(JSON.stringify(canonicalHead));
    fs.writeFileSync(canonicalBaseInput, canonicalBaseBytes);
    captureCompareStagingFile(canonicalBaseInput, artifactIdentity(canonicalBaseBytes));
    fs.writeFileSync(canonicalHeadInput, canonicalHeadBytes);
    captureCompareStagingFile(canonicalHeadInput, artifactIdentity(canonicalHeadBytes));
    baseResult = await renderValidatedArchitecture(
      canonicalBaseInput,
      baseCandidate,
      qualityArgs.quality,
      repoArgs.repoRoot,
      captureCompareStagingFile,
    );
    headResult = await renderValidatedArchitecture(
      canonicalHeadInput,
      headCandidate,
      qualityArgs.quality,
      repoArgs.repoRoot,
      captureCompareStagingFile,
    );

    const semanticHash = (diagram) => createHash('sha256').update(canonicalArchitectureJson(diagram)).digest('hex');
    let compareIr;
    try {
      compareIr = compareArchitecture(base, head, {
        baseRawSha256: createHash('sha256').update(baseBuffer).digest('hex'),
        headRawSha256: createHash('sha256').update(headBuffer).digest('hex'),
        baseSemanticSha256: semanticHash(base),
        headSemanticSha256: semanticHash(head),
        baseBytes: baseBuffer.byteLength,
        headBytes: headBuffer.byteLength,
        baseVerified: Boolean(baseResult.sourceEvidence),
        headVerified: Boolean(headResult.sourceEvidence),
      });
    } catch (error) {
      if (!(error instanceof ArchitectureDeltaError)) throw error;
      reportCompareFailure({ json: options.json, stage: 'compare', error: error.message, code: error.code, details: error.details });
      return;
    }

    const baseSourceSvg = extractArchitectureSvg(baseResult.html);
    const headSourceSvg = extractArchitectureSvg(headResult.html);
    const baseSvg = annotateArchitectureSideSvg(baseSourceSvg, compareIr, 'base');
    const headSvg = annotateArchitectureSideSvg(headSourceSvg, compareIr, 'head');
    const deltaSvg = buildDeltaSvg(baseSourceSvg, headSourceSvg, compareIr);
    // Raw input hashes and byte counts belong in the sidecar receipt, not the
    // artifact. Keeping them out makes formatting-only input rewrites produce
    // the exact same canonical review HTML and artifact hash.
    const artifactIr = {
      ...compareIr,
      base: Object.fromEntries(Object.entries(compareIr.base).filter(([key]) => !['rawSha256', 'bytes'].includes(key))),
      head: Object.fromEntries(Object.entries(compareIr.head).filter(([key]) => !['rawSha256', 'bytes'].includes(key))),
    };
    const html = renderArchitectureDeltaHtml({
      receipt: artifactIr,
      baseSvg,
      deltaSvg,
      headSvg,
      baseHtml: options.embedSnapshots ? baseResult.html : '',
      headHtml: options.embedSnapshots ? headResult.html : '',
      artifactCss: extractArtifactCss(headResult.html),
      embedSnapshots: options.embedSnapshots,
    });
    const deltaValidation = validateArchitectureDeltaHtml(html, artifactIr, {
      embedSnapshots: options.embedSnapshots,
    });
    fs.writeFileSync(htmlCandidate, html);
    if (outputCapture.mode !== null) fs.chmodSync(htmlCandidate, outputCapture.mode);
    const artifact = fs.readFileSync(htmlCandidate);
    captureCompareStagingFile(htmlCandidate, artifactIdentity(artifact));
    const baseChecks = baseResult.checks.checks.filter((check) => check.ok).length;
    const headChecks = headResult.checks.checks.filter((check) => check.ok).length;
    const finalReceipt = {
      ...compareIr,
      artifact: artifactIdentity(artifact),
      validation: {
        checksPassed: baseChecks + headChecks + deltaValidation.checksPassed,
        checkCount: baseResult.checks.checks.length + headResult.checks.checks.length + deltaValidation.checkCount,
        baseComposition: baseResult.checks.composition.status,
        headComposition: headResult.checks.composition.status,
      },
    };
    const receiptBytes = Buffer.from(`${JSON.stringify(finalReceipt, null, 2)}\n`);
    fs.writeFileSync(receiptCandidate, receiptBytes);
    if (receiptCapture.mode !== null) fs.chmodSync(receiptCandidate, receiptCapture.mode);
    captureCompareStagingFile(receiptCandidate, artifactIdentity(receiptBytes));

    try {
      const currentOutput = resolveOutputPath({
        cwd: cliCwd(),
        requestedOutput,
        defaultOutput: 'architecture-delta.html',
        inputPaths: [basePath, headPath],
        otherOutputPaths: [requestedReceiptPath],
      }).outputPath;
      resolveOutputPath({
        cwd: cliCwd(),
        requestedOutput: options.receipt || compareReceiptPath(currentOutput),
        defaultOutput: compareReceiptPath(currentOutput),
        requiredExtension: '.json',
        inputPaths: [basePath, headPath],
        otherOutputPaths: [currentOutput],
      });
    } catch (error) {
      const outputDiagnostic = error.archifyDiagnostics?.[0];
      reportCompareFailure({
        json: options.json,
        stage: 'commit',
        error: error.message,
        code: outputDiagnostic?.code || 'output/path-resolution',
        details: {
          ...(outputDiagnostic?.subject || {}),
          ...(outputDiagnostic?.evidence || {}),
          supportedFixes: outputDiagnostic?.supportedFixes || ['restore safe output paths and retry'],
        },
      });
      return;
    }

    const committed = commitComparePair({
      htmlCandidate,
      htmlContent: finalReceipt.artifact,
      receiptCandidate,
      receiptContent: artifactIdentity(receiptBytes),
      outputCapture,
      receiptCapture,
      stagingDirectory,
      verifyAtomicOutput,
      fileBindingRuntime,
    });
    stagingOwnership.push(...committed.ownedBackupEntries);
    if (options.json) cliConsole().log(JSON.stringify(finalReceipt, null, 2));
    else {
      cliConsole().log(`compared architecture ${requestedOutputPath}`);
      cliConsole().log(`${finalReceipt.validation.checksPassed}/${finalReceipt.validation.checkCount} checks; completeness ${finalReceipt.completeness}; ${finalReceipt.proofLevel}; sha256 ${finalReceipt.artifact.sha256.slice(0, 12)}`);
      cliConsole().log(`receipt ${requestedReceiptPath}`);
    }
  } catch (error) {
    if (error instanceof ArchitectureDeltaError) {
      reportCompareFailure({ json: options.json, stage: 'artifact', error: error.message, code: error.code, details: error.details });
    } else if (error.compareStage === 'commit') {
      preserveRecoveryDirectory = Boolean(error.compareDetails?.recoveryFiles?.length);
      reportCompareFailure({
        json: options.json,
        stage: error.compareStage,
        error: error.message,
        code: error.compareCode,
        details: error.compareDetails,
      });
    } else {
      reportCompareFailure({ json: options.json, stage: 'internal', error: 'Architecture compare failed before commit.', code: 'delta/internal', details: { reason: error.message } });
    }
  } finally {
    try {
      if (!preserveRecoveryDirectory) {
        cleanupOwnedStagingDirectory(
          stagingDirectory,
          stagingIdentity,
          stagingOwnership,
          fileBindingRuntime,
        );
      } else {
        releaseOwnedStagingBindings(stagingOwnership, fileBindingRuntime);
      }
    } catch (error) {
      cliConsole().error(`Warning: could not remove compare staging directory: ${error.message}`);
    }
  }
}

export { commandCompare };
