import path from 'node:path';
import { MIN_PROJECTED_NODE_TEXT_PX } from '../renderers/shared/desktop-readability.mjs';
import { sameParent } from '../renderers/shared/path-semantics.mjs';
import { CAPTURE_VIEWPORTS } from './visual-check-constants.mjs';
import { evidenceSidecarPaths } from './visual-check-paths.mjs';
import {
  evidencePathConflict,
  evidenceWriteFailure,
  publishedBrowserEvidenceReceipts,
  readRegularFileContents,
  sha256,
  stagedPathFor,
  visualEvidenceOwnershipMatches,
} from './visual-check-state.mjs';
import {
  beginVisualEvidenceWrite,
  cleanupStagedEvidence,
  commitVisualEvidence,
  writeStagedEvidence,
} from './visual-check-transaction.mjs';
import { failureDiagnostic } from './visual-check-diagnostics.mjs';

export function resolveSidecarDirectory(artifactPath, outputs, compareParents) {
  const artifact = path.resolve(artifactPath);
  const artifactDirectory = path.dirname(artifact);
  const sidecarDirectory = path.dirname(outputs.receipt);
  const comparison = compareParents(outputs.receipt, artifact);

  const sidecars = {
    ...(comparison?.status === 'different' ? { directory: sidecarDirectory } : {}),
    receipt: path.basename(outputs.receipt),
    ...(outputs.capture === false ? {} : { contactSheet: path.basename(outputs.contactSheet) }),
  };
  if (comparison?.status === 'match' || comparison?.status === 'different') {
    return { ok: true, sidecars };
  }

  const reason = comparison?.reason || { code: 'invalid-path-identity-result' };
  const error = `visual-check could not determine the physical identity of its evidence directory "${sidecarDirectory}" relative to the artifact directory "${artifactDirectory}".`;
  return {
    ok: false,
    sidecars,
    error,
    diagnostic: failureDiagnostic({
      code: 'viewer/sidecar-directory-identity',
      message: error,
      subject: { artifact, sidecarDirectory },
      evidence: { comparison: reason },
      supportedFixes: [
        'use existing, accessible artifact and evidence directories, then rerun visual-check',
      ],
    }),
  };
}

export function baseReceipt({ artifactPath, artifact, sidecars, chrome, deliveryProvenance, command, capture }) {
  return {
    schemaVersion: 1,
    ok: false,
    command,
    evidenceKind: 'automated-browser',
    status: 'fail',
    visualReview: capture ? 'pending' : 'not-requested',
    ...(deliveryProvenance ? {
      provenance: deliveryProvenance.status,
      ...(deliveryProvenance.receiptId ? { deliveryReceiptId: deliveryProvenance.receiptId } : {}),
    } : {}),
    artifact: {
      path: artifactPath,
      sha256: sha256(artifact),
      bytes: artifact.byteLength,
    },
    state: { detail: 'read', motion: 'still' },
    chrome,
    diagnostics: [],
    containment: {
      status: 'fail',
      policy: 'fit-or-reader-declared-readable-vertical-scroll',
      viewports: [],
    },
    themeStates: { status: 'fail', viewports: [] },
    readability: { status: 'fail', minimumProjectedNodeTextPx: MIN_PROJECTED_NODE_TEXT_PX, viewports: [] },
    viewerChrome: { status: 'fail', viewports: [] },
    captures: { status: capture ? 'fail' : 'not-requested', screenshots: [], contactSheet: null },
    sidecars: { ...sidecars, files: [] },
  };
}

export function appendEvidencePublicationFailure(receipt, failure) {
  if (!failure?.ok) {
    if (!receipt.error) receipt.error = failure.error;
    receipt.diagnostics = [...(receipt.diagnostics || []), failure.diagnostic];
  }
}

export function appendEvidenceCleanupWarning(receipt, publication) {
  if (publication?.status !== 'committed-with-warning') return false;
  const committedStatus = receipt.status;
  const cleanupErrors = publication.cleanupErrors || [];
  const cleanupMessage = publication.recoveryDirectory
    ? `The evidence set was committed, but cleanup is incomplete. Recovery directory: "${publication.recoveryDirectory}".`
    : 'The evidence set was committed, but cleanup is incomplete.';
  receipt.ok = false;
  receipt.status = 'fail';
  receipt.error = receipt.error ? `${receipt.error} ${cleanupMessage}` : cleanupMessage;
  receipt.publication = {
    status: publication.status,
    committedReceipt: publication.committedReceipt,
    ...(publication.recoveryDirectory
      ? { recoveryDirectory: publication.recoveryDirectory } : {}),
    cleanupErrors,
    committedStatus,
  };
  receipt.diagnostics = [...(receipt.diagnostics || []), failureDiagnostic({
    code: 'viewer/evidence-cleanup-incomplete',
    severity: 'warning',
    message: cleanupMessage,
    subject: {
      artifact: receipt.artifact?.path,
      receipt: publication.committedReceipt,
    },
    evidence: {
      publicationStatus: publication.status,
      ...(publication.recoveryDirectory
        ? { recoveryDirectory: publication.recoveryDirectory } : {}),
      cleanupErrors,
    },
    supportedFixes: publication.recoveryDirectory
      ? [`inspect and safely retire the retained files under "${publication.recoveryDirectory}"`]
      : ['resolve the reported filesystem cleanup failure before rerunning visual-check'],
  })];
  return true;
}

export function publishReceiptOnly(artifactPath, outputs, receipt, ownership) {
  const cleanupErrors = cleanupStagedEvidence(ownership);
  if (cleanupErrors.length) {
    const failure = evidenceWriteFailure(
      artifactPath,
      'visual-check could not safely retire this run\'s incomplete staged evidence.',
      cleanupErrors,
    );
    cleanupStagedEvidence(ownership, { removeDirectory: true });
    ownership.active = false;
    return failure;
  }
  try {
    writeStagedEvidence(ownership, outputs.receipt, `${JSON.stringify(receipt, null, 2)}\n`);
  } catch (error) {
    const failure = evidenceWriteFailure(
      artifactPath,
      'visual-check could not stage its evidence receipt.',
      [{ file: stagedPathFor(ownership, outputs.receipt), reason: error.message }],
    );
    cleanupStagedEvidence(ownership, { removeDirectory: true });
    ownership.active = false;
    return failure;
  }
  return commitVisualEvidence(artifactPath, outputs, ownership, [outputs.receipt]);
}

export function persistBrowserEvidenceFailure(
  artifactPath,
  failure,
  { outDir, compareSidecarParents = sameParent, ownership, command = 'visual-check', capture = true, captureViewports = CAPTURE_VIEWPORTS } = {},
) {
  let outputs;
  try {
    outputs = evidenceSidecarPaths(artifactPath, { outDir, command, capture, captureViewports });
  } catch (error) {
    if (error?.code !== 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE') throw error;
    const failed = evidenceWriteFailure(artifactPath, error.message, [{
      directory: path.resolve(outDir || path.dirname(artifactPath)),
      namespaceReason: error.sidecarNamespaceReason,
    }]);
    return {
      ...failure, ok: false, status: 'fail', error: failed.error,
      sidecars: { files: [] },
      diagnostics: [...(failure.diagnostics || []), failed.diagnostic],
    };
  }
  const directory = resolveSidecarDirectory(artifactPath, outputs, compareSidecarParents);
  const capturedArtifact = readRegularFileContents(artifactPath, {
    subject: 'failure-artifact',
  });
  const artifactBytes = capturedArtifact.ok ? capturedArtifact.bytes : null;
  const receipt = {
    ...failure,
    ok: false, status: 'fail',
    ...(artifactBytes ? {
      artifact: {
        path: path.resolve(artifactPath),
        sha256: sha256(artifactBytes),
        bytes: artifactBytes.byteLength,
      },
    } : {}),
    containment: {
      status: 'fail',
      policy: 'fit-or-reader-declared-readable-vertical-scroll',
      viewports: [],
    },
    captures: { status: capture ? 'fail' : 'not-requested', screenshots: [], contactSheet: null },
    sidecars: { ...directory.sidecars, files: [] },
  };
  if (!directory.ok) {
    receipt.error = directory.error;
    receipt.diagnostics = [...(failure.diagnostics || []), directory.diagnostic];
    return receipt;
  }
  let activeOwnership = ownership;
  if (!visualEvidenceOwnershipMatches(activeOwnership, artifactPath, outputs)) {
    if (!artifactBytes) {
      const conflict = evidencePathConflict(artifactPath, outputs, outputs.receipt, {
        code: 'artifact-unreadable',
      });
      receipt.error = conflict.error;
      receipt.diagnostics = [...(failure.diagnostics || []), conflict.diagnostic];
      return receipt;
    }
    const preflight = beginVisualEvidenceWrite(artifactPath, artifactBytes, outputs);
    if (!preflight.ok) {
      receipt.error = preflight.error;
      receipt.diagnostics = [...(failure.diagnostics || []), preflight.diagnostic];
      return receipt;
    }
    activeOwnership = preflight.ownership;
  }
  const publication = publishReceiptOnly(artifactPath, outputs, receipt, activeOwnership);
  if (publication.ok) publishedBrowserEvidenceReceipts.add(receipt);
  appendEvidencePublicationFailure(receipt, publication);
  appendEvidenceCleanupWarning(receipt, publication);
  return receipt;
}
