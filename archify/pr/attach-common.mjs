import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createOwnedTempDirectory } from '../renderers/shared/owned-temp-directory.mjs';
import { PrPackError, packDiagnostic } from './manifest.mjs';
import { PR_URL_PLACEHOLDER, fillAssets, stripViewSlotMarkers } from './markdown.mjs';
import { readPackMetadata, setPackMetadata } from './metadata.mjs';

export function fail(code, stage, message, options = {}) {
  throw new PrPackError(message, { code, stage, diagnostics: [packDiagnostic({ code, message, ...options })] });
}

// Run the forge CLI directly. Tests inject a scripted executor
// with the same shape: ({ args, input, env }) => { status, stdout, stderr }.
export function createExecutor({ binary, cwd }) {
  return ({ args, input, env }) => {
    const result = spawnSync(binary, args, { encoding: 'utf8', input, cwd, maxBuffer: 64 * 1024 * 1024, env: env ? { ...process.env, ...env } : process.env, windowsHide: true });
    if (result.error) return { status: null, stdout: '', stderr: result.error.message };
    return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
  };
}

export async function withStagedAttachments(assets, upload) {
  if (!assets.length) return upload([]);
  let temporary, failure;
  try {
    let staged;
    try {
      temporary = createOwnedTempDirectory('archify-pr-upload-');
      // The forge opens paths itself. Give it the verified bytes even when a
      // rebuild has since changed the original files.
      staged = assets.map((asset, index) => {
        const parent = path.join(temporary.path, String(index));
        fs.mkdirSync(parent, { mode: 0o700 });
        const uploadPath = path.join(parent, path.basename(asset.path));
        fs.writeFileSync(uploadPath, asset.content, { flag: 'wx', mode: 0o600 });
        return { ...asset, path: uploadPath };
      });
    } catch (error) {
      fail('pr-attach/staging-failed', 'upload', `Could not stage the verified attachments: ${error.message}`, {
        supportedFixes: ['verify the temporary directory is writable and retry'],
      });
    }
    return await upload(staged);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (temporary) {
      try { await temporary.cleanup(); }
      catch (error) {
        const evidence = { retainedStagingDirectory: error.directory ?? temporary.path };
        if (!failure) fail('pr-attach/staging-cleanup-failed', 'cleanup', error.message, {
          evidence, supportedFixes: ['inspect the retained temporary directory before retrying'],
        });
        evidence.stagingCleanupError = error.message;
        if (failure instanceof PrPackError) {
          for (const diagnostic of failure.diagnostics) Object.assign(diagnostic.evidence, evidence);
        } else if (failure instanceof Error) {
          failure.evidence = { ...failure.evidence, ...evidence };
        }
      }
    }
  }
}

export function preparePublication({ body, attachments, markdown, receipt, url, acceptUrl }) {
  const cached = readPackMetadata(body, acceptUrl)?.assets || {};
  const reusedUrls = {};
  const uploads = attachments.filter((asset) => {
    const url = cached[`${asset.id}:${asset.hash}`];
    if (url) reusedUrls[asset.id] = url;
    return !url;
  });
  const resolvedMarkdown = markdown.replaceAll(PR_URL_PLACEHOLDER, url);
  const finalMarkdown = (urls) => {
    const filled = fillAssets(stripViewSlotMarkers(resolvedMarkdown), urls);
    if (filled.missing.length) {
      fail('pr-attach/unresolved-placeholder', 'write', `Unresolved asset placeholder(s) remain before publishing: ${filled.missing.join(', ')}.`, {
        evidence: { missing: filled.missing },
        supportedFixes: ['rebuild the pack with archify pr build and ensure no authored text contains {{archify:asset:...}}'],
      });
    }
    return setPackMetadata(filled.markdown, {
      baseSha: receipt.revisions?.baseSha ?? null,
      headSha: receipt.revisions?.headSha ?? null,
      assets: Object.fromEntries(attachments.map((asset) => [`${asset.id}:${asset.hash}`, urls[asset.id]])),
    });
  };

  return { uploads, reusedUrls, finalMarkdown };
}
