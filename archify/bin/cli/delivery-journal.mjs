import fs from 'node:fs';
import path from 'node:path';
import { artifactIdentity } from './runtime.mjs';
import { assertDeliveryOwnership } from './delivery-ownership.mjs';
import {
  createOwnedEmptyStagingDirectory,
  pathEntryExists,
  removeOwnedEmptyStagingDirectory,
} from './staging.mjs';

function deliveryCheckerReceiptFailure(result, actual) {
  if (result?.ok !== true) return { reason: 'verdict', field: 'ok' };
  if (!Array.isArray(result.checks) || !result.checks.length) return { reason: 'checks', field: 'checks' };
  const failedIndex = result.checks.findIndex(item => item?.ok !== true);
  if (failedIndex !== -1) {
    return { reason: 'failed-check', field: `checks[${failedIndex}].ok`, failedCheck: result.checks[failedIndex] };
  }

  const { status, profile, summary, issues } = result.composition ?? {};
  if (status !== 'pass') return { reason: 'composition', field: 'composition.status' };
  if (typeof profile !== 'string' || !profile.length) return { reason: 'composition', field: 'composition.profile' };
  if (summary?.errors !== 0) return { reason: 'composition', field: 'composition.summary.errors' };
  if (!Number.isSafeInteger(summary.warnings) || summary.warnings < 0) {
    return { reason: 'composition-warnings', field: 'composition.summary.warnings' };
  }
  if (summary.warnings && (!Array.isArray(issues) || !issues.every(issue => issue && typeof issue === 'object'))) {
    return { reason: 'composition-warnings', field: 'composition.issues' };
  }

  const reported = result.artifact ?? null;
  const field = ['sha256', 'bytes'].find(key => reported?.[key] !== actual[key]);
  if (field) return { reason: 'artifact-identity', field: `artifact.${field}`, reported, actual };
  return null;
}

function beginDeliveryAttempt({ ownership, input, pathsAlias, fileBindingRuntime }) {
  const state = assertDeliveryOwnership(ownership, 'begin the delivery journal', { allowInitializing: true });
  const {
    output, pendingPath: journal, provenancePath, receiptId,
  } = state;
  for (const protectedPath of [input, output, provenancePath].filter(Boolean)) {
    if (pathsAlias(journal, protectedPath)) throw new Error('Delivery journal aliases an input or output.');
  }
  const published = writeDeliveryProvenance(journal, {
    schemaVersion: 1, command: 'deliver', status: 'pending', receiptId,
    input, output: path.resolve(output),
  }, {
    beforeReplace: () => assertDeliveryOwnership(ownership, 'create the delivery journal', { allowInitializing: true }),
    fileBindingRuntime,
  });
  state.pendingIdentity = {
    dev: published.identity.device,
    ino: published.identity.inode,
    mode: published.identity.mode,
  };
  state.pendingContent = published.content;
  assertDeliveryOwnership(ownership, 'finish creating the delivery journal', { allowInitializing: true });
}

function writeDeliveryProvenance(file, value, { beforeReplace, fileBindingRuntime } = {}) {
  const {
    backupPublicRegularFileBinding,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    verifyRegularFileBinding,
    releaseRegularFileBinding,
  } = fileBindingRuntime || {};
  if (typeof captureRegularFileBinding !== 'function'
    || typeof backupPublicRegularFileBinding !== 'function'
    || typeof quarantineRemoveRegularFileBinding !== 'function'
    || typeof verifyRegularFileBinding !== 'function'
    || typeof releaseRegularFileBinding !== 'function') {
    const error = new Error('The regular-file binding runtime is unavailable.');
    error.deliveryJournalState = {
      status: 'unknown',
      reason: { code: 'atomic-output-runtime-unavailable' },
    };
    throw error;
  }
  const staging = createOwnedEmptyStagingDirectory(
    path.join(path.dirname(file), '.archify-provenance-'),
  );
  const stagingDirectory = staging.directory;
  const temporary = path.join(stagingDirectory, path.basename(file));
  const backup = path.join(stagingDirectory, '.previous-journal');
  const serialized = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  const expectedContent = artifactIdentity(serialized);
  let candidateCapture;
  let previousCapture;
  let candidatePresent = false;
  let backupPresent = false;
  let backupVerified = false;
  let published = false;
  let retainStaging = false;
  const bindingError = (result, action) => {
    const error = new Error(`Could not ${action} delivery journal "${file}" safely (${result.reason?.code || 'unknown target state'}).`);
    error.deliveryJournalState = result;
    return error;
  };
  try {
    fs.writeFileSync(temporary, serialized, { flag: 'wx' });
    candidatePresent = true;
    candidateCapture = captureRegularFileBinding(temporary, {
      subject: 'delivery-journal-candidate',
      expectedSha256: expectedContent.sha256,
      expectedBytes: expectedContent.bytes,
      expectedLinks: 1,
    });
    if (candidateCapture.status !== 'captured') throw bindingError(candidateCapture, 'prepare the');

    let existing = false;
    try {
      fs.lstatSync(file);
      existing = true;
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
    }
    if (existing) {
      previousCapture = captureRegularFileBinding(file, {
        subject: 'previous-delivery-journal',
        expectedLinks: 1,
      });
      if (previousCapture.status !== 'captured') {
        throw bindingError(previousCapture, 'snapshot the existing');
      }
    }
    beforeReplace?.();
    if (previousCapture) {
      const moved = backupPublicRegularFileBinding(previousCapture.binding, file, backup, {
        subject: 'previous-delivery-journal',
      });
      backupPresent = moved.backupCreated === true;
      backupVerified = moved.backupVerified === true;
      if (moved.status !== 'backed-up') throw bindingError(moved, 'back up the existing');
    }

    const ready = verifyRegularFileBinding(candidateCapture.binding, {
      filePath: temporary,
      expectedLinks: 1,
    });
    if (ready.status !== 'match') throw bindingError(ready, 'verify the staged');
    try {
      fs.linkSync(temporary, file);
    } catch (error) {
      if (error?.code === 'EEXIST') {
        throw bindingError({
          status: 'different',
          reason: { code: 'target-claimed-during-publish', phase: 'journal-publish' },
        }, 'publish the');
      }
      throw error;
    }
    published = true;
    for (const target of [temporary, file]) {
      const linked = verifyRegularFileBinding(candidateCapture.binding, {
        filePath: target,
        expectedLinks: 2,
      });
      if (linked.status !== 'match') throw bindingError(linked, 'verify the published');
    }
    const retiredCandidate = quarantineRemoveRegularFileBinding(
      candidateCapture.binding,
      temporary,
      { subject: 'delivery-journal-candidate', expectedLinks: 2 },
    );
    if (retiredCandidate.status !== 'removed') {
      retainStaging = true;
      throw bindingError(retiredCandidate, 'retire the staged');
    }
    candidatePresent = false;
    const finalized = verifyRegularFileBinding(candidateCapture.binding, {
      filePath: file,
      expectedLinks: 1,
    });
    if (finalized.status !== 'match') throw bindingError(finalized, 'finalize the');
    if (backupPresent) {
      const previous = verifyRegularFileBinding(previousCapture.binding, {
        filePath: backup,
        expectedLinks: 1,
      });
      if (previous.status !== 'match') throw bindingError(previous, 'verify the previous');
      const retiredBackup = quarantineRemoveRegularFileBinding(
        previousCapture.binding,
        backup,
        { subject: 'previous-delivery-journal', expectedLinks: 1 },
      );
      if (retiredBackup.status !== 'removed') {
        retainStaging = true;
        throw bindingError(retiredBackup, 'retire the previous');
      }
      backupPresent = false;
    }
    return {
      identity: candidateCapture.identity,
      content: candidateCapture.content,
    };
  } catch (cause) {
    const rollbackErrors = [];
    const publicRecoveryFiles = [];
    if (cause.deliveryJournalState?.status === 'recovery-required'
      && cause.deliveryJournalState.recoveryFile) {
      publicRecoveryFiles.push({
        label: 'preserved journal replacement',
        path: cause.deliveryJournalState.recoveryFile,
        target: file,
      });
    }
    if (published) {
      try {
        const removed = quarantineRemoveRegularFileBinding(candidateCapture.binding, file, {
          subject: 'published-delivery-journal',
          expectedLinks: candidatePresent ? 2 : 1,
        });
        if (removed.status === 'removed') {
          published = false;
        } else {
          rollbackErrors.push(`the published journal could not be removed safely (${removed.reason?.code || 'unknown target state'})`);
          if (removed.status === 'recovery-required') {
            publicRecoveryFiles.push({
              label: 'preserved journal replacement',
              path: removed.recoveryFile,
              target: file,
            });
          }
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') rollbackErrors.push(`published journal cleanup failed (${error.message})`);
      }
    }
    if (candidatePresent) {
      try {
        const current = verifyRegularFileBinding(candidateCapture.binding, {
          filePath: temporary,
          expectedLinks: published ? 2 : 1,
        });
        if (current.status === 'match') {
          const retiredCandidate = quarantineRemoveRegularFileBinding(
            candidateCapture.binding,
            temporary,
            {
              subject: 'delivery-journal-candidate',
              expectedLinks: published ? 2 : 1,
            },
          );
          if (retiredCandidate.status !== 'removed') {
            throw bindingError(retiredCandidate, 'retire the staged');
          }
          candidatePresent = false;
        } else {
          rollbackErrors.push('the staged journal candidate was replaced before cleanup');
          retainStaging = true;
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') rollbackErrors.push(`staged journal cleanup failed (${error.message})`);
      }
    }
    if (backupPresent) {
      try {
        if (!backupVerified) {
          throw new Error('the backup entry was never verified as the previous journal');
        }
        if (pathEntryExists(file)) throw new Error('a new journal claimant prevents restoring the previous journal');
        const previous = verifyRegularFileBinding(previousCapture.binding, {
          filePath: backup,
          expectedLinks: 1,
        });
        if (previous.status !== 'match') {
          backupVerified = false;
          throw bindingError(previous, 'verify the previous');
        }
        try {
          fs.linkSync(backup, file);
        } catch (error) {
          if (error?.code === 'EEXIST') {
            throw new Error('a new journal claimant prevents restoring the previous journal');
          }
          throw error;
        }
        for (const target of [backup, file]) {
          const restored = verifyRegularFileBinding(previousCapture.binding, {
            filePath: target,
            expectedLinks: 2,
          });
          if (restored.status !== 'match') throw bindingError(restored, 'verify the restored');
        }
        const retiredBackup = quarantineRemoveRegularFileBinding(
          previousCapture.binding,
          backup,
          { subject: 'previous-delivery-journal', expectedLinks: 2 },
        );
        if (retiredBackup.status !== 'removed') {
          throw bindingError(retiredBackup, 'retire the restored backup');
        }
        backupPresent = false;
        const restored = verifyRegularFileBinding(previousCapture.binding, {
          filePath: file,
          expectedLinks: 1,
        });
        if (restored.status !== 'match') throw bindingError(restored, 'finalize the restored');
      } catch (error) {
        rollbackErrors.push(`previous journal restore failed (${error.message})`);
        retainStaging = backupPresent || candidatePresent;
      }
    }
    const claimantConflict = cause.deliveryJournalState?.reason?.code === 'target-claimed-during-publish';
    if (rollbackErrors.length || claimantConflict) {
      cause.deliveryJournalRecovery = {
        recoveryRequired: true,
        journal: file,
        ...(claimantConflict ? { claimantConflict: true } : {}),
        rollbackErrors,
        ...(retainStaging ? {
          recoveryDirectory: stagingDirectory,
        } : publicRecoveryFiles.length ? {
          recoveryDirectory: path.dirname(publicRecoveryFiles[0].path),
        } : {}),
        ...(backupPresent || (candidatePresent && retainStaging) || publicRecoveryFiles.length ? {
          recoveryFiles: [
            ...(backupPresent ? [{
              label: backupVerified
                ? 'previous delivery journal'
                : 'unverified preserved journal backup entry',
              path: backup,
              target: file,
              verifiedPrevious: backupVerified,
            }] : []),
            ...(candidatePresent && retainStaging ? [{ label: 'preserved staged journal entry', path: temporary }] : []),
            ...publicRecoveryFiles,
          ],
        } : {}),
      };
    }
    throw cause;
  } finally {
    if (candidateCapture?.binding) releaseRegularFileBinding(candidateCapture.binding);
    if (previousCapture?.binding) releaseRegularFileBinding(previousCapture.binding);
    if (!retainStaging) removeOwnedEmptyStagingDirectory(stagingDirectory, staging.identity);
  }
}

export { deliveryCheckerReceiptFailure, beginDeliveryAttempt };
