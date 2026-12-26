import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sameEntry } from './path-semantics.mjs';

const retryable = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);
const OVERLAYFS_MAGIC = 0x794c7630;

function directoryIdentity(directory) {
  const stat = fs.lstatSync(directory, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.ino === 0n) {
    throw new Error(`Temporary directory identity is unavailable or changed: ${directory}`);
  }
  return { directory, dev: stat.dev, ino: stat.ino, birthtimeNs: stat.birthtimeNs };
}

function verifyIdentity(expected) {
  const current = directoryIdentity(expected.directory);
  if (current.dev !== expected.dev || current.ino !== expected.ino
    || current.birthtimeNs !== expected.birthtimeNs) {
    throw new Error(`Temporary directory identity changed: ${expected.directory}`);
  }
}

// On Linux overlayfs, the first write below an image directory copies it and its
// ancestors into the writable layer. Each keeps its dev and ino but gets a new
// birthtimeNs. Accept only that change, once, right after our own mkdtemp.
// directoryIdentity still rejects symlinks at every level.
function acceptOverlayCopyUp(expected) {
  if (process.platform !== 'linux') return;
  const { directory } = expected;
  const current = directoryIdentity(directory);
  if (current.birthtimeNs !== expected.birthtimeNs
    && current.dev === expected.dev && current.ino === expected.ino
    && fs.statfsSync?.(directory).type === OVERLAYFS_MAGIC) {
    expected.birthtimeNs = current.birthtimeNs;
  }
}

// Bind cleanup to this creation, never to a caller-supplied deletion path.
// This detects substitution between creation and cleanup (including junctions)
// and between retries. Path-based Node APIs cannot eliminate a hostile mutation
// racing the final check and rm; this is not a filesystem sandbox.
export function createOwnedTempDirectory(prefix, { parent = os.tmpdir() } = {}) {
  if (!/^[a-zA-Z0-9-]+-$/.test(prefix)) throw new Error('Invalid temporary directory prefix');
  const canonicalParent = fs.realpathSync.native(path.resolve(parent));
  const ancestors = [];
  let verifiedParent;
  for (let current = canonicalParent; ; current = path.dirname(current)) {
    const childIdentity = verifiedParent ?? directoryIdentity(current);
    if (verifiedParent) verifyIdentity(childIdentity);
    verifiedParent = undefined;
    ancestors.push(childIdentity);
    let parentRelation = sameEntry(current, path.dirname(current));
    if (process.platform === 'win32' && parentRelation.status === 'unknown'
      && parentRelation.reason.code === 'path-resolution-failed'
      && parentRelation.reason.systemCode === 'EPERM') {
      const parentIdentity = directoryIdentity(path.dirname(current));
      verifyIdentity(childIdentity);
      verifyIdentity(parentIdentity);
      // Carry the checked parent into the next iteration instead of recapturing it.
      verifiedParent = parentIdentity;
      parentRelation = { status: childIdentity.dev === parentIdentity.dev
        && childIdentity.ino === parentIdentity.ino
        && childIdentity.birthtimeNs === parentIdentity.birthtimeNs ? 'match' : 'different' };
    }
    if (parentRelation.status === 'match') break;
    if (parentRelation.status !== 'different') {
      throw new Error(`Temporary directory ancestor identity is unavailable: ${current}`);
    }
  }
  const verifyAncestors = () => {
    // Check from the filesystem root down, before traversing a replaced parent.
    for (const ancestor of [...ancestors].reverse()) verifyIdentity(ancestor);
  };
  verifyAncestors();
  const directory = fs.mkdtempSync(path.join(canonicalParent, prefix));
  for (const ancestor of [...ancestors].reverse()) acceptOverlayCopyUp(ancestor);
  verifyAncestors();
  const identity = directoryIdentity(directory);

  function remove() {
    verifyAncestors();
    try {
      verifyIdentity(identity);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    // No internal retry: each new attempt must revalidate the entire binding.
    fs.rmSync(directory, { recursive: true, force: false, maxRetries: 0 });
  }

  return Object.freeze({
    path: directory,
    async cleanup() {
      for (let attempt = 0; ; attempt++) {
        try {
          remove();
          return;
        } catch (cause) {
          if (retryable.has(cause.code) && attempt < 3) {
            await delay(100 * (attempt + 1));
            continue;
          }
          const error = new Error(`Temporary directory cleanup failed; retained path "${directory}": ${cause.message}`, { cause });
          error.code = 'ARCHIFY_TEMP_CLEANUP';
          error.directory = directory;
          throw error;
        }
      }
    },
  });
}
