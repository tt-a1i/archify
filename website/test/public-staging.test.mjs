import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stagePublic, stageSite } from '../scripts/stage-public.mjs';
import { buildCases, renderedCases } from '../../scripts/build-gallery.mjs';

test('public staging retains required downloads, site assets and published cases', async t => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-public-assets-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  await stageSite(fileURLToPath(new URL('../../', import.meta.url)), output);
  assert.deepEqual(fs.readdirSync(path.join(output, 'cases')).filter(file => file.endsWith('.evidence.json')), []);
  // Keep these public URLs independent of the staging predicate and case catalog.
  const required = [
    '.nojekyll', 'llms.txt', 'skill-updates/archify/stable.json', 'gallery/manifest.json',
    'gallery/artifacts/agent-tool-call.workflow.html', 'gallery/sources/agent-tool-call.workflow.json',
    'assets/archify-mark.svg', 'assets/archify-social-preview.png',
    'assets/code-analysis-views/atlas.png', 'assets/code-analysis-views/atlas-3d.png',
    'assets/explainer/finalize-delivery.webp', 'assets/life/job-search.lifecycle.webp',
    'assets/sponsors/Devin_Primary_Logo.svg', 'assets/sponsors/modelflare-logo-dark.png',
    'assets/sponsors/yuzuapi-logo-light.svg', 'assets/sponsors/yuzuapi-logo-dark.svg',
    'cases/community/shanghai-citywalk.html', 'cases/mco-runtime.architecture.json', 'cases/mco-runtime.architecture.html',
    'cases/explainer/finalize-delivery.html', 'cases/explainer/finalize-delivery.archify.md',
    'cases/life/leave-plan.workflow.html', 'cases/life/monthly-money.dataflow.html', 'cases/life/renting.sequence.html',
    'cases/mermaid-migration.workflow.html', 'cases/explainer/tls-first-visit.html',
    'cases/explainer/p99-tail-latency.html', 'cases/explainer/first-rental.html',
    'cases/life/job-search.lifecycle.html', 'cases/life/job-search.lifecycle.json',
    'cases/astron-agent-runtime.architecture.visual-check.html',
    'cases/astron-agent-runtime.architecture.visual-check.json',
    'cases/astron-agent-runtime.architecture.visual-check.1440x900.light.png',
    'cases/astron-agent-runtime.architecture.visual-check.1440x900.dark.png',
    'cases/astron-agent-runtime.architecture.visual-check.2048x1320.light.png',
    'cases/astron-agent-runtime.architecture.visual-check.2048x1320.dark.png',
  ];
  for (const file of required) assert.ok(fs.statSync(path.join(output, file)).isFile(), file);
  assert.deepEqual(
    fs.readFileSync(path.join(output, 'llms.txt')),
    fs.readFileSync(fileURLToPath(new URL('../../llms.txt', import.meta.url))),
    'llms.txt must be staged directly from the repository root',
  );
  // Explicit retirement contract for non-page docs/assets URLs blocked from public staging.
  const retiredNonPageAssets = [
    // support/ payment QR codes (kept in repo for README sponsorship, never staged)
    'assets/support/alipay.png',
    'assets/support/wechat-pay.png',
    // sponsors/ inactive banners & paused placements (kept in repo, never staged)
    'assets/sponsors/archify-kimi-work.png',
    'assets/sponsors/modelflare-banner-en.png',
    'assets/sponsors/modelflare-banner-ja.png',
    'assets/sponsors/modelflare-banner-ko.png',
    'assets/sponsors/modelflare-banner-zh.png',
    'assets/sponsors/openlux-logo.png',
    // community/ icons & QR codes used only in READMEs
    'assets/community/discord.svg',
    'assets/community/qq-qr.png',
    'assets/community/qq.svg',
    'assets/community/shanghai-citywalk.png',
    'assets/community/wechat-qr.png',
    'assets/community/wechat.svg',
    // README hero, product screenshots, and share cards
    'assets/archify-demo-lens.png',
    'assets/archify-demo-reach.png',
    'assets/archify-demo-route.png',
    'assets/archify-dsh-lockup.svg',
    'assets/archify-light.png',
    'assets/archify-menu.png',
    'assets/archify-readme-hero.png',
    'assets/archify-route-share-card.png',
    'assets/architecture-delta-proof.jpg',
    'assets/explainer-p99-zh.png',
    'assets/explainer-tls-en.png',
    'assets/mco-runtime-reach-share-card.png',
    'assets/mco-runtime-share-card.png',
    // review evidence kept in repo outside the public website
    'assets/code-analysis-c7/finding-evidence.jpg',
    'assets/code-analysis-c7/findings-list.jpg',
    'assets/code-analysis-c7/overview-map.jpg',
    'assets/workflow-routing-clarity/maka-after.png',
    'assets/workflow-routing-clarity/maka-before.png',
    'assets/workflow-routing-clarity/openpi-after.png',
    'assets/workflow-routing-clarity/openpi-before.png',
    // deleted legacy static site & zero-reference assets
    'assets/site-language.js',
    'assets/site-navigation.css',
    'assets/sponsors/evermind-archify-raven.png',
    'assets/claude-skills-settings.png',
    'assets/code-analysis-views/classic-source.png',
    'assets/code-analysis-views/roadmap-phases.png',
    'assets/drilldown-api-dataflow.back-bar.1440x900.dark.png',
    'assets/drilldown-overview.1440x900.dark.png',
    'assets/drilldown-overview.1440x900.light.png',
    'assets/drilldown-overview.visual-check.json',
  ];
  for (const file of retiredNonPageAssets) {
    assert.equal(fs.existsSync(path.join(output, file)), false, `${file} must not be staged`);
  }
  const allowedAssets = new Set([
    'assets/archify-architecture.png', 'assets/archify-class.png', 'assets/archify-dark.png',
    'assets/archify-dataflow.png', 'assets/archify-erd.png', 'assets/archify-lifecycle.png',
    'assets/archify-lockup-dark.svg', 'assets/archify-lockup-light.svg', 'assets/archify-mark.svg',
    'assets/archify-sequence.png', 'assets/archify-social-preview.png', 'assets/archify-timeline.png',
    'assets/archify-tree.png', 'assets/archify-waterfall.png', 'assets/archify-workflow.png',
    'assets/code-analysis-views/atlas.png', 'assets/code-analysis-views/atlas-3d.png',
    'assets/explainer/finalize-delivery.webp', 'assets/explainer/first-rental.webp',
    'assets/explainer/p99-tail-latency.webp', 'assets/explainer/tls-first-visit.webp',
    'assets/life/job-search.lifecycle.webp', 'assets/life/leave-plan.workflow.webp',
    'assets/life/monthly-money.dataflow.webp', 'assets/life/renting.sequence.webp',
    'assets/sponsors/Devin_Primary_Logo.svg', 'assets/sponsors/Devin_Primary_Logo_Light.svg',
    'assets/sponsors/Devin_Symbol.svg', 'assets/sponsors/Devin_Symbol_Light.svg',
    'assets/sponsors/modelflare-logo-dark.png', 'assets/sponsors/yuzuapi-logo-dark.svg',
    'assets/sponsors/yuzuapi-logo-light.svg',
  ]);
  const stagedAssets = [];
  const walkAssets = (dir, prefix = 'assets') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (rel === 'assets/contributors') continue;
        walkAssets(path.join(dir, entry.name), rel);
      } else {
        stagedAssets.push(rel);
      }
    }
  };
  walkAssets(path.join(output, 'assets'));
  assert.deepEqual(new Set(stagedAssets), allowedAssets, 'staged docs/assets must match the independent allowlist exactly');
});

test('public staging excludes internal and untracked files and rejects symlinks and URL collisions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-public-'));
  const output = path.join(root, 'output');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (file, text) => { const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text); };
  try {
    git('init', '-q');
    write('llms.txt', 'root install brief');
    write('docs/index.html', 'legacy page');
    write('docs/cases/demo.html', 'interactive artifact');
    const internal = [
      'llms.txt',
      'specs/explainer/examples/comparison.md', 'skill-embedded-optional-update-notifier-design.md',
      'article-cover.jpg', 'evidence/review/shot.png', 'assets/code-analysis-c7/review-20261112/native-base-finding.jpg',
      'assets/workflow-routing-clarity/maka-after.png', 'assets/drilldown-overview.visual-check.json',
      'assets/support/alipay.png', 'assets/sponsors/archify-kimi-work.png',
      'cases/explainer/narrative-refactor-demo.archify.md', 'cases/draft.json', 'cases/life/draft.html',
      'cases/astron-agent-runtime.architecture.visual-check.800x600.dark.png',
      'gallery/artifacts/drafts/demo.html', 'gallery/sources/draft.html', 'skill-updates/archify/preview.json',
    ];
    for (const file of internal) write(`docs/${file}`, 'internal');
    write('website/public/new.svg', '<svg/>');
    git('add', '.');
    const untracked = ['private-note.txt', 'cases/local.html', 'gallery/sources/local.json', 'assets/explainer/local.webp'];
    for (const file of untracked) write(`docs/${file}`, 'local only');
    write('website/public/local.svg', 'local only');
    stagePublic(root, output);
    assert.equal(fs.readFileSync(path.join(output, 'llms.txt'), 'utf8'), 'root install brief');
    assert.equal(fs.readFileSync(path.join(output, 'cases/demo.html'), 'utf8'), 'interactive artifact');
    assert.equal(fs.existsSync(path.join(output, 'new.svg')), true);
    for (const file of ['index.html', 'local.svg', ...internal.filter(item => item !== 'llms.txt'), ...untracked]) {
      assert.equal(fs.existsSync(path.join(output, file)), false, file);
    }
    fs.symlinkSync(path.join(root, 'docs/private-note.txt'), path.join(root, 'docs/link.txt'));
    git('add', 'docs/link.txt');
    assert.throws(() => stagePublic(root, output), /symlink/);
    git('rm', '--cached', 'docs/link.txt');
    write('website/public/cases/demo.html', 'collision');
    git('add', 'website/public/cases/demo.html');
    assert.throws(() => stagePublic(root, output), /Duplicate public URL/);
    git('rm', '--cached', 'website/public/cases/demo.html');
    for (const file of ['website/public/gallery/manifest.json', 'website/public/cases/life/renting.sequence.html',
      'website/public/cases/life/renting.sequence.json', 'docs/gallery/artifacts/web-app.architecture.html']) {
      write(file, 'shadow');
      git('add', file);
      assert.throws(() => stagePublic(root, output), /Duplicate public URL/);
      git('rm', '--cached', file);
    }
    write('website/public/index.html', 'shadow');
    git('add', 'website/public/index.html');
    assert.throws(() => stagePublic(root, output), /shadows an Astro page/);
    git('rm', '--cached', 'website/public/index.html');
    const specs = path.join(root, 'docs/specs');
    fs.renameSync(specs, path.join(root, 'outside'));
    fs.symlinkSync(path.join(root, 'outside'), specs, 'junction');
    assert.throws(() => stagePublic(root, output), /symlink/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('site staging rejects a valid but untracked architecture evidence snapshot', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-untracked-evidence-'));
  const output = path.join(root, 'out');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init');
  const write = (file, content) => {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  };
  write('docs/cases/mco-runtime.architecture.json', fs.readFileSync(path.join(repo, 'docs/cases/mco-runtime.architecture.json')));
  git('add', 'docs/cases/mco-runtime.architecture.json');
  // Valid snapshot exists on disk, but is NOT tracked in Git index.
  write('docs/cases/mco-runtime.architecture.evidence.json', fs.readFileSync(path.join(repo, 'docs/cases/mco-runtime.architecture.evidence.json')));
  const tracked = stagePublic(root, output);
  const mco = renderedCases.find(entry => entry.artifact === 'cases/mco-runtime.architecture.html');
  await assert.rejects(() => buildCases(output, root, [mco], { tracked }), /Expected tracked case evidence: docs\/cases\/mco-runtime\.architecture\.evidence\.json/);
  await assert.rejects(() => buildCases(output, root, [mco]), /Expected tracked case evidence: docs\/cases\/mco-runtime\.architecture\.evidence\.json/);
  git('add', 'docs/cases/mco-runtime.architecture.evidence.json');
  const trackedAfter = stagePublic(root, output);
  await buildCases(output, root, [mco], { tracked: trackedAfter });
  assert.equal(fs.existsSync(path.join(output, mco.artifact)), true);
});
