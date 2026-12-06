import { createHash } from 'node:crypto';
import { fail } from '../core/index.mjs';

export function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function documentDigest(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

export function factsSnapshotId(facts) {
  // Keep the serialization used by captures before readers verified the digest.
  const { snapshotId, ...repository } = facts.repository;
  return documentDigest({ ...facts, repository });
}

export function assertFactsMatch(findings, facts, code, { requireSnapshotId = false } = {}) {
  const expected = findings?.repository?.snapshotId ?? null;
  const actual = facts?.repository?.snapshotId ?? null;
  const mismatchedMetadata = ['root', 'revision', 'language', 'sourceKind', 'baseRevision'].some((key) => {
    const reported = findings?.repository?.[key];
    const captured = facts?.repository?.[key];
    return reported !== undefined && captured !== undefined && captured !== reported;
  });
  const recomputed = actual === null ? null : factsSnapshotId(facts);
  if ((requireSnapshotId && (expected === null || actual === null)) || mismatchedMetadata || expected !== actual || actual !== recomputed) {
    fail(code, 'findings.json and raw-facts.json do not describe the same intact source capture.', {
      evidence: { findings: expected, facts: actual, recomputed }, supportedFixes: ['regenerate both files together and retry'],
    });
  }
}
