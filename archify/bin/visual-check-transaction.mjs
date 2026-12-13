import fs from 'node:fs';
import path from 'node:path';
import {
  sameEntry,
  sameLocation,
} from '../renderers/shared/path-semantics.mjs';
import {
  backupPublicRegularFileBinding,
  captureAtomicOutput,
  captureRegularFileBinding,
  quarantineRemoveLinkedRegularFileAlias,
  quarantineRemoveRegularFileBinding,
  releaseRegularFileBinding,
  removeEmptyDirectoryWithRetry,
  verifyAtomicOutput,
  verifyRegularFileBinding,
} from '../renderers/shared/atomic-output.mjs';
import {
  currentEvidenceMatches,
  evidenceIdentityMatches,
  evidencePathConflict,
  evidenceWriteFailure,
  fileIdentity,
  identityMatches,
  pathEntry,
  readRegularFileContents,
  regularFileEvidence,
  sha256,
  stagedOutputs,
  stagedPathFor,
  visualEvidenceOwnerships,
  visualEvidencePaths,
  visualEvidenceTargets,
} from './visual-check-state.mjs';

export function registerStagedEvidence(ownership, finalPath) {
  const stagedPath = stagedPathFor(ownership, finalPath);
  let stat;
  try {
    stat = fs.lstatSync(stagedPath, { bigint: true });
  } catch (error) {
    throw new Error(`visual-check could not inspect staged evidence "${stagedPath}": ${error.message}`);
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.ino === 0n) {
    throw new Error(`visual-check staged evidence is not a uniquely owned regular file: "${stagedPath}".`);
  }
  if (stat.nlink !== 1n) {
    ownership.stagedEntries.set(finalPath, {
      path: stagedPath,
      identity: fileIdentity(stat),
    });
    throw new Error(`visual-check staged evidence has an external hard link: "${stagedPath}".`);
  }
  const targetMode = ownership.targets.get(finalPath)?.mode;
  if (targetMode !== null && targetMode !== undefined
    && Number(stat.mode & 0o777n) !== targetMode) {
    fs.chmodSync(stagedPath, targetMode);
    const adjusted = fs.lstatSync(stagedPath, { bigint: true });
    if (adjusted.dev !== stat.dev || adjusted.ino !== stat.ino || !adjusted.isFile()) {
      throw new Error(`visual-check staged evidence changed while preserving its mode: "${stagedPath}".`);
    }
    stat = adjusted;
  }
  const entry = {
    path: stagedPath,
    identity: fileIdentity(stat),
  };
  ownership.stagedEntries.set(finalPath, entry);
  const evidence = regularFileEvidence(stagedPath);
  if (!evidence.ok || !evidenceIdentityMatches(evidence.identity, entry.identity)) {
    throw new Error(`visual-check could not bind staged evidence "${stagedPath}" to its contents.`);
  }
  entry.evidence = {
    sha256: evidence.evidence.sha256,
    bytes: evidence.evidence.bytes,
  };
}

export function writeStagedEvidence(ownership, finalPath, contents) {
  const stagedPath = stagedPathFor(ownership, finalPath);
  const target = ownership.targets.get(finalPath);
  const mode = target?.mode ?? 0o666;
  let descriptor;
  try {
    descriptor = fs.openSync(stagedPath, 'wx', mode);
    let stat = fs.fstatSync(descriptor, { bigint: true });
    if (!stat.isFile() || stat.ino === 0n) {
      throw new Error('the newly created staging entry has no unique regular-file identity');
    }
    if (target?.mode !== null && target?.mode !== undefined
      && Number(stat.mode & 0o777n) !== target.mode) {
      fs.fchmodSync(descriptor, target.mode);
      const adjusted = fs.fstatSync(descriptor, { bigint: true });
      if (adjusted.dev !== stat.dev || adjusted.ino !== stat.ino || !adjusted.isFile()
        || Number(adjusted.mode & 0o777n) !== target.mode) {
        throw new Error('the staged evidence mode could not be preserved');
      }
      stat = adjusted;
    }
    const entry = {
      path: stagedPath,
      identity: fileIdentity(stat),
    };
    ownership.stagedEntries.set(finalPath, entry);
    if (stat.nlink !== 1n) {
      throw new Error('the newly created staging entry has an external hard link');
    }
    fs.writeFileSync(descriptor, contents);
    const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
    entry.evidence = { sha256: sha256(bytes), bytes: bytes.byteLength };
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function unlinkOwnedEntry(file, identity, {
  evidence,
  expectedLinks,
} = {}) {
  const verifiedLinks = Number(expectedLinks ?? identity.links ?? 1);
  let captured = captureRegularFileBinding(file, {
    subject: 'visual-cleanup',
    expectedIdentity: identity,
    expectedMode: identity.mode,
    expectedLinks: verifiedLinks,
    ...(evidence ? {
      expectedSha256: evidence.sha256,
      expectedBytes: evidence.bytes,
    } : {}),
  });
  const reportedLinks = Number(captured.reason?.links);
  if (captured.status === 'unsupported'
    && captured.reason?.code === 'visual-cleanup-hardlinked'
    && Number.isSafeInteger(reportedLinks)
    && reportedLinks > verifiedLinks) {
    captured = captureRegularFileBinding(file, {
      subject: 'visual-cleanup',
      expectedIdentity: identity,
      expectedMode: identity.mode,
      expectedLinks: reportedLinks,
      ...(evidence ? {
        expectedSha256: evidence.sha256,
        expectedBytes: evidence.bytes,
      } : {}),
    });
  }
  if (captured.status !== 'captured') {
    if (captured.reason?.systemCode === 'ENOENT') return { status: 'absent' };
    return {
      status: captured.status === 'different' || captured.status === 'unsupported'
        ? 'different'
        : 'unknown',
      reason: captured.reason?.code?.includes('content-changed') ? 'content' : 'identity',
      error: new Error(captured.reason?.code || 'visual cleanup binding failed'),
      bindingState: captured.reason,
    };
  }
  let removal;
  let released;
  try {
    removal = quarantineRemoveRegularFileBinding(captured.binding, file, {
      subject: 'visual-cleanup',
      expectedLinks: captured.identity?.links ? Number(captured.identity.links) : verifiedLinks,
    });
  } finally {
    released = releaseRegularFileBinding(captured.binding);
  }
  if (released.status !== 'released') {
    return {
      status: 'unknown',
      reason: 'identity',
      error: new Error(released.reason?.code || 'visual cleanup binding release failed'),
      bindingState: released.reason,
    };
  }
  if (removal.status === 'removed' || removal.status === 'absent') return removal;
  return {
    status: removal.status === 'preserved' || removal.status === 'different'
      || removal.status === 'unsupported' ? 'different' : 'unknown',
    reason: 'identity',
    error: new Error(removal.reason?.code || 'visual cleanup quarantine failed'),
    bindingState: removal.reason,
    ...(removal.recoveryDirectory ? {
      recoveryDirectory: removal.recoveryDirectory,
      recoveryFile: removal.recoveryFile,
    } : {}),
  };
}

function backupOwnedPublishedEntry(file, backupPath, identity, evidence) {
  const captured = captureRegularFileBinding(file, {
    subject: 'previous-evidence',
    expectedIdentity: identity,
    expectedMode: identity.mode,
    expectedSha256: evidence.sha256,
    expectedBytes: evidence.bytes,
    expectedLinks: 1,
  });
  if (captured.status !== 'captured') {
    return { ...captured, backupCreated: false, backupVerified: false };
  }
  let backup;
  let released;
  try {
    backup = backupPublicRegularFileBinding(captured.binding, file, backupPath, {
      subject: 'previous-evidence',
    });
  } finally {
    released = releaseRegularFileBinding(captured.binding);
  }
  if (released.status !== 'released') {
    return {
      status: 'recovery-required',
      reason: {
        code: 'previous-evidence-binding-release-failed',
        bindingState: released.reason,
      },
      recoveryDirectory: backup?.recoveryDirectory || path.dirname(backupPath),
      recoveryFile: backup?.recoveryFile || (backup?.backupCreated ? backupPath : undefined),
      target: backup?.target || file,
      backupCreated: backup?.backupCreated === true,
      backupVerified: backup?.backupVerified === true,
    };
  }
  return backup;
}

function publishedRemovalError(file, result) {
  const code = result.reason?.code;
  let reason;
  if (result.status === 'preserved') {
    reason = 'published entry changed during retirement; its successor was restored and preserved';
  } else if (result.status === 'recovery-required') {
    reason = 'published entry changed during retirement; recovery material was preserved';
  } else if (code?.includes('content-changed')) {
    reason = 'published entry content changed; it was preserved';
  } else if (code?.includes('mode-changed')) {
    reason = 'published entry mode changed; it was preserved';
  } else if (result.status === 'different' || result.status === 'unsupported') {
    reason = 'published entry identity changed; it was preserved';
  } else {
    reason = code || 'published entry could not be safely retired; it was preserved';
  }
  return {
    file,
    reason,
    ...(code ? { code } : {}),
    ...(result.recoveryDirectory ? { recoveryDirectory: result.recoveryDirectory } : {}),
    ...(result.recoveryFile ? { recoveryFile: result.recoveryFile } : {}),
    ...(result.target ? { target: result.target } : {}),
  };
}

export function cleanupStagedEvidence(ownership, { removeDirectory = false } = {}) {
  const errors = [];
  for (const [finalPath, entry] of [...ownership.stagedEntries]) {
    const result = unlinkOwnedEntry(entry.path, entry.identity, { evidence: entry.evidence });
    if (result.status === 'removed' || result.status === 'absent') {
      ownership.stagedEntries.delete(finalPath);
    } else {
      errors.push({
        file: entry.path,
        reason: result.status === 'different' && result.reason === 'content'
          ? 'staging entry content changed; it was preserved'
          : result.status === 'different'
            ? 'staging entry identity changed; it was preserved'
          : result.error?.message,
      });
    }
  }
  const directories = [
    ownership.inspection,
    ...(removeDirectory ? [{
      directory: ownership.stagingDirectory,
      identity: ownership.stagingIdentity,
    }] : []),
  ].filter(Boolean);
  for (const { directory, identity } of directories) {
    try {
      const stat = fs.lstatSync(directory, { bigint: true });
      if (!identity || !identityMatches(stat, identity, { directory: true })) {
        errors.push({
          file: directory,
          recoveryDirectory: directory,
          reason: 'staging directory identity changed; it was preserved',
        });
      } else {
        removeEmptyDirectoryWithRetry(directory);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        errors.push({ file: directory, recoveryDirectory: directory, reason: error.message });
      }
    }
  }
  return errors;
}

function verifyVisualEvidenceTargets(artifactPath, outputs, ownership) {
  for (const target of visualEvidenceTargets(outputs)) {
    const captured = ownership.targets.get(target.path);
    const verification = captured ? verifyAtomicOutput(captured.snapshot) : {
      status: 'unknown',
      reason: { code: 'evidence-snapshot-missing' },
    };
    if (verification.status !== 'match') {
      return evidencePathConflict(artifactPath, outputs, target.path, verification.reason);
    }
  }
  return { ok: true };
}

export function beginVisualEvidenceWrite(artifactPath, artifactBytes, outputs) {
  const targets = visualEvidenceTargets(outputs);
  const candidates = targets.map((target) => target.path);
  const previousEvidence = new Map();
  try {
    fs.mkdirSync(path.dirname(outputs.receipt), { recursive: true });
  } catch (error) {
    return evidenceWriteFailure(
      artifactPath,
      'visual-check could not create its evidence directory.',
      [{ file: path.dirname(outputs.receipt), reason: error.message }],
    );
  }

  const capturedTargets = new Map();
  for (const target of targets) {
    const captured = captureAtomicOutput(target.path, {
      requestedEntryPolicy: 'regular-or-absent',
    });
    if (captured.status !== 'captured') {
      return evidencePathConflict(artifactPath, outputs, target.path, captured.reason);
    }
    capturedTargets.set(target.path, captured);
  }

  const parent = capturedTargets.get(outputs.receipt).snapshot.slot;
  for (const target of targets.slice(1)) {
    const slot = capturedTargets.get(target.path).snapshot.slot;
    if (slot.parentDevice !== parent.parentDevice || slot.parentInode !== parent.parentInode) {
      return evidencePathConflict(artifactPath, outputs, target.path, {
        code: 'evidence-parent-mismatch',
      });
    }
  }

  const existing = candidates.filter((file) => (
    capturedTargets.get(file).snapshot.requestedEntry.kind === 'existing'
  ));
  if (existing.length) {
    const receiptEntry = capturedTargets.get(outputs.receipt).snapshot.requestedEntry;
    if (receiptEntry.kind !== 'existing') {
      return evidencePathConflict(artifactPath, outputs, existing[0], {
        code: 'ownership-receipt-missing',
      });
    }

    const previousReceipt = readRegularFileContents(outputs.receipt, {
      subject: 'ownership-receipt',
    });
    const capturedReceipt = capturedTargets.get(outputs.receipt).snapshot.target;
    if (!previousReceipt.ok || !evidenceIdentityMatches(previousReceipt.identity, {
      device: capturedReceipt.device,
      inode: capturedReceipt.inode,
      mode: capturedReceipt.mode,
      links: 1,
    })) {
      return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'ownership-receipt-invalid',
        ...(previousReceipt.reason?.code ? { bindingCode: previousReceipt.reason.code } : {}),
        ...(previousReceipt.reason?.systemCode
          ? { systemCode: previousReceipt.reason.systemCode } : {}),
      });
    }
    const previousBytes = previousReceipt.bytes;
    let previous;
    try {
      previous = JSON.parse(previousBytes.toString('utf8'));
    } catch (error) {
      return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'ownership-receipt-invalid',
        ...(error?.code ? { systemCode: error.code } : {}),
      });
    }
    previousEvidence.set(outputs.receipt, {
      ...previousReceipt.evidence,
    });

    if (previous?.schemaVersion !== 1 || previous?.command !== outputs.command) {
      return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'ownership-receipt-schema-mismatch',
      });
    }
    const recordedReceiptName = previous?.sidecars?.receipt;
    const recordedContactName = previous?.sidecars?.contactSheet;
    const recordedDirectory = previous?.sidecars?.directory || path.dirname(previous?.artifact?.path || '');
    const receiptNameSafe = typeof recordedReceiptName === 'string'
      // path-contract-allow: portable-logical-path -- receipt filenames are serialized logical basenames.
      && path.basename(recordedReceiptName) === recordedReceiptName;
    const contactNameSafe = outputs.capture === false || typeof recordedContactName === 'string'
      // path-contract-allow: portable-logical-path -- contact-sheet filenames are serialized logical basenames.
      && path.basename(recordedContactName) === recordedContactName;
    if (!path.isAbsolute(recordedDirectory) || !receiptNameSafe || !contactNameSafe
      || sameLocation(path.join(recordedDirectory, recordedReceiptName), outputs.receipt).status !== 'match'
      || (outputs.capture !== false && sameLocation(path.join(recordedDirectory, recordedContactName), outputs.contactSheet).status !== 'match')) {
      return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'ownership-sidecar-path-mismatch',
      });
    }
    if (typeof previous?.artifact?.path !== 'string'
      || !path.isAbsolute(previous.artifact.path)
      || sameEntry(previous.artifact.path, artifactPath).status !== 'match'
      || previous.artifact.sha256 !== sha256(artifactBytes)
      || previous.artifact.bytes !== artifactBytes.byteLength) {
      return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'ownership-artifact-mismatch',
      });
    }

    const existingEvidence = visualEvidencePaths(outputs).filter((file) => (
      capturedTargets.get(file).snapshot.requestedEntry.kind === 'existing'
    ));
    const recordedEvidence = previous?.sidecars?.files;
    if (existingEvidence.length && !Array.isArray(recordedEvidence)) {
      return evidencePathConflict(artifactPath, outputs, existingEvidence[0], {
        code: 'ownership-evidence-digests-missing',
      });
    }
    if (Array.isArray(recordedEvidence)) {
      const allowed = new Map(visualEvidencePaths(outputs).map((file) => [path.basename(file), file]));
      const recorded = new Map();
      for (const item of recordedEvidence) {
        if (!item || typeof item.file !== 'string' || recorded.has(item.file) || !allowed.has(item.file)) {
          return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
            code: 'ownership-evidence-list-invalid',
          });
        }
        recorded.set(item.file, item);
      }
      if (recorded.size !== existingEvidence.length
        || existingEvidence.some((file) => !recorded.has(path.basename(file)))) {
        return evidencePathConflict(artifactPath, outputs, outputs.receipt, {
          code: 'ownership-evidence-list-mismatch',
        });
      }
      for (const file of existingEvidence) {
        const actual = regularFileEvidence(file);
        const expected = recorded.get(path.basename(file));
        if (!actual.ok
          || actual.evidence.sha256 !== expected.sha256
          || actual.evidence.bytes !== expected.bytes) {
          return evidencePathConflict(artifactPath, outputs, file, {
            code: actual.ok ? 'ownership-evidence-digest-mismatch' : actual.reason.code,
            ...(!actual.ok && actual.reason.systemCode
              ? { systemCode: actual.reason.systemCode } : {}),
          });
        }
        previousEvidence.set(file, {
          sha256: actual.evidence.sha256,
          bytes: actual.evidence.bytes,
        });
      }
    }

  }

  for (const target of targets) {
    const verification = verifyAtomicOutput(capturedTargets.get(target.path).snapshot);
    if (verification.status !== 'match') {
      return evidencePathConflict(artifactPath, outputs, target.path, verification.reason);
    }
  }

  let stagingDirectory;
  let stagingStat;
  try {
    stagingDirectory = fs.mkdtempSync(path.toNamespacedPath(
      path.join(parent.parentPath, '.archify-visual-check-'),
    ));
    stagingStat = fs.lstatSync(stagingDirectory, { bigint: true });
    if (!stagingStat.isDirectory() || stagingStat.isSymbolicLink() || stagingStat.ino === 0n) {
      throw new Error('the newly created staging directory has no stable directory identity');
    }
  } catch (error) {
    return evidenceWriteFailure(
      artifactPath,
      'visual-check could not create a private evidence staging directory.',
      [{ file: parent.parentPath, reason: error.message }],
    );
  }

  const staged = stagedOutputs(outputs, stagingDirectory);
  const ownership = {
    active: true,
    artifact: path.resolve(artifactPath),
    receipt: outputs.receipt,
    targets: capturedTargets,
    stagingDirectory,
    stagingIdentity: fileIdentity(stagingStat),
    stagedOutputs: staged,
    stagingPaths: new Map([
      [outputs.receipt, staged.receipt],
      [outputs.contactSheet, staged.contactSheet],
      ...outputs.screenshots.map((entry, index) => [entry.path, staged.screenshots[index].path]),
    ]),
    stagedEntries: new Map(),
    previousEvidence,
  };
  visualEvidenceOwnerships.add(ownership);
  return { ok: true, ownership };
}

export function recordVisualEvidenceFiles(receipt, outputs, ownership) {
  const files = [];
  for (const file of visualEvidencePaths(outputs)) {
    const staged = ownership.stagedEntries.get(file);
    if (!staged || !currentEvidenceMatches(staged.path, staged.identity, staged.evidence)) {
      const error = new Error(`visual-check could not bind evidence file "${file}" to its receipt.`);
      error.evidenceReason = { code: 'staged-evidence-content-mismatch' };
      throw error;
    }
    files.push({ ...staged.evidence, file: path.basename(file) });
  }
  receipt.sidecars.files = files;
}

function restoreOwnedBackup(backup, errors) {
  const expectedLinks = backup.identity.links ?? 1n;
  const expectedLinkCount = Number(expectedLinks);
  let backupStat;
  try {
    backupStat = fs.lstatSync(backup.path, { bigint: true });
  } catch {
    errors.push({ file: backup.path, reason: 'backup identity changed; it was preserved' });
    return;
  }
  if (!identityMatches(backupStat, backup.identity) || backupStat.nlink !== expectedLinks) {
    errors.push({ file: backup.path, reason: 'backup identity changed; it was preserved' });
    return;
  }
  let captured = backup.evidence && Number.isSafeInteger(expectedLinkCount)
    ? captureRegularFileBinding(backup.path, {
      subject: 'restore-backup',
      expectedIdentity: backup.identity,
      expectedMode: backup.identity.mode,
      expectedSha256: backup.evidence.sha256,
      expectedBytes: backup.evidence.bytes,
      expectedLinks: expectedLinkCount,
    })
    : { status: 'unknown', reason: { code: 'restore-backup-evidence-unavailable' } };
  let contentChanged = false;
  if (captured.status !== 'captured'
    && captured.reason?.code === 'restore-backup-content-changed') {
    captured = captureRegularFileBinding(backup.path, {
      subject: 'restore-backup-claimant',
      expectedIdentity: backup.identity,
      expectedMode: backup.identity.mode,
      expectedLinks: expectedLinkCount,
    });
    contentChanged = captured.status === 'captured';
  }
  if (captured.status !== 'captured') {
    errors.push({
      file: backup.path,
      reason: 'backup bytes, mode, or identity changed; it was preserved',
      ...(captured.reason?.code ? { code: captured.reason.code } : {}),
    });
    return;
  }
  let released;
  try {
    const finalEntry = pathEntry(backup.finalPath);
    if (finalEntry.exists === true) {
      errors.push({
        file: backup.path,
        reason: 'final path is occupied; the owned backup was preserved',
      });
      return;
    }
    if (finalEntry.exists === null) {
      errors.push({ file: backup.finalPath, reason: finalEntry.error?.message });
      return;
    }
    try {
      fs.linkSync(backup.path, backup.finalPath);
      const linkedCount = expectedLinkCount + 1;
      const staged = verifyRegularFileBinding(captured.binding, {
        filePath: backup.path,
        expectedLinks: linkedCount,
      });
      const published = verifyRegularFileBinding(captured.binding, {
        filePath: backup.finalPath,
        expectedLinks: linkedCount,
      });
      if (staged.status !== 'match' || published.status !== 'match') {
        const removed = quarantineRemoveRegularFileBinding(
          captured.binding,
          backup.finalPath,
          { subject: 'restored-evidence', expectedLinks: linkedCount },
        );
        errors.push({
          file: backup.path,
          reason: removed.status === 'removed'
            ? 'restored entry identity could not be verified; the owned backup was preserved'
            : removed.status === 'preserved'
              ? 'restored entry changed during cleanup; its successor and the owned backup were preserved'
              : 'restored entry changed before rollback; both entries were preserved',
          ...(removed.reason?.code ? { code: removed.reason.code } : {}),
          ...(removed.recoveryDirectory ? { recoveryDirectory: removed.recoveryDirectory } : {}),
          ...(removed.recoveryFile ? { recoveryFile: removed.recoveryFile } : {}),
        });
        return;
      }
      const removed = unlinkOwnedEntry(backup.path, backup.identity, {
        evidence: captured.content,
        expectedLinks: linkedCount,
      });
      const finalMatches = verifyRegularFileBinding(captured.binding, {
        filePath: backup.finalPath,
        expectedLinks: expectedLinkCount,
      }).status === 'match';
      if (removed.status !== 'removed' || !finalMatches) {
        errors.push({ file: backup.path, reason: 'restored entry link count could not be finalized' });
      } else if (contentChanged) {
        errors.push({
          file: backup.finalPath,
          reason: 'the backup content changed externally; its current bytes were restored and preserved',
        });
      }
    } catch (error) {
      errors.push({
        file: backup.path,
        reason: error?.code === 'EEXIST'
          ? 'final path was claimed during restore; the owned backup was preserved'
          : error.message,
      });
    }
  } finally {
    released = releaseRegularFileBinding(captured.binding);
    if (released.status !== 'released') {
      errors.push({
        file: backup.path,
        reason: 'restored backup binding could not be released cleanly',
        ...(released.reason?.code ? { code: released.reason.code } : {}),
      });
    }
  }
}

export function commitVisualEvidence(artifactPath, outputs, ownership, desiredPaths) {
  const verification = verifyVisualEvidenceTargets(artifactPath, outputs, ownership);
  if (!verification.ok) {
    const cleanupErrors = cleanupStagedEvidence(ownership, { removeDirectory: true });
    if (cleanupErrors.length) verification.diagnostic.evidence.rollbackErrors = cleanupErrors;
    ownership.active = false;
    return verification;
  }

  const desired = new Set(desiredPaths);
  const stagedBindings = new Map();
  const releaseStagedBindings = () => {
    const failures = [];
    for (const [finalPath, binding] of stagedBindings) {
      const released = releaseRegularFileBinding(binding);
      if (released.status !== 'released') {
        failures.push({
          file: finalPath,
          reason: released.reason?.code,
          bindingState: released.reason,
          ...(released.reason?.recoveryDirectory
            ? { recoveryDirectory: released.reason.recoveryDirectory } : {}),
        });
      }
    }
    stagedBindings.clear();
    return failures;
  };
  for (const finalPath of desired) {
    const staged = ownership.stagedEntries.get(finalPath);
    const captured = staged ? captureRegularFileBinding(staged.path, {
      subject: 'staged-evidence',
      expectedIdentity: staged.identity,
      expectedMode: staged.identity.mode,
      expectedSha256: staged.evidence?.sha256,
      expectedBytes: staged.evidence?.bytes,
      expectedLinks: 1,
    }) : null;
    if (!staged || captured?.status !== 'captured') {
      const failure = evidenceWriteFailure(
        artifactPath,
        'visual-check could not verify its staged evidence before publication.',
        [{
          file: staged?.path || stagedPathFor(ownership, finalPath),
          reason: captured?.reason?.code || 'staged entry missing or changed',
        }],
      );
      failure.diagnostic.evidence.errors.push(
        ...releaseStagedBindings(),
        ...cleanupStagedEvidence(ownership, { removeDirectory: true }),
      );
      ownership.active = false;
      return failure;
    }
    stagedBindings.set(finalPath, captured.binding);
  }

  const backups = [];
  const published = [];
  let conflict = null;
  try {
    for (const [index, target] of visualEvidenceTargets(outputs).entries()) {
      const captured = ownership.targets.get(target.path);
      if (captured.snapshot.target.kind !== 'file') continue;
      const backupPath = path.join(ownership.stagingDirectory, `previous-${index}`);
      const identity = {
        device: captured.snapshot.target.device,
        inode: captured.snapshot.target.inode,
        mode: captured.snapshot.target.mode,
        links: 1n,
      };
      const evidence = ownership.previousEvidence.get(target.path);
      if (!evidence) {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: 'target-evidence-missing-during-commit',
        });
        throw new Error(conflict.error);
      }
      const backup = {
        targetPath: target.path,
        finalPath: captured.commitPath,
        path: backupPath,
        identity,
        evidence,
      };
      const backupResult = backupOwnedPublishedEntry(
        captured.commitPath,
        backupPath,
        identity,
        evidence,
      );
      if (backupResult.backupCreated) backups.push(backup);
      if (backupResult.status !== 'backed-up'
        || !backupResult.backupCreated
        || !backupResult.backupVerified) {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: backupResult.reason?.code || 'target-backup-failed-during-commit',
          backupCreated: backupResult.backupCreated === true,
          backupVerified: backupResult.backupVerified === true,
          ...(backupResult.recoveryDirectory
            ? { recoveryDirectory: backupResult.recoveryDirectory } : {}),
          ...(backupResult.recoveryFile ? { recoveryFile: backupResult.recoveryFile } : {}),
          ...(backupResult.target ? { target: backupResult.target } : {}),
          ...(backupResult.reason ? { bindingState: backupResult.reason } : {}),
        });
        throw new Error(conflict.error);
      }
    }

    const publicationOrder = visualEvidenceTargets(outputs)
      .filter((target) => desired.has(target.path))
      .sort((left, right) => Number(left.kind === 'receipt') - Number(right.kind === 'receipt'));
    for (const target of publicationOrder) {
      const captured = ownership.targets.get(target.path);
      const staged = ownership.stagedEntries.get(target.path);
      const stagedBinding = stagedBindings.get(target.path);
      const beforeLink = verifyRegularFileBinding(stagedBinding, {
        filePath: staged.path,
        expectedLinks: 1,
      });
      if (beforeLink.status !== 'match') {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: beforeLink.reason?.code?.includes('content-changed')
            ? 'staged-evidence-content-mismatch'
            : beforeLink.reason?.code || 'staged-evidence-content-mismatch',
        });
        throw new Error(conflict.error);
      }
      try {
        fs.linkSync(staged.path, captured.commitPath);
      } catch (error) {
        if (error?.code === 'EEXIST') {
          conflict = evidencePathConflict(artifactPath, outputs, target.path, {
            code: 'target-created-during-commit',
          });
        }
        throw error;
      }
      published.push({
        finalPath: captured.commitPath,
        stagedPath: staged.path,
        identity: staged.identity,
        evidence: staged.evidence,
        binding: stagedBinding,
      });
      const stagedLinked = verifyRegularFileBinding(stagedBinding, {
        filePath: staged.path,
        expectedLinks: 2,
      });
      const publishedLinked = verifyRegularFileBinding(stagedBinding, {
        filePath: captured.commitPath,
        expectedLinks: 2,
      });
      if (stagedLinked.status !== 'match' || publishedLinked.status !== 'match') {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: 'published-entry-identity-mismatch',
          stagedState: stagedLinked.reason,
          publishedState: publishedLinked.reason,
        });
        throw new Error(conflict.error);
      }
      const removed = quarantineRemoveRegularFileBinding(stagedBinding, staged.path, {
        subject: 'staged-evidence',
        expectedLinks: 2,
      });
      if (removed.status !== 'removed' && removed.status !== 'preserved') {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: removed.reason?.code || 'published-entry-identity-mismatch',
        });
        throw new Error(`visual-check could not retire staged evidence "${staged.path}".`);
      }
      if (removed.status === 'removed') ownership.stagedEntries.delete(target.path);
      const finalized = verifyRegularFileBinding(stagedBinding, {
        filePath: captured.commitPath,
        expectedLinks: 1,
      });
      if (finalized.status !== 'match') {
        conflict = evidencePathConflict(artifactPath, outputs, target.path, {
          code: 'published-entry-link-count-mismatch',
          bindingState: finalized.reason,
        });
        throw new Error(conflict.error);
      }
    }

    // Receipt publication is the linearization point for the evidence set.
    // Recheck every earlier member afterwards so a writer that replaces a PNG
    // or the contact sheet while later members publish cannot yield success.
    for (const entry of published) {
      const finalState = verifyRegularFileBinding(entry.binding, {
        filePath: entry.finalPath,
        expectedLinks: 1,
      });
      if (finalState.status !== 'match') {
        conflict = evidencePathConflict(artifactPath, outputs, entry.finalPath, {
          code: 'published-set-identity-mismatch',
          bindingState: finalState.reason,
        });
        throw new Error(conflict.error);
      }
    }

    for (const backup of backups) {
      if (!currentEvidenceMatches(
        backup.path,
        backup.identity,
        ownership.previousEvidence.get(backup.targetPath),
      )) {
        conflict = evidencePathConflict(artifactPath, outputs, backup.targetPath, {
          code: 'backup-content-changed-before-cleanup',
        });
        throw new Error(conflict.error);
      }
    }

    // SMB keeps removed staging names pending until every bound handle closes.
    // Publication and backup verification are complete before directory cleanup.
    const cleanupErrors = releaseStagedBindings();
    for (const backup of backups) {
      const removed = unlinkOwnedEntry(backup.path, backup.identity, {
        evidence: backup.evidence,
      });
      if (removed.status !== 'removed' && removed.status !== 'absent') {
        cleanupErrors.push({
          file: backup.path,
          reason: removed.status === 'different' && removed.reason === 'content'
            ? 'backup content changed; it was preserved'
            : removed.status === 'different'
              ? 'backup identity changed; it was preserved'
            : removed.error?.message,
        });
      }
    }
    cleanupErrors.push(...cleanupStagedEvidence(ownership, { removeDirectory: true }));
    ownership.active = false;
    let recoveryDirectory;
    if (cleanupErrors.length) {
      try {
        const retained = fs.lstatSync(ownership.stagingDirectory, { bigint: true });
        if (identityMatches(retained, ownership.stagingIdentity, { directory: true })) {
          recoveryDirectory = ownership.stagingDirectory;
        }
      } catch {}
      recoveryDirectory ||= cleanupErrors.find((entry) => entry.recoveryDirectory)?.recoveryDirectory;
    }
    return {
      ok: true,
      status: cleanupErrors.length ? 'committed-with-warning' : 'committed',
      cleanupErrors,
      ...(recoveryDirectory ? { recoveryDirectory } : {}),
      committedReceipt: outputs.receipt,
    };
  } catch (error) {
    const rollbackErrors = [];
    for (const entry of [...published].reverse()) {
      let removed;
      let ownedMismatch;
      for (const expectedLinks of [2, 1]) {
        const matches = verifyRegularFileBinding(entry.binding, {
          filePath: entry.finalPath,
          expectedLinks,
        });
        if (matches.status === 'match') {
          removed = quarantineRemoveRegularFileBinding(
            entry.binding,
            entry.finalPath,
            { subject: 'published-evidence', expectedLinks },
          );
          break;
        }
        if (matches.reason?.code?.includes('content-changed')
          || matches.reason?.code?.includes('mode-changed')) {
          ownedMismatch = matches;
        } else {
          ownedMismatch ||= matches;
        }
        const reportedLinks = Number(matches.reason?.links);
        if (matches.status === 'unsupported'
          && matches.reason?.code === 'staged-evidence-hardlinked'
          && Number.isSafeInteger(reportedLinks)
          && reportedLinks > expectedLinks) {
          const current = verifyRegularFileBinding(entry.binding, {
            filePath: entry.finalPath,
            expectedLinks: reportedLinks,
          });
          if (current.status === 'match') {
            removed = quarantineRemoveRegularFileBinding(
              entry.binding,
              entry.finalPath,
              { subject: 'published-evidence', expectedLinks: reportedLinks },
            );
            break;
          }
        }
      }
      if (!removed) {
        const claimantRemoval = quarantineRemoveLinkedRegularFileAlias(
          entry.stagedPath,
          entry.finalPath,
          { subject: 'published-evidence-claimant' },
        );
        removed = claimantRemoval.status === 'removed' ? claimantRemoval : ownedMismatch;
      }
      if (removed.status !== 'removed' && removed.status !== 'absent') {
        rollbackErrors.push(publishedRemovalError(entry.finalPath, removed));
      }
    }
    for (const backup of [...backups].reverse()) restoreOwnedBackup(backup, rollbackErrors);
    rollbackErrors.push(...releaseStagedBindings());
    rollbackErrors.push(...cleanupStagedEvidence(ownership, { removeDirectory: true }));
    ownership.active = false;
    if (conflict) {
      if (rollbackErrors.length) conflict.diagnostic.evidence.rollbackErrors = rollbackErrors;
      return conflict;
    }
    return evidenceWriteFailure(
      artifactPath,
      'visual-check could not atomically publish its evidence set.',
      [{ reason: error.message }, ...rollbackErrors],
    );
  } finally {
    releaseStagedBindings();
  }
}
