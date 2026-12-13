import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

function pathEntryExists(file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

function captureOwnedStagingFile(registry, filePath, fileBindingRuntime, {
  subject = 'private-staging-entry',
  content,
  expectedLinks = 1,
} = {}) {
  const { captureRegularFileBinding } = fileBindingRuntime || {};
  if (typeof captureRegularFileBinding !== 'function') {
    throw new Error('The regular-file binding runtime is unavailable.');
  }
  let captured = captureRegularFileBinding(filePath, {
    subject,
    ...(content ? {
      expectedSha256: content.sha256,
      expectedBytes: content.bytes,
    } : {}),
    expectedLinks,
  });
  if (captured.status === 'unsupported'
    && String(captured.reason?.code || '').endsWith('-hardlinked')
    && content) {
    const observedLinks = Number(captured.reason?.links);
    if (Number.isSafeInteger(observedLinks) && observedLinks > expectedLinks) {
      captured = captureRegularFileBinding(filePath, {
        subject,
        expectedSha256: content.sha256,
        expectedBytes: content.bytes,
        expectedLinks: observedLinks,
      });
      expectedLinks = observedLinks;
    }
  }
  if (captured.status !== 'captured') {
    const error = new Error(`Could not bind the owned staging entry "${filePath}" (${captured.reason?.code || 'unknown state'}).`);
    error.stagingCapture = captured;
    throw error;
  }
  registry.push({ filePath, binding: captured.binding, subject, expectedLinks });
  return captured;
}

function cleanupOwnedStagingDirectory(directory, identity, registry, fileBindingRuntime) {
  const {
    quarantineRemoveRegularFileBinding,
    releaseRegularFileBinding,
  } = fileBindingRuntime || {};
  if (typeof quarantineRemoveRegularFileBinding !== 'function'
    || typeof releaseRegularFileBinding !== 'function') {
    throw new Error('The regular-file binding runtime is unavailable.');
  }
  const failures = [];
  for (const entry of [...registry].reverse()) {
    try {
      const removed = quarantineRemoveRegularFileBinding(entry.binding, entry.filePath, {
        subject: entry.subject,
        expectedLinks: entry.expectedLinks,
      });
      // A missing path means the transaction already moved or finalized this
      // owned inode. Every other non-removal result is deliberately preserved:
      // it may be a concurrent claimant rather than an entry we created.
      if (removed.status !== 'removed'
        && !['ENOENT', 'ENOTDIR'].includes(removed.reason?.systemCode)) {
        failures.push(`${entry.filePath}: ${removed.reason?.code || removed.status}`);
      }
    } catch (error) {
      failures.push(`${entry.filePath}: ${error.message}`);
    } finally {
      const released = releaseRegularFileBinding(entry.binding);
      if (released.status !== 'released') {
        failures.push(`${entry.filePath}: ${released.reason?.code || released.status}`);
      }
    }
  }
  registry.length = 0;
  try {
    if (!removeOwnedEmptyStagingDirectory(directory, identity, { throwOnFailure: true })) {
      failures.push(`${directory}: staging directory was retained because its identity changed`);
    }
  } catch (error) {
    failures.push(`${directory}: ${error.message}`);
  }
  if (failures.length) throw new Error(failures.join('; '));
}

function createOwnedEmptyStagingDirectory(prefix) {
  // Node's Windows mkdtemp binding does not consistently promote an ordinary
  // UNC prefix past MAX_PATH. Use the equivalent namespaced spelling for the
  // syscall while preserving the same physical directory identity.
  const directory = fs.mkdtempSync(path.toNamespacedPath(prefix));
  const metadata = fs.lstatSync(directory, { bigint: true });
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || metadata.ino === 0n) {
    throw new Error(`Private staging directory identity is unavailable: ${directory}`);
  }
  return {
    directory,
    identity: { device: metadata.dev, inode: metadata.ino },
  };
}

function createStagingRetirementQuarantine(parent) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const directory = path.join(parent, `.archify-staging-remove-${randomUUID()}`);
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      return directory;
    } catch (error) {
      if (error?.code !== 'EEXIST') return undefined;
    }
  }
  return undefined;
}

const stagingRemovalSignal = new Int32Array(new SharedArrayBuffer(4));
const stagingRemovalAttempts = 10;

function removeEmptyStagingDirectoryWithRetry(directory) {
  let failure;
  for (let attempt = 0; attempt < stagingRemovalAttempts; attempt += 1) {
    try {
      fs.rmdirSync(directory);
      return;
    } catch (error) {
      failure = error;
      // SMB can acknowledge the last file removal before the directory view
      // catches up. Retrying an empty-directory removal is claimant-safe: any
      // real entry keeps returning ENOTEMPTY and is never removed recursively.
      if (error?.code !== 'ENOTEMPTY' || attempt === stagingRemovalAttempts - 1) break;
      Atomics.wait(
        stagingRemovalSignal,
        0,
        0,
        Math.min(5 * (2 ** attempt), 250),
      );
    }
  }
  throw failure;
}

function stagingDirectoryAppearsEmpty(directory) {
  for (let attempt = 0; attempt < stagingRemovalAttempts; attempt += 1) {
    try {
      if (fs.readdirSync(directory).length === 0) return true;
    } catch {
      return false;
    }
    if (attempt === stagingRemovalAttempts - 1) break;
    Atomics.wait(
      stagingRemovalSignal,
      0,
      0,
      Math.min(5 * (2 ** attempt), 250),
    );
  }
  return false;
}

function removeOwnedEmptyStagingDirectory(directory, identity, { throwOnFailure = false } = {}) {
  let current;
  try {
    current = fs.lstatSync(directory, { bigint: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
  if (!current.isDirectory()
    || current.isSymbolicLink()
    || current.ino === 0n
    || current.dev !== identity.device
    || current.ino !== identity.inode) return false;
  if (!stagingDirectoryAppearsEmpty(directory)) return false;
  const quarantine = createStagingRetirementQuarantine(path.dirname(directory));
  if (!quarantine) return false;
  const movedPath = path.join(quarantine, path.basename(directory));
  try {
    fs.renameSync(directory, movedPath);
  } catch (error) {
    if (throwOnFailure) throw error;
    return false;
  }
  let moved;
  try {
    moved = fs.lstatSync(movedPath, { bigint: true });
  } catch {
    return false;
  }
  if (!moved.isDirectory()
    || moved.isSymbolicLink()
    || moved.ino === 0n
    || moved.dev !== identity.device
    || moved.ino !== identity.inode) {
    // A claimant won the public move boundary. Preserve it under the private
    // quarantine name; directories have no portable no-clobber restore link.
    return false;
  }
  try {
    // The unpredictable 0700 quarantine closes the public replacement race.
    // Never recurse: unexpected contents remain available for recovery.
    removeEmptyStagingDirectoryWithRetry(movedPath);
    removeEmptyStagingDirectoryWithRetry(quarantine);
    return true;
  } catch (error) {
    if (throwOnFailure) throw error;
    return false;
  }
}

function releaseOwnedStagingBindings(registry, fileBindingRuntime) {
  const { releaseRegularFileBinding } = fileBindingRuntime || {};
  if (typeof releaseRegularFileBinding !== 'function') return;
  for (const entry of registry) releaseRegularFileBinding(entry.binding);
  registry.length = 0;
}

export { pathEntryExists, captureOwnedStagingFile, cleanupOwnedStagingDirectory, createOwnedEmptyStagingDirectory, removeOwnedEmptyStagingDirectory, releaseOwnedStagingBindings };
