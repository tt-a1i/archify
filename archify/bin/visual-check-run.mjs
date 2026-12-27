import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExplainerHtml } from '../explainer/check.mjs';
import { isCanvasOutputHtml } from '../renderers/shared/check-html.mjs';
import {
  EXPLAINER_VIEWPORTS,
  explainerObservation,
  explainerObservationDiagnostics,
  inspectExplainerBrowser,
} from '../explainer/browser-check.mjs';
import {
  captureRegularFileBinding,
  releaseRegularFileBinding,
  verifyRegularFileBinding,
} from '../renderers/shared/atomic-output.mjs';
import { sameParent } from '../renderers/shared/path-semantics.mjs';
import { ChromeVisualBrowser, findChrome } from './visual-check-browser.mjs';
import {
  CAPTURE_VIEWPORTS,
  EXIT,
  VISUAL_CHECK_VIEWPORTS,
} from './visual-check-constants.mjs';
import {
  appendEvidenceCleanupWarning,
  appendEvidencePublicationFailure,
  baseReceipt,
  persistBrowserEvidenceFailure,
  publishReceiptOnly,
  resolveSidecarDirectory,
} from './visual-check-failure.mjs';
import { failureDiagnostic } from './visual-check-diagnostics.mjs';
import { contactSheetHtml, observation, observationDiagnostics } from './visual-check-observation.mjs';
import { evidenceSidecarPaths, screenshotKey } from './visual-check-paths.mjs';
import {
  currentEvidenceMatches,
  fileIdentity,
  publishedBrowserEvidenceReceipts,
  regularFileCaptureError,
  sha256,
  visualEvidenceTargets,
} from './visual-check-state.mjs';
import {
  beginVisualEvidenceWrite,
  commitVisualEvidence,
  recordVisualEvidenceFiles,
  registerStagedEvidence,
  writeStagedEvidence,
} from './visual-check-transaction.mjs';

export async function runBrowserEvidence({
  artifactPath,
  outDir,
  chromePath,
  resolveChrome = findChrome,
  browserFactory = async (resolvedChrome) => new ChromeVisualBrowser(resolvedChrome),
  deliveryProvenance,
  verifyArtifact,
  compareSidecarParents = sameParent,
  command, capture,
} = {}) {
  if (!artifactPath) throw new Error(`${command} requires one delivered HTML artifact.`);
  const artifact = path.resolve(artifactPath);
  if (!/\.html?$/i.test(artifact)) throw new Error(`${command} requires an .html artifact.`);
  const capturedArtifact = captureRegularFileBinding(artifact, {
    subject: 'visual-check-artifact',
    expectedLinks: 1,
    includeContent: true,
  });
  if (capturedArtifact.status !== 'captured') {
    throw regularFileCaptureError('The visual-check artifact', capturedArtifact);
  }
  const artifactBytes = capturedArtifact.content.buffer;
  const artifactHtml = artifactBytes.toString('utf8');
  const explainer = isExplainerHtml(artifactHtml);
  const canvas = !explainer && isCanvasOutputHtml(artifactHtml);
  const inspectionViewports = explainer ? EXPLAINER_VIEWPORTS : VISUAL_CHECK_VIEWPORTS;
  const captureViewports = explainer ? EXPLAINER_VIEWPORTS : CAPTURE_VIEWPORTS;
  const observe = explainer ? explainerObservation : observation;
  try {
  const outputs = evidenceSidecarPaths(artifact, { outDir, command, capture, captureViewports });
  const directory = resolveSidecarDirectory(artifact, outputs, compareSidecarParents);
  const receipt = baseReceipt({
    artifactPath: artifact,
    artifact: artifactBytes,
    sidecars: directory.sidecars,
    chrome: { status: 'not-checked', executable: null },
    deliveryProvenance, command, capture,
  });
  if (explainer) {
    receipt.family = 'explainer';
    receipt.viewportPolicy = 'explainer-desktop-v1';
    receipt.containment.policy = 'horizontal-containment-readable-document-scroll';
  } else if (canvas) {
    receipt.family = 'canvas';
  }
  if (!directory.ok) {
    receipt.error = directory.error;
    receipt.diagnostics = [directory.diagnostic];
    return { exitCode: EXIT.fail, receipt };
  }
  const preflight = beginVisualEvidenceWrite(artifact, artifactBytes, outputs);
  if (!preflight.ok) {
    receipt.error = preflight.error;
    receipt.diagnostics = [preflight.diagnostic];
    return { exitCode: EXIT.fail, receipt };
  }
  const ownership = preflight.ownership;
  let inspectionArtifact;
  try {
    // Chrome's file loader cannot reliably open long Windows/UNC paths. Keep
    // the one inspected snapshot local; publish evidence on its target volume.
    ownership.inspection = {
      directory: fs.mkdtempSync(path.join(os.tmpdir(), 'archify-inspection-')),
    };
    const stat = fs.lstatSync(ownership.inspection.directory, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.ino === 0n) {
      throw new Error('the private inspection directory has no stable identity');
    }
    ownership.inspection.identity = fileIdentity(stat);
    inspectionArtifact = path.join(ownership.inspection.directory, 'artifact-snapshot.html');
    ownership.stagingPaths.set(artifact, inspectionArtifact);
    writeStagedEvidence(ownership, artifact, artifactBytes);
  } catch (error) {
    return { exitCode: EXIT.fail, receipt: persistBrowserEvidenceFailure(artifact, {
      ...receipt,
      status: 'fail',
      ok: false,
      error: `visual-check could not stage its private artifact snapshot: ${error.message}`,
      diagnostics: [failureDiagnostic({
        code: 'viewer/artifact-snapshot',
        message: 'visual-check could not bind a private artifact snapshot.',
        subject: { artifact },
        evidence: { reason: error.message },
        supportedFixes: ['retry after resolving the reported staging filesystem error'],
      })],
    }, { outDir, compareSidecarParents, ownership, command, capture, captureViewports }) };
  }
  const verifyInspectionArtifact = () => {
    const entry = ownership.stagedEntries.get(artifact);
    if (!entry || !currentEvidenceMatches(entry.path, entry.identity, entry.evidence)) {
      throw new Error('The private visual-check artifact snapshot changed during inspection.');
    }
  };
  try {
    verifyArtifact?.(artifactBytes);
  } catch (error) {
    return { exitCode: EXIT.fail, receipt: persistBrowserEvidenceFailure(artifact, {
      schemaVersion: 1, command, evidenceKind: 'automated-browser', visualReview: capture ? 'pending' : 'not-requested',
      artifact: { path: artifact, sha256: sha256(artifactBytes), bytes: artifactBytes.byteLength },
      provenance: error.deliveryProvenance?.status, error: error.message,
      diagnostics: error.archifyDiagnostics || [],
    }, { outDir, compareSidecarParents, ownership, command, capture, captureViewports }) };
  }

  const resolvedChrome = chromePath || resolveChrome();
  receipt.chrome = resolvedChrome
    ? { status: 'available', executable: resolvedChrome }
    : { status: 'unavailable', executable: null };

  if (!resolvedChrome) {
    receipt.status = 'skipped';
    receipt.containment.status = 'skipped';
    receipt.readability.status = 'skipped';
    receipt.viewerChrome.status = 'skipped';
    receipt.themeStates.status = 'skipped';
    if (capture) receipt.captures.status = 'skipped';
    receipt.error = 'No supported browser found. Install Chrome/Chromium (or Microsoft Edge), or set ARCHIFY_CHROME to its executable path.';
    receipt.diagnostics = [failureDiagnostic({
      code: 'viewer/chrome-unavailable',
      severity: 'warning',
      message: receipt.error,
      subject: { artifact },
      evidence: { executable: null },
      supportedFixes: [`set ARCHIFY_CHROME to a Chrome/Chromium executable (or Microsoft Edge) and rerun ${command}`],
    })];
    const publication = publishReceiptOnly(artifact, outputs, receipt, ownership);
    if (publication.ok) publishedBrowserEvidenceReceipts.add(receipt);
    if (!publication.ok) {
      appendEvidencePublicationFailure(receipt, publication);
      return { exitCode: EXIT.fail, receipt };
    }
    if (appendEvidenceCleanupWarning(receipt, publication)) {
      return { exitCode: EXIT.fail, receipt };
    }
    return { exitCode: EXIT.skipped, receipt };
  }

  let browser;
  try {
    browser = await browserFactory(resolvedChrome);
    const observations = new Map();
    const screenshotsByKey = new Map(outputs.screenshots.map((entry, index) => [
      screenshotKey(entry.width, entry.height, entry.theme),
      { ...entry, stagedPath: ownership.stagedOutputs.screenshots[index].path },
    ]));

    try {
      const inspect = options => explainer ? inspectExplainerBrowser(browser, options) : browser.inspect(options);
      const probes = [
        ...inspectionViewports.map(viewport => ({ ...viewport, theme: 'light' })),
        ...captureViewports.map(viewport => ({ ...viewport, theme: 'dark' })),
      ];
      async function measure(page, probe) {
        const key = screenshotKey(probe.width, probe.height, probe.theme);
        const screenshot = screenshotsByKey.get(key);
        const metrics = await page({
          artifactPath: inspectionArtifact,
          ...probe,
          ...(screenshot ? {
            screenshotPath: screenshot.stagedPath,
            writeScreenshot: bytes => writeStagedEvidence(ownership, screenshot.path, bytes),
          } : {}),
        });
        verifyInspectionArtifact();
        if (screenshot && !ownership.stagedEntries.has(screenshot.path)) {
          registerStagedEvidence(ownership, screenshot.path);
        } else if (screenshot) {
          const staged = ownership.stagedEntries.get(screenshot.path);
          if (!currentEvidenceMatches(staged.path, staged.identity, staged.evidence)) {
            throw new Error('The staged visual-check screenshot changed after capture.');
          }
        }
        return [key, observe({ ...probe, metrics })];
      }

      // Only the native, metrics-only gate can use two pages. Wait for both
      // probes before closing Chrome on a failure, and keep receipt order
      // independent of which page first reached stable layout.
      const second = !capture && !explainer && await browser.secondInspector?.();
      const pages = second ? [inspect, second] : [inspect];
      for (let i = 0; i < probes.length; i += pages.length) {
        const batch = probes.slice(i, i + pages.length);
        const results = await Promise.allSettled(batch.map((probe, j) => measure(pages[j], probe)));
        for (const result of results) {
          if (result.status === 'rejected') throw result.reason;
          observations.set(...result.value);
        }
      }
    } finally {
      if (browser?.close) await browser.close();
    }

    let artifactVerification = verifyRegularFileBinding(capturedArtifact.binding);
    if (artifactVerification.status !== 'match') {
      throw regularFileCaptureError(`The delivered artifact changed while ${command} was running`, artifactVerification);
    }
    verifyArtifact?.(artifactBytes);
    artifactVerification = verifyRegularFileBinding(capturedArtifact.binding);
    if (artifactVerification.status !== 'match') {
      throw regularFileCaptureError(`The delivered artifact changed while ${command} was running`, artifactVerification);
    }

    receipt.containment.viewports = inspectionViewports.map(({ width, height }) => (
      observations.get(screenshotKey(width, height, 'light'))
    ));
    receipt.viewerChrome.viewports = receipt.containment.viewports.map((entry) => ({ ...entry }));
    receipt.captures.screenshots = outputs.screenshots.map((entry) => ({
      ...observations.get(screenshotKey(entry.width, entry.height, entry.theme)),
      file: path.basename(entry.path),
    }));
    const allObservations = [...observations.values()];
    const darkFailures = allObservations.filter(entry =>
      entry.theme === 'dark' && entry.qualityProfile === 'showcase' && !entry.readabilityOk);
    const readabilityObservations = canvas ? allObservations : [...receipt.containment.viewports, ...darkFailures];
    if (canvas) {
      receipt.containment.viewports = allObservations.map((entry) => ({ ...entry }));
      receipt.viewerChrome.viewports = allObservations.map((entry) => ({ ...entry }));
    }
    receipt.readability.viewports = readabilityObservations.map(entry => ({ ...entry }));
    receipt.themeStates.viewports = allObservations.map((entry) => ({
      width: entry.width,
      height: entry.height,
      requestedTheme: entry.theme,
      resolvedTheme: entry.resolvedTheme,
      ok: entry.resolvedTheme === entry.theme,
    }));
    const themeStatePass = receipt.themeStates.viewports.every(entry => entry.ok);
    const containmentPass = allObservations.every((entry) => entry.ok);
    const readabilityPass = receipt.readability.viewports.every((entry) => entry.readabilityOk);
    const viewerChromePass = allObservations.every((entry) => entry.viewerChromeOk);
    receipt.diagnostics = (explainer ? explainerObservationDiagnostics : observationDiagnostics)({
      artifact,
      allObservations,
      readabilityObservations, command,
    });
    receipt.themeStates.status = themeStatePass ? 'pass' : 'fail';
    receipt.containment.status = containmentPass ? 'pass' : 'fail';
    receipt.readability.status = readabilityPass ? 'pass' : 'fail';
    receipt.viewerChrome.status = viewerChromePass ? 'pass' : 'fail';
    if (capture) {
      receipt.captures.status = 'pass';
      receipt.captures.contactSheet = path.basename(outputs.contactSheet);
    }
    if (explainer) {
      receipt.containment.viewports = allObservations.map(entry => ({ ...entry }));
      receipt.readability.viewports = allObservations.map(entry => ({ ...entry }));
      receipt.viewerChrome.viewports = allObservations.map(entry => ({ ...entry }));
      receipt.commonQa = { status: allObservations.every(e => e.consoleErrors.length === 0 && e.duplicateIds.length === 0 && e.keyboardIssues.length === 0 && e.keyboardTraversal?.ok) ? 'pass' : 'fail', observations: allObservations.map(e => ({width:e.width,theme:e.theme,ok:e.consoleErrors.length===0&&e.duplicateIds.length===0&&e.keyboardIssues.length===0&&e.keyboardTraversal?.ok===true})) };
      receipt.interactions = { status: allObservations.every(e => e.interactionFailures.length === 0) ? 'pass' : 'fail', observations: allObservations.map(e => ({width:e.width,theme:e.theme,ok:e.interactionFailures.length===0,failures:e.interactionFailures})) };
      receipt.references = { status: allObservations.every(e => e.references.length === 0) ? 'pass' : 'fail', observations: allObservations.map(e => ({width:e.width,theme:e.theme,ok:e.references.length===0,failures:e.references})) };
      receipt.noJavaScript = { status: allObservations.every(e => e.noJavaScript.every(n => n.ok)) ? 'pass' : 'fail', observations: allObservations.map(e => ({width:e.width,theme:e.theme,ok:e.noJavaScript.every(n=>n.ok),states:e.noJavaScript})) };
      receipt.print = { status: allObservations.every(e => e.print.ok) ? 'pass' : 'fail', observations: allObservations.map(e => ({width:e.width,...e.print})) };
    }
    receipt.ok = containmentPass && themeStatePass && readabilityPass && viewerChromePass
      && (!explainer || receipt.diagnostics.length === 0)
      && (!canvas || receipt.diagnostics.every((entry) => entry.severity === 'warning'));
    receipt.status = receipt.ok ? 'pass' : 'fail';
    if (capture) writeStagedEvidence(ownership, outputs.contactSheet, contactSheetHtml({
      artifactPath: artifact,
      receipt,
      screenshots: receipt.captures.screenshots,
    }));
    recordVisualEvidenceFiles(receipt, outputs, ownership);
    writeStagedEvidence(ownership, outputs.receipt, `${JSON.stringify(receipt, null, 2)}\n`);
    const publication = commitVisualEvidence(
      artifact,
      outputs,
      ownership,
      visualEvidenceTargets(outputs).map((target) => target.path),
    );
    if (!publication.ok) {
      appendEvidencePublicationFailure(receipt, publication);
      receipt.ok = false;
      receipt.status = 'fail';
      return { exitCode: EXIT.fail, receipt };
    }
    publishedBrowserEvidenceReceipts.add(receipt);
    if (appendEvidenceCleanupWarning(receipt, publication)) {
      return { exitCode: EXIT.fail, receipt };
    }
    return { exitCode: receipt.ok ? EXIT.pass : EXIT.fail, receipt };
  } catch (error) {
    const startupTimeout = error.code === 'ERR_CHROME_CDP_TIMEOUT'
      && error.method === 'Target.getTargets';
    receipt.status = 'fail';
    receipt.ok = false;
    receipt.error = error.message;
    receipt.containment.status = 'fail';
    receipt.readability.status = 'fail';
    receipt.viewerChrome.status = 'fail';
    receipt.themeStates.status = 'fail';
    receipt.captures.status = capture ? 'fail' : 'not-requested';
    receipt.captures.screenshots = [];
    receipt.captures.contactSheet = null;
    if (error.deliveryProvenance) receipt.provenance = error.deliveryProvenance.status;
    receipt.diagnostics = error.archifyDiagnostics || [failureDiagnostic({
      code: error.code === 'ARCHIFY_TEMP_CLEANUP' ? 'viewer/temp-cleanup-incomplete'
        : startupTimeout ? 'viewer/chrome-startup-timeout' : `viewer/${command}-runtime`,
      message: error.code === 'ARCHIFY_TEMP_CLEANUP'
        ? 'Browser cleanup could not safely finish; inspect the reported retained path.'
        : startupTimeout
        ? 'Chrome did not finish its initial DevTools handshake within the startup window.'
        : `${command} could not complete its Chrome inspection.`,
      subject: { artifact },
      evidence: { reason: error.message, ...(error.directory ? { retainedDirectory: error.directory } : {}) },
      supportedFixes: error.code === 'ARCHIFY_TEMP_CLEANUP'
        ? ['resolve the reported process or filesystem failure; verify directory ownership before manual cleanup']
        : startupTimeout
        ? [
          'do not edit or simplify the artifact because this is a browser-startup failure',
          `retry ${command} once after host load subsides; if it repeats, stop and report the environment failure`,
        ]
        : [`resolve the reported Chrome inspection error, then rerun ${command}`],
    })];
    return {
      exitCode: EXIT.fail,
      receipt: persistBrowserEvidenceFailure(artifact, receipt, {
        outDir,
        compareSidecarParents,
        ownership, command, capture, captureViewports,
      }),
    };
  }
  } finally {
    releaseRegularFileBinding(capturedArtifact.binding);
  }
}
