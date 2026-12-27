import fs from 'node:fs';
import { renderAtlasView as renderAtlas2d } from './atlas-2d.mjs';
import { clientAsset, scriptSafeJson } from './client-assets.mjs';

// Atlas 3D draws the same payload as a tree. Besides it, its side panel quotes
// each finding's own message and first suggested fix, and checks the drawing
// against the run's totals; nothing else is added.
function buildAtlas3dDetail({ findings = [], document: findingsDocument = null }) {
  return {
    detail: Object.fromEntries(findings.map((f) => [f.id, { message: f.message || '', fix: (f.supportedFixes || [])[0] || null }])),
    run: { summary: findingsDocument?.summary ?? null },
  };
}

// three.js r128 (MIT, vendor/THREE-LICENSE.txt), embedded as inert text: atlas3d.js
// runs it the first time Atlas 3D opens. Read on first use only.
let threeSource = null;
function threeJs() {
  if (threeSource === null) threeSource = fs.readFileSync(new URL('./vendor/three.min.js', import.meta.url), 'utf8');
  return threeSource;
}

export function renderAtlasView({ ir, findings, findingsDocument }) {
  if (!ir) return renderAtlas2d();
  // The 2D client enables the 3D option only when its inert data already exists.
  const detail = buildAtlas3dDetail({ findings, document: findingsDocument });
  return `<script type="application/json" id="bauify-atlas3d-data">${scriptSafeJson(detail)}</script>\n`
    + `<script type="text/plain" id="bauify-three">${threeJs()}</script>\n`
    + renderAtlas2d()
    + `<style id="bauify-atlas3d-style">${clientAsset('atlas3d.css')}</style>\n`
    + `<script id="bauify-atlas3d-script">${clientAsset('atlas3d.js')}</script>\n`;
}
