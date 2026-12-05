import { DESKTOP_READABILITY_VIEWPORT } from '../renderers/shared/desktop-readability.mjs';

export const VISUAL_CHECK_VIEWPORTS = Object.freeze([
  DESKTOP_READABILITY_VIEWPORT,
  Object.freeze({ width: 1600, height: 1000 }),
  Object.freeze({ width: 1920, height: 1080 }),
  Object.freeze({ width: 2048, height: 1320 }),
]);

export const CAPTURE_VIEWPORTS = Object.freeze([
  VISUAL_CHECK_VIEWPORTS[0],
  VISUAL_CHECK_VIEWPORTS[VISUAL_CHECK_VIEWPORTS.length - 1],
]);
export const THEMES = Object.freeze(['light', 'dark']);
export const EXIT = Object.freeze({ pass: 0, fail: 1, skipped: 2 });
export const CHROME_NO_SANDBOX_ENV = 'ARCHIFY_CHROME_NO_SANDBOX';
export const VISUAL_SIDECAR_SUFFIXES = Object.freeze([
  '.visual-check.json',
  '.visual-check.html',
  ...CAPTURE_VIEWPORTS.flatMap(({ width, height }) => THEMES.map(
    (theme) => `.visual-check.${width}x${height}.${theme}.png`,
  )),
]);
export const CHROME_STARTUP_TIMEOUT_MS = 90000;
