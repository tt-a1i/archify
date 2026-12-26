import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PUBLISHED_CASES } from '../src/data/published-cases.mjs';
import { stageSkillDistribution } from './stage-skill-distribution.mjs';
import { buildGallery, buildCases, renderedCases } from '../../scripts/build-gallery.mjs';
import { softwareNoticesHtml } from '../../archify/renderers/shared/software-notices.mjs';

export const VIEWER_TEMPLATE_PUBLIC_PATH = 'mermaid-editor/viewer-template.html';

const generated = new Set(renderedCases.map(entry => entry.artifact));
const inputs = new Set(renderedCases.map(entry => entry.input));
const pages = new Set(['index.html', 'gallery.html', 'guide.html', 'start.html']);
const publicDocs = new Set([
  '.nojekyll', 'skill-updates/archify/stable.json', 'gallery/manifest.json',
  ...PUBLISHED_CASES.flatMap(({ artifact, input }) => [artifact, input]).filter(Boolean),
  'assets/archify-architecture.png',
  'assets/archify-class.png',
  'assets/archify-dark.png',
  'assets/archify-dataflow.png',
  'assets/archify-erd.png',
  'assets/archify-lifecycle.png',
  'assets/archify-lockup-dark.svg',
  'assets/archify-lockup-light.svg',
  'assets/archify-mark.svg',
  'assets/archify-sequence.png',
  'assets/archify-social-preview.png',
  'assets/archify-timeline.png',
  'assets/archify-tree.png',
  'assets/archify-waterfall.png',
  'assets/archify-workflow.png',
  'assets/code-analysis-views/atlas.png',
  'assets/code-analysis-views/atlas-3d.png',
  'assets/explainer/finalize-delivery.webp',
  'assets/explainer/first-rental.webp',
  'assets/explainer/p99-tail-latency.webp',
  'assets/explainer/tls-first-visit.webp',
  'assets/life/job-search.lifecycle.webp',
  'assets/life/leave-plan.workflow.webp',
  'assets/life/monthly-money.dataflow.webp',
  'assets/life/renting.sequence.webp',
  'assets/sponsors/Devin_Primary_Logo.svg',
  'assets/sponsors/Devin_Primary_Logo_Light.svg',
  'assets/sponsors/Devin_Symbol.svg',
  'assets/sponsors/Devin_Symbol_Light.svg',
  'assets/sponsors/modelflare-logo-dark.png',
  'assets/sponsors/yuzuapi-logo-dark.svg',
  'assets/sponsors/yuzuapi-logo-light.svg',
]);

export function isPublicDocsPath(relative) {
  return publicDocs.has(relative)
    || /^gallery\/(?:artifacts\/[^/]+\.html|sources\/[^/]+\.json)$/.test(relative)
    || /^cases\/[^/]+\.html$/.test(relative)
    || /^cases\/astron-agent-runtime\.architecture\.visual-check\.(?:json|(?:1440x900|2048x1320)\.(?:light|dark)\.png)$/.test(relative);
}

export function stagePublic(repo, target) {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'llms.txt', 'docs/', 'website/public/'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const file of files) {
    const isDocs = file.startsWith('docs/');
    const isRootBrief = file === 'llms.txt';
    const relative = isRootBrief ? 'llms.txt' : file.slice(isDocs ? 'docs/'.length : 'website/public/'.length);
    // Reserve generated URLs even while a deleted old artifact remains in the index.
    const gallery = relative.startsWith('gallery/') && (!isDocs || isPublicDocsPath(relative));
    if (gallery || generated.has(relative) || (!isDocs && inputs.has(relative))) {
      if (isDocs && !fs.lstatSync(path.join(repo, file), { throwIfNoEntry: false })) continue;
      throw new Error(`Duplicate public URL: ${relative}`);
    }
    if (pages.has(relative)) {
      if (!isDocs) throw new Error(`Public asset shadows an Astro page: ${file}`);
      continue;
    }
    // Validate every ancestor too: a tracked directory may have been replaced by a symlink locally.
    let source = repo;
    for (const segment of file.split('/')) {
      source = path.join(source, segment);
      if (fs.lstatSync(source).isSymbolicLink()) throw new Error(`Refusing public asset symlink: ${file}`);
    }
    if (isDocs && !isPublicDocsPath(relative)) continue;
    const output = path.join(target, relative);
    if (fs.existsSync(output)) throw new Error(`Duplicate public URL: ${relative}`);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.copyFileSync(source, output);
  }
  return new Set(files);
}

export function stageViewerTemplate(repo, target) {
  const segments = ['archify', 'assets', 'template.html'];
  let source = repo;
  for (const segment of segments) {
    source = path.join(source, segment);
    if (fs.lstatSync(source).isSymbolicLink()) {
      throw new Error(`Refusing viewer template symlink: ${segments.join('/')}`);
    }
  }
  const output = path.join(target, VIEWER_TEMPLATE_PUBLIC_PATH);
  if (fs.existsSync(output)) {
    throw new Error(`Duplicate public URL: ${VIEWER_TEMPLATE_PUBLIC_PATH}`);
  }
  const raw = fs.readFileSync(source, 'utf8');
  if (!raw.includes('</head>')) {
    throw new Error('Viewer template missing closing </head> tag.');
  }
  const staged = raw.replace('</head>', () => `${softwareNoticesHtml}\n</head>`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, staged);
}

export async function stageSite(repo, target) {
  const tracked = stagePublic(repo, target);
  await buildGallery(target);
  await buildCases(target, repo, renderedCases, { tracked });
  stageViewerTemplate(repo, target);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  await stageSite(path.resolve(root, '..'), path.join(root, '.public'));
  stageSkillDistribution(path.resolve(root, '..'), path.join(root, '.public'));
  console.log('Staged tracked public URLs; Astro renders the localized site pages.');
}
