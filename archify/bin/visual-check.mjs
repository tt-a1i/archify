import { persistBrowserEvidenceFailure } from './visual-check-failure.mjs';
import { runBrowserEvidence } from './visual-check-run.mjs';

export {
  CAPTURE_VIEWPORTS,
  CHROME_NO_SANDBOX_ENV,
  CHROME_STARTUP_TIMEOUT_MS,
  THEMES,
  VISUAL_CHECK_VIEWPORTS,
} from './visual-check-constants.mjs';
export {
  ChromeVisualBrowser,
  chromeVisualBrowserArgs,
  findChrome,
} from './visual-check-browser.mjs';
export {
  browserCheckSidecarPaths,
  sidecarPaths,
} from './visual-check-paths.mjs';
export { summarizeBrowserEvidence,
  verticalBudgetFixes,
} from './visual-check-observation.mjs';

export function persistVisualCheckFailure(artifactPath, failure, options = {}) {
  return persistBrowserEvidenceFailure(artifactPath, failure, { ...options, command: 'visual-check', capture: true });
}
export function persistBrowserCheckFailure(artifactPath, failure, options = {}) {
  return persistBrowserEvidenceFailure(artifactPath, failure, { ...options, command: 'browser-check', capture: false });
}
export function runVisualCheck(options = {}) {
  return runBrowserEvidence({ ...options, command: 'visual-check', capture: true });
}
export function runBrowserCheck(options = {}) {
  return runBrowserEvidence({ ...options, command: 'browser-check', capture: false });
}
