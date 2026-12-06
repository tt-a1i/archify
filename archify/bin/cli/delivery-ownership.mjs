import fs from 'node:fs';
import path from 'node:path';
import { artifactIdentity } from './runtime.mjs';
import {
  canonicalExistingDeliveryOutput,
  deliveryLockPath,
  deliveryPendingPath,
  deliveryProvenancePath,
  legacyDeliveryLockPaths,
  rawHeadDeliveryPendingPath,
  regularDeliveryLockExists,
  rejectExistingDeliveryLock,
} from './delivery-paths.mjs';
import { pathEntryExists } from './staging.mjs';

const deliveryOwnershipStates = new WeakMap();

export function getDeliveryOwnershipState(ownership) {
  return deliveryOwnershipStates.get(ownership);
}

function deliveryOwnershipFailure(state, operation, reason, evidence = {}) {
  const error = new Error(`Delivery ownership was lost while attempting to ${operation}: ${reason}`);
  error.deliveryOwnershipCode = 'delivery/ownership-lost';
  error.deliveryOwnershipDetails = {
    operation,
    lock: state?.lockPath,
    expectedReceiptId: state?.receiptId,
    reason,
    ...evidence,
  };
  if (state && state.phase !== 'released') state.phase = 'lost';
  return error;
}

function deliveryOwnershipState(ownership, operation) {
  const state = deliveryOwnershipStates.get(ownership);
  if (!state) throw deliveryOwnershipFailure(undefined, operation, 'the ownership capability is invalid');
  if (state.phase === 'lost' || state.phase === 'released') {
    throw deliveryOwnershipFailure(state, operation, `the capability is already ${state.phase}`);
  }
  return state;
}

function sameFileIdentity(actual, expected) {
  const hasIdentity = (entry) => entry?.ino !== undefined && entry.ino !== 0 && entry.ino !== 0n;
  return hasIdentity(actual)
    && hasIdentity(expected)
    && actual.dev === expected.dev
    && actual.ino === expected.ino;
}

function assertOwnedDeliveryLock(state, ownedLock, operation, { verifyReceipt = true } = {}) {
  const {
    captureRegularFileBinding,
    releaseRegularFileBinding,
  } = state?.fileBindingRuntime || {};
  let captured;
  try {
    if (typeof captureRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw new Error('The regular-file binding runtime is unavailable.');
    }
    captured = captureRegularFileBinding(ownedLock.path, {
      subject: 'owned-delivery-lock',
      ...(ownedLock.content ? {
        expectedSha256: ownedLock.content.sha256,
        expectedBytes: ownedLock.content.bytes,
      } : {}),
      expectedMode: Number(ownedLock.identity.mode & 0o777n),
      expectedLinks: 1,
      includeContent: verifyReceipt,
    });
  } catch (error) {
    throw deliveryOwnershipFailure(state, operation, 'an owned lock entry can no longer be inspected', {
      lock: ownedLock.path,
      ...(error?.code ? { systemCode: error.code } : {}),
    });
  }
  if (captured.status !== 'captured'
    || captured.identity.device !== ownedLock.identity.dev
    || captured.identity.inode !== ownedLock.identity.ino) {
    if (captured?.binding) releaseRegularFileBinding(captured.binding);
    throw deliveryOwnershipFailure(state, operation, 'an owned lock path no longer names the entry created by this attempt', {
      lock: ownedLock.path,
      ...(captured?.reason ? { lockState: captured.reason } : {}),
    });
  }
  try {
    if (!verifyReceipt) return;
    let lock;
    try {
      lock = JSON.parse(captured.content.buffer.toString('utf8'));
    } catch (error) {
      throw deliveryOwnershipFailure(state, operation, 'an owned lock receipt can no longer be verified', {
        lock: ownedLock.path,
        ...(error?.code ? { systemCode: error.code } : {}),
      });
    }
    if (lock?.schemaVersion !== 1 || lock.receiptId !== state.receiptId || lock.pid !== state.pid) {
      throw deliveryOwnershipFailure(state, operation, 'an owned lock receipt no longer matches this attempt', {
        lock: ownedLock.path,
        ...(typeof lock?.receiptId === 'string' ? { observedReceiptId: lock.receiptId } : {}),
      });
    }
  } catch (error) {
    throw error;
  } finally {
    releaseRegularFileBinding(captured.binding);
  }
}

function assertDeliveryOwnership(ownership, operation, { allowInitializing = false, pending = 'ignore' } = {}) {
  const state = deliveryOwnershipState(ownership, operation);
  const verifyReceipt = !allowInitializing || !['acquiring', 'initializing'].includes(state.phase);
  for (const ownedLock of state.ownedLocks) {
    assertOwnedDeliveryLock(state, ownedLock, operation, { verifyReceipt });
  }
  if (pending !== 'ignore') {
    const pendingPath = state.pendingPath;
    if (pending === 'absent') {
      try {
        fs.lstatSync(pendingPath);
      } catch (error) {
        if (error.code === 'ENOENT') return state;
        throw deliveryOwnershipFailure(state, operation, 'the finalized delivery journal can no longer be inspected', {
          journal: pendingPath,
          ...(error?.code ? { systemCode: error.code } : {}),
        });
      }
      throw deliveryOwnershipFailure(state, operation, 'the finalized delivery journal was recreated', { journal: pendingPath });
    }
    const {
      captureRegularFileBinding,
      releaseRegularFileBinding,
    } = state.fileBindingRuntime || {};
    let captured;
    try {
      if (typeof captureRegularFileBinding !== 'function'
        || typeof releaseRegularFileBinding !== 'function') {
        throw new Error('The regular-file binding runtime is unavailable.');
      }
      captured = captureRegularFileBinding(pendingPath, {
        subject: 'owned-delivery-journal',
        expectedSha256: state.pendingContent?.sha256,
        expectedBytes: state.pendingContent?.bytes,
        expectedMode: state.pendingIdentity?.mode,
        expectedLinks: 1,
        includeContent: pending === 'owned',
      });
    } catch (error) {
      throw deliveryOwnershipFailure(state, operation, 'the owned delivery journal can no longer be inspected', {
        journal: pendingPath,
        ...(error?.code ? { systemCode: error.code } : {}),
      });
    }
    if (captured.status !== 'captured'
      || !state.pendingIdentity
      || captured.identity.device !== state.pendingIdentity.dev
      || captured.identity.inode !== state.pendingIdentity.ino) {
      if (captured?.binding) releaseRegularFileBinding(captured.binding);
      throw deliveryOwnershipFailure(state, operation, 'the delivery journal no longer names the entry created by this attempt', {
        journal: pendingPath,
        ...(captured?.reason ? { journalState: captured.reason } : {}),
      });
    }
    try {
      if (pending === 'owned') {
        let journal;
        try {
          journal = JSON.parse(captured.content.buffer.toString('utf8'));
        } catch {
          throw deliveryOwnershipFailure(state, operation, 'the delivery journal receipt is malformed', {
            journal: pendingPath,
          });
        }
        if (journal?.receiptId !== state.receiptId) {
          throw deliveryOwnershipFailure(state, operation, 'the delivery journal receipt belongs to another attempt', {
            journal: pendingPath,
            ...(typeof journal?.receiptId === 'string' ? { observedReceiptId: journal.receiptId } : {}),
          });
        }
      }
    } finally {
      releaseRegularFileBinding(captured.binding);
    }
  }
  return state;
}

function quarantineRemoveOwnedDeliveryEntry(state, {
  filePath,
  identity,
  content,
  subject,
  operation,
  evidenceKey,
}) {
  const {
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    releaseRegularFileBinding,
  } = state?.fileBindingRuntime || {};
  let captured;
  try {
    if (typeof captureRegularFileBinding !== 'function'
      || typeof quarantineRemoveRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw new Error('The regular-file binding runtime is unavailable.');
    }
    captured = captureRegularFileBinding(filePath, {
      subject,
      ...(content ? {
        expectedSha256: content.sha256,
        expectedBytes: content.bytes,
      } : {}),
      expectedMode: typeof identity?.mode === 'bigint'
        ? Number(identity.mode & 0o777n)
        : identity?.mode,
      expectedIdentity: {
        device: identity?.dev,
        inode: identity?.ino,
      },
      expectedLinks: 1,
    });
  } catch (error) {
    throw deliveryOwnershipFailure(state, operation, `the owned ${subject} can no longer be captured for removal`, {
      [evidenceKey]: filePath,
      ...(error?.code ? { systemCode: error.code } : {}),
    });
  }
  if (captured.status !== 'captured') {
    throw deliveryOwnershipFailure(state, operation, `the owned ${subject} changed before removal`, {
      [evidenceKey]: filePath,
      entryState: captured.reason,
    });
  }
  try {
    const removed = quarantineRemoveRegularFileBinding(captured.binding, filePath, {
      subject,
      expectedLinks: 1,
    });
    if (removed.status === 'removed') return;
    const removalCode = removed.reason?.code;
    if (removed.status === 'unknown'
      && ['removal-quarantine-create-failed', `${subject}-quarantine-move-failed`]
        .includes(removalCode)) {
      const detail = removed.reason?.message ? `: ${removed.reason.message}` : '';
      const error = new Error(`The owned ${subject} could not be moved into its private removal quarantine (${removalCode})${detail}.`);
      if (removed.reason?.systemCode) error.code = removed.reason.systemCode;
      if (subject === 'delivery-lock') {
        error.deliveryOwnershipCode = 'delivery/lock-release';
        error.deliveryOwnershipDetails = {
          operation,
          lock: filePath,
          reason: error.message,
          entryState: removed.reason,
        };
      } else {
        error.deliveryJournalRemovalState = removed;
      }
      throw error;
    }
    throw deliveryOwnershipFailure(
      state,
      operation,
      removed.status === 'recovery-required'
        ? `a replacement ${subject} could not be restored from quarantine`
        : `the public ${subject} changed during removal and was preserved`,
      {
        [evidenceKey]: filePath,
        entryState: removed.reason,
        ...(removed.status === 'recovery-required' ? {
          recoveryRequired: true,
          recoveryDirectory: removed.recoveryDirectory,
          recoveryFiles: [{
            label: `preserved replacement ${subject}`,
            path: removed.recoveryFile,
            target: filePath,
          }],
        } : {}),
      },
    );
  } finally {
    releaseRegularFileBinding(captured.binding);
  }
}

function releaseDeliveryOwnership(ownership, { allowInitializing = false } = {}) {
  const current = deliveryOwnershipState(ownership, 'release the delivery lock');
  const pending = current.phase === 'finalized'
    ? 'absent'
    : current.pendingIdentity
      ? 'identity'
      : 'ignore';
  const state = assertDeliveryOwnership(ownership, 'release the delivery lock', { allowInitializing, pending });
  const verifyReceipt = !allowInitializing || !['acquiring', 'initializing'].includes(state.phase);
  for (const ownedLock of state.ownedLocks) {
    assertOwnedDeliveryLock(state, ownedLock, 'release the delivery lock', { verifyReceipt });
    quarantineRemoveOwnedDeliveryEntry(state, {
      filePath: ownedLock.path,
      identity: ownedLock.identity,
      content: ownedLock.content,
      subject: 'delivery-lock',
      operation: 'release the delivery lock',
      evidenceKey: 'lock',
    });
  }
  state.phase = 'released';
}

function finalizeDeliveryJournal(ownership) {
  const state = assertDeliveryOwnership(ownership, 'finalize the delivery journal', { pending: 'owned' });
  quarantineRemoveOwnedDeliveryEntry(state, {
    filePath: state.pendingPath,
    identity: state.pendingIdentity,
    content: state.pendingContent,
    subject: 'delivery-journal',
    operation: 'finalize the delivery journal',
    evidenceKey: 'journal',
  });
  assertDeliveryOwnership(ownership, 'finish finalizing the delivery journal', { pending: 'absent' });
  state.pendingIdentity = undefined;
  state.pendingContent = undefined;
  state.phase = 'finalized';
}

function acquireDeliveryLock(
  output,
  receiptId,
  inputPath,
  pathsAlias,
  recordInitializationFailure,
  legacyOutputPaths = [],
  fileBindingRuntime,
) {
  const stableOutput = canonicalExistingDeliveryOutput(output);
  const lockPath = deliveryLockPath(stableOutput);
  const comparableLockPath = (candidate) => {
    const absolute = path.resolve(candidate);
    try {
      return path.join(fs.realpathSync.native(path.dirname(absolute)), path.basename(absolute));
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
      return absolute;
    }
  };
  const lockPathsAlias = (left, right) => {
    const comparableLeft = comparableLockPath(left);
    const comparableRight = comparableLockPath(right);
    if (!pathsAlias(path.dirname(comparableLeft), path.dirname(comparableRight))) return false;
    return pathsAlias(comparableLeft, comparableRight);
  };
  const legacyFencePathsAlias = (left, right) => {
    const comparableLeft = comparableLockPath(left);
    const comparableRight = comparableLockPath(right);
    if (comparableLeft === comparableRight) return true;
    try {
      return lockPathsAlias(comparableLeft, comparableRight);
    } catch {
      // An indeterminate future-name relation is not evidence of aliasing.
      // Keep both candidates; an EEXIST below is accepted only when dev/ino
      // proves that it names a lock already created by this attempt.
      return false;
    }
  };
  const legacyLockPaths = [];
  for (const candidate of legacyDeliveryLockPaths([
    ...legacyOutputPaths.filter(Boolean),
    output,
    stableOutput,
  ])) {
    if (!legacyLockPaths.some((existing) => legacyFencePathsAlias(candidate, existing))) {
      legacyLockPaths.push(candidate);
    }
  }
  const pendingPath = deliveryPendingPath(stableOutput);
  const provenancePath = deliveryProvenancePath(stableOutput);
  const rawHeadPendingPath = rawHeadDeliveryPendingPath(stableOutput);
  const existingLegacyLocks = legacyLockPaths.filter((candidate) => regularDeliveryLockExists(candidate));
  regularDeliveryLockExists(lockPath);
  const conflictingLockPath = [lockPath, ...legacyLockPaths]
    .find((candidate) => lockPathsAlias(candidate, inputPath));
  if (conflictingLockPath) {
    throw Object.assign(new Error('Delivery lock path aliases the input specification; choose another output path.'), {
      deliveryLockCode: 'delivery/lock-path-conflict',
      deliveryLockPath: conflictingLockPath,
    });
  }
  if (existingLegacyLocks.length) {
    rejectExistingDeliveryLock(existingLegacyLocks[0], output, fileBindingRuntime);
  }
  const openedLocks = [];
  const ownership = Object.freeze({});
  deliveryOwnershipStates.set(ownership, {
    output: stableOutput,
    lockPath,
    pendingPath,
    provenancePath,
    receiptId,
    pid: process.pid,
    ownedLocks: openedLocks,
    fileBindingRuntime,
    phase: 'acquiring',
  });
  let collisionPath;
  try {
    const openOwnedLock = (ownedLockPath, { allowOwnedAlias = false } = {}) => {
      let descriptor;
      try {
        descriptor = fs.openSync(ownedLockPath, 'wx', 0o600);
      } catch (error) {
        if (error.code === 'EEXIST' && allowOwnedAlias) {
          try {
            const existingEntry = fs.lstatSync(ownedLockPath, { bigint: true });
            if (existingEntry.isFile()
              && openedLocks.some((ownedLock) => sameFileIdentity(existingEntry, ownedLock.identity))) {
              return undefined;
            }
          } catch {
            // Preserve the original EEXIST classification below.
          }
        }
        if (error.code === 'EEXIST') collisionPath = ownedLockPath;
        throw error;
      }
      let handleIdentity;
      let handleIdentityError;
      try {
        handleIdentity = fs.fstatSync(descriptor, { bigint: true });
      } catch (error) {
        // A transient first inspection failure must not strand the public
        // lock. Bind ownership from the still-open handle before cleanup.
        try {
          handleIdentity = fs.fstatSync(descriptor, { bigint: true });
        } catch {
          // Both handle metadata reads failed. Stamp the still-open inode with
          // this attempt's unpredictable receipt before consulting the public
          // path. A replacement claimant cannot be mistaken for our empty
          // lock, while a successful content-bound capture gives cleanup the
          // identity it needs after the original descriptor is closed.
          const recoveryReceipt = `${JSON.stringify({ schemaVersion: 1, receiptId, pid: process.pid })}\n`;
          const recoveryContent = artifactIdentity(Buffer.from(recoveryReceipt));
          let captured;
          try {
            fs.writeFileSync(descriptor, recoveryReceipt);
            captured = fileBindingRuntime?.captureRegularFileBinding?.(ownedLockPath, {
              subject: 'owned-delivery-lock',
              expectedSha256: recoveryContent.sha256,
              expectedBytes: recoveryContent.bytes,
              expectedLinks: 1,
            });
          } catch {}
          if (captured?.status === 'captured') {
            fileBindingRuntime.releaseRegularFileBinding(captured.binding);
            openedLocks.push({
              path: ownedLockPath,
              identity: {
                dev: captured.identity.device,
                ino: captured.identity.inode,
                mode: BigInt(captured.mode),
              },
              content: recoveryContent,
              descriptor,
            });
          } else {
            try {
              fs.closeSync(descriptor);
            } catch (closeError) {
              error.lockCleanupError = closeError.message;
            }
          }
          throw error;
        }
        handleIdentityError = error;
      }
      const ownedLock = {
        path: ownedLockPath,
        identity: handleIdentity,
        descriptor,
      };
      openedLocks.push(ownedLock);
      const pathIdentity = fs.lstatSync(ownedLockPath, { bigint: true });
      if (!handleIdentity.isFile()
        || handleIdentity.ino === 0n
        || !pathIdentity.isFile()
        || pathIdentity.isSymbolicLink()
        || pathIdentity.ino === 0n
        || !sameFileIdentity(pathIdentity, handleIdentity)) {
        throw new Error('Delivery lock path identity could not be verified safely.');
      }
      if (handleIdentityError) throw handleIdentityError;
      return ownedLock;
    };

    openOwnedLock(lockPath);
    for (const legacyLockPath of legacyLockPaths) {
      openOwnedLock(legacyLockPath, { allowOwnedAlias: true });
    }
    const state = deliveryOwnershipStates.get(ownership);
    if (rawHeadPendingPath && pathEntryExists(rawHeadPendingPath)) {
      throw Object.assign(new Error(`A pre-namespace delivery journal remains at "${rawHeadPendingPath}"; recover it before retrying.`), {
        deliveryLockCode: 'delivery/legacy-pending',
        deliveryLockPath: rawHeadPendingPath,
      });
    }
    state.phase = 'initializing';
    const lockReceipt = `${JSON.stringify({ schemaVersion: 1, receiptId, pid: process.pid })}\n`;
    const lockContent = artifactIdentity(Buffer.from(lockReceipt));
    for (const ownedLock of openedLocks) {
      fs.writeFileSync(ownedLock.descriptor, lockReceipt);
      ownedLock.content = lockContent;
    }
    for (const ownedLock of openedLocks) {
      fs.closeSync(ownedLock.descriptor);
      ownedLock.descriptor = undefined;
    }
    state.phase = 'owned';
    return ownership;
  } catch (error) {
    for (const ownedLock of openedLocks) {
      if (ownedLock.descriptor === undefined) continue;
      try {
        fs.closeSync(ownedLock.descriptor);
        ownedLock.descriptor = undefined;
      } catch (closeError) {
        error.lockCleanupError = closeError.message;
      }
    }
    const state = deliveryOwnershipStates.get(ownership);
    let preserveOwnership = false;
    try {
      if (state.phase === 'initializing') {
        assertDeliveryOwnership(ownership, 'record a lock initialization failure', { allowInitializing: true });
        error.deliveryFailureRecord = recordInitializationFailure?.(error, ownership);
        if (error.deliveryFailureRecord?.journalRecovery) {
          error.deliveryJournalRecovery = error.deliveryFailureRecord.journalRecovery.deliveryJournalRecovery;
          preserveOwnership = true;
        }
        if (error.deliveryFailureRecord?.provenanceRecovery) {
          error.deliveryProvenanceRecovery = error.deliveryFailureRecord.provenanceRecovery.deliveryProvenanceRecovery;
          preserveOwnership = true;
        }
      }
      if (!preserveOwnership) {
        releaseDeliveryOwnership(ownership, { allowInitializing: true });
      }
    } catch (cleanupError) {
      if (cleanupError.deliveryOwnershipCode) {
        cleanupError.deliveryOwnershipDetails = {
          ...(cleanupError.deliveryOwnershipDetails || {}),
          initializationError: error.message,
          ...(error?.code ? { initializationSystemCode: error.code } : {}),
        };
        if (cleanupError.deliveryOwnershipCode === 'delivery/lock-release' && error.deliveryFailureRecord) {
          cleanupError.deliveryFailureRecord = error.deliveryFailureRecord;
        }
        throw cleanupError;
      }
      error.lockCleanupError = cleanupError.message;
    }
    if (collisionPath) rejectExistingDeliveryLock(collisionPath, output, fileBindingRuntime);
    throw error;
  }
}

export { assertDeliveryOwnership, releaseDeliveryOwnership, finalizeDeliveryJournal, acquireDeliveryLock };
