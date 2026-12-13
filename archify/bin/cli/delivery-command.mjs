import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  artifactCheckMaxBuffer,
  artifactIdentity,
  checkerDiagnostics,
  checkerOutputLimitDiagnostics,
  cliConsole,
  cliCwd,
  cliEnv,
  cliStderr,
  diagnostic,
  engineeringProfileFromArtifact,
  extractExplainerWritingArgs,
  extractQualityArgs,
  extractRepoRootArgs,
  formatDiagnostics,
  inputDiagnostic,
  prepareExplainerInput,
  reportArtifactFailure,
  rejectCliArgument,
  rendererEnv,
  rendererFailure,
  rendererPath,
  rendererWarnings,
  runArtifactStage,
  setCliExitCode,
  skillRoot,
  sourceEvidenceFromArtifact,
  specificationLocaleDiagnostics,
  usage,
} from './runtime.mjs';
import {
  DELIVERY_DIRECTORY_LOCK,
  deliveryPendingPath,
  deliveryProvenancePath,
  deliverySidecarPath,
  loadSidecarPathRuntime,
  setSidecarNamespaceComponentKeyRuntime,
} from './delivery-paths.mjs';
import {
  acquireDeliveryLock,
  getDeliveryOwnershipState,
  releaseDeliveryOwnership,
} from './delivery-ownership.mjs';
import {
  captureOwnedStagingFile,
  cleanupOwnedStagingDirectory,
  createOwnedEmptyStagingDirectory,
  releaseOwnedStagingBindings,
} from './staging.mjs';
import { beginDeliveryAttempt, deliveryCheckerReceiptFailure } from './delivery-journal.mjs';
import { deliverySuccessProvenance } from './delivery-provenance.mjs';
import { deliveryTargetStateError } from './delivery-target-state.mjs';
import {
  captureDeliveryTargetState,
  commitDeliveryPair,
  deliveryCommitRecoveryDiagnostic,
  deliveryJournalRecoveryDiagnostic,
  deliveryLockFailureDiagnostic,
  recordDeliveryFailure,
  writeDeliveryFailureReceipt,
} from './delivery-transaction.mjs';

function parseDeliveryArguments(args) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const writingArgs = extractExplainerWritingArgs(repoArgs.rest);
  repoArgs.rest = writingArgs.rest;
  const json = repoArgs.rest.includes('--json');
  const open = repoArgs.rest.includes('--open');
  const noUpdateNotice = repoArgs.rest.includes('--no-update-notice');
  const knownOptions = new Set(['--json', '--open', '--no-update-notice']);
  const unknown = repoArgs.rest.filter((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown.length) rejectCliArgument(`Unknown deliver option "${unknown[0]}".`, {
    code: 'cli/unknown-option',
    subject: { option: unknown[0] },
    supportedFixes: ['remove the unknown option and retry'],
  });
  const positional = repoArgs.rest.filter((arg) => !knownOptions.has(arg));
  const [type, input, requestedOutput] = positional;
  if (!type || !input || positional.length > 3) rejectCliArgument(usage(), {
    code: 'cli/usage',
    supportedFixes: ['use: archify deliver <type> <input.json> [output.html] [options]'],
  });
  const renderer = rendererPath(type);
  return { qualityArgs, repoArgs, writingArgs, json, open, noUpdateNotice, type, input, requestedOutput, renderer };
}

async function commandDeliver(args, { prepare = false } = {}) {
  if (prepare) {
    parseDeliveryArguments(args);
    return true;
  }
  await loadSidecarPathRuntime();
  const { qualityArgs, repoArgs, writingArgs, json, open, noUpdateNotice, type, input, requestedOutput, renderer } = parseDeliveryArguments(args);
  const {
    canonicalFuturePath,
    pathsAlias,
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
  setSidecarNamespaceComponentKeyRuntime((
    await import('../../renderers/shared/path-semantics.mjs')
  ).sidecarNamespaceComponentKey);
  const fileBindingRuntime = {
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  };
  const receiptId = randomUUID();
  let updateCheck;
  let deliveryOwnership;
  let recoveryRequired = false;
  let stagingDirectory;
  let stagingIdentity;
  let deliveryAliasOutput;
  let protectedInputs = type === 'explainer' ? null : [path.resolve(cliCwd(), input)];
  const assertDeliveryInputPaths = output => {
    if (type !== 'explainer' || !output || !/\.html?$/i.test(output)) return;
    if (!protectedInputs) throw new Error('Explainer inputs could not be inspected; failure evidence was not written.');
    for (const target of [deliveryProvenancePath(output), deliveryPendingPath(output), deliverySidecarPath(output, '.delivery-lock.json'), path.join(path.dirname(output), DELIVERY_DIRECTORY_LOCK)]) {
      resolveOutputPath({requestedOutput:target,inputPaths:protectedInputs,requiredExtension:'.json',inputDescription:'an Explainer input'});
    }
  };
  const reportDeliveryFailure = async (options) => {
    try {
      assertDeliveryInputPaths(options.output);
    } catch (error) {
      await reportPreparedArtifactFailure({
        ...options,
        error: error.message,
        diagnostics: [...(options.diagnostics || []), ...(error.archifyDiagnostics || [diagnostic({
          code: 'explainer/input-publication', message: error.message,
          subject: { input: path.resolve(cliCwd(), input), output: options.output },
          supportedFixes: ['repair the original draft and choose evidence paths distinct from its local inputs'],
        })])],
      });
      return { ok: false, status: 'unrecorded' };
    }
    const ownership = deliveryOwnership;
    deliveryOwnership = undefined;
    const recorded = writeDeliveryFailureReceipt({
      ...options,
      ...(updateCheck ? { update: await updateCheck } : {}),
      pathsAlias,
      receiptId,
      ownership,
      releaseOwnership: Boolean(ownership),
      recoveryDirectory: stagingDirectory,
      legacyOutputPaths: deliveryAliasOutput ? [deliveryAliasOutput] : [],
      captureAtomicOutput,
      verifyAtomicOutput,
      fileBindingRuntime,
    });
    if (ownership && (recorded?.ownershipError || recorded?.lockError)?.deliveryOwnershipCode === 'delivery/ownership-lost') {
      recoveryRequired = true;
    }
  };
  const reportPreparedArtifactFailure = async (options) => reportArtifactFailure({
    ...options,
    ...(updateCheck ? { update: await updateCheck } : {}),
  });
  const inputPath = path.resolve(cliCwd(), input);
  let specification;
  let diagram;
  let explainerBundle;
  try {
    specification = fs.readFileSync(inputPath);
    if (type === 'explainer') {
      const { declaredExplainerInputPaths } = await import('../../explainer/prepare.mjs');
      protectedInputs = declaredExplainerInputPaths(specification.toString('utf8'), inputPath);
      explainerBundle = await prepareExplainerInput(specification, inputPath, { repoRoot: repoArgs.repoRoot, quality: qualityArgs.quality, writingMode: writingArgs.writingMode });
      // Prepared patch/finalize inputs may retain resources relative to their
      // original draft rather than the execution-only temporary input.
      protectedInputs = [...new Set([...protectedInputs, explainerBundle.sourcePath,
        ...(explainerBundle.dependencies || []).filter(entry => entry.kind !== 'repository' && !entry.inline && typeof entry.path === 'string').map(entry => entry.path),
      ].filter(Boolean))];
      diagram = explainerBundle.document;
    } else diagram = JSON.parse(specification.toString('utf8'));
  } catch (error) {
    // A rejected prepared bundle may name original resources outside this
    // execution-only draft. Do not trust its paths or publish failure evidence.
    if (type === 'explainer' && cliEnv().ARCHIFY_EXPLAINER_PREPARED) protectedInputs = null;
    const repair = inputDiagnostic(error, inputPath);
    await reportDeliveryFailure({
      json,
      stage: 'input',
      type,
      input: inputPath,
      output: path.resolve(cliCwd(), requestedOutput || `${type}.html`),
      error: `Could not read delivery input "${inputPath}": ${error.message}`,
      diagnostics: error.archifyDiagnostics || [repair],
    });
    return;
  }

  const authoredOutput = diagram?.meta?.output;
  let outputPath;
  let provenancePath;
  let preparedDeliveryTargets;
  try {
    if (type !== 'explainer' || authoredOutput !== undefined) validateAuthoredOutputPath(authoredOutput, { cwd: cliCwd() });
    ({ outputPath } = resolveOutputPath({
      cwd: cliCwd(),
      requestedOutput,
      authoredOutput,
      defaultOutput: `${type}.html`,
      inputPaths: protectedInputs,
    }));
    deliveryAliasOutput = outputPath;
    // Redelivery through a case, normalization, 8.3, or file-symlink alias
    // must replace the existing physical artifact without changing its stored
    // spelling. That keeps its realpath-derived sidecars discoverable.
    outputPath = canonicalFuturePath(outputPath);
  } catch (error) {
    const attemptedOutput = path.resolve(cliCwd(),
      requestedOutput
      || (typeof authoredOutput === 'string' && authoredOutput)
      || `${type}.html`,
    );
    const failure = {
      json,
      stage: 'prepare',
      type,
      input: inputPath,
      output: attemptedOutput,
      error: error.message,
      diagnostics: error.archifyDiagnostics || [diagnostic({
        code: 'output/path-resolution',
        message: error.message,
        subject: { output: attemptedOutput },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
        supportedFixes: ['choose a safe output path and retry'],
      })],
    };
    if (outputPath) {
      await reportDeliveryFailure(failure);
    } else {
      await reportPreparedArtifactFailure({ ...failure, command: 'deliver', receiptId });
    }
    return;
  }
  let outputDirectory = path.dirname(outputPath);
  try {
    fs.mkdirSync(outputDirectory, { recursive: true });
  } catch (error) {
    const message = `Could not create delivery directory "${outputDirectory}": ${error.message}`;
    await reportDeliveryFailure({
      json,
      stage: 'prepare',
      type,
      input: inputPath,
      output: outputPath,
      error: message,
      diagnostics: [diagnostic({
        code: 'delivery/prepare-directory',
        message,
        subject: { outputDirectory },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
        supportedFixes: ['choose a writable output directory'],
      })],
    });
    return;
  }

  // Name semantics such as NTFS per-directory case sensitivity cannot be
  // projected through an unmaterialized directory. Creating the requested
  // physical parent is directory preparation, not artifact/sidecar
  // publication; all input, portable-path and native-resolution contracts
  // above have already passed. Only now may sidecar naming probe the actual
  // directory. A later target snapshot still rejects any authored alias that
  // was retargeted across this boundary.
  try {
    assertDeliveryInputPaths(outputPath);
    const defaultProvenancePath = deliveryProvenancePath(outputPath);
    ({ outputPath: provenancePath } = resolveOutputPath({
      requestedOutput: defaultProvenancePath,
      defaultOutput: defaultProvenancePath,
      requiredExtension: '.json',
      inputPaths: protectedInputs,
      inputDescription: 'the delivery input',
      otherOutputPaths: [outputPath],
    }));
  } catch (error) {
    const attemptedOutput = path.resolve(cliCwd(), requestedOutput || authoredOutput || `${type}.html`);
    const failure = {
      json,
      stage: 'prepare',
      type,
      input: inputPath,
      output: attemptedOutput,
      error: error.message,
      diagnostics: error.archifyDiagnostics || [diagnostic({
        code: 'output/path-resolution',
        message: error.message,
        subject: { output: attemptedOutput },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
        supportedFixes: ['choose a safe output path and retry'],
      })],
    };
    if (error?.code === 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE') {
      await reportPreparedArtifactFailure({ ...failure, command: 'deliver', receiptId });
    } else {
      await reportDeliveryFailure(failure);
    }
    return;
  }

  try {
    const plannedOutputPath = outputPath;
    const artifactCapture = {
      requestedPath: deliveryAliasOutput || outputPath,
      ...captureAtomicOutput(deliveryAliasOutput || outputPath),
    };
    if (artifactCapture.status !== 'captured') {
      throw deliveryTargetStateError(artifactCapture.requestedPath, 'HTML artifact', artifactCapture);
    }
    if (!pathsAlias(artifactCapture.commitPath, plannedOutputPath)) {
      throw deliveryTargetStateError(artifactCapture.requestedPath, 'HTML artifact', {
        status: 'different',
        reason: {
          code: 'write-slot-changed-before-snapshot',
          plannedCommitPath: plannedOutputPath,
          currentCommitPath: artifactCapture.commitPath,
        },
      });
    }
    const requestedProvenancePath = deliveryProvenancePath(artifactCapture.commitPath);
    const provenanceCapture = {
      requestedPath: requestedProvenancePath,
      ...captureAtomicOutput(requestedProvenancePath, {
        requestedEntryPolicy: 'regular-or-absent',
      }),
    };
    if (provenanceCapture.status !== 'captured') {
      throw deliveryTargetStateError(requestedProvenancePath, 'delivery provenance', provenanceCapture);
    }
    preparedDeliveryTargets = { artifact: artifactCapture, provenance: provenanceCapture };
    outputPath = artifactCapture.commitPath;
    provenancePath = provenanceCapture.commitPath;
    outputDirectory = path.dirname(outputPath);
    const { startDeliveryUpdateCheck } = await import('../delivery-update.mjs');
    updateCheck = startDeliveryUpdateCheck({ env: cliEnv() });
  } catch (error) {
    await reportPreparedArtifactFailure({
      command: 'deliver', json, stage: 'prepare', type, input: inputPath, output: outputPath, receiptId,
      error: error.message,
      diagnostics: error.archifyDiagnostics || [diagnostic({
        code: 'output/target-indeterminate',
        message: error.message,
        subject: { output: outputPath },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
        supportedFixes: ['retry only after the output path and its parent directories stop changing'],
      })],
    });
    return;
  }

  // Keep the candidate beside the target so the final rename is one
  // same-filesystem commit. A render or artifact-check failure never touches
  // an existing trusted output.
  try {
    const staging = createOwnedEmptyStagingDirectory(
      path.join(outputDirectory, '.archify-delivery-'),
    );
    stagingDirectory = staging.directory;
    stagingIdentity = staging.identity;
  } catch (error) {
    const message = `Could not create a delivery candidate beside "${outputPath}": ${error.message}`;
    await reportDeliveryFailure({
      json,
      stage: 'prepare',
      type,
      input: inputPath,
      output: outputPath,
      error: message,
      diagnostics: [diagnostic({
        code: 'delivery/prepare-candidate',
        message,
        subject: { output: outputPath },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
        supportedFixes: ['choose a writable output directory on the target filesystem'],
      })],
    });
    return;
  }
  const candidatePath = path.join(stagingDirectory, path.basename(outputPath));
  const specificationSnapshotPath = path.join(stagingDirectory, 'specification.snapshot.json');
  const provenanceCandidatePath = path.join(stagingDirectory, 'delivery-provenance.json');
  let commitRecoveryBackups = [];
  const stagingOwnership = [];
  const captureDeliveryStagingFile = (filePath, content) => captureOwnedStagingFile(
    stagingOwnership,
    filePath,
    fileBindingRuntime,
    { subject: 'delivery-staging-entry', content },
  );

  try {
    try {
      assertDeliveryInputPaths(outputPath);
      deliveryOwnership = acquireDeliveryLock(
        outputPath,
        receiptId,
        inputPath,
        pathsAlias,
        (lockError, initializingOwnership) => recordDeliveryFailure({
          output: outputPath,
          stage: 'prepare',
          input: inputPath,
          error: `Could not start delivery for "${outputPath}": ${lockError.message}`,
          receiptId,
          pathsAlias,
          ownership: initializingOwnership,
          captureAtomicOutput,
          verifyAtomicOutput,
          fileBindingRuntime,
        }),
        deliveryAliasOutput ? [deliveryAliasOutput] : [],
        fileBindingRuntime,
      );
    } catch (error) {
      const message = `Could not start delivery for "${outputPath}": ${error.message}`;
      const recorded = error.deliveryFailureRecord;
      await reportPreparedArtifactFailure({
        command: 'deliver', json, stage: 'prepare', type, input: inputPath, output: outputPath, receiptId,
        error: message,
        ...(recorded ? { provenance: recorded.status } : {}),
        diagnostics: error.deliveryJournalRecovery?.recoveryRequired
          ? [deliveryJournalRecoveryDiagnostic(outputPath, error)]
          : error.deliveryProvenanceRecovery?.recoveryRequired
            ? [
              ...(recorded?.diagnostic ? [recorded.diagnostic] : []),
              deliveryLockFailureDiagnostic(outputPath, error),
            ]
            : [
              deliveryLockFailureDiagnostic(outputPath, error),
              ...(recorded?.diagnostic ? [recorded.diagnostic] : []),
            ],
      });
      return;
    }

    try {
      const state = getDeliveryOwnershipState(deliveryOwnership);
      const targets = captureDeliveryTargetState({
        state,
        requestedOutput: deliveryAliasOutput || outputPath,
        pathsAlias,
        captureAtomicOutput,
        verifyAtomicOutput,
        preparedTargets: preparedDeliveryTargets,
      });
      outputPath = targets.artifact.commitPath;
      provenancePath = targets.provenance.commitPath;
    } catch (error) {
      let releaseError;
      try {
        releaseDeliveryOwnership(deliveryOwnership);
      } catch (cause) {
        releaseError = cause;
      }
      deliveryOwnership = undefined;
      await reportPreparedArtifactFailure({
        command: 'deliver', json, stage: 'prepare', type, input: inputPath, output: outputPath, receiptId,
        error: error.message,
        diagnostics: [
          ...(releaseError ? [deliveryLockFailureDiagnostic(outputPath, releaseError)] : []),
          ...(error.archifyDiagnostics || [diagnostic({
            code: 'output/target-indeterminate',
            message: error.message,
            subject: { output: outputPath },
            evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
          })]),
        ],
      });
      return;
    }

    try {
      beginDeliveryAttempt({
        ownership: deliveryOwnership,
        input: inputPath,
        pathsAlias,
        fileBindingRuntime,
      });
    } catch (error) {
      if (error.deliveryJournalRecovery?.recoveryRequired) {
        // The lock is the remaining fail-closed barrier. Do not write failure
        // provenance or release it after journal rollback itself became unsafe.
        deliveryOwnership = undefined;
        await reportPreparedArtifactFailure({
          command: 'deliver', json, stage: 'prepare', type, input: inputPath, output: outputPath, receiptId,
          error: `Could not persist the delivery attempt before rendering: ${error.message}`,
          diagnostics: [deliveryJournalRecoveryDiagnostic(outputPath, error)],
        });
        return;
      }
      if (error.deliveryOwnershipCode === 'delivery/ownership-lost') {
        deliveryOwnership = undefined;
        recoveryRequired = true;
        error.deliveryCommitDetails = {
          recoveryRequired: true,
          recoveryDirectory: stagingDirectory,
          recoverableBackups: [],
        };
        await reportPreparedArtifactFailure({
          command: 'deliver', json, stage: 'prepare', type, input: inputPath, output: outputPath, receiptId,
          error: `Could not persist the delivery attempt before rendering: ${error.message}`,
          diagnostics: [deliveryLockFailureDiagnostic(outputPath, error)],
        });
        return;
      }
      await reportDeliveryFailure({
        json, stage: 'prepare', type, input: inputPath, output: outputPath,
        error: 'Could not persist the delivery attempt before rendering.',
        diagnostics: [diagnostic({
          code: 'delivery/journal-write', message: 'Could not persist the delivery attempt before rendering.',
          subject: {
            output: outputPath,
            journal: getDeliveryOwnershipState(deliveryOwnership)?.pendingPath
              || deliveryPendingPath(outputPath),
          },
          evidence: { reason: error.message },
          supportedFixes: ['choose a writable output directory with a journal path distinct from the input'],
        })],
      });
      return;
    }

    try {
      fs.writeFileSync(specificationSnapshotPath, specification, { flag: 'wx' });
      captureDeliveryStagingFile(
        specificationSnapshotPath,
        artifactIdentity(Buffer.from(specification)),
      );
    } catch (error) {
      const message = `Could not freeze the delivery specification: ${error.message}`;
      await reportDeliveryFailure({
        json,
        stage: 'prepare',
        type,
        input: inputPath,
        output: outputPath,
        error: message,
        diagnostics: [diagnostic({
          code: 'delivery/freeze-specification',
          message,
          subject: { input: inputPath },
          evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
          supportedFixes: ['choose a writable output directory on the target filesystem'],
        })],
      });
      return;
    }

    let preparedBundlePath;
    if (explainerBundle) {
      try {
        const { writePreparedBundle } = await import('../../explainer/prepare.mjs');
        preparedBundlePath = writePreparedBundle(stagingDirectory, explainerBundle);
        captureDeliveryStagingFile(preparedBundlePath, artifactIdentity(fs.readFileSync(preparedBundlePath)));
      } catch (error) {
        await reportDeliveryFailure({json,stage:'prepare',type,input:inputPath,output:outputPath,error:error.message,
          diagnostics:error.archifyDiagnostics || [diagnostic({code:'explainer/freeze-resource-bundle',message:error.message,subject:{input:inputPath,line:1,component:'document'},evidence:{reason:error.code || 'bundle-write-failed',example:'Use a writable delivery directory and a document within the resource budget.'},supportedFixes:['Use a writable delivery directory and a document within the resource budget.']})]});
        return;
      }
    }
    const render = await runArtifactStage([renderer, specificationSnapshotPath, candidatePath], {
      stdio: 'pipe',
      // The page is rendered in staging; paths inside it are written relative to where it is delivered.
      env: { ...rendererEnv(qualityArgs.quality, repoArgs.repoRoot, true), ...(preparedBundlePath ? { ARCHIFY_EXPLAINER_PREPARED: preparedBundlePath, ARCHIFY_EXPLAINER_SNAPSHOT_INPUT: inputPath, ARCHIFY_EXPLAINER_PAGE_DIR: path.dirname(outputPath) } : {}) },
    });
    if (render.status !== 0) {
      const failure = rendererFailure(render);
      await reportDeliveryFailure({
        json,
        stage: 'render',
        type,
        input: inputPath,
        output: outputPath,
        error: failure.error,
        diagnostics: failure.diagnostics,
        status: render.status ?? 1,
      });
      return;
    }
    const warnings = [
      ...rendererWarnings(render.stderr),
      ...await specificationLocaleDiagnostics(type, specification),
      ...(explainerBundle?.diagnostics.filter(entry => entry.severity === 'warning') || []),
    ];
    for (const warning of warnings) cliStderr().write(`archify: ${warning.message}\n`);
    // An outdated installation adds a small local notice to the page before
    // the artifact check, so the check, receipt hash, and provenance all bind
    // the bytes that are delivered. Any failure leaves the page unchanged.
    let updateNotice = null;
    const noticeCandidatePath = `${candidatePath}.update-notice`;
    try {
      const { injectUpdateNotice, resolveUpdateNotice } = await import('../update-notice.mjs');
      const notice = await resolveUpdateNotice({ optOut: noUpdateNotice });
      if (notice) {
        const injected = injectUpdateNotice(fs.readFileSync(candidatePath, 'utf8'), notice);
        if (injected.embedded) {
          fs.writeFileSync(noticeCandidatePath, injected.html, { flag: 'wx' });
          fs.renameSync(noticeCandidatePath, candidatePath);
          updateNotice = {
            embedded: true,
            installedVersion: notice.installedVersion,
            availableVersion: notice.availableVersion,
          };
        }
      }
    } catch {
      // The notice is optional; the rendered candidate is still checked below.
      updateNotice = null;
      try { fs.rmSync(noticeCandidatePath, { force: true }); } catch {}
    }
    try {
      const renderedCandidate = fs.readFileSync(candidatePath);
      if (preparedDeliveryTargets.artifact.mode !== null) {
        fs.chmodSync(candidatePath, preparedDeliveryTargets.artifact.mode);
      }
      captureDeliveryStagingFile(candidatePath, artifactIdentity(renderedCandidate));
    } catch {
      // The commit path performs the authoritative candidate classification.
      // Leave an unbound entry untouched during private-directory cleanup.
    }

    const checkMaxBuffer = artifactCheckMaxBuffer();
    const check = await runArtifactStage([path.join(skillRoot, 'scripts/check-render-output.mjs'), candidatePath], {
      stdio: 'pipe',
      maxBuffer: checkMaxBuffer,
    });
    if (check.status !== 0) {
      if (check.stderr) cliStderr().write(check.stderr);
      const outputLimit = checkerOutputLimitDiagnostics(check, checkMaxBuffer);
      if (outputLimit) {
        await reportDeliveryFailure({
          json,
          stage: 'check',
          type,
          input: inputPath,
          output: outputPath,
          error: `The artifact checker exceeded its ${checkMaxBuffer} byte output buffer and was terminated before reporting a verdict; the previous artifact was preserved.`,
          diagnostics: outputLimit,
          status: check.status ?? 1,
        });
        return;
      }
      let checker;
      try {
        checker = JSON.parse(check.stdout);
        checker.file = outputPath;
      } catch {
        checker = { ok: false, file: outputPath, diagnostic: check.stdout.trim() };
      }
      await reportDeliveryFailure({
        json,
        stage: 'check',
        type,
        input: inputPath,
        output: outputPath,
        error: 'Final artifact check failed; the previous artifact was preserved.',
        diagnostics: checkerDiagnostics(checker),
        status: check.status ?? 1,
        checker,
      });
      return;
    }

    let result;
    try {
      result = JSON.parse(check.stdout);
    } catch (error) {
      const message = `Could not parse the successful artifact-check receipt: ${error.message}`;
      await reportDeliveryFailure({
        json,
        stage: 'receipt',
        type,
        input: inputPath,
        output: outputPath,
        error: message,
        diagnostics: [diagnostic({
          code: 'delivery/receipt-invalid',
          message,
          subject: { output: outputPath },
          evidence: { reason: error.message },
        })],
      });
      return;
    }
    let artifact;
    try {
      artifact = fs.readFileSync(candidatePath);
    } catch (error) {
      const message = `Could not read the verified delivery candidate: ${error.message}`;
      await reportDeliveryFailure({
        json,
        stage: 'receipt',
        type,
        input: inputPath,
        output: outputPath,
        error: message,
        diagnostics: [diagnostic({
          code: 'delivery/candidate-unreadable',
          message,
          subject: { output: outputPath },
          evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
        })],
      });
      return;
    }
    const checkedArtifact = artifactIdentity(artifact);
    const receiptFailure = deliveryCheckerReceiptFailure(result, checkedArtifact);
    if (receiptFailure) {
      const message = `The checker receipt did not verify the delivery candidate. Invalid field "${receiptFailure.field}".`;
      await reportDeliveryFailure({
        json, stage: 'check', type, input: inputPath, output: outputPath, error: message,
        finalizeFailureJournal: true,
        diagnostics: [diagnostic({
          code: 'delivery/receipt-invalid', message, subject: { output: outputPath },
          evidence: receiptFailure,
          supportedFixes: ['rerender and check the same candidate before publishing it'],
        })],
      });
      return;
    }
    let sourceEvidence;
    try {
      sourceEvidence = sourceEvidenceFromArtifact(artifact);
    } catch (error) {
      const message = `Could not read the repository evidence receipt: ${error.message}`;
      await reportDeliveryFailure({
        json,
        stage: 'receipt',
        type,
        input: inputPath,
        output: outputPath,
        error: message,
        diagnostics: [diagnostic({
          code: 'delivery/evidence-receipt-invalid',
          message,
          subject: { output: outputPath },
          evidence: { reason: error.message },
        })],
      });
      return;
    }
    const engineeringProfile = engineeringProfileFromArtifact(artifact);
    const { composition } = result;
    const explainer = explainerBundle
      ? (await import('../../explainer/prepare.mjs')).explainerDeliveryEvidence(explainerBundle)
      : undefined;
    const receipt = {
      schemaVersion: 1,
      receiptId,
      ok: true,
      command: 'deliver',
      type,
      input: inputPath,
      output: outputPath,
      ...(explainer ? { explainer } : {}),
      specification: {
        sha256: createHash('sha256').update(specification).digest('hex'),
        bytes: specification.byteLength,
      },
      artifact: checkedArtifact,
      validation: {
        checksPassed: result.checks.length,
        checkCount: result.checks.length,
        compositionProfile: composition.profile,
        compositionStatus: composition.status,
        ...(engineeringProfile ? { engineeringProfile } : {}),
        errors: composition.summary.errors,
        warnings: composition.summary.warnings,
        ...(composition.summary.warnings ? {
          compositionIssues: composition.issues.filter((issue) => issue.severity === 'warning'),
        } : {}),
      },
      ...(sourceEvidence ? {
        evidence: {
          verified: true,
          repository: sourceEvidence.repository.url,
          revision: sourceEvidence.repository.revision,
          references: sourceEvidence.referenceCount,
          ...(sourceEvidence.repository.linkMode ? { linkMode: sourceEvidence.repository.linkMode } : {}),
        },
      } : {}),
      ...(warnings.length ? { diagnostics: warnings } : {}),
      ...(updateNotice ? { updateNotice } : {}),
    };

    const provenanceBytes = Buffer.from(`${JSON.stringify(deliverySuccessProvenance(receipt), null, 2)}\n`);
    try {
      fs.writeFileSync(provenanceCandidatePath, provenanceBytes, { flag: 'wx' });
      if (preparedDeliveryTargets.provenance.mode !== null) {
        fs.chmodSync(provenanceCandidatePath, preparedDeliveryTargets.provenance.mode);
      }
      try {
        captureDeliveryStagingFile(
          provenanceCandidatePath,
          artifactIdentity(provenanceBytes),
        );
      } catch {
        // commitDeliveryPair classifies this path against the expected bytes;
        // cleanup must not claim a candidate that could not be bound here.
      }
    } catch (error) {
      await reportDeliveryFailure({
        json,
        stage: 'commit',
        type,
        input: inputPath,
        output: outputPath,
        error: `Could not prepare delivery provenance for "${outputPath}": ${error.message}`,
        diagnostics: [diagnostic({
          code: 'delivery/provenance-prepare',
          message: 'Could not prepare the artifact-bound delivery provenance.',
          subject: { output: outputPath },
          evidence: { reason: error.message },
          supportedFixes: ['choose a writable output directory and rerun deliver'],
        })],
      });
      return;
    }

    try {
      assertDeliveryInputPaths(outputPath);
      const currentOutputPath = canonicalFuturePath(resolveOutputPath({
        cwd: cliCwd(),
        requestedOutput,
        authoredOutput,
        defaultOutput: `${type}.html`,
        inputPaths: protectedInputs,
        otherOutputPaths: [provenancePath],
      }).outputPath);
      resolveOutputPath({
        requestedOutput: deliveryProvenancePath(currentOutputPath),
        defaultOutput: deliveryProvenancePath(currentOutputPath),
        requiredExtension: '.json',
        inputPaths: protectedInputs,
        inputDescription: 'the delivery input',
        otherOutputPaths: [currentOutputPath],
      });
    } catch (error) {
      await reportDeliveryFailure({
        json,
        stage: 'commit',
        type,
        input: inputPath,
        output: outputPath,
        error: error.message,
        diagnostics: error.archifyDiagnostics || [diagnostic({
          code: 'output/path-resolution',
          message: error.message,
          subject: { output: outputPath },
          evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
          supportedFixes: ['restore a safe output path and retry'],
        })],
      });
      return;
    }

    try {
      if (explainerBundle) {
        const { assertPreparedDependencies } = await import('../../explainer/prepare.mjs');
        assertPreparedDependencies(explainerBundle);
      }
      const committed = commitDeliveryPair({
        htmlCandidate: candidatePath,
        htmlContent: receipt.artifact,
        provenanceCandidate: provenanceCandidatePath,
        provenanceContent: artifactIdentity(provenanceBytes),
        stagingDirectory,
        ownership: deliveryOwnership,
        verifyAtomicOutput,
        fileBindingRuntime,
      });
      commitRecoveryBackups = committed.recoverableBackups;
      stagingOwnership.push(...committed.ownedBackupEntries);
    } catch (error) {
      if (error.deliveryOwnershipCode === 'delivery/ownership-lost' && !error.deliveryCommitDetails) {
        error.deliveryCommitDetails = {
          recoveryRequired: true,
          recoveryDirectory: stagingDirectory,
          recoverableBackups: [],
        };
      }
      recoveryRequired = error.deliveryCommitDetails?.recoveryRequired === true;
      const message = `Could not commit verified delivery "${outputPath}": ${error.message}`;
      if (recoveryRequired) {
        // The owned lock and pending journal are the remaining fail-closed
        // barrier around retained backups and any claimant we did not create.
        // Do not write failure provenance or release ownership here.
        deliveryOwnership = undefined;
        await reportPreparedArtifactFailure({
          command: 'deliver', json, stage: 'commit', type, input: inputPath, output: outputPath, receiptId,
          error: message,
          diagnostics: [
            ...(error.deliveryOwnershipCode === 'delivery/ownership-lost'
              ? [deliveryLockFailureDiagnostic(outputPath, error)]
              : []),
            ...(error.archifyDiagnostics || []),
            deliveryCommitRecoveryDiagnostic(outputPath, error),
          ],
        });
        return;
      }
      if (error.deliveryTargetState) {
        let releaseError;
        try {
          releaseDeliveryOwnership(deliveryOwnership);
        } catch (cause) {
          releaseError = cause;
        }
        deliveryOwnership = undefined;
        await reportPreparedArtifactFailure({
          command: 'deliver', json, stage: 'commit', type, input: inputPath, output: outputPath, receiptId,
          error: message,
          diagnostics: [
            ...(releaseError ? [deliveryLockFailureDiagnostic(outputPath, releaseError)] : []),
            ...(error.archifyDiagnostics || []),
          ],
        });
        return;
      }
      if (error.deliveryOwnershipCode === 'delivery/ownership-lost') {
        deliveryOwnership = undefined;
        await reportPreparedArtifactFailure({
          command: 'deliver', json, stage: 'commit', type, input: inputPath, output: outputPath, receiptId,
          error: message,
          diagnostics: [deliveryLockFailureDiagnostic(outputPath, error)],
        });
        return;
      }
      await reportDeliveryFailure({
        json,
        stage: 'commit',
        type,
        input: inputPath,
        output: outputPath,
        error: message,
        diagnostics: error.archifyDiagnostics || [diagnostic({
          code: 'delivery/commit',
          message,
          subject: { output: outputPath },
          evidence: {
            ...(error?.code ? { systemCode: error.code } : {}),
            reason: error.message,
            ...(error.deliveryCommitDetails || {}),
          },
          supportedFixes: ['choose replaceable regular-file artifact and provenance targets on the same writable filesystem'],
        })],
      });
      return;
    }

    try {
      releaseDeliveryOwnership(deliveryOwnership);
      deliveryOwnership = undefined;
    } catch (error) {
      deliveryOwnership = undefined;
      if (error.deliveryOwnershipCode === 'delivery/ownership-lost') {
        recoveryRequired = true;
        error.deliveryCommitDetails = {
          recoveryRequired: true,
          recoveryDirectory: stagingDirectory,
          recoverableBackups: commitRecoveryBackups,
        };
      }
      const message = `Delivery committed, but its lock could not be released for "${outputPath}": ${error.message}`;
      await reportPreparedArtifactFailure({
        command: 'deliver', json, stage: 'release', type, input: inputPath, output: outputPath, receiptId,
        error: message,
        diagnostics: [deliveryLockFailureDiagnostic(outputPath, error)],
      });
      return;
    }

    if (open) {
      try {
        const { openArtifact } = await import('../open-artifact.mjs');
        receipt.open = openArtifact(outputPath);
      } catch {
        receipt.open = {
          requested: true,
          status: 'unsupported',
          target: outputPath,
          method: null,
        };
      }
      if (receipt.open.status !== 'opened') {
        cliConsole().error(`Could not open the verified artifact (${receipt.open.status}). ${receipt.open.failure?.reason || 'Open it manually.'} Target: ${outputPath}`);
      }
    }

    receipt.update = await updateCheck;

    if (json) {
      cliConsole().log(JSON.stringify(receipt, null, 2));
    } else {
      cliConsole().log(`delivered ${type} ${outputPath}`);
      const engineering = receipt.validation.engineeringProfile
        ? `; engineering ${receipt.validation.engineeringProfile}: pass`
        : '';
      cliConsole().log(`${receipt.validation.checksPassed}/${receipt.validation.checkCount} artifact checks; composition ${receipt.validation.compositionProfile}: ${receipt.validation.compositionStatus}${engineering}; sha256 ${receipt.artifact.sha256.slice(0, 12)}`);
      if (receipt.open?.status === 'opened') cliConsole().log(`opened ${outputPath}`);
      if (receipt.update.noticeRequired) cliConsole().log(receipt.update.noticeText);
    }
  } finally {
    if (deliveryOwnership) {
      try {
        releaseDeliveryOwnership(deliveryOwnership, { allowInitializing: true });
      } catch (error) {
        if (error.deliveryOwnershipCode === 'delivery/ownership-lost') {
          recoveryRequired = true;
          error.deliveryCommitDetails = {
            ...(error.deliveryCommitDetails || {}),
            recoveryRequired: true,
            recoveryDirectory: stagingDirectory,
            recoverableBackups: commitRecoveryBackups,
          };
        }
        cliConsole().error(formatDiagnostics(
          `Delivery cleanup could not release its lock for "${outputPath}".`,
          [deliveryLockFailureDiagnostic(outputPath, error)],
        ));
        setCliExitCode(1);
      }
    }
    if (recoveryRequired) {
      releaseOwnedStagingBindings(stagingOwnership, fileBindingRuntime);
      cliConsole().error(`Recovery required: delivery backups were retained at "${stagingDirectory}".`);
    } else {
      try {
        cleanupOwnedStagingDirectory(
          stagingDirectory,
          stagingIdentity,
          stagingOwnership,
          fileBindingRuntime,
        );
      } catch (error) {
        cliConsole().error(`Warning: could not remove delivery staging directory "${stagingDirectory}": ${error.message}`);
      }
    }
  }
}

export { commandDeliver };
