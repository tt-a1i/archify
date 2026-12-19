#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { sameEntry } from '../archify/renderers/shared/path-semantics.mjs';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const viewerCssSources = [
  'css/01-theme.css',
  'css/02-shell.css',
  'css/03-diagram.css',
  'css/04-radar.css',
  'css/05-lens.css',
  'css/06-route.css',
  'css/07-focus.css',
  'css/08-guide.css',
  'css/09-finder.css',
  'css/10-reader.css',
  'css/11-print.css',
  'css/12-toolbar.css',
  'css/13-menus.css',
  'css/14-canvas.css',
  'css/15-motion.css',
  'css/16-explanation.css',
  'css/17-direct-edit.css',
];
// A CSS marker occupies its own line. Its indent (zero for verbatim fonts)
// applies to non-empty lines. Script markers preserve the surrounding shell.
const fragments = [
  ['/* ARCHIFY:FONTS */', 'fonts.css', 0],
  ['/* ARCHIFY:VIEWER_CSS */', viewerCssSources, 4],
  ['/* ARCHIFY:ANALYSIS_ENTRY_CSS */', '../archify/modules/code-analysis/overlay/client/entry.css', 4],
  ['/* ARCHIFY:EXPORT */', 'export.js'],
  ['/* ARCHIFY:SKETCH_SURFACE */', 'sketch-surface.js'],
  ['/* ARCHIFY:READER_LAYOUT */', 'reader-layout.js'],
  ['/* ARCHIFY:CHROME_LAYOUT */', 'viewer-chrome-layout.js'],
  ['/* ARCHIFY:CAMERA */', 'viewer-camera.js'],
  ['/* ARCHIFY:RADAR */', 'semantic-radar.js'],
  ['/* ARCHIFY:MOTION_GOVERNOR */', 'motion-governor.js'],
  ['/* ARCHIFY:NODE_FINDER */', 'node-finder.js'],
  ['/* ARCHIFY:NODE_OUTLINE */', 'node-outline.js'],
  ['/* ARCHIFY:TREE_BRANCHES */', 'tree-branches.js'],
  ['/* ARCHIFY:FOCUS */', 'focus.js'],
  ['/* ARCHIFY:INTENT_TRACE */', 'intent-trace.js'],
  ['/* ARCHIFY:SEMANTIC_LENS */', 'semantic-lens.js'],
  ['/* ARCHIFY:ROUTE_PROBE */', 'route-probe.js'],
  ['/* ARCHIFY:DIRECT_EDIT */', 'direct-edit.js'],
  ['/* ARCHIFY:EXPORT_CLEANUP */', 'export-cleanup.js'],
  ['/* ARCHIFY:EXCALIDRAW_SCENE */', '../archify/renderers/shared/excalidraw-export.mjs', 6, extractExcalidrawScene],
];
const exportChildMarkers = [
  '/* ARCHIFY:EXPORT_CLEANUP */',
  '/* ARCHIFY:EXCALIDRAW_SCENE */',
];
const childOwner = 'export.js';

const excalidrawStartMarker = '// ARCHIFY:EXCALIDRAW_SCENE_START';
const excalidrawEndMarker = '// ARCHIFY:EXCALIDRAW_SCENE_END';

function extractExcalidrawScene(source) {
  const startMatches = [...source.matchAll(/^\/\/ ARCHIFY:EXCALIDRAW_SCENE_START\r?$/gm)];
  const endMatches = [...source.matchAll(/^\/\/ ARCHIFY:EXCALIDRAW_SCENE_END\r?$/gm)];
  if (startMatches.length !== 1) {
    throw new Error(`excalidraw-export.mjs must contain exactly one ${excalidrawStartMarker} marker (found ${startMatches.length}).`);
  }
  if (endMatches.length !== 1) {
    throw new Error(`excalidraw-export.mjs must contain exactly one ${excalidrawEndMarker} marker (found ${endMatches.length}).`);
  }
  const startAfter = startMatches[0].index + startMatches[0][0].length;
  const endIndex = endMatches[0].index;
  if (endIndex <= startAfter) {
    throw new Error(`excalidraw-export.mjs must place ${excalidrawEndMarker} after ${excalidrawStartMarker}.`);
  }
  const block = source.slice(startAfter, endIndex).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  if (!/^export function excalidrawScene\(/.test(block)) {
    throw new Error('The marked excalidrawScene block must begin with export function excalidrawScene(.');
  }
  return block.replace(/^export /, '');
}

const classicScriptTypes = new Set([
  '',
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

function extractScriptType(attrs) {
  const match = attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!match) return '';
  return (match[1] ?? match[2] ?? match[3] ?? '').split(';')[0].trim().toLowerCase();
}

function validateClassicScripts(html, filename) {
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = extractScriptType(match[1] || '');
    if (!classicScriptTypes.has(type)) continue;
    new vm.Script(match[2], { filename });
  }
}

function reindent(source, spaces) {
  if (!spaces) return source;
  const pad = ' '.repeat(spaces);
  return source
    .split('\n')
    .map((line) => (line === '' || line === '\r' ? line : pad + line))
    .join('\n');
}

export function generateViewer({ root = defaultRoot, check = false } = {}) {
  const output = path.join(root, 'archify/assets/template.html');
  let generated = fs.readFileSync(path.join(root, 'viewer/template.source.html'), 'utf8');
  for (const [marker, files, indent, transform] of fragments) {
    const fileList = Array.isArray(files) ? files : [files];
    const contents = fileList.map((file) => {
      const content = fs.readFileSync(path.join(root, 'viewer', file), 'utf8');
      if (!content.trim()) throw new Error(`${file} source is empty.`);
      return content;
    });
    const rawSource = contents.join('');
    const parts = generated.split(marker);
    if (parts.length !== 2) throw new Error(`Expected exactly one ${marker} marker in Viewer source (found ${parts.length - 1}).`);
    // Export owns the explicit nested fragments; expand it before its children.
    const expectedChildren = files === childOwner ? exportChildMarkers : [];
    for (const childMarker of expectedChildren) {
      if (rawSource.split(childMarker).length !== 2) {
        throw new Error(`${childOwner} must contain exactly one ${childMarker} marker.`);
      }
    }
    const unexpected = fragments.find(([slot]) => !expectedChildren.includes(slot) && rawSource.includes(slot));
    if (unexpected) {
      const [slot] = unexpected;
      const file = fileList[contents.findIndex(content => content.includes(slot))];
      throw new Error(`Unexpected ${slot} marker in ${file ?? `joined ${marker} sources`}.`);
    }
    const source = transform ? transform(rawSource) : rawSource;
    // Strip the marker line's newline when the source already ends with one.
    let tail = parts[1];
    if (indent !== undefined && source.endsWith('\n')) tail = tail.replace(/^\r?\n/, '');
    // Preserve classic-script scope, execution position and literal source bytes,
    // including characters with String.replace semantics.
    generated = parts[0] + reindent(source, indent) + tail;
  }
  validateClassicScripts(generated, path.relative(root, output));
  const artifacts = [
    [output, generated],
    [path.join(root, 'archify/story/native-motion.js'), fs.readFileSync(path.join(root, 'viewer/motion-governor.js'), 'utf8')],
  ];
  for (const [target, content] of artifacts) {
    if (check) {
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) {
        throw new Error(`${path.relative(root, target)} is stale — run pnpm run generate:viewer from archify/.`);
      }
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temporary, content);
        fs.renameSync(temporary, target);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    }
  }
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
      throw new Error('Usage: node scripts/generate-viewer.mjs [--check]');
    }
    generateViewer({ check: args[0] === '--check' });
    if (args.length === 0) console.log('generated archify/assets/template.html');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
