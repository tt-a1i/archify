// Optional full-CLI features. Delivery owns the staging directory, checks,
// atomic publication and receipt in both the CLI and the standalone Action.
import fs from 'node:fs';

export function loadExplainer() {
  return import('./explainer-input.mjs');
}

export async function applyUpdateNotice(candidatePath, optOut) {
  const noticeCandidatePath = `${candidatePath}.update-notice`;
  try {
    const { injectUpdateNotice, resolveUpdateNotice } = await import('../update-notice.mjs');
    const notice = await resolveUpdateNotice({ optOut });
    if (!notice) return null;
    const injected = injectUpdateNotice(fs.readFileSync(candidatePath, 'utf8'), notice);
    if (!injected.embedded) return null;
    fs.writeFileSync(noticeCandidatePath, injected.html, { flag: 'wx' });
    fs.renameSync(noticeCandidatePath, candidatePath);
    return {
      embedded: true,
      installedVersion: notice.installedVersion,
      availableVersion: notice.availableVersion,
    };
  } catch {
    // A failed notice must leave the original candidate available for checking.
    try { fs.rmSync(noticeCandidatePath, { force: true }); } catch {}
    return null;
  }
}

export async function openDeliveredArtifact(outputPath) {
  try {
    const { openArtifact } = await import('../open-artifact.mjs');
    return openArtifact(outputPath);
  } catch {
    return { requested: true, status: 'unsupported', target: outputPath, method: null };
  }
}
