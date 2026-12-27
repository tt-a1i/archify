// The analysis for one delivered page, as the Code Analysis button runs it
// (bin/analyze-run.mjs): the data stages from lib/analysis.mjs, then the view.
// It sits in overlay/ because it is the only step that needs the page builder;
// lib/ stays free of presentation code.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fail, receipt } from '../core/index.mjs';
import { schemaErrors } from '../schemas/index.mjs';
import { buildGraph, evaluateGraph, extractFacts, loadBaseline, loadPrevious, readJsonInput, reviewSummary, stableJson, validateFacts } from '../lib/analysis.mjs';
import { reviewAnalysis, savedReviewFor } from '../lib/review.mjs';
import { assertFactsMatch, documentDigest, factsSnapshotId } from '../lib/snapshot.mjs';
import { matchingPreviousPullRequest, retainVerificationBaselines, sameVerificationRepository, verificationContexts } from '../lib/verification-history.mjs';
import { buildOverlay } from './inject.mjs';
import { capturedSourceWriter } from '../lib/output.mjs';
import { addCompiledOutputInputs, driftResolutionInputs } from '../lib/architecture-drift.mjs';
import { buildPullRequestView } from './pull-request.mjs';

// Stage 4: delivered HTML + authored IR + graph → a new HTML with the analysis layer.
export function overlayHtml({ html, ir, graph, facts = null, findings = [], findingsDocument = null, map = null, sourceRoot = null, run = {}, writeSnippet = null }) {
  const graphErrors = schemaErrors('module-graph', graph);
  if (graphErrors.length) fail('overlay/input-schema-invalid', 'module-graph input does not conform to its schema.', { evidence: { errors: graphErrors.slice(0, 20) }, supportedFixes: ['regenerate the module graph'] });
  validateFacts(graph, facts);
  if (sourceRoot && !fs.existsSync(sourceRoot)) fail('cli/input-invalid', `Not a directory: ${sourceRoot}`, { subject: { dir: sourceRoot }, supportedFixes: ['pass the directory that was analyzed'] });
  return buildOverlay({ ir, graph, html, map, facts, findings, findingsDocument, sourceRoot, run, writeSnippet });
}

export function assertViewContextMatches(context, graph, findings) {
  if (context?.schema_version !== 1 || (!context.ir && context.mode !== 'standalone') || !context.run) fail('overlay/context-invalid', 'The captured view context is missing or invalid.', { supportedFixes: ['re-analyze the repository to rebuild its captured view'] });
  if (context.inputs !== undefined && (context.inputs?.graphSha256 !== documentDigest(graph)
    || context.inputs?.findingsSha256 !== documentDigest(findings))) {
    fail('overlay/context-mismatch', 'The saved view context does not match the module graph and findings.', { supportedFixes: ['re-analyze the repository to regenerate the saved view together'] });
  }
}

// Review decisions change presentation, not the captured analysis. Reuse the
// same view builder with the original mapping/scope; never reload live config
// or re-import reports merely to display a new baseline decision.
export function renderAnalysisSnapshot({ dir, html, root, review, deferSources = false }) {
  const read = (name) => readJsonInput(path.join(dir, name), 'review view');
  const facts = read('raw-facts.json'), graph = read('module-graph.json'), findings = read('findings.json');
  assertFactsMatch(findings, facts, 'overlay/snapshot-mismatch', { requireSnapshotId: true });
  const context = read('view-context.json');
  assertViewContextMatches(context, graph, findings);
  const currentReview = savedReviewFor(review, findings);
  const { pullRequest } = context.run;
  const previousDir = path.join(dir, '..', 'analysis.previous');
  const previous = pullRequest ? loadPrevious(path.join(dir, 'base', 'findings.json'))
    : sameVerificationRepository(dir, previousDir) ? loadPrevious(path.join(previousDir, 'findings.json')) : null;
  const history = pullRequest ? [matchingPreviousPullRequest(previousDir, findings, pullRequest)] : undefined;
  const run = { ...context.run, rules: findings.rules, duplicates: findings.analysis?.duplicates || null, external: findings.analysis?.external || [], review: currentReview, verification: verificationContexts(dir, previous, findings, facts, history) };
  return overlayHtml({ html: html ? fs.readFileSync(html, 'utf8') : null, ir: context.ir, graph, facts, findings: findings.diagnostics, findingsDocument: findings, map: context.map, sourceRoot: root, run,
    writeSnippet: deferSources ? capturedSourceWriter(dir) : null });
}

// Each published view artifact is complete even if a later write fails. The
// server also keeps the rendered HTML in memory after a baseline was saved.
export function writeAnalysisView(dir, overlay, review) {
  for (const [name, contents] of [['review.json', stableJson(review)], ['overview.json', stableJson(overlay.overview)], ['repo.analysis.html', overlay.html]]) {
    const target = path.join(dir, name), temporary = `${target}.next-${randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(temporary, contents, { flag: 'wx' });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
}

// The whole analysis for one delivered page, as the button runs it:
// extract → graphs → evaluate → overlay, each stage written to `out`.
// `html` is the page Archify delivered for `ir`; it is read, never modified.
// `baseline` (file) marks accepted findings; `previous` (a findings.json from
// an earlier run) adds a comparison. Both are recorded in review.json.
export function analyzeRepository({ root, ir = null, html = null, out, locale = null, language = null, config = null, map = null, irSnapshot = null, baseline = null, previous = null, previousHeadDir = null, resume = null, openAnalysis = false, source = null, pullRequest = null, captureDriftInputs = false, retainBaselines = false, deferSources = false }, { createOutput = true, onStage = () => {} } = {}) {
  const absRoot = path.resolve(root);
  const irPath = ir ? path.resolve(ir) : null;
  const htmlPath = html ? path.resolve(html) : null;
  const dir = path.resolve(out);
  if (irPath && !fs.existsSync(irPath)) fail('cli/input-invalid', `Not a file: ${ir}`, { subject: { file: ir }, supportedFixes: ['pass the authored architecture IR'] });
  if (irPath && (!htmlPath || !fs.existsSync(htmlPath))) fail('cli/input-invalid', `Not a file: ${html}`, { subject: { file: html }, supportedFixes: ['deliver the diagram with `archify deliver` first'] });
  if (path.resolve(dir, 'repo.analysis.html') === htmlPath) fail('cli/out-invalid', 'The analysis output must not overwrite the delivered HTML.', { supportedFixes: ['use a different --out directory'] });
  if (map && !irPath) fail('cli/input-invalid', '--map requires --ir.', { supportedFixes: ['provide the authored architecture IR or omit --map'] });
  if (createOutput) fs.mkdirSync(dir, { recursive: true });
  else if (!fs.statSync(dir).isDirectory()) fail('cli/out-invalid', 'The analysis staging path must be a directory.', { subject: { dir } });
  let resolutionInputs;
  const onCapture = captureDriftInputs || (pullRequest?.pr.local && irPath && language === 'ts')
    ? ({ reads }) => { resolutionInputs = driftResolutionInputs(absRoot, reads); } : undefined;
  onStage('extract');
  const { adapter, facts, config: cfg, otherLanguages } = extractFacts(absRoot, {
    language, config, capturedOnly: source?.sourceKind === 'git-tree', onCapture,
  });
  onStage('facts');
  if (resolutionInputs) addCompiledOutputInputs(resolutionInputs, facts);
  if (source) {
    facts.repository = { ...facts.repository, ...source };
    facts.repository.snapshotId = factsSnapshotId(facts);
  }
  fs.writeFileSync(path.join(dir, 'raw-facts.json'), stableJson(facts));
  onStage('graph');
  const graph = buildGraph(facts, cfg);
  fs.writeFileSync(path.join(dir, 'module-graph.json'), stableJson(graph));
  onStage('evaluate');
  const findings = evaluateGraph(graph, cfg, facts, { root: absRoot });
  fs.writeFileSync(path.join(dir, 'findings.json'), stableJson(findings));
  const prior = loadPrevious(previous);
  const review = reviewAnalysis(findings, facts, { baseline: loadBaseline(baseline), previous: prior });
  const previousDir = previous ? path.dirname(previous) : null;
  const history = retainBaselines ? retainVerificationBaselines(dir, previousDir, prior, findings, absRoot) : [];
  const irDoc = irSnapshot ?? (irPath ? readJsonInput(irPath, 'analysis --ir') : null);
  const mapDoc = map ? readJsonInput(map, 'analysis --map') : null;
  if (captureDriftInputs && resolutionInputs) fs.writeFileSync(path.join(dir, 'resolution-inputs.json'), stableJson([...resolutionInputs]));
  if (pullRequest) pullRequest = buildPullRequestView({ ...pullRequest, facts, graph, findings, review,
    ir: irDoc, map: mapDoc, resolutionInputs, locale, base: path.join(dir, 'base') });
  const context = { schema_version: 1, mode: irPath ? 'diagram' : 'standalone', ir: irDoc, map: mapDoc, inputs: { graphSha256: documentDigest(graph), findingsSha256: review.findingsSha256 }, run: { ...(pullRequest ? { pullRequest } : {}), locale: locale || irDoc?.meta?.locale || 'en', openAnalysis: !irPath || openAnalysis, ...(resume ? { resume } : {}), suppressed: cfg.ignore || [], exclude: cfg.exclude || [], otherLanguages, boundaries: cfg.boundaries || null } };
  fs.writeFileSync(path.join(dir, 'view-context.json'), stableJson(context));
  const previousHead = pullRequest && previousHeadDir && matchingPreviousPullRequest(previousHeadDir, findings, pullRequest);
  const verificationPrior = prior && (pullRequest || !retainBaselines || sameVerificationRepository(dir, previousDir)) ? prior : null;
  const run = { ...context.run, rules: findings.rules, duplicates: findings.analysis?.duplicates || null, external: findings.analysis?.external || [], review, verification: verificationContexts(dir, verificationPrior, findings, facts, pullRequest ? [previousHead] : history) };
  onStage('overlay');
  const overlay = overlayHtml({ html: htmlPath ? fs.readFileSync(htmlPath, 'utf8') : null, ir: irDoc, graph, facts, findings: findings.diagnostics, findingsDocument: findings, map: mapDoc, sourceRoot: absRoot, run,
    writeSnippet: deferSources ? capturedSourceWriter(dir) : null });
  const outHtml = path.join(dir, 'repo.analysis.html');
  onStage('write');
  writeAnalysisView(dir, overlay, review);
  return receipt('ok', {
    command: 'analysis', out: dir,
    extract: { adapter, files: facts.files.length, imports: facts.imports.length, resolved: facts.imports.filter((i) => i.resolved).length, unresolved: facts.unresolved, revision: facts.repository.revision },
    graphs: { modules: graph.modules.length, edges: graph.edges.length, excludedFiles: graph.excluded.files },
    evaluate: findings.summary,
    overlay: { html: outHtml, components: overlay.components, mapped: overlay.mapped, findings: findings.diagnostics.length, snippets: overlay.snippets, verdict: overlay.overview.verdict, priorities: overlay.overview.priorities, otherLanguages },
    review: reviewSummary(review),
  });
}
