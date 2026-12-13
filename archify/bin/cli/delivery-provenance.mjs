import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TYPES, artifactIdentity, diagnostic } from './runtime.mjs';
import { deliveryTargetStateError } from './delivery-target-state.mjs';
import {
  canonicalExistingDeliveryOutput,
  deliveryLockPath,
  deliveryPendingPath,
  deliveryProvenancePath,
  legacyDeliveryLockPaths,
  legacyExtensionDeliverySidecarPath,
  loadSidecarPathRuntime,
  rawHeadDeliveryPendingPath,
  rawHeadDeliveryProvenancePath,
  setSidecarNamespaceComponentKeyRuntime,
} from './delivery-paths.mjs';
import {
  createOwnedEmptyStagingDirectory,
  pathEntryExists,
  removeOwnedEmptyStagingDirectory,
} from './staging.mjs';

function writeCapturedDeliveryProvenance(file, value, {
  beforeCommit,
  capture,
  verifyAtomicOutput,
  fileBindingRuntime,
} = {}) {
  const {
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  } = fileBindingRuntime || {};
  if (!capture
    || typeof verifyAtomicOutput !== 'function'
    || typeof backupPublicRegularFileBinding !== 'function'
    || typeof captureRegularFileBinding !== 'function'
    || typeof quarantineRemoveRegularFileBinding !== 'function'
    || typeof verifyRegularFileBinding !== 'function'
    || typeof releaseRegularFileBinding !== 'function') {
    throw deliveryTargetStateError(file, 'delivery provenance', {
      status: 'unknown',
      reason: { code: 'atomic-output-runtime-unavailable' },
    });
  }
  const staging = createOwnedEmptyStagingDirectory(
    path.join(path.dirname(file), '.archify-provenance-'),
  );
  const stagingDirectory = staging.directory;
  const candidate = path.join(stagingDirectory, path.basename(file));
  const backup = path.join(stagingDirectory, '.previous-provenance');
  let candidateIdentity;
  let candidateBinding;
  let previousBinding;
  let candidatePresent = false;
  let backupPresent = false;
  let backupVerified = false;
  let published = false;
  let retainStaging = false;
  try {
    const serialized = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
    const expectedContent = artifactIdentity(serialized);
    fs.writeFileSync(candidate, serialized, { flag: 'wx' });
    candidatePresent = true;
    if (capture.mode !== null) fs.chmodSync(candidate, capture.mode);
    const candidateCapture = captureRegularFileBinding(candidate, {
      subject: 'delivery-provenance-candidate',
      expectedSha256: expectedContent.sha256,
      expectedBytes: expectedContent.bytes,
      ...(capture.mode === null ? {} : { expectedMode: capture.mode }),
      expectedLinks: 1,
    });
    if (candidateCapture.status !== 'captured') {
      throw deliveryTargetStateError(file, 'delivery provenance', candidateCapture);
    }
    candidateBinding = candidateCapture.binding;
    candidateIdentity = {
      dev: candidateCapture.identity.device,
      ino: candidateCapture.identity.inode,
    };
    beforeCommit?.();
    const verification = verifyAtomicOutput(capture.snapshot);
    if (verification.status !== 'match') {
      throw deliveryTargetStateError(file, 'delivery provenance', verification);
    }
    if (capture.snapshot.target.kind === 'file') {
      const expected = capture.snapshot.target;
      const previous = captureRegularFileBinding(capture.commitPath, {
        subject: 'previous-delivery-provenance',
        expectedIdentity: { device: expected.device, inode: expected.inode },
        expectedMode: expected.mode,
        expectedLinks: 1,
      });
      if (previous.status !== 'captured') {
        throw deliveryTargetStateError(file, 'delivery provenance', previous);
      }
      previousBinding = previous.binding;
      const moved = backupPublicRegularFileBinding(
        previousBinding,
        capture.commitPath,
        backup,
        { subject: 'previous-delivery-provenance' },
      );
      backupPresent = moved.backupCreated === true;
      backupVerified = moved.backupVerified === true;
      if (moved.status !== 'backed-up') {
        throw deliveryTargetStateError(file, 'delivery provenance', moved);
      }
    }
    const currentCandidate = verifyRegularFileBinding(candidateBinding, {
      filePath: candidate,
      expectedLinks: 1,
    });
    if (currentCandidate.status !== 'match') {
      throw deliveryTargetStateError(file, 'delivery provenance', currentCandidate);
    }
    try {
      fs.linkSync(candidate, capture.commitPath);
    } catch (error) {
      if (error?.code === 'EEXIST') {
        throw deliveryTargetStateError(file, 'delivery provenance', {
          status: 'different',
          reason: { code: 'target-claimed-during-publish' },
        });
      }
      throw error;
    }
    published = true;
    for (const target of [candidate, capture.commitPath]) {
      const linked = verifyRegularFileBinding(candidateBinding, {
        filePath: target,
        expectedLinks: 2,
      });
      if (linked.status !== 'match') {
        throw deliveryTargetStateError(file, 'delivery provenance', linked);
      }
    }
    const retiredCandidate = quarantineRemoveRegularFileBinding(
      candidateBinding,
      candidate,
      { subject: 'delivery-provenance-candidate', expectedLinks: 2 },
    );
    if (retiredCandidate.status !== 'removed') {
      retainStaging = true;
      throw deliveryTargetStateError(file, 'delivery provenance', retiredCandidate);
    }
    candidatePresent = false;
    const finalized = verifyRegularFileBinding(candidateBinding, {
      filePath: capture.commitPath,
      expectedLinks: 1,
    });
    if (finalized.status !== 'match') {
      throw deliveryTargetStateError(file, 'delivery provenance', finalized);
    }
    if (backupPresent) {
      const currentBackup = verifyRegularFileBinding(previousBinding, {
        filePath: backup,
        expectedLinks: 1,
      });
      if (currentBackup.status !== 'match') {
        backupVerified = false;
        throw deliveryTargetStateError(file, 'delivery provenance', {
          status: 'different',
          reason: { code: 'backup-identity-changed-before-finalize' },
        });
      }
      const retiredBackup = quarantineRemoveRegularFileBinding(
        previousBinding,
        backup,
        { subject: 'previous-delivery-provenance', expectedLinks: 1 },
      );
      if (retiredBackup.status !== 'removed') {
        retainStaging = true;
        throw deliveryTargetStateError(file, 'delivery provenance', retiredBackup);
      }
      backupPresent = false;
    }
  } catch (cause) {
    const rollbackErrors = [];
    const publicRecoveryFiles = [];
    if (cause.deliveryTargetState?.status === 'recovery-required'
      && cause.deliveryTargetState.recoveryFile) {
      publicRecoveryFiles.push({
        label: 'preserved provenance replacement',
        path: cause.deliveryTargetState.recoveryFile,
        target: capture.commitPath,
      });
    }
    if (published) {
      try {
        const removed = quarantineRemoveRegularFileBinding(candidateBinding, capture.commitPath, {
          subject: 'published-delivery-provenance',
          expectedLinks: candidatePresent ? 2 : 1,
        });
        if (removed.status === 'removed') {
          published = false;
        } else {
          rollbackErrors.push(`the published provenance could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
          if (removed.status === 'recovery-required') {
            publicRecoveryFiles.push({
              label: 'preserved provenance replacement',
              path: removed.recoveryFile,
              target: capture.commitPath,
            });
          }
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') rollbackErrors.push(`published provenance cleanup failed (${error.message})`);
      }
    }
    if (candidatePresent) {
      try {
        const current = verifyRegularFileBinding(candidateBinding, {
          filePath: candidate,
          expectedLinks: published ? 2 : 1,
        });
        if (current.status === 'match') {
          const retiredCandidate = quarantineRemoveRegularFileBinding(
            candidateBinding,
            candidate,
            {
              subject: 'delivery-provenance-candidate',
              expectedLinks: published ? 2 : 1,
            },
          );
          if (retiredCandidate.status !== 'removed') {
            throw deliveryTargetStateError(
              file,
              'delivery provenance',
              retiredCandidate,
            );
          }
          candidatePresent = false;
        } else {
          rollbackErrors.push('the staged provenance candidate was replaced before cleanup');
          retainStaging = true;
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          rollbackErrors.push(`staged provenance cleanup failed (${error.message})`);
          retainStaging = true;
        }
      }
    }
    if (backupPresent) {
      try {
        if (!backupVerified) {
          throw new Error('the backup entry was never verified as the previous provenance');
        }
        if (pathEntryExists(capture.commitPath)) {
          throw new Error('a new target claimant prevents restoring the previous provenance');
        }
        const currentBackup = verifyRegularFileBinding(previousBinding, {
          filePath: backup,
          expectedLinks: 1,
        });
        if (currentBackup.status !== 'match') {
          backupVerified = false;
          throw new Error('the previous provenance backup identity changed');
        }
        fs.linkSync(backup, capture.commitPath);
        for (const target of [backup, capture.commitPath]) {
          const restored = verifyRegularFileBinding(previousBinding, {
            filePath: target,
            expectedLinks: 2,
          });
          if (restored.status !== 'match') {
            throw new Error('the restored provenance identity could not be verified');
          }
        }
        const retiredBackup = quarantineRemoveRegularFileBinding(
          previousBinding,
          backup,
          { subject: 'previous-delivery-provenance', expectedLinks: 2 },
        );
        if (retiredBackup.status !== 'removed') {
          throw deliveryTargetStateError(file, 'delivery provenance', retiredBackup);
        }
        backupPresent = false;
        const restoredFinal = verifyRegularFileBinding(previousBinding, {
          filePath: capture.commitPath,
          expectedLinks: 1,
        });
        if (restoredFinal.status !== 'match') {
          throw new Error('the restored provenance link count could not be verified');
        }
      } catch (error) {
        rollbackErrors.push(`previous provenance restore failed (${error.message})`);
        retainStaging = true;
      }
    }
    const recoveryFiles = [
      ...(backupPresent ? [{
        label: backupVerified
          ? 'preserved delivery provenance backup entry'
          : 'unverified preserved delivery provenance backup entry',
        path: backup,
        target: capture.commitPath,
        verifiedPrevious: backupVerified,
      }] : []),
      ...(candidatePresent && retainStaging ? [{ label: 'preserved staged provenance entry', path: candidate }] : []),
      ...publicRecoveryFiles,
    ];
    if (rollbackErrors.length) {
      cause.deliveryProvenanceRecovery = {
        recoveryRequired: true,
        rollbackErrors,
        ...(recoveryFiles.length ? {
          recoveryDirectory: retainStaging
            ? stagingDirectory
            : path.dirname(recoveryFiles[0].path),
          recoveryFiles,
        } : {}),
      };
    }
    if (rollbackErrors.length && cause?.archifyDiagnostics?.[0]) {
      const [issue] = cause.archifyDiagnostics;
      issue.evidence = {
        ...(issue.evidence || {}),
        rollbackErrors,
        ...(recoveryFiles.length ? {
          recoveryDirectory: retainStaging
            ? stagingDirectory
            : path.dirname(recoveryFiles[0].path),
          recoveryFile: recoveryFiles[0].path,
          recoveryFiles,
        } : {}),
      };
    }
    throw cause;
  } finally {
    if (candidateBinding) releaseRegularFileBinding(candidateBinding);
    if (previousBinding) releaseRegularFileBinding(previousBinding);
    if (!retainStaging) removeOwnedEmptyStagingDirectory(stagingDirectory, staging.identity);
  }
}

function deliverySuccessProvenance(receipt) {
  return {
    schemaVersion: 1,
    receiptId: receipt.receiptId,
    status: 'current',
    command: 'deliver',
    type: receipt.type,
    input: receipt.input,
    output: receipt.output,
    specification: receipt.specification,
    artifact: receipt.artifact,
    ...(receipt.explainer ? { explainer: receipt.explainer } : {}),
  };
}

function inspectDeliveryProvenance(artifactPath, artifact, {
  requireProvenance = false,
  pathIdentityRuntime,
  expectedSidecar,
  inspection,
} = {}) {
  let sidecar = deliveryProvenancePath(artifactPath);
  const rawHeadSidecar = rawHeadDeliveryProvenancePath(artifactPath);
  const pending = deliveryPendingPath(artifactPath);
  const rawHeadPending = rawHeadDeliveryPendingPath(artifactPath);
  const legacyExtensionPending = legacyExtensionDeliverySidecarPath(
    artifactPath,
    '.delivery-pending.json',
  );
  const legacyExtensionSidecar = legacyExtensionDeliverySidecarPath(
    artifactPath,
    '.delivery.json',
  );
  const stableOutput = canonicalExistingDeliveryOutput(artifactPath);
  const locks = [
    deliveryLockPath(stableOutput),
    ...legacyDeliveryLockPaths([artifactPath, stableOutput]),
  ];
  let foundPending;
  try {
    for (const candidate of [...new Set([
      pending,
      rawHeadPending,
      legacyExtensionPending,
    ].filter(Boolean))]) {
      if (pathEntryExists(candidate)) {
        foundPending = candidate;
        break;
      }
    }
    if (foundPending) {
      return {
        ok: false, status: 'failed',
        diagnostics: [diagnostic({
          code: 'delivery/provenance-failed',
          message: 'A delivery attempt is unfinished or failed; complete a successful deliver before trusting this artifact.',
          subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
          evidence: { pendingJournal: foundPending, found: true },
          supportedFixes: ['finish any active delivery, then rerun deliver successfully; retain the pending journal until recovery succeeds'],
        })],
      };
    }
  } catch (error) {
    return invalidProvenance(artifactPath, foundPending || pending, error.message);
  }
  for (const lock of locks) {
    try {
      if (pathEntryExists(lock)) {
        return {
          ok: false, status: 'locked',
          diagnostics: [diagnostic({
            code: 'delivery/provenance-locked',
            message: 'Delivery ownership is unresolved while the output lock remains; complete or recover delivery before trusting this artifact.',
            subject: { artifact: path.resolve(artifactPath), lock },
            evidence: { deliveryLock: lock, found: true },
            supportedFixes: ['finish the active delivery or inspect and recover the preserved lock, then rerun deliver successfully'],
          })],
        };
      }
    } catch (error) {
      return invalidProvenance(artifactPath, lock, error.message);
    }
  }
  let found;
  try {
    found = pathEntryExists(sidecar);
  } catch (error) {
    return invalidProvenance(artifactPath, sidecar, error.message);
  }
  if (!found && rawHeadSidecar) {
    try {
      found = pathEntryExists(rawHeadSidecar);
      if (found) sidecar = rawHeadSidecar;
    } catch (error) {
      return invalidProvenance(artifactPath, rawHeadSidecar, error.message);
    }
  }
  if (!found && legacyExtensionSidecar) {
    try {
      found = pathEntryExists(legacyExtensionSidecar);
      if (found) sidecar = legacyExtensionSidecar;
    } catch (error) {
      return invalidProvenance(artifactPath, legacyExtensionSidecar, error.message);
    }
  }
  if (!found) {
    if (!requireProvenance) return { ok: true, status: 'unknown' };
    const message = 'Delivery provenance is required, but the artifact has no .delivery.json sidecar.';
    return {
      ok: false,
      status: 'unknown',
      diagnostics: [diagnostic({
        code: 'delivery/provenance-required',
        message,
        subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
        evidence: { required: true, found: false },
        supportedFixes: ['rerun deliver for the current specification, then retry with --require-provenance'],
      })],
    };
  }
  let receipt;
  let sidecarCapture;
  try {
    const {
      captureRegularFileBinding,
      releaseRegularFileBinding,
    } = pathIdentityRuntime || {};
    if (typeof captureRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw new Error('The regular-file binding runtime is unavailable.');
    }
    sidecarCapture = captureRegularFileBinding(sidecar, {
      subject: 'delivery-provenance',
      ...(expectedSidecar ? {
        expectedIdentity: expectedSidecar.identity,
        expectedSha256: expectedSidecar.content.sha256,
        expectedBytes: expectedSidecar.content.bytes,
        expectedMode: expectedSidecar.mode,
      } : {}),
      expectedLinks: 1,
      includeContent: true,
    });
    if (sidecarCapture.status !== 'captured') {
      if (sidecarCapture.reason?.code === 'delivery-provenance-hardlinked') {
      return {
        ok: false,
        status: 'unsupported',
        diagnostics: [diagnostic({
          code: 'delivery/provenance-hardlink-unsupported',
          message: 'Delivery provenance is hard-linked and cannot prove that every linked name was updated atomically.',
          subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
          evidence: { links: sidecarCapture.reason.links },
          supportedFixes: ['remove extra hard links to the provenance sidecar, then rerun deliver'],
        })],
      };
      }
      throw new Error(`Delivery provenance is not a stable regular file (${sidecarCapture.reason?.code || 'unknown target state'}).`);
    }
    receipt = JSON.parse(sidecarCapture.content.buffer.toString('utf8'));
    const identityValid = (value) => value && typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256)
      && Number.isSafeInteger(value.bytes) && value.bytes >= 0;
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)
      || receipt.schemaVersion !== 1 || receipt.command !== 'deliver'
      || typeof receipt.receiptId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receipt.receiptId)
      || typeof receipt.output !== 'string' || !path.isAbsolute(receipt.output)
      || typeof receipt.input !== 'string' || !path.isAbsolute(receipt.input)
      || !['current', 'failed'].includes(receipt.status)
      || (receipt.status === 'current' && (!TYPES.has(receipt.type)
        || !identityValid(receipt.specification) || !identityValid(receipt.artifact)))
      || (receipt.status === 'failed' && typeof receipt.stage !== 'string')) {
      throw new Error('Delivery provenance does not conform to the supported receipt schema.');
    }
    if (inspection) {
      inspection.sidecar = {
        path: sidecar,
        identity: {
          device: sidecarCapture.identity.device,
          inode: sidecarCapture.identity.inode,
        },
        content: {
          sha256: sidecarCapture.content.sha256,
          bytes: sidecarCapture.content.bytes,
        },
        mode: sidecarCapture.mode,
      };
    }
  } catch (error) {
    const message = `Could not read delivery provenance: ${error.message}`;
    return {
      ok: false,
      status: 'invalid',
      diagnostics: [diagnostic({
        code: 'delivery/provenance-invalid',
        message,
        subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
        evidence: { reason: error.message },
        supportedFixes: ['rerun deliver to replace the invalid provenance sidecar'],
      })],
    };
  } finally {
    if (sidecarCapture?.binding) {
      pathIdentityRuntime.releaseRegularFileBinding(sidecarCapture.binding);
    }
  }
  let outputIdentity;
  if (typeof pathIdentityRuntime?.sameEntry !== 'function') {
    const error = pathIdentityRuntime?.error;
    outputIdentity = {
      status: 'unknown',
      reason: {
        code: 'path-semantics-runtime-unavailable',
        ...(typeof error?.code === 'string' ? { systemCode: error.code } : {}),
      },
    };
  } else {
    try {
      outputIdentity = pathIdentityRuntime.sameEntry(receipt.output, artifactPath);
    } catch (error) {
      outputIdentity = {
        status: 'unknown',
        reason: {
          code: 'path-identity-check-failed',
          ...(typeof error?.code === 'string' ? { systemCode: error.code } : {}),
        },
      };
    }
  }
  if (outputIdentity.status === 'unknown') {
    return {
      ok: false,
      status: 'invalid',
      diagnostics: [diagnostic({
        code: 'delivery/provenance-output-indeterminate',
        message: 'Delivery provenance could not determine whether its recorded output identifies the inspected artifact.',
        subject: {
          artifact: path.resolve(artifactPath),
          provenance: sidecar,
          recordedOutput: receipt.output,
        },
        evidence: { pathIdentity: outputIdentity.reason },
        supportedFixes: ['restore access to both the artifact and its recorded output path, then rerun deliver successfully'],
      })],
    };
  }
  if (outputIdentity.status !== 'match') {
    return invalidProvenance(
      artifactPath,
      sidecar,
      'The recorded delivery output does not identify this artifact.',
      { recordedOutput: receipt.output, pathIdentity: outputIdentity.reason },
    );
  }
  const actualSha256 = createHash('sha256').update(artifact).digest('hex');
  if (receipt.status === 'failed') {
    const message = 'The artifact is stale because the latest delivery attempt failed.';
    return {
      ok: false,
      status: 'failed',
      receiptId: receipt.receiptId,
      diagnostics: [diagnostic({
        code: 'delivery/provenance-failed',
        message,
        subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
        evidence: { stage: receipt.stage, deliveryReceiptId: receipt.receiptId },
        supportedFixes: ['repair the specification and complete a successful deliver before checking this artifact'],
      })],
    };
  }
  if (receipt.artifact?.sha256 !== actualSha256 || receipt.artifact?.bytes !== artifact.byteLength) {
    const message = 'The artifact bytes do not match their delivery provenance.';
    return {
      ok: false,
      status: 'mismatch',
      receiptId: receipt.receiptId,
      diagnostics: [diagnostic({
        code: 'delivery/provenance-mismatch',
        message,
        subject: { artifact: path.resolve(artifactPath), provenance: sidecar },
        evidence: {
          expectedSha256: receipt.artifact?.sha256,
          actualSha256,
          expectedBytes: receipt.artifact?.bytes,
          actualBytes: artifact.byteLength,
        },
        supportedFixes: ['restore the delivered artifact or rerun deliver to create a matching artifact and provenance pair'],
      })],
    };
  }
  return { ok: true, status: 'current', receiptId: receipt.receiptId, artifact: receipt.artifact, type: receipt.type };
}

function invalidProvenance(artifactPath, sidecar, reason, evidence = {}) {
  return {
    ok: false, status: 'invalid',
    diagnostics: [diagnostic({
      code: 'delivery/provenance-invalid', message: 'Delivery provenance could not be verified.',
      subject: { artifact: artifactPath, provenance: sidecar }, evidence: { reason, ...evidence },
      supportedFixes: ['restore access to the delivery records, then rerun deliver successfully'],
    })],
  };
}

async function loadPathIdentityRuntime() {
  try {
    await loadSidecarPathRuntime();
    const {
      sameEntry,
      sidecarNamespaceComponentKey,
    } = await import('../../renderers/shared/path-semantics.mjs');
    setSidecarNamespaceComponentKeyRuntime(sidecarNamespaceComponentKey);
    const {
      captureRegularFileBinding,
      verifyRegularFileBinding,
      releaseRegularFileBinding,
    } = await import('../../renderers/shared/atomic-output.mjs');
    return {
      sameEntry,
      captureRegularFileBinding,
      verifyRegularFileBinding,
      releaseRegularFileBinding,
    };
  } catch (error) {
    return { error };
  }
}

function inspectArtifactDeliveryProvenance(
  artifactPath,
  requireProvenance,
  pathIdentityRuntime,
  expectedBindings,
) {
  const {
    captureRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  } = pathIdentityRuntime || {};
  const stableArtifactPath = canonicalExistingDeliveryOutput(artifactPath);
  let artifactCapture;
  try {
    if (typeof captureRegularFileBinding !== 'function'
      || typeof verifyRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw new Error('The regular-file binding runtime is unavailable.');
    }
    artifactCapture = captureRegularFileBinding(stableArtifactPath, {
      subject: 'delivery-artifact',
      ...(expectedBindings?.artifact ? {
        expectedIdentity: expectedBindings.artifact.identity,
        expectedSha256: expectedBindings.artifact.content.sha256,
        expectedBytes: expectedBindings.artifact.content.bytes,
        expectedMode: expectedBindings.artifact.mode,
      } : {}),
      expectedLinks: 1,
      includeContent: true,
    });
    if (artifactCapture.status !== 'captured') {
      if (artifactCapture.reason?.code === 'delivery-artifact-hardlinked') {
        const message = 'Delivery provenance is unsupported for a hard-linked artifact because one receipt cannot prove every linked name was updated atomically.';
        return {
          ok: false,
          status: 'unsupported',
          diagnostics: [diagnostic({
            code: 'output/target-hardlinked',
            message,
            subject: { artifact: path.resolve(artifactPath) },
            evidence: { links: artifactCapture.reason.links },
            supportedFixes: ['remove the extra hard links, then rerun deliver and strict check on the remaining artifact path'],
          })],
        };
      }
      throw new Error(`The artifact is not a stable regular file (${artifactCapture.reason?.code || 'unknown target state'}).`);
    }
  } catch (error) {
    return {
      ok: false, status: 'unknown',
      diagnostics: [diagnostic({
        code: 'input/artifact-unreadable', message: `Could not read the HTML artifact: ${error.message}`,
        subject: { artifact: artifactPath },
        evidence: { reason: error.message, ...(error.code ? { systemCode: error.code } : {}) },
        supportedFixes: ['provide an existing readable .html artifact, then rerun the checker'],
      })],
    };
  }
  try {
    const inspection = {};
    const provenance = inspectDeliveryProvenance(
      artifactPath,
      artifactCapture.content.buffer,
      {
        requireProvenance,
        pathIdentityRuntime,
        expectedSidecar: expectedBindings?.sidecar,
        inspection,
      },
    );
    const verification = verifyRegularFileBinding(artifactCapture.binding, {
      filePath: stableArtifactPath,
      expectedLinks: 1,
    });
    if (verification.status !== 'match') {
      return {
        ok: false,
        status: 'mismatch',
        diagnostics: [diagnostic({
          code: 'delivery/provenance-mismatch',
          message: 'The artifact changed while delivery provenance was being inspected.',
          subject: { artifact: artifactPath },
          evidence: { artifactState: verification.reason },
          supportedFixes: ['finish delivery and other writes before rerunning the checker'],
        })],
      };
    }
    const result = {
      ...provenance,
      artifact: {
        sha256: artifactCapture.content.sha256,
        bytes: artifactCapture.content.bytes,
      },
    };
    Object.defineProperty(result, 'fileBindings', {
      enumerable: false,
      value: {
        artifact: {
          identity: {
            device: artifactCapture.identity.device,
            inode: artifactCapture.identity.inode,
          },
          content: {
            sha256: artifactCapture.content.sha256,
            bytes: artifactCapture.content.bytes,
          },
          mode: artifactCapture.mode,
        },
        ...(inspection.sidecar ? { sidecar: inspection.sidecar } : {}),
      },
    });
    return result;
  } catch (error) {
    if (error?.code !== 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE') throw error;
    return {
      ok: false, status: 'unknown',
      diagnostics: [diagnostic({
        code: 'delivery/provenance-unknown',
        message: error.message,
        subject: { artifact: artifactPath },
        evidence: { namespaceReason: error.sidecarNamespaceReason, systemCode: error.code },
        supportedFixes: ['restore access to probe the artifact directory, then rerun the checker'],
      })],
    };
  } finally {
    releaseRegularFileBinding(artifactCapture.binding);
  }
}

function verifyDeliveryUnchanged(artifactPath, expected, checkedArtifact, pathIdentityRuntime) {
  const current = inspectArtifactDeliveryProvenance(
    artifactPath,
    false,
    pathIdentityRuntime,
    expected?.fileBindings,
  );
  if (current && !current.ok) return current;
  if (!current || !expected || current.status !== expected.status || current.receiptId !== expected.receiptId
    || current.artifact.sha256 !== expected.artifact.sha256 || current.artifact.bytes !== expected.artifact.bytes
    || checkedArtifact.sha256 !== expected.artifact.sha256 || checkedArtifact.bytes !== expected.artifact.bytes) {
    return {
      ok: false, status: 'mismatch',
      diagnostics: [diagnostic({
        code: 'delivery/provenance-mismatch', message: 'The artifact or delivery record changed during inspection.',
        subject: { artifact: artifactPath },
        evidence: { expected: expected?.artifact, checked: checkedArtifact, current: current?.artifact },
        supportedFixes: ['finish delivery and other writes before rerunning the checker'],
      })],
    };
  }
  return current;
}

function provenanceFailureReceipt({ command, artifactPath, provenance }) {
  const error = provenance.diagnostics[0].message;
  return {
    schemaVersion: 1,
    ok: false,
    command,
    ...(['visual-check', 'browser-check'].includes(command) ? {
      evidenceKind: 'automated-browser',
      status: 'fail',
      visualReview: command === 'visual-check' ? 'pending' : 'not-requested',
    } : {}),
    provenance: provenance.status,
    ...(provenance.receiptId ? { deliveryReceiptId: provenance.receiptId } : {}),
    artifact: { path: artifactPath },
    error,
    ...(command === 'check' ? { file: artifactPath, diagnostic: error } : {}),
    diagnostics: provenance.diagnostics,
  };
}

export { writeCapturedDeliveryProvenance, deliverySuccessProvenance, inspectDeliveryProvenance, loadPathIdentityRuntime, inspectArtifactDeliveryProvenance, verifyDeliveryUnchanged, provenanceFailureReceipt };
