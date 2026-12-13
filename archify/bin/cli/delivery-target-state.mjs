import path from 'node:path';
import { diagnostic } from './runtime.mjs';

function deliveryTargetStateDiagnostic(output, role, result) {
  const reason = result?.reason || { code: 'target-state-unavailable' };
  const hardlinked = typeof reason.code === 'string' && reason.code.endsWith('-hardlinked');
  const provenanceTarget = /provenance/iu.test(role);
  const code = hardlinked
    ? provenanceTarget ? 'delivery/provenance-hardlink-unsupported' : 'output/target-hardlinked'
    : ['target-not-regular-file', 'requested-entry-symbolic-link', 'requested-entry-not-regular-file'].includes(reason.code)
      ? 'output/target-not-regular-file'
      : result?.status === 'different'
        ? 'output/target-changed'
        : 'output/target-indeterminate';
  const message = hardlinked
    ? `The ${role} target is hard-linked and cannot be replaced atomically.`
    : code === 'output/target-not-regular-file'
      ? `The ${role} target is not a regular file.`
      : code === 'output/target-changed'
        ? `The ${role} target changed while the verified delivery pair was being prepared.`
        : `The ${role} target identity could not be determined safely.`;
  return diagnostic({
    code,
    message,
    subject: { output: path.resolve(output), role },
    evidence: { targetState: reason },
    supportedFixes: hardlinked
      ? ['remove extra hard links or choose a new output path, then rerun deliver']
      : code === 'output/target-not-regular-file'
        ? ['choose an absent or regular-file target, then rerun deliver']
        : code === 'output/target-changed'
          ? ['retry only after other processes stop creating, replacing, retargeting, or changing the output pair']
          : ['use an ordinary local filesystem path with stable file identity, then retry'],
  });
}

function deliveryTargetStateError(output, role, result) {
  const issue = deliveryTargetStateDiagnostic(output, role, result);
  const error = new Error(issue.message);
  error.archifyDiagnostics = [issue];
  error.deliveryTargetState = result;
  return error;
}

export { deliveryTargetStateError };
