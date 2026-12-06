import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { artifactIdentity, diagnostic, reportArtifactFailure } from './runtime.mjs';
import { deliveryTargetStateError } from './delivery-target-state.mjs';
import {
  canonicalExistingDeliveryOutput,
  deliveryLockPath,
  deliveryPendingPath,
  deliveryProvenancePath,
} from './delivery-paths.mjs';
import {
  acquireDeliveryLock,
  assertDeliveryOwnership,
  finalizeDeliveryJournal,
  getDeliveryOwnershipState,
  releaseDeliveryOwnership,
} from './delivery-ownership.mjs';
import { beginDeliveryAttempt } from './delivery-journal.mjs';
import { pathEntryExists } from './staging.mjs';
import { writeCapturedDeliveryProvenance } from './delivery-provenance.mjs';

function deliveryLockFailureDiagnostic(output, error) {
  const code = error.deliveryOwnershipCode || error.deliveryLockCode || 'delivery/lock-acquire';
  if (code === 'delivery/legacy-pending') {
    return diagnostic({
      code,
      message: `A pre-namespace delivery journal blocks delivery for "${output}".`,
      subject: { output, journal: error.deliveryLockPath },
      evidence: { pendingJournal: error.deliveryLockPath, found: true },
      supportedFixes: ['recover the unfinished delivery and remove only its journal after recovery succeeds'],
    });
  }
  const lock = error.deliveryOwnershipDetails?.lock
    || error.deliveryLockPath
    || deliveryLockPath(output);
  return diagnostic({
    code,
    message: code === 'delivery/lock-release'
      ? `Delivery lock could not be released for "${output}": ${error.message}`
      : code === 'delivery/ownership-lost'
        ? `Delivery ownership was lost for "${output}": ${error.message}`
        : `Could not start delivery for "${output}": ${error.message}`,
    subject: { output, lock },
    evidence: {
      reason: error.message,
      ...(error.code ? { systemCode: error.code } : {}),
      ...(error.lockCleanupError ? { cleanupError: error.lockCleanupError } : {}),
      ...(error.deliveryLockOwner || {}),
      ...(error.deliveryOwnershipDetails || {}),
      ...(error.deliveryCommitDetails || {}),
    },
    supportedFixes: code === 'delivery/concurrent-attempt'
        ? ['wait for the active delivery to finish, then retry']
      : code === 'delivery/lock-stale'
        ? [
          'confirm no delivery attempt is active for this output',
          `remove only the preserved lock "${lock}", then rerun deliver successfully`,
        ]
      : code === 'delivery/lock-path-conflict'
        ? ['choose an output whose lock path is distinct from the input specification']
        : code === 'delivery/lock-invalid'
          ? ['inspect and preserve the unrecognized lock entry, or choose another output path']
          : code === 'delivery/ownership-lost'
            ? ['leave the replacement lock and journal untouched, inspect the reported owner, then retry only after that attempt finishes or is recovered']
            : code === 'delivery/lock-release'
              ? ['preserve the reported lock, restore permission to remove that exact entry, then recover serially before retrying']
          : ['resolve the reported filesystem error and any lock cleanup error, then retry'],
  });
}

function deliveryJournalRecoveryDiagnostic(output, error) {
  const recovery = error.deliveryJournalRecovery || {};
  const location = recovery.recoveryDirectory
    ? ` Recovery material was retained at "${recovery.recoveryDirectory}".`
    : '';
  return diagnostic({
    code: 'delivery/journal-recovery-required',
    message: `Delivery journal publication could not be rolled back safely.${location}`,
    subject: { output, journal: recovery.journal || deliveryPendingPath(output) },
    evidence: {
      reason: error.message,
      recoveryRequired: true,
      ...(recovery.recoveryDirectory ? { recoveryDirectory: recovery.recoveryDirectory } : {}),
      ...(recovery.recoveryFiles?.length ? { recoveryFiles: recovery.recoveryFiles } : {}),
      ...(recovery.rollbackErrors?.length ? { rollbackErrors: recovery.rollbackErrors } : {}),
    },
    supportedFixes: recovery.recoveryDirectory
      ? [
        'leave the delivery lock and current journal claimant untouched',
        `inspect every recovery file in ${JSON.stringify(recovery.recoveryDirectory)} and restore the previous journal only after the claimant is resolved`,
      ]
      : ['leave the delivery lock and journal untouched, inspect their current owners, then recover serially'],
  });
}

function deliveryCommitRecoveryDiagnostic(output, error) {
  const recovery = error.deliveryCommitDetails || {};
  return diagnostic({
    code: 'delivery/commit-recovery-required',
    message: `Delivery rollback could not safely restore the previous output pair for "${output}".`,
    subject: { output },
    evidence: {
      reason: recovery.reason || error.message,
      recoveryRequired: true,
      ...(recovery.recoveryDirectory ? { recoveryDirectory: recovery.recoveryDirectory } : {}),
      ...(recovery.recoverableBackups?.length
        ? { recoverableBackups: recovery.recoverableBackups }
        : {}),
      ...(recovery.rollbackErrors?.length ? { rollbackErrors: recovery.rollbackErrors } : {}),
    },
    supportedFixes: [
      'leave the delivery lock, journal, current claimants, and retained backups untouched',
      'inspect the reported files and restore the previous pair only after resolving every claimant',
    ],
  });
}

function captureDeliveryTargetState({
  state,
  requestedOutput,
  pathsAlias,
  captureAtomicOutput,
  verifyAtomicOutput,
  preparedTargets,
}) {
  if (typeof captureAtomicOutput !== 'function' || typeof verifyAtomicOutput !== 'function') {
    throw deliveryTargetStateError(requestedOutput, 'delivery pair', {
      status: 'unknown',
      reason: { code: 'atomic-output-runtime-unavailable' },
    });
  }
  const artifactTarget = preparedTargets?.artifact || {
    requestedPath: requestedOutput,
    ...captureAtomicOutput(requestedOutput),
  };
  if (artifactTarget.status !== 'captured') {
    throw deliveryTargetStateError(requestedOutput, 'HTML artifact', artifactTarget);
  }
  if (!pathsAlias(artifactTarget.commitPath, state.output)) {
    throw deliveryTargetStateError(requestedOutput, 'HTML artifact', {
      status: 'different',
      reason: {
        code: 'write-slot-changed-before-snapshot',
        plannedCommitPath: state.output,
        currentCommitPath: artifactTarget.commitPath,
      },
    });
  }
  const requestedProvenancePath = preparedTargets?.provenance?.requestedPath
    || deliveryProvenancePath(artifactTarget.commitPath);
  const provenanceTarget = preparedTargets?.provenance || {
    requestedPath: requestedProvenancePath,
    ...captureAtomicOutput(requestedProvenancePath, {
      requestedEntryPolicy: 'regular-or-absent',
    }),
  };
  if (provenanceTarget.status !== 'captured') {
    throw deliveryTargetStateError(requestedProvenancePath, 'delivery provenance', provenanceTarget);
  }
  for (const [role, target] of [
    ['HTML artifact', artifactTarget],
    ['delivery provenance', provenanceTarget],
  ]) {
    const verification = verifyAtomicOutput(target.snapshot);
    if (verification.status !== 'match') {
      throw deliveryTargetStateError(target.requestedPath, role, verification);
    }
  }
  state.output = artifactTarget.commitPath;
  state.provenancePath = provenanceTarget.commitPath;
  state.pendingPath = deliveryPendingPath(artifactTarget.commitPath);
  state.verifyAtomicOutput = verifyAtomicOutput;
  state.deliveryTargets = {
    artifact: artifactTarget,
    provenance: provenanceTarget,
  };
  return state.deliveryTargets;
}

function recordDeliveryFailure(options) {
  const {
    output, stage, input, error, receiptId, pathsAlias, ownership: suppliedOwnership,
    releaseOwnership: shouldReleaseSuppliedOwnership = false, legacyOutputPaths = [],
    captureAtomicOutput, verifyAtomicOutput, fileBindingRuntime,
  } = options;
  if (!output || !/\.html?$/i.test(output)) return { ok: true, status: 'not-applicable' };
  let ownership = suppliedOwnership;
  let acquiredHere = false;
  if (!ownership) {
    try {
      ownership = acquireDeliveryLock(
        output,
        receiptId,
        input,
        pathsAlias,
        (lockError, initializingOwnership) => recordDeliveryFailure({
          ...options,
          error: `Could not start delivery for "${output}": ${lockError.message}`,
          ownership: initializingOwnership,
          releaseOwnership: false,
        }),
        legacyOutputPaths,
        fileBindingRuntime,
      );
      acquiredHere = true;
    } catch (lockError) {
      const reportedLockError = lockError?.code === 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE'
        && lockError.sidecarNamespaceReason?.code === 'sidecar-directory-missing'
        ? Object.assign(
          new Error(`Delivery lock parent directory does not exist for "${output}".`),
          { code: 'ENOENT', cause: lockError },
        )
        : lockError;
      return {
        ...(lockError.deliveryFailureRecord || { ok: false, status: 'unrecorded' }),
        lockError: reportedLockError,
      };
    }
  }
  const state = getDeliveryOwnershipState(ownership);
  let recorded;
  if (!state?.deliveryTargets) {
    try {
      captureDeliveryTargetState({
        state,
        requestedOutput: legacyOutputPaths[0] || output,
        pathsAlias,
        captureAtomicOutput,
        verifyAtomicOutput,
      });
    } catch (captureError) {
      recorded = {
        ok: false,
        status: 'unrecorded',
        diagnostic: captureError.archifyDiagnostics?.[0] || diagnostic({
          code: 'output/target-indeterminate',
          message: captureError.message,
          subject: { output },
          evidence: { ...(captureError?.code ? { systemCode: captureError.code } : {}) },
          supportedFixes: ['use ordinary absent or regular-file delivery targets, then retry'],
        }),
      };
    }
  }
  const stableOutput = state?.output || canonicalExistingDeliveryOutput(output);
  // Keep independent evidence even when the artifact is unreadable or the
  // provenance target is locked, aliases the input, or cannot be replaced.
  let journalError;
  if (!recorded && !state?.pendingIdentity) {
    try {
      beginDeliveryAttempt({ ownership, input, pathsAlias, fileBindingRuntime });
    } catch (cause) {
      if (cause.deliveryOwnershipCode === 'delivery/ownership-lost') {
        recorded = { ok: false, status: 'unrecorded', ownershipError: cause };
      } else if (cause.deliveryJournalRecovery?.recoveryRequired) {
        recorded = {
          ok: false,
          status: 'unrecorded',
          journalRecovery: cause,
          diagnostic: deliveryJournalRecoveryDiagnostic(stableOutput, cause),
        };
      }
      journalError = cause;
    }
  }
  if (!recorded) {
    let artifact;
    let artifactBinding;
    const {
      captureRegularFileBinding,
      verifyRegularFileBinding,
      releaseRegularFileBinding,
    } = fileBindingRuntime || {};
    try {
      if (typeof captureRegularFileBinding === 'function') {
        const artifactCapture = captureRegularFileBinding(stableOutput, {
          subject: 'failed-delivery-artifact',
          expectedLinks: 1,
          includeContent: true,
        });
        if (artifactCapture.status === 'captured') {
          artifact = artifactCapture.content.buffer;
          artifactBinding = artifactCapture.binding;
        } else if (['ENOENT', 'ENOTDIR'].includes(artifactCapture.reason?.systemCode)) {
          recorded = { ok: true, status: 'absent' };
        }
        // A failed marker does not need an artifact hash to invalidate old
        // evidence. Non-regular or changing paths are never followed.
      }
      if (!recorded) {
      const provenancePath = state?.provenancePath || deliveryProvenancePath(stableOutput);
      let aliasesProtectedPath;
      try {
        aliasesProtectedPath = (input && pathsAlias(provenancePath, input))
          || pathsAlias(provenancePath, stableOutput);
      } catch (aliasError) {
        recorded = {
          ok: false,
          status: 'unrecorded',
          diagnostic: diagnostic({
            code: 'delivery/provenance-path-resolution',
            message: 'Delivery failure provenance could not resolve its target safely.',
            subject: { output: stableOutput, provenance: provenancePath },
            evidence: {
              reason: aliasError.message,
              ...(aliasError?.code ? { systemCode: aliasError.code } : {}),
            },
            supportedFixes: ['remove the sidecar path conflict or symbolic-link cycle, then rerun deliver'],
          }),
        };
      }
      if (!recorded && aliasesProtectedPath) {
        recorded = {
          ok: false,
          status: 'unrecorded',
          diagnostic: diagnostic({
            code: 'delivery/provenance-target-alias',
            message: 'Delivery failure provenance could not be recorded without replacing an input or the artifact.',
            subject: { output: stableOutput, provenance: provenancePath },
            evidence: { ...(input ? { input: path.resolve(input) } : {}) },
            supportedFixes: ['choose an output whose .delivery.json sidecar is distinct from every input and the HTML artifact'],
          }),
        };
      }
      if (!recorded) {
        try {
          writeCapturedDeliveryProvenance(provenancePath, {
            schemaVersion: 1,
            receiptId,
            status: 'failed',
            command: 'deliver',
            stage,
            input,
            output: stableOutput,
            ...(artifact ? { artifact: artifactIdentity(artifact) } : {}),
            error,
          }, {
            beforeCommit: () => {
              assertDeliveryOwnership(ownership, 'record failed delivery provenance', {
                allowInitializing: true,
                pending: state?.pendingIdentity ? 'owned' : 'ignore',
              });
              if (artifactBinding) {
                const verification = verifyRegularFileBinding(artifactBinding, {
                  filePath: stableOutput,
                  expectedLinks: 1,
                });
                if (verification.status !== 'match') {
                  throw deliveryTargetStateError(
                    stableOutput,
                    'failed delivery artifact',
                    verification,
                  );
                }
              }
            },
            capture: state?.deliveryTargets?.provenance,
            verifyAtomicOutput,
            fileBindingRuntime,
          });
          recorded = { ok: true, status: 'failed' };
        } catch (writeError) {
          if (writeError.deliveryOwnershipCode === 'delivery/ownership-lost') {
            recorded = { ok: false, status: 'unrecorded', ownershipError: writeError };
          } else if (writeError.deliveryProvenanceRecovery?.recoveryRequired) {
            const recovery = writeError.deliveryProvenanceRecovery;
            recorded = {
              ok: false,
              status: 'unrecorded',
              provenanceRecovery: writeError,
              diagnostic: diagnostic({
                code: 'delivery/provenance-recovery-required',
                message: 'Failed-delivery provenance could not be rolled back safely.',
                subject: { output: stableOutput, provenance: provenancePath },
                evidence: {
                  reason: writeError.message,
                  recoveryRequired: true,
                  ...(recovery.recoveryDirectory ? { recoveryDirectory: recovery.recoveryDirectory } : {}),
                  ...(recovery.recoveryFiles?.length ? { recoveryFiles: recovery.recoveryFiles } : {}),
                  ...(recovery.rollbackErrors?.length ? { rollbackErrors: recovery.rollbackErrors } : {}),
                },
                supportedFixes: ['leave the delivery lock and journal untouched, inspect the retained recovery files, then recover serially'],
              }),
            };
          } else if (writeError.deliveryTargetState) {
            recorded = {
              ok: false,
              status: 'unrecorded',
              diagnostic: writeError.archifyDiagnostics?.[0],
            };
          } else {
            recorded = {
              ok: false,
              status: 'unrecorded',
              diagnostic: diagnostic({
                code: 'delivery/provenance-write',
                message: 'The failed delivery could not persist its stale-artifact marker.',
                subject: { output: stableOutput, provenance: provenancePath },
                evidence: {
                  reason: writeError.message,
                  ...(writeError?.code ? { systemCode: writeError.code } : {}),
                  failureJournalRecorded: !journalError,
                  ...(journalError ? { journalError: journalError.message } : {}),
                },
                supportedFixes: ['restore write access to the output directory, then rerun deliver before trusting the artifact'],
              }),
            };
          }
        }
      }
      }
    } finally {
      if (artifactBinding && typeof releaseRegularFileBinding === 'function') {
        releaseRegularFileBinding(artifactBinding);
      }
    }
  }
  if (recorded?.journalRecovery || recorded?.provenanceRecovery) return recorded;
  if (options.finalizeFailureJournal && recorded?.ok && state?.pendingIdentity) {
    try {
      const pairAbsent = recorded.status === 'absent' && Object.values(state.deliveryTargets).every(({ snapshot }) =>
        snapshot.target.kind === 'absent' && verifyAtomicOutput(snapshot).status === 'match');
      if (recorded.status === 'failed' || pairAbsent) finalizeDeliveryJournal(ownership);
    } catch (cleanupError) {
      if (cleanupError.deliveryOwnershipCode === 'delivery/ownership-lost') {
        recorded.ownershipError = cleanupError;
      } else {
        recorded.diagnostic = diagnostic({
          code: 'delivery/journal-cleanup',
          message: 'The failed delivery was recorded and its journal could not be removed.',
          subject: { output: stableOutput, journal: state.pendingPath },
          evidence: { reason: cleanupError.message },
          supportedFixes: ['restore write access to the output directory and retry delivery'],
        });
      }
    }
  }
  if (acquiredHere || shouldReleaseSuppliedOwnership) {
    try {
      releaseDeliveryOwnership(ownership, { allowInitializing: true });
    } catch (lockError) {
      if (lockError.deliveryOwnershipCode === 'delivery/ownership-lost') {
        const ownershipError = recorded.ownershipError || lockError;
        if (options.recoveryDirectory) {
          ownershipError.deliveryCommitDetails = {
            ...(ownershipError.deliveryCommitDetails || {}),
            recoveryRequired: true,
            recoveryDirectory: options.recoveryDirectory,
            recoverableBackups: [],
          };
        }
        return {
          ...recorded,
          ok: false,
          status: 'unrecorded',
          ownershipError,
          lockError,
        };
      }
      return { ...recorded, lockError: recorded.ownershipError || lockError };
    }
  }
  return recorded;
}

function commitDeliveryPair({
  htmlCandidate,
  htmlContent,
  provenanceCandidate,
  provenanceContent,
  stagingDirectory,
  ownership,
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
  const state = assertDeliveryOwnership(ownership, 'start the delivery pair commit', { pending: 'owned' });
  const snapshots = state.deliveryTargets;
  if (!snapshots?.artifact || !snapshots?.provenance) {
    throw deliveryTargetStateError(state.output, 'delivery pair', {
      status: 'unknown',
      reason: { code: 'target-snapshot-missing' },
    });
  }
  const targets = [
    {
      label: 'HTML artifact',
      target: snapshots.artifact.commitPath,
      candidate: htmlCandidate,
      content: htmlContent,
      backup: path.join(stagingDirectory, '.previous-output'),
      capture: snapshots.artifact,
    },
    {
      label: 'delivery provenance',
      target: snapshots.provenance.commitPath,
      candidate: provenanceCandidate,
      content: provenanceContent,
      backup: path.join(stagingDirectory, '.previous-provenance'),
      capture: snapshots.provenance,
    },
  ];
  const backedUp = [];
  const retainedBackups = new Set();
  const publicRecoveryBackups = [];
  let retainSuccessfulBackupBindings = false;
  const committed = [];
  try {
    if (typeof backupPublicRegularFileBinding !== 'function'
      || typeof captureRegularFileBinding !== 'function'
      || typeof quarantineRemoveRegularFileBinding !== 'function'
      || typeof verifyRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw deliveryTargetStateError(state.output, 'delivery pair', {
        status: 'unknown',
        reason: { code: 'atomic-output-runtime-unavailable' },
      });
    }
    for (const item of targets) {
      const verification = verifyAtomicOutput(item.capture.snapshot);
      if (verification.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, verification);
      }
      if (item.capture.mode !== null) fs.chmodSync(item.candidate, item.capture.mode);
      const candidate = captureRegularFileBinding(item.candidate, {
        subject: 'delivery-candidate',
        expectedSha256: item.content.sha256,
        expectedBytes: item.content.bytes,
        ...(item.capture.mode === null ? {} : { expectedMode: item.capture.mode }),
        expectedLinks: 1,
      });
      if (candidate.status !== 'captured') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, candidate);
      }
      item.candidateBinding = candidate.binding;
      item.candidatePresent = true;
      item.candidateIdentity = {
        dev: candidate.identity.device,
        ino: candidate.identity.inode,
      };
      item.candidateMode = candidate.mode;
      if (item.capture.snapshot.target.kind === 'file') {
        const expected = item.capture.snapshot.target;
        const previous = captureRegularFileBinding(item.target, {
          subject: 'previous-delivery-target',
          expectedIdentity: { device: expected.device, inode: expected.inode },
          expectedMode: expected.mode,
          expectedLinks: 1,
        });
        if (previous.status !== 'captured') {
          throw deliveryTargetStateError(item.capture.requestedPath, item.label, previous);
        }
        item.previousBinding = previous.binding;
      }
    }
    for (const item of targets) {
      if (item.capture.snapshot.target.kind !== 'file') continue;
      assertDeliveryOwnership(ownership, `back up the ${item.label}`, { pending: 'owned' });
      const moved = backupPublicRegularFileBinding(
        item.previousBinding,
        item.target,
        item.backup,
        { subject: 'previous-delivery-target' },
      );
      item.backupPresent = moved.backupCreated === true;
      item.backupVerified = moved.backupVerified === true;
      if (item.backupPresent) backedUp.push(item);
      if (moved.status === 'recovery-required' && moved.recoveryFile) {
        publicRecoveryBackups.push({
          label: `preserved replacement for ${item.label}`,
          path: moved.recoveryFile,
          target: item.target,
        });
      }
      if (moved.status !== 'backed-up') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, moved);
      }
      retainedBackups.add(item);
    }
    for (const item of targets) {
      assertDeliveryOwnership(ownership, `commit the ${item.label}`, { pending: 'owned' });
      const candidate = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.candidate,
        expectedLinks: 1,
      });
      if (candidate.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, candidate);
      }
      try {
        fs.linkSync(item.candidate, item.target);
      } catch (error) {
        if (error?.code === 'EEXIST') {
          throw deliveryTargetStateError(item.capture.requestedPath, item.label, {
            status: 'different',
            reason: { code: 'target-claimed-during-publish' },
          });
        }
        throw error;
      }
      item.committedIdentity = item.candidateIdentity;
      committed.push(item);
      const linked = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.target,
        expectedLinks: 2,
      });
      if (linked.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, linked);
      }
    }
    for (const item of committed) {
      assertDeliveryOwnership(ownership, `verify the committed ${item.label}`, { pending: 'owned' });
      const current = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.target,
        expectedLinks: 2,
      });
      if (current.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, current);
      }
    }
    for (const item of committed) {
      const staged = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.candidate,
        expectedLinks: 2,
      });
      if (staged.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, staged);
      }
      const retired = quarantineRemoveRegularFileBinding(
        item.candidateBinding,
        item.candidate,
        { subject: 'delivery-candidate', expectedLinks: 2 },
      );
      if (retired.status !== 'removed') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, retired);
      }
      item.candidatePresent = false;
    }
    for (const item of committed) {
      const finalized = verifyRegularFileBinding(item.candidateBinding, {
        filePath: item.target,
        expectedLinks: 1,
      });
      if (finalized.status !== 'match') {
        throw deliveryTargetStateError(item.capture.requestedPath, item.label, finalized);
      }
    }
    // Finalization is part of the commit: keep the old files recoverable until
    // the journal has been removed and checkers can accept the new artifact.
    finalizeDeliveryJournal(ownership);
    retainSuccessfulBackupBindings = true;
    return {
      recoverableBackups: [
        ...[...retainedBackups].map((item) => ({ label: item.label, path: item.backup })),
        ...publicRecoveryBackups,
      ],
      ownedBackupEntries: backedUp
        .filter((item) => item.backupPresent)
        .map((item) => ({
          filePath: item.backup,
          binding: item.previousBinding,
          subject: 'previous-delivery-backup',
          expectedLinks: 1,
        })),
    };
  } catch (cause) {
    const recoveryDetails = () => ({
      recoveryRequired: true,
      recoveryDirectory: stagingDirectory,
      recoverableBackups: [
        ...[...retainedBackups].map((item) => ({ label: item.label, path: item.backup })),
        ...publicRecoveryBackups,
      ],
    });
    if (cause.deliveryOwnershipCode === 'delivery/ownership-lost') {
      cause.deliveryCommitDetails = { ...(cause.deliveryCommitDetails || {}), ...recoveryDetails() };
      throw cause;
    }
    const rollbackErrors = [];
    const recoverableBackups = [];
    try {
      for (const item of [...committed].reverse()) {
        try {
          assertDeliveryOwnership(ownership, `roll back the ${item.label}`, { pending: 'identity' });
          const removed = quarantineRemoveRegularFileBinding(item.candidateBinding, item.target, {
            subject: 'published-delivery-target',
            expectedLinks: item.candidatePresent ? 2 : 1,
          });
          if (removed.status !== 'removed') {
            if (removed.status === 'recovery-required') {
              publicRecoveryBackups.push({
                label: `preserved replacement for ${item.label}`,
                path: removed.recoveryFile,
                target: item.target,
              });
            }
            throw new Error(`the committed target could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
          }
        } catch (error) {
          if (error.deliveryOwnershipCode === 'delivery/ownership-lost') throw error;
          rollbackErrors.push(`${item.label}: remove failed (${error.message})`);
        }
      }
      for (const item of [...backedUp].reverse()) {
        try {
          assertDeliveryOwnership(ownership, `restore the previous ${item.label}`, { pending: 'identity' });
          if (pathEntryExists(item.target)) {
            const current = item.candidateBinding
              ? verifyRegularFileBinding(item.candidateBinding, {
                filePath: item.target,
                expectedLinks: item.candidatePresent ? 2 : 1,
              })
              : { status: 'different' };
            if (current.status !== 'match') {
              throw new Error(`a changed target claimant prevents restoring the previous file (${current.reason?.code || 'unknown target state'})`);
            }
            const removed = quarantineRemoveRegularFileBinding(item.candidateBinding, item.target, {
              subject: 'published-delivery-target',
              expectedLinks: item.candidatePresent ? 2 : 1,
            });
            if (removed.status !== 'removed') {
              if (removed.status === 'recovery-required') {
                publicRecoveryBackups.push({
                  label: `preserved replacement for ${item.label}`,
                  path: removed.recoveryFile,
                  target: item.target,
                });
              }
              throw new Error(`the committed target could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
            }
          }
          assertDeliveryOwnership(ownership, `restore the previous ${item.label}`, { pending: 'identity' });
          if (item.backupVerified !== true) {
            throw new Error('the backup entry was never verified as the previous delivery file');
          }
          const currentBackup = verifyRegularFileBinding(item.previousBinding, {
            filePath: item.backup,
            expectedLinks: 1,
          });
          if (currentBackup.status !== 'match') {
            item.backupVerified = false;
            retainedBackups.delete(item);
            throw new Error('the previous delivery backup identity changed');
          }
          try {
            fs.linkSync(item.backup, item.target);
          } catch (error) {
            if (error?.code === 'EEXIST') {
              throw new Error('a new target claimant prevents restoring the previous file');
            }
            throw error;
          }
          for (const restoredPath of [item.target, item.backup]) {
            const restored = verifyRegularFileBinding(item.previousBinding, {
              filePath: restoredPath,
              expectedLinks: 2,
            });
            if (restored.status !== 'match') {
              throw new Error('the restored delivery target identity could not be verified');
            }
          }
          const retired = quarantineRemoveRegularFileBinding(
            item.previousBinding,
            item.backup,
            { subject: 'previous-delivery-target', expectedLinks: 2 },
          );
          if (retired.status !== 'removed') {
            throw new Error(`the restored delivery backup could not be retired safely (${retired.reason?.code || 'unknown target state'})`);
          }
          item.backupPresent = false;
          const restoredFinal = verifyRegularFileBinding(item.previousBinding, {
            filePath: item.target,
            expectedLinks: 1,
          });
          if (restoredFinal.status !== 'match') {
            throw new Error('the restored delivery target link count could not be verified');
          }
          retainedBackups.delete(item);
        } catch (error) {
          if (error.deliveryOwnershipCode === 'delivery/ownership-lost') throw error;
          rollbackErrors.push(`${item.label}: restore failed (${error.message})`);
          // A failed restoration leaves this exact backup at its source path.
          // Record it without probing the failing recovery path again.
          if (item.backupPresent !== false) {
            recoverableBackups.push({
              label: item.backupVerified === true
                ? item.label
                : `unverified preserved backup entry for ${item.label}`,
              path: item.backup,
              target: item.target,
              verifiedPrevious: item.backupVerified === true,
            });
          }
        }
      }
      assertDeliveryOwnership(ownership, 'finish the delivery rollback', { pending: 'identity' });
    } catch (rollbackError) {
      if (rollbackError.deliveryOwnershipCode === 'delivery/ownership-lost') {
        rollbackError.deliveryCommitDetails = {
          ...(rollbackError.deliveryCommitDetails || {}),
          commitError: {
            reason: cause.message,
            ...(cause?.code ? { systemCode: cause.code } : {}),
          },
          ...recoveryDetails(),
        };
        throw rollbackError;
      }
      rollbackErrors.push(rollbackError.message);
    }
    const error = new Error(rollbackErrors.length
      ? 'Delivery pair commit failed and its previous files could not be fully restored.'
      : 'Delivery pair commit failed; the previous files were restored.');
    error.deliveryCommitDetails = {
      reason: cause.message,
      ...(rollbackErrors.length ? {
        rollbackErrors,
        recoveryRequired: true,
        recoveryDirectory: stagingDirectory,
        recoverableBackups: [...recoverableBackups, ...publicRecoveryBackups],
      } : {}),
    };
    if (cause.deliveryTargetState) {
      error.deliveryTargetState = cause.deliveryTargetState;
      error.archifyDiagnostics = cause.archifyDiagnostics;
    }
    throw error;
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

function writeDeliveryFailureReceipt(options) {
  const receiptId = options.receiptId || randomUUID();
  const recorded = recordDeliveryFailure({ ...options, receiptId });
  const ownershipOrLockError = recorded.ownershipError || recorded.lockError;
  if (ownershipOrLockError) {
    const failureWasRecorded = recorded.status && recorded.status !== 'unrecorded';
    const lockOrOwnershipFailure = Boolean(
      ownershipOrLockError.deliveryLockCode
      || ownershipOrLockError.deliveryOwnershipCode,
    );
    reportArtifactFailure({
      ...options,
      command: 'deliver',
      receiptId,
      status: 1,
      error: lockOrOwnershipFailure
        ? `Could not safely continue delivery for "${options.output}": ${ownershipOrLockError.message}`
        : options.error,
      ...(failureWasRecorded ? { provenance: recorded.status } : {}),
      diagnostics: lockOrOwnershipFailure
        ? [
          deliveryLockFailureDiagnostic(options.output, ownershipOrLockError),
          ...(options.diagnostics || []),
          ...(recorded.diagnostic ? [recorded.diagnostic] : []),
        ]
        : [
          ...(options.diagnostics || []),
          deliveryLockFailureDiagnostic(options.output, ownershipOrLockError),
          ...(recorded.diagnostic ? [recorded.diagnostic] : []),
        ],
    });
    return recorded;
  }
  const recoveryDiagnosticFirst = Boolean(recorded.journalRecovery || recorded.provenanceRecovery);
  const diagnostics = recoveryDiagnosticFirst
    ? [
      ...(recorded.diagnostic ? [recorded.diagnostic] : []),
      ...(options.diagnostics || []),
    ]
    : [
      ...(options.diagnostics || []),
      ...(recorded.diagnostic ? [recorded.diagnostic] : []),
    ];
  reportArtifactFailure({
    ...options,
    command: 'deliver',
    receiptId,
    provenance: recorded.status,
    diagnostics,
  });
  return recorded;
}

export { deliveryLockFailureDiagnostic, deliveryJournalRecoveryDiagnostic, deliveryCommitRecoveryDiagnostic, captureDeliveryTargetState, recordDeliveryFailure, commitDeliveryPair, writeDeliveryFailureReceipt };
