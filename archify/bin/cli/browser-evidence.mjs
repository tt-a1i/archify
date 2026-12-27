import path from 'node:path';
import {
  artifactIdentity,
  cliConsole,
  cliCwd,
  diagnostic,
  extractOutDirArgs,
  fail,
  formatDiagnostics,
  setCliExitCode,
  usage,
} from './runtime.mjs';
import {
  inspectArtifactDeliveryProvenance,
  loadPathIdentityRuntime,
  provenanceFailureReceipt,
  verifyDeliveryUnchanged,
} from './delivery-provenance.mjs';

async function executeBrowserEvidence({
  artifactPath, outDir, requireProvenance, command, capture, ...browserOptions
}) {
  const pathIdentityRuntime = await loadPathIdentityRuntime();
  const provenance = inspectArtifactDeliveryProvenance(artifactPath, requireProvenance, pathIdentityRuntime);
  let runEvidence;
  let persistFailure;
  try {
    const evidence = await import('../visual-check.mjs');
    runEvidence = command === 'browser-check' ? evidence.runBrowserCheck : evidence.runVisualCheck;
    persistFailure = command === 'browser-check'
      ? evidence.persistBrowserCheckFailure
      : evidence.persistVisualCheckFailure;
  } catch (error) {
    fail(`Could not load ${command}: ${error.message}`, 1);
  }
  if (provenance && !provenance.ok) {
    const receipt = persistFailure(artifactPath,
      provenanceFailureReceipt({ command, artifactPath, provenance }),
      { outDir });
    return { exitCode: 1, receipt, inputFailure: true };
  }

  let result;
  try {
    result = await runEvidence({
      ...browserOptions,
      artifactPath,
      outDir,
      ...(provenance ? { deliveryProvenance: provenance } : {}),
      verifyArtifact: (bytes) => {
        const verified = verifyDeliveryUnchanged(
          artifactPath,
          provenance,
          artifactIdentity(bytes),
          pathIdentityRuntime,
        );
        if (!verified.ok) {
          const error = new Error(verified.diagnostics[0].message);
          error.deliveryProvenance = verified;
          error.archifyDiagnostics = verified.diagnostics;
          throw error;
        }
      },
    });
  } catch (error) {
    const failure = persistFailure(artifactPath, {
        schemaVersion: 1,
        ok: false,
        command,
        evidenceKind: 'automated-browser',
        status: 'fail',
        visualReview: capture ? 'pending' : 'not-requested',
        ...(provenance ? {
          provenance: provenance.status,
          ...(provenance.receiptId ? { deliveryReceiptId: provenance.receiptId } : {}),
        } : {}),
        artifact: { path: artifactPath },
        error: error.message,
        diagnostics: [diagnostic({
          code: `viewer/${command}-input`,
          message: `${command} could not read a valid HTML input or prepare its evidence files.`,
          subject: { artifact: artifactPath },
          evidence: { reason: error.message, ...(error.code ? { systemCode: error.code } : {}) },
          supportedFixes: ['provide an existing readable .html artifact and a writable directory for evidence files'],
        })],
      }, { outDir });
    return { exitCode: 1, receipt: failure, inputFailure: true };
  }

  return result;
}

async function commandBrowserEvidence(rawArgs, { command, capture }) {
  const { rest: args, outDir: rawOutDir } = extractOutDirArgs(rawArgs);
  const summary = args.includes('--summary');
  const json = args.includes('--json') || summary;
  const printJson = async (receipt) => {
    const value = summary
      ? (await import('../visual-check.mjs')).summarizeBrowserEvidence(receipt)
      : receipt;
    cliConsole().log(JSON.stringify(value, null, summary ? undefined : 2));
  };
  const requireProvenance = args.includes('--require-provenance');
  const knownOptions = new Set(['--json', '--summary', '--require-provenance']);
  const unknown = args.filter((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown.length) fail(`Unknown ${command} option "${unknown[0]}".`, 1);
  const positional = args.filter((arg) => !knownOptions.has(arg));
  if (positional.length !== 1) fail(usage(), 1);

  const artifactPath = path.resolve(cliCwd(), positional[0]);
  let outDir;
  if (rawOutDir !== undefined) {
    const { resolveNativeOutputDirectory } = await import('../../renderers/shared/output-path.mjs');
    try {
      outDir = resolveNativeOutputDirectory(rawOutDir);
    } catch (error) {
      const outputDiagnostic = error.archifyDiagnostics?.[0] || diagnostic({
        code: 'output/native-path-syntax',
        message: error.message,
        subject: { output: rawOutDir },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}) },
        supportedFixes: ['choose an ordinary native filesystem directory and retry'],
      });
      const failure = {
        schemaVersion: 1,
        ok: false,
        command,
        evidenceKind: 'automated-browser',
        status: 'fail',
        visualReview: capture ? 'pending' : 'not-requested',
        artifact: { path: artifactPath },
        error: error.message,
        diagnostics: [outputDiagnostic],
      };
      if (json) await printJson(failure);
      else {
        cliConsole().error(formatDiagnostics(`automated browser evidence failed: ${failure.error}`, failure.diagnostics));
        cliConsole().error('perceptual visual review pending');
      }
      setCliExitCode(1);
      return;
    }
  }
  const result = await executeBrowserEvidence({ artifactPath, outDir, requireProvenance, command, capture });

  if (result.inputFailure) {
    if (json) await printJson(result.receipt);
    else {
      cliConsole().error(formatDiagnostics(`automated browser evidence failed: ${result.receipt.error}`, result.receipt.diagnostics));
      cliConsole().error(capture ? 'perceptual visual review pending' : 'perceptual visual review not requested');
    }
    setCliExitCode(result.exitCode);
    return;
  }

  if (json) {
    await printJson(result.receipt);
  } else {
    const sidecarDirectory = outDir || path.dirname(result.receipt.artifact.path);
    cliConsole().log(`automated browser evidence ${result.receipt.status}: ${result.receipt.artifact.path}`);
    cliConsole().log(`${command} containment ${result.receipt.containment.status}; captures ${result.receipt.captures.status}; perceptual visual review ${result.receipt.visualReview}`);
    cliConsole().log(`receipt ${path.join(sidecarDirectory, result.receipt.sidecars.receipt)}`);
    if (result.receipt.captures.contactSheet) {
      cliConsole().log(`contact sheet ${path.join(sidecarDirectory, result.receipt.captures.contactSheet)}`);
    }
    if (result.receipt.error) cliConsole().error(result.receipt.error);
  }
  setCliExitCode(result.exitCode);
}

async function commandVisualCheck(rawArgs) {
  return commandBrowserEvidence(rawArgs, { command: 'visual-check', capture: true });
}

async function commandBrowserCheck(rawArgs) {
  return commandBrowserEvidence(rawArgs, { command: 'browser-check', capture: false });
}

export { executeBrowserEvidence, commandBrowserEvidence, commandVisualCheck, commandBrowserCheck };
