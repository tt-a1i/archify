#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { browserTestFiles, storyMediaBrowserTest } from './browser-test-inventory.mjs';

// Renderer-local checks exercise the output, layout and export surfaces. Shared
// Viewer interactions and unrelated products stay in the full browser inventory.
const commonBrowser = ['packaged-examples-browser', 'visual-check', 'reader-layout-browser', 'motion-governor-browser'];
const desktopBrowser = ['desktop-reader-browser', 'export-browser', 'viewer-camera-browser'];
const rendererBrowser = {
  architecture: [...desktopBrowser, 'architecture-reading-size-browser', 'edge-label-contrast-browser',
    'compact-header-clearance', 'joint-layout-browser', 'reader-readability-maintained-browser',
    'reader-layout-settle-browser', 'reader-cards-overflow-browser', 'semantic-passport-move-browser',
    'crossover-state-browser', 'svg-export-img-browser', 'finalize-browser', 'explainer-embeds-browser'],
  workflow: [...desktopBrowser, 'workflow-edge-label-contrast-browser', 'diagram-quality-e2e-browser',
    'explainer-embeds-browser', 'story-browser'],
  sequence: [...desktopBrowser, 'sequence-width-default-browser', 'sequence-header-clearance',
    'sequence-segment-contrast-browser', 'sequence-note-export-browser', 'viewer-radar-scroll-browser',
    'svg-export-img-browser', 'explainer-embeds-browser'],
  dataflow: [...desktopBrowser, 'dataflow-label-visibility-browser', 'crossover-state-browser'],
  lifecycle: [...desktopBrowser, 'lifecycle-note-contrast-browser'],
  erd: ['semantic-passport-move-browser', 'svg-export-img-browser'],
  class: ['class-motion-browser', 'svg-export-img-browser'],
  tree: ['tree-branches-browser', 'tree-timeline-showcase-layout', 'svg-export-img-browser'],
  timeline: ['tree-timeline-showcase-layout', 'svg-export-img-browser'],
  waterfall: ['desktop-reader-browser', 'svg-export-img-browser'],
};
const modes = Object.keys(rendererBrowser);
const rendererPath = new RegExp(`^archify/(?:renderers/(${modes.join('|')})/|schemas/(${modes.join('|')})\\.schema\\.json$)`);
const dispatch = 'archify/bin/cli/dispatch.mjs';
const maintenance = 'archify/bin/cli/maintenance-commands.mjs';
const renderShared = /^(geometry|utils|i18n|route-quality|diagnostics|brand-marks|generated-validators|generated-architecture|legend|layout-report|engineering-profiles|validator|generated-brand-marks|desktop-readability|text-fit|svg-path-analysis|automatic-labels|spatial-grid|change-marks|svg-semantics|diagram-semantics)\.mjs$/;
// Review export and PR pack code renders through the Viewer styles and ships in the package.
const reviewExport = /^(archify\/renderers\/shared\/svg-(?:bake|export)\.mjs|archify\/pr\/[^/]+\.mjs)$/;
const atlasClient = /^archify\/modules\/code-analysis\/overlay\/client\/atlas\.(?:js|css)$/;
const atlasGuide = 'archify/modules/code-analysis/docs/USAGE.md';
const codeAnalysisRoot = 'archify/modules/code-analysis/';
const javaBindingBenchmark = /^benchmarks\/java-binding-probe\//;
const codeAnalysisTest = /^test\/code-analysis[^/]*\.test\.mjs$/;
const independentCodeAnalysisExtractor = /^archify\/modules\/code-analysis\/extract\/(?:py|rust|go|cpp|c)\//;
const rootTest = /^test\/[^/]+\.test\.mjs$/;
const maintainedBrowserTests = new Set(browserTestFiles.map(name => `test/${name}`));
const browserGateTest = 'test/browser-gate.test.mjs';
const storyTest = `test/${storyMediaBrowserTest}`;
const viewerTemplate = 'archify/assets/template.html';
const atlasBrowserTest = name => name.startsWith('test/code-analysis-') && maintainedBrowserTests.has(name);
const sharedSvgBaker = 'archify/renderers/shared/svg-bake.mjs';
const explainerBrowser = ['explainer-browser', 'explainer-embeds-browser'];
const explainerPresentation = /^archify\/explainer\/(?:browser-check\.mjs|diagrams\.mjs|layout\.mjs|reader\.(?:css|js)|render\.mjs|writing\.mjs)$/;
const dshDocs = new Set([
  'integrations/deepseek-harness/README.md', 'integrations/deepseek-harness/test/docs-contract.test.mjs',
]);
const localeCatalog = /^archify\/locales\/[^/]+\.json$/;
const defaultLocaleCatalog = 'archify/locales/en.json';
const localeBrowser = ['i18n-browser', 'i18n-locales-browser'];
const packagedDocs = new Set([
  'archify/schemas/README.md', 'archify/locales/README.md', 'archify/renderers/shared/atomic-output.md',
]);
const actionMirrorInputs = new Set([
  'scripts/build-action-mirror.mjs', 'integrations/github-action/action.yml', 'integrations/github-action/MARKETPLACE.md',
]);
const isActionMirrorInput = name => actionMirrorInputs.has(name) || /^integrations\/github-action\/mirror\/[^/]+\.mjs$/.test(name);
const npmHomebrewInputs = new Set([
  'scripts/build-npm-packages.mjs', 'scripts/build-homebrew-formula.mjs',
]);
const gates = ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website'];
const storyPresentationFiles = new Set([
  'component-stage.mjs', 'story-primitives.mjs', 'story-svg.mjs', 'story-pptx.mjs', 'svg-bake.mjs', 'story-stage-html.mjs', 'story-plan.mjs',
  'story.js', 'story.css', 'story-attachment.js', 'story-attachment.css', 'story-audio.js',
  'story-container.js', 'story-export.js', 'story-stage-runtime.js', 'native-motion.js',
]);
// Story's offline renderer uses authored SVG, styles and the motion governor.
// Native reader interactions are still tested by the ordinary Story browser
// suite when only the Viewer recording and artifact checks need FFmpeg.
const viewerInteraction = /^viewer\/(?:focus|intent-trace|legend-preview|node-finder)\.js$/;
const viewerWithoutMedia = new Set(['viewer/README.md', 'viewer/tree-branches.js']);
const viewerMediaFixtures = new Set([
  'archify/examples/production-deployment.architecture.json', 'examples/checkout-platform-delta.html',
  'archify/examples/web-app.architecture.json', 'archify/examples/cache-miss-request.sequence.json',
  'archify/examples/product-analytics.dataflow.json', 'archify/examples/agent-run.lifecycle.json',
]);
// Both committed Story HTML fixtures are compared against the current renderer
// and their input in test:generated, even when this job only runs Viewer media.
const storyGoldenFixtures = new Set([
  'examples/waterfall-checkout-request-rendered.html', 'examples/workflow-agent-tool-call-rendered.html',
]);

function viewerRebuildCompanion(name) {
  return viewerInteraction.test(name) || viewerWithoutMedia.has(name) ||
    name === viewerTemplate || name === 'CHANGELOG.md' ||
    rootTest.test(name) || /^(docs\/|examples\/|archify\/examples\/[^/]+\.html$)/.test(name);
}

function explainerPresentationCompanion(name) {
  return explainerPresentation.test(name) || name === 'CHANGELOG.md' ||
    name === 'archify/references/explainer-authoring.md' || name.startsWith('docs/cases/explainer/') ||
    name === 'test/skill-metadata.test.mjs' ||
    (/^test\/explainer-[^/]+\.test\.mjs$/.test(name) &&
      (!name.endsWith('-browser.test.mjs') || maintainedBrowserTests.has(name)));
}

function independentMediaPath(name) {
  return explainerPresentationCompanion(name) || dshDocs.has(name) ||
    /^archify\/(?:modules\/code-analysis|explainer)\//.test(name) ||
    /^test\/(?:code-analysis(?:-[^/]+)?|explainer-[^/]+)\.test\.mjs$/.test(name);
}

export function classifyPaths(paths, onFullPath) {
  const plan = { scope: 'core', codeAnalysis: false, browserProfile: 'full', browserTests: [], webmProfile: 'full', owners: [], changedTests: [], ...Object.fromEntries(gates.map(name => [name, false])) };
  const full = (webm = true) => ({ ...plan, scope: 'full', ...Object.fromEntries(gates.map(name => [name, true])), webm, compatibility: true });
  if (!paths.length) return full();
  const own = owner => { if (!plan.owners.includes(owner)) plan.owners.push(owner); };
  const media = new Set();
  const viewerRebuild = paths.some(name => viewerInteraction.test(name) || name === 'viewer/tree-branches.js') &&
    paths.every(viewerRebuildCompanion);
  const explainerPresentationOnly = paths.some(name => explainerPresentation.test(name)) &&
    paths.every(explainerPresentationCompanion);
  const localeOnly = paths.some(name => localeCatalog.test(name)) &&
    paths.every(name => localeCatalog.test(name) || name === 'archify/locales/README.md' || name === 'CHANGELOG.md' || rootTest.test(name));
  const tuningOnly = paths.some(name => name.startsWith('.agents/skills/archify-tuning/')) &&
    paths.every(name => name.startsWith('.agents/skills/archify-tuning/') || name === 'test/archify-tuning.test.mjs' || name === 'CHANGELOG.md');
  let sharedRenderChanged = false;
  let requireFull = false;
  for (const name of paths) {
    if (name === dispatch || name === viewerTemplate || (name.startsWith('viewer/') && name !== 'viewer/README.md')
        || /^archify\/(?:examples|renderers|explainer|locales)\/.*\.(?:mjs|js|json|css|html)$/.test(name)) plan.website = true;
    if (/^(docs|examples|archify\/examples)\/.*\.(html|svg)$/.test(name) && !name.startsWith('docs/assets/community/')) own('artifact');
    if (/^examples\/checkout-platform-delta\.(html|receipt\.json)$/.test(name)) own('delta');
    if (viewerMediaFixtures.has(name)) media.add('viewer');
    if (name === 'archify/examples/agent-tool-call.workflow.json') media.add('full');
    if (name === 'archify/examples/checkout-request.waterfall.json' ||
        (storyGoldenFixtures.has(name) && !viewerRebuild)) media.add('story');
    if (name === 'scripts/package-archive.mjs') {
      // Installation, Cursor, website and release tests share the temporary ZIP builder.
      own('package-archive'); plan.windows = true;
      continue;
    }
    if (rootTest.test(name)) {
      plan.changedTests.push(name);
      if (name === 'test/repository-evidence-replacement.test.mjs' || name === 'test/cli-delivery-lock.test.mjs') plan.windows = true;
      if (name === storyTest) media.add('story');
      if (name === 'test/site-language-continuity.test.mjs') plan.website = true;
      if (maintainedBrowserTests.has(name) || name.endsWith('-browser.test.mjs')) {
        plan.browser = true;
        if (!plan.changedTests.includes(browserGateTest)) plan.changedTests.push(browserGateTest);
      }
      continue;
    }
    if (/^README(?:_EN|_ZH|_JA|_KO)?\.md$/.test(name)) { own('readme'); continue; }
    if (name === 'CHANGELOG.md') { own('changelog'); continue; }
    if (dshDocs.has(name)) { own('dsh-docs'); continue; }
    if (isActionMirrorInput(name)) { own('github-action'); continue; }
    if (npmHomebrewInputs.has(name)) { own('npm-homebrew'); continue; }
    if (name === 'CONTRIBUTING.md') { own('policy'); own('compatibility-gate'); own('release-docs'); continue; }
    if (name === '.agents/skills/archify-review/SKILL.md') { own('review-skill'); continue; }
    if (name.startsWith('.agents/skills/archify-tuning/')) {
      own('review-skill');
      plan.browser = true;
      continue;
    }
    if (name.startsWith('tools/contributor-cards/')) continue;
    if (/^\.github\/ISSUE_TEMPLATE\/[^/]+\.yml$/.test(name)) {
      own('policy');
      if (!plan.changedTests.includes('test/intake-diagram-types.test.mjs')) plan.changedTests.push('test/intake-diagram-types.test.mjs');
      continue;
    }
    if (name === 'ROADMAP.md') { own('release-identity'); continue; }
    if (name === 'DESIGN.md') {
      if (!plan.changedTests.includes('test/reach-share-card.test.mjs')) plan.changedTests.push('test/reach-share-card.test.mjs');
      continue;
    }
    if (name === 'integrations/github-action/README.md') continue;
    if (packagedDocs.has(name)) { plan.package = true; continue; }
    // Catalogs reach every rendered Viewer, so goldens, the packaged ZIP and the site still run.
    if (localeCatalog.test(name)) {
      own('locales'); plan.generated = plan.browser = plan.package = true; continue;
    }
    if (name.startsWith('community/')) {
      plan.website = true;
      if (!plan.changedTests.includes('test/community-packages.test.mjs')) plan.changedTests.push('test/community-packages.test.mjs');
      continue;
    }
    if (/^\.claude-plugin\/(?:plugin|marketplace)\.json$/.test(name)) { own('plugin-manifest'); continue; }
    if (name === '.coderabbit.yaml' || name === '.github/PULL_REQUEST_TEMPLATE.md' ||
        /^(REVIEW|REVIEWING|AGENTS|CLAUDE|CODE_OF_CONDUCT|SECURITY|SECURITY_MODEL)\.md$/.test(name)) { own('policy'); continue; }
    if (/^journal\/(?:geo-[^/]+\/[^/]+|research-[^/]+)\.md$/.test(name)) continue;
    if (name === 'llms.txt' || name === 'server.json') {
      own(name === 'llms.txt' ? 'llms' : 'mcp');
      own('release-identity');
      if (name === 'server.json') own('npm-homebrew');
      if (name === 'llms.txt') plan.website = true;
      continue;
    }
    if (/^docs\/assets\/community\/[^/]+\.(png|svg)$/.test(name)) { own('readme-assets'); continue; }
    if (/^docs\/evidence\//.test(name)) { own('policy'); continue; }
    if (/^(website\/|docs\/)/.test(name)) {
      plan.website = true;
      if (name === 'docs/mcp.md') own('mcp');
      if (name === 'website/src/data/gallery-presentation.mjs') {
        own('site');
        media.add('viewer');
      }
      if (name === 'website/scripts/stage-public.mjs' || name === 'website/src/data/published-cases.mjs' || /^docs\/cases\/.*(?:\.json|\.archify\.md)$/.test(name)) own('artifact');
      if (name === 'docs/distribution-npm-homebrew.md') own('npm-homebrew');
      if (/^docs\/skill-updates\//.test(name)) plan.manifest = true;
      if (/^docs\/cases\/explainer\/.*\.archify\.md$/.test(name)) own('explainer-privacy');
      if (/^docs\/specs\/explainer\/examples\/(?:comparison|mechanism|diagram)\.md$/.test(name)) own('explainer-examples');
      if (name === 'docs/artifact-install-v2-measurement.md') own('start-metrics');
      if (name === 'website/scripts/run-browser-tests.mjs' || /^website\/test\/[^/]+\.test\.mjs$/.test(name)) {
        if (!plan.changedTests.includes(browserGateTest)) plan.changedTests.push(browserGateTest);
      }
      continue;
    }
    if (javaBindingBenchmark.test(name)) {
      own('code-analysis'); plan.windows = true;
      continue;
    }
    if (name.startsWith(codeAnalysisRoot) && !name.startsWith('archify/modules/code-analysis/overlay/client/') && name !== atlasGuide) {
      own('code-analysis'); plan.package = true;
      if (!independentCodeAnalysisExtractor.test(name)) plan.windows = true;
      continue;
    }
    if (atlasClient.test(name) || name === atlasGuide) {
      own('atlas'); plan.package = true;
      if (atlasClient.test(name)) plan.browser = true;
      continue;
    }
    if (explainerPresentationOnly && explainerPresentation.test(name)) {
      own('explainer');
      plan.browser = plan.package = true;
      continue;
    }
    if (name === 'archify/mcp/server.mjs') {
      own('mcp'); plan.package = true; continue;
    }
    if (name === dispatch || name === maintenance) {
      own(name === dispatch ? 'cli' : 'maintenance');
      plan.package = true;
      if (name === dispatch) plan.browser = true;
      continue;
    }
    const renderer = name.match(rendererPath);
    if (renderer) {
      sharedRenderChanged = true;
      own(renderer[1] || renderer[2]);
      // These mode-local helpers also serve other renderers directly.
      if (name === 'archify/renderers/erd/grid.mjs') own('class');
      if (['routing.mjs', 'routing-geometry.mjs', 'routing-readability.mjs', 'routing-finished.mjs']
        .some(file => name === `archify/renderers/architecture/${file}`)) {
        own('erd'); own('class');
      }
      if (renderer[2]) own('schema');
      plan.generated = plan.browser = plan.package = true;
      continue;
    }
    if (name === 'archify/schemas/story-choreography.schema.json') {
      media.add('story');
      own('schema'); plan.generated = plan.browser = plan.package = true; continue;
    }
    if (name.startsWith('archify/story/') && storyPresentationFiles.has(name.slice('archify/story/'.length))) {
      media.add('story');
      if (name === 'archify/story/story-primitives.mjs') own('pr'); // Also imported by pr/story-svg.mjs.
      if (name === 'archify/story/story-pptx.mjs') own('mcp'); // archify_story_pptx invokes the Story CLI.
      own('viewer'); plan.generated = plan.browser = plan.package = true; continue;
    }
    if (name.startsWith('archify/renderers/shared/') && renderShared.test(name.slice('archify/renderers/shared/'.length))) {
      if (name === 'archify/renderers/shared/svg-semantics.mjs') {
        own('svg-semantics'); own('pr'); own('viewer');
        media.add('full'); // Trace timing and link markup reach both Viewer and Story exports.
      }
      if (name === 'archify/renderers/shared/diagram-semantics.mjs') own('diagram-semantics');
      if (/\/generated-(?:architecture|validators)\.mjs$/.test(name)) own('schema');
      sharedRenderChanged = true;
      own('renderer'); plan.generated = plan.browser = plan.package = true; continue;
    }
    if (name === 'archify/shared/github-artifacts.mjs') {
      own('pr'); own('github-action'); plan.package = true; continue;
    }
    if (reviewExport.test(name)) {
      own('pr'); plan.browser = plan.package = true;
      if (name === sharedSvgBaker) {
        media.add('story');
        own('viewer'); plan.generated = true;
      }
      continue;
    }
    if (/^(viewer\/|archify\/assets\/)/.test(name)) {
      if (viewerInteraction.test(name)) {
        media.add('viewer');
      } else if (!viewerWithoutMedia.has(name) && (name !== viewerTemplate || !viewerRebuild)) {
        media.add('full');
      }
      own('viewer');
      // Gallery, showcase, and checkout delta embed this CSS and template, not the README.
      if ((name.startsWith('viewer/') && name !== 'viewer/README.md') || name === viewerTemplate) own('viewer-artifacts');
      plan.generated = plan.browser = plan.package = true; continue;
    }
    // The companion PR Skill ships outside archify.zip, so it needs the PR
    // authoring suites and release-identity check without packaging gates.
    if (name.startsWith('archify-pr/')) {
      own('pr'); own('authoring'); plan.generated = true; continue;
    }
    if (/^archify\/(SKILL\.md$|references\/|recipes\/|examples\/)/.test(name)) {
      if (name === 'archify/references/pr-review.md') own('pr');
      own('authoring'); plan.generated = plan.package = true;
      if (name.startsWith('archify/recipes/')) plan.website = true;
      if (name.startsWith('archify/examples/') && name.endsWith('.json')) {
        own('site');
      }
      continue;
    }
    if (name === 'scripts/replay-corpus.mjs') { own('corpus-replay'); continue; }
    if (/^benchmarks\/cross-tool\//.test(name)) { own('cross-tool-benchmark'); continue; }
    if (/^examples\//.test(name)) { plan.generated = true; continue; }
    // Build inputs, dependencies, workflow/runner changes, filesystem/CLI helpers,
    // test fixtures and every unknown path require the complete gates.
    requireFull = true;
    onFullPath?.(name);
  }
  if (requireFull) return full(!paths.every(independentMediaPath));
  const browserTestsOnly = paths.every(name => maintainedBrowserTests.has(name));
  const atlasOnlyCompanion = name => atlasClient.test(name) || name === atlasGuide || atlasBrowserTest(name);
  const codeAnalysisSource = name => (name.startsWith(codeAnalysisRoot) &&
    !name.startsWith('archify/modules/code-analysis/overlay/client/') && name !== atlasGuide) || javaBindingBenchmark.test(name);
  const codeAnalysisCompanion = name => name.startsWith(codeAnalysisRoot) || javaBindingBenchmark.test(name) || codeAnalysisTest.test(name) ||
    name === 'CHANGELOG.md';
  const mixedCodeAnalysis = !browserTestsOnly && paths.find(name => (paths.some(codeAnalysisSource) || paths.some(testName => codeAnalysisTest.test(testName))) &&
    !codeAnalysisCompanion(name));
  if (mixedCodeAnalysis) {
    onFullPath?.(mixedCodeAnalysis);
    return full(!paths.every(independentMediaPath));
  }
  const atlasOnlyScope = paths.some(name => atlasClient.test(name) || name === atlasGuide) && paths.every(atlasOnlyCompanion);
  plan.codeAnalysis = !browserTestsOnly && (paths.some(codeAnalysisSource) ||
    (paths.some(name => codeAnalysisTest.test(name)) && !atlasOnlyScope)) && paths.every(codeAnalysisCompanion);
  if (plan.codeAnalysis) {
    own('code-analysis');
    plan.browser = plan.package = plan.compatibility = true;
    plan.browserProfile = 'atlas';
    if (paths.some(name => codeAnalysisTest.test(name))) plan.windows = true;
    plan.changedTests = plan.changedTests.filter(name => !maintainedBrowserTests.has(name));
  }
  plan.webm = media.size > 0;
  if (media.size === 1 && !sharedRenderChanged) [plan.webmProfile] = media;
  const families = plan.owners.filter(owner => Object.hasOwn(rendererBrowser, owner));
  const focused = paths.every(name => rendererPath.test(name) || name === dispatch || name === maintenance ||
    name === 'CHANGELOG.md' || (rootTest.test(name) &&
      (!name.endsWith('-browser.test.mjs') || maintainedBrowserTests.has(name))));
  if (focused && (families.length || plan.owners.includes('cli'))) {
    const suites = families.length ? [...commonBrowser, ...families.flatMap(owner => rendererBrowser[owner])] : [];
    if (plan.owners.includes('cli')) suites.push('visual-check', 'finalize-browser', 'diagram-quality-e2e-browser',
      ...explainerBrowser, 'story-browser', 'code-analysis-task-browser', 'export-svg-delivery');
    const selected = new Set([...suites.map(name => `test/${name}.test.mjs`), ...paths.filter(name => maintainedBrowserTests.has(name))]);
    if (plan.webm) selected.delete(storyTest);
    plan.browserProfile = 'changed';
    plan.browserTests = [...selected];
    plan.changedTests = plan.changedTests.filter(name => !maintainedBrowserTests.has(name));
  } else if (explainerPresentationOnly) {
    plan.browserProfile = 'changed';
    const suites = explainerBrowser.map(name => `test/${name}.test.mjs`);
    plan.browserTests = [...new Set([...suites, ...paths.filter(name => maintainedBrowserTests.has(name))])];
    plan.changedTests = plan.changedTests.filter(name => !plan.browserTests.includes(name));
  } else if (localeOnly) {
    const suites = localeBrowser.map(name => `test/${name}.test.mjs`);
    const selected = new Set([...suites, ...paths.filter(name => maintainedBrowserTests.has(name))]);
    plan.changedTests = plan.changedTests.filter(name => !selected.has(name));
    // English is the default copy in every browser suite, so it keeps the full profile.
    if (!paths.includes(defaultLocaleCatalog)) {
      if (plan.webm) selected.delete(storyTest);
      plan.browserProfile = 'changed';
      plan.browserTests = [...selected];
    }
  } else if (tuningOnly) {
    plan.browserProfile = 'changed';
    plan.browserTests = ['test/archify-tuning.test.mjs'];
    plan.changedTests = plan.changedTests.filter(name => name !== 'test/archify-tuning.test.mjs');
  } else if (!plan.codeAnalysis && paths.every(name => maintainedBrowserTests.has(name))) {
    // These suites also run their Node-only cases with Chrome available.
    plan.changedTests = [browserGateTest];
    plan.browserTests = paths.filter(name => name !== storyTest); // test:webm runs Story with FFmpeg.
    plan.browser = plan.browserTests.length > 0;
    if (plan.browser) plan.browserProfile = 'changed';
  } else if (paths.some(name => atlasClient.test(name)) &&
      paths.every(atlasOnlyCompanion)) {
    plan.browserProfile = 'atlas';
  }
  // Gallery fixtures used to arrive as HTML changes. Exercise their current
  // browser consumer even when the only edit is a canonical example.
  if (plan.owners.includes('site')) {
    if (!plan.browser) plan.browserProfile = 'changed';
    plan.browser = true;
    if (plan.browserProfile === 'changed' && !plan.browserTests.includes('test/visual-check.test.mjs')) {
      plan.browserTests.push('test/visual-check.test.mjs');
    }
  }
  if (plan.owners.every(owner => ['readme', 'llms', 'changelog', 'policy', 'review-skill', 'readme-assets', 'dsh-docs', 'compatibility-gate', 'release-docs'].includes(owner)) && !plan.changedTests.length && !gates.some(name => plan[name])) plan.scope = 'docs';
  // These inputs cannot change the public CLI or its compatibility smoke.
  // A change to the smoke itself must still exercise every supported runtime.
  plan.compatibility = plan.codeAnalysis || (plan.scope !== 'docs' && paths.some(name =>
    name === 'test/core-smoke.test.mjs' ||
    !(name === 'scripts/package-archive.mjs' || name === 'scripts/replay-corpus.mjs' || /^benchmarks\/cross-tool\//.test(name) || rootTest.test(name) ||
      /^(website\/|docs\/|journal\/(?:geo-|research-[^/]+\.md$)|tools\/contributor-cards\/|\.agents\/skills\/archify-tuning\/|\.github\/ISSUE_TEMPLATE\/|community\/)/.test(name) ||
      name === 'llms.txt' || name === 'server.json' || isActionMirrorInput(name) || npmHomebrewInputs.has(name) ||
      name === 'integrations/github-action/README.md' || packagedDocs.has(name) || /^[^/]+\.md$/.test(name))));
  return plan;
}

const nodeInputs = new Set(['package.json', 'pnpm-lock.yaml', 'archify/package.json', 'test/core-smoke.test.mjs']);
const nativePaths = [
  /^archify\/renderers\/shared\/(?:path-semantics|portable-path|output-path|sidecar-path|atomic-output)\.mjs$/,
  /^archify\/bin\/(?:cli\/(?:delivery-[^/]+|staging|finalize-command)|preview|visual-check-(?:paths|transaction)|open-artifact|recover-output)\.mjs$/,
  /^scripts\/(?:run-windows-path-tests|windows-path-fixtures|package-archive|stage-clean-skill|build-zip)\./,
  /^test\/(?:cli-delivery-lock|repository-evidence-replacement|(?:native-|portable-|output-|sidecar-|delivery-sidecar-)?path(?:-[^/]+)?|atomic-output-recovery|renderer-atomic-write|open-artifact)\.test\.mjs$/,
];
const nativeTsPaths = [
  /^archify\/modules\/code-analysis\/(?:extract\/ts\/|test\/(?:ts-[^/]+|calls)\.test\.mjs$)/,
];
const windowsInputs = [
  /^\.github\/(?:workflows\/(?:ci|nightly|release)\.yml|actions\/setup-pnpm\/)/,
  /^scripts\/(?:ci-scope|run-tests|run-affected-tests|test-runner-options)\.mjs$/,
  /^archify\/modules\/code-analysis\/(?:extract\/(?:java|kotlin)\/|bin\/task\.|lib\/task(?:-command)?\.|test\/(?:java-|task-command))/,
  /^archify\/(?:bin\/(?:archify|cli\/(?:runtime|explainer-input|maintenance-commands))\.mjs|story\/(?:output|cli|tool)\.mjs|renderers\/shared\/svg-output\.mjs|scripts\/check-update\.mjs)/,
  /(?:^|[-/])(?:windows|shell)(?:[-./]|$)|\.(?:cmd|ps1|bat|sh|java)$/,
  javaBindingBenchmark,
];
const cloudflareInputs = [
  /(?:^|\/)cloudflare\//,
  /(?:^|\/)(?:[^/]*cloudflare[^/]*|wrangler\.[^/]+|_headers|_redirects|_routes\.json)$/,
  /^scripts\/(?:build-gallery|case-evidence)\.mjs$/,
  /^website\/(?:astro\.config\.mjs|scripts\/(?:site-target|stage-public|publish-seo)\.mjs|src\/(?:data\/(?:site-urls|localize-html)\.mjs|layouts\/SiteLayout\.astro|scripts\/site-language\.js)|test\/deployment-target\.test\.mjs)$/,
  /^\.github\/workflows\/ci\.yml$/,
];

function matrixPlan(paths, { forceFull } = {}) {
  const plan = classifyPaths(forceFull ? [] : paths);
  let browserJobs = plan.browserProfile === 'full' ? 6 : 4;
  if (plan.browserProfile === 'changed') {
    // Keep small selections on one runner, then aim for three files per job.
    const files = plan.browserTests.length;
    browserJobs = files <= 4 ? 1 : Math.min(4, Math.ceil(files / 3));
  }
  plan.browserShards = Array.from({ length: browserJobs }, (_, index) => index + 1);
  // Only a known, nonempty dev comparison can narrow the platform matrices.
  if (!paths.length) return { ...plan, nodeMatrix: true, nativePackage: true, cloudflare: true, cloudflareFull: true };

  // Unknown inputs retain complete Node and media coverage. Native and
  // compatibility runners are independently selected by their actual inputs.
  const touches = patterns => paths.some(name => patterns.some(pattern => pattern.test(name)));
  const nativePath = touches(nativePaths);
  plan.nodeMatrix = paths.some(name => nodeInputs.has(name));
  plan.nativePackage = nativePath || touches(nativeTsPaths);
  plan.windows = nativePath || touches(windowsInputs);
  plan.cloudflare = touches(cloudflareInputs);
  plan.cloudflareFull = false;
  if (plan.cloudflare) plan.website = true;
  return plan;
}

// Admission is PR-only, including full-ci and non-dev targets. Never infer
// network access from a broad test plan or from a deleted case.
export function changedCases({ event, base }, git = args => execFileSync('git', args, { encoding: 'utf8' })) {
  if (event !== 'pull_request') return [];
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('Invalid admission base');
  const paths = git(['diff', '--no-renames', '--diff-filter=AMT', '--name-only', '-z', base, 'HEAD', '--', 'docs/cases/']);
  const names = new Set();
  for (const file of paths.split('\0')) {
    const match = /^docs\/cases\/([^/]+)\.architecture(?:\.evidence)?\.json$/.exec(file);
    if (!match) continue;
    if (!/^[a-z0-9-]+$/.test(match[1])) throw new Error('Invalid architecture case slug');
    names.add(match[1]);
  }
  return [...names];
}

export function comparisonPlan({ event, ref, base, baseRef, fullCi }, git = args => execFileSync('git', args, { encoding: 'utf8' })) {
  const devPr = event === 'pull_request' && baseRef === 'dev';
  const devPush = event === 'push' && ref === 'refs/heads/dev';
  if ((!devPr && !devPush) || fullCi) return matrixPlan([]);
  if (!/^[0-9a-f]{40}$/.test(base || '') || /^0+$/.test(base)) {
    if (devPush) return matrixPlan([]);
    throw new Error('Missing or invalid PR base SHA');
  }
  try {
    // Renames retain both source and destination owners; compare trees, not merge-base.
    const changes = git(['diff', '--no-renames', '--name-status', '-z', base, 'HEAD']).split('\0');
    const paths = [];
    let forceFull = false;
    for (let index = 0; index < changes.length - 1; index += 2) {
      const [status, name] = changes.slice(index, index + 2);
      if (status === 'T' || (rootTest.test(name) && status === 'D')) forceFull = true;
      paths.push(name);
    }
    return matrixPlan(paths, { forceFull });
  } catch (error) {
    if (devPush) return matrixPlan([]);
    throw error;
  }
}

// A reusable workflow retains its caller's event and ref. Nightly runs on
// main but tests dev. Manual runs and tag releases must remain independent.
export function testCacheMode({ event, ref, baseRef, fullCi, checkoutRef }) {
  if (event === 'pull_request' && baseRef === 'dev' && !fullCi) return 'reuse';
  if (event === 'push' && ref === 'refs/heads/dev') return 'seed';
  if (event === 'schedule' && ref === 'refs/heads/main' && checkoutRef === 'refs/heads/dev') return 'seed';
  return 'off';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const context = { event: process.env.CI_EVENT_NAME, ref: process.env.CI_REF, base: process.env.CI_BASE_SHA,
    baseRef: process.env.CI_BASE_REF, fullCi: process.env.CI_FULL === 'true', checkoutRef: process.env.CI_CHECKOUT_REF };
  const plan = { ...comparisonPlan(context), caseAdmission: changedCases(context), testCache: testCacheMode(context) };
  console.log(`CI plan: ${JSON.stringify(plan)}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,
    Object.entries(plan).map(([name, value]) => `${name}=${Array.isArray(value) ? JSON.stringify(value) : value}\n`).join(''));
}
