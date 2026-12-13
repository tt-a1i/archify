import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  captureRegularFileBinding,
  releaseRegularFileBinding,
} from '../renderers/shared/atomic-output.mjs';
import {
  sameEntry,
  sameLocation,
} from '../renderers/shared/path-semantics.mjs';
import { failureDiagnostic } from './visual-check-diagnostics.mjs';

export const visualEvidenceOwnerships = new WeakSet();

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function pathEntry(file) {
  try {
    return { exists: true, stat: fs.lstatSync(file) };
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false };
    return { exists: null, error };
  }
}

export function visualEvidencePaths(outputs) {
  return outputs.capture === false ? [] : [outputs.contactSheet, ...outputs.screenshots.map((entry) => entry.path)];
}

export function regularFileEvidence(file, { expectedLinks = 1 } = {}) {
  const captured = captureRegularFileBinding(file, {
    subject: 'evidence-file',
    expectedLinks,
  });
  if (captured.status !== 'captured') {
    const systemCode = captured.reason?.systemCode;
    return {
      ok: false,
      reason: systemCode === 'ENOENT'
        ? { code: 'missing-evidence-file' }
        : captured.reason?.code === 'evidence-file-not-regular-file'
          ? { code: 'evidence-path-not-regular-file' }
          : {
            code: 'evidence-file-unreadable',
            ...(systemCode ? { systemCode } : {}),
            ...(captured.reason?.code ? { bindingCode: captured.reason.code } : {}),
          },
    };
  }
  const released = releaseRegularFileBinding(captured.binding);
  if (released.status !== 'released') {
    return {
      ok: false,
      reason: {
        code: 'evidence-file-unreadable',
        ...(released.reason?.systemCode ? { systemCode: released.reason.systemCode } : {}),
        ...(released.reason?.code ? { bindingCode: released.reason.code } : {}),
      },
    };
  }
  return {
    ok: true,
    evidence: {
      file: path.basename(file),
      sha256: captured.content.sha256,
      bytes: captured.content.bytes,
    },
    identity: captured.identity,
  };
}

export function readRegularFileContents(file, { subject = 'file' } = {}) {
  const captured = captureRegularFileBinding(file, {
    subject,
    expectedLinks: 1,
    includeContent: true,
  });
  if (captured.status !== 'captured') return { ok: false, reason: captured.reason };
  const released = releaseRegularFileBinding(captured.binding);
  if (released.status !== 'released') return { ok: false, reason: released.reason };
  return {
    ok: true,
    bytes: captured.content.buffer,
    evidence: {
      sha256: captured.content.sha256,
      bytes: captured.content.bytes,
    },
    identity: captured.identity,
  };
}

export function regularFileCaptureError(label, captured) {
  const reason = captured?.reason || { code: 'regular-file-capture-failed' };
  const error = new Error(`${label} could not be read safely (${reason.code}).`);
  if (reason.systemCode) error.code = reason.systemCode;
  error.evidenceReason = reason;
  return error;
}

export function evidencePathConflict(artifactPath, outputs, file, reason) {
  const target = file || outputs.receipt;
  const error = `${outputs.command} will not replace the existing unowned evidence path "${target}".`;
  return {
    ok: false,
    error,
    diagnostic: failureDiagnostic({
      code: 'viewer/evidence-path-conflict',
      message: error,
      subject: { artifact: path.resolve(artifactPath), evidencePath: target },
      evidence: { reason },
      supportedFixes: [
        `move the conflicting file aside, or choose a separate --out-dir, then rerun ${outputs.command}`,
      ],
    }),
  };
}

export function visualEvidenceOwnershipMatches(ownership, artifactPath, outputs) {
  return visualEvidenceOwnerships.has(ownership)
    && ownership.active
    && sameEntry(ownership.artifact, artifactPath).status === 'match'
    && sameLocation(ownership.receipt, outputs.receipt).status === 'match';
}

export function visualEvidenceTargets(outputs) {
  return [
    { kind: 'receipt', path: outputs.receipt },
    ...(outputs.capture === false ? [] : [{ kind: 'contact-sheet', path: outputs.contactSheet }]),
    ...outputs.screenshots.map((entry, index) => ({
      kind: 'screenshot',
      index,
      path: entry.path,
    })),
  ];
}

export function evidenceWriteFailure(artifactPath, message, errors) {
  return {
    ok: false,
    error: message,
    diagnostic: failureDiagnostic({
      code: 'viewer/evidence-write',
      message,
      subject: { artifact: path.resolve(artifactPath) },
      evidence: { errors },
      supportedFixes: ['restore write access to the evidence directory and rerun visual-check'],
    }),
  };
}

export function fileIdentity(stat) {
  return {
    device: stat.dev,
    inode: stat.ino,
    mode: Number(stat.mode & 0o777n),
    links: stat.nlink,
  };
}

export function identityMatches(stat, identity, { directory = false } = {}) {
  return stat.dev === identity.device
    && stat.ino === identity.inode
    && Number(stat.mode & 0o777n) === identity.mode
    && (directory ? stat.isDirectory() : stat.isFile())
    && !stat.isSymbolicLink();
}

export function evidenceIdentityMatches(actual, expected, expectedLinks = expected?.links ?? 1) {
  return actual?.device === expected?.device
    && actual?.inode === expected?.inode
    && actual?.mode === expected?.mode
    && BigInt(actual?.links ?? 0) === BigInt(expectedLinks);
}

export function stagedOutputs(outputs, stagingDirectory) {
  return {
    receipt: path.join(stagingDirectory, 'receipt.json'),
    contactSheet: path.join(stagingDirectory, 'contact-sheet.html'),
    screenshots: outputs.screenshots.map((entry, index) => ({
      ...entry,
      path: path.join(stagingDirectory, `capture-${index}.png`),
    })),
  };
}

export function stagedPathFor(ownership, finalPath) {
  return ownership.stagingPaths.get(finalPath);
}


export function currentEvidenceMatches(file, identity, evidence, {
  expectedLinks = identity.links ?? 1,
} = {}) {
  if (!evidence) return false;
  const current = regularFileEvidence(file, { expectedLinks: Number(expectedLinks) });
  return current.ok
    && evidenceIdentityMatches(current.identity, identity, expectedLinks)
    && current.evidence.sha256 === evidence.sha256
    && current.evidence.bytes === evidence.bytes;
}

export const publishedBrowserEvidenceReceipts = new WeakSet();
