import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanChecksTouched } from '../../../archify/pr/checks-touched.mjs';
import { ActionError, readEvent } from './inputs.mjs';
import { childOptions } from './snapshots.mjs';

const cli = fileURLToPath(new URL('../../../archify/bin/archify.mjs', import.meta.url));
const version = JSON.parse(fs.readFileSync(new URL('../../../archify/package.json', import.meta.url))).version;

function invoke(temp, ...args) {
  try {
    return JSON.parse(execFileSync(process.execPath, [cli, ...args], childOptions(temp)));
  } catch (error) {
    // CLI failure receipts may contain absolute paths, authored text, source
    // excerpts and stack traces. Project only machine identifiers into the PR.
    let failure;
    try { failure = JSON.parse(error.stdout); } catch { /* spawn, timeout or malformed receipt */ }
    const diagnostics = failure?.diagnostics?.map(({ code, subject }) => ({
      code: /^[\w./-]+$/.test(code) ? code : 'unknown', side: subject?.side, path: subject?.path,
    }));
    if (!diagnostics?.length) throw new ActionError(`Archify ${args[0]} did not return a valid receipt.`);
    return { ok: false, command: args[0], stage: failure.stage || args[1], diagnostics };
  }
}

function compare(config, temp, pair, index) {
  const { basePath, headPath, before, after } = pair;
  const suffix = index ? `-${index + 1}` : '';
  const diagram = { basePath, headPath, hasChanges: true, drift: [], svg: {} };
  if (!after) {
    diagram.drift.push('Tracked diagram removed');
    return diagram;
  }
  if (before) {
    const html = `delta${suffix}.html`;
    // Always produce lightweight inline-SVG Delta HTML without embedded srcdoc
    // snapshot iframes so PR artifacts remain compact and render reliably in
    // GitHub's sandboxed Pull Request Artifacts viewer.
    const result = invoke(temp, 'compare', 'architecture', before, after, path.join(temp, html),
      '--repo-root', config.root, '--no-embed-snapshots', '--json');
    if (!result.ok) return { ...diagram, failure: result };
    diagram.html = html;
    diagram.comparison = result;
    const { summary, validation } = result;
    diagram.hasChanges = Object.values(result.changes).some(rows => rows.length) || summary.presentationChanged || summary.provenanceChanged;
    if (summary.components.removed || summary.connections.removed || summary.boundaries.removed) {
      diagram.drift.push('Component, connection or boundary removed');
    }
    if (result.changes.connections.some(row => row.status === 'changed' && row.classifications.includes('topology'))) {
      diagram.drift.push('Connection endpoints changed');
    }
    if (result.base.revision && !result.head.revision) diagram.drift.push('Repository evidence removed');
    if (validation.checksPassed !== validation.checkCount || validation.headComposition !== 'pass') {
      diagram.drift.push('Head validation incomplete');
    }
  }
  // Publish the head snapshot, so the same files can also back a README.
  // export-svg owns rendering, preset resolution, baking and the Camo gate.
  const stem = `architecture${suffix}${config.theme === 'both' ? '' : '-' + config.theme}`;
  const result = invoke(temp, 'export-svg', 'architecture', after, path.join(temp, stem + '.svg'),
    '--theme', config.theme, '--preset', config.preset, '--repo-root', config.root, '--json');
  if (!result.ok) return { ...diagram, failure: result };
  for (const output of result.outputs) {
    if (!output.camo.ok) throw new ActionError('Archify rejected the SVG preview.');
    diagram.svg[output.theme] = { ...output, path: path.basename(output.path) };
  }
  return diagram;
}

function analyze({ root, scope, language }, temp, { pins, changedSources, scopeArgs, ir }) {
  const out = path.join(temp, 'analysis-run');
  const result = invoke(temp, 'code-analysis', 'prepare', root, '--out', out, ...scopeArgs, '--language', language,
    '--base', pins.base, '--head', pins.head, ...(ir ? ['--ir', ir] : []));
  if (result.status !== 'ok') return { scope, language, changedSources, failure: result, drift: [] };

  // The pinned prepare command owns extraction, pairing and rule evaluation.
  // SECURITY BOUNDARY: Its workbench HTML contains captured repository source.
  // Only return structured review evidence; NEVER expose workbench HTML to
  // reports, workflow artifacts, or GitHub PR Artifacts.
  const read = file => JSON.parse(fs.readFileSync(path.join(out, 'analysis', file), 'utf8'));
  const { before, after, impact, componentDrift } = read('view-context.json').run.pullRequest;
  const { counts, review: { comparison }, coverage, findings, investigation } = read('overview.json');
  const unresolved = coverage.unresolved ?? read('raw-facts.json').unresolved;
  const previous = new Map(read('base/overview.json').findings.map(f => [f.id, f.severity]));
  const regressions = findings.filter(f => f.severity !== 'info' && (f.since === 'new' ||
    previous.get(f.id) === 'info' || (previous.get(f.id) === 'warning' && f.severity === 'error')));
  const dependencies = impact.records.filter(r => r.kind.startsWith('dependency-'))
    .map(({ kind, from, to }) => ({ kind, from, to }));
  const complexity = impact.records.filter(r => r.after?.complexity != null && r.before?.complexity !== r.after.complexity)
    .map(({ path, name, before, after }) => ({ path, name, before: before?.complexity ?? null, after: after.complexity }));
  const drift = [];
  if (regressions.length) drift.push(`${regressions.length} new or escalated warnings or errors`);
  if (componentDrift?.summary.newUndeclared) drift.push(`${componentDrift.summary.newUndeclared} new undeclared dependencies`);
  if (componentDrift?.summary.inconclusive) drift.push('Incomplete source comparison');
  return {
    scope, language, changedSources, drift, before, after, counts, regressions,
    comparison: { comparable: comparison.comparable, reasons: comparison.reasons.map(r => r.code),
      new: comparison.new.length, notDetected: comparison.notDetected.length, evidenceChanged: comparison.evidenceChanged.length },
    coverage: { unresolved, adapter: coverage.adapter, files: coverage.files, otherLanguages: coverage.otherLanguages },
    leads: investigation.leads.map(({ code, severity, where, symbol }) => ({ code, severity, where, symbol })),
    hotspots: investigation.architecture.hotspots,
    impact: { status: impact.status, dependencies, complexity, omitted: impact.omitted },
    componentDrift,
  };
}

function feedbackEnabled({ before, after }) {
  try {
    return JSON.parse(fs.readFileSync(after || before, 'utf8'))?.meta?.feedback_links !== false;
  } catch { return false; }
}

export function runEngines(config, prepared, temp) {
  const { pins } = prepared;
  const audit = pins && scanChecksTouched({
    repoRoot: config.root, baseSha: pins.base, headSha: pins.head,
    prBody: readEvent(process.env.GITHUB_EVENT_PATH).pull_request?.body,
  });
  const skipped = audit?.exempt.applied;
  const diagrams = skipped ? [] : prepared.diagrams.map((pair, i) => compare(config, temp, pair, i));
  const analysis = prepared.changedSources ? analyze(config, temp, prepared) : null;
  const checks = analysis ? [...diagrams, analysis] : diagrams;
  const blindSpots = audit?.blindSpots || [];
  if (analysis && !analysis.failure) {
    const { files, unresolved } = analysis.coverage;
    const gap = code => blindSpots.push({ code, scope: 'code-analysis' });
    if (files.parseErrors.length) gap('parse-errors');
    if (unresolved?.opaque || unresolved?.unknown) gap('unresolved-imports');
    if (!analysis.comparison.comparable || analysis.componentDrift?.summary.inconclusive) gap('incomplete-comparison');
  }
  const hasIncompleteComparison = Boolean(
    analysis && !analysis.failure && (
      analysis.coverage.files.parseErrors.length
      || !analysis.comparison.comparable
      || analysis.componentDrift?.summary.inconclusive
    ),
  );
  const gate = audit?.checksTouched.gate;
  const review = gate === 'BLOCK' || gate === 'REVIEW';
  const drift = checks.some(check => check.drift.length);
  const hasChanges = review || Boolean(analysis) || diagrams.some(d => d.hasChanges);
  const driftStatus = checks.some(check => check.failure) ? 'error'
    : review ? 'needs-check-review' : drift ? 'drift' : blindSpots.length ? 'clean-with-blind-spots'
    : skipped || !checks.length ? 'skipped' : 'clean';
  const strictFailed = Boolean(config.strict && ((review && (gate === 'BLOCK' || drift)) || drift || hasIncompleteComparison));
  // The runner publishes receipts before exiting and handles ordinary drift and strict incomplete comparisons.
  if (config.strict && ((review && (gate === 'BLOCK' || drift)) || hasIncompleteComparison)) process.exitCode = 1;
  return {
    schemaVersion: 1, command: 'archify-action', archifyVersion: version,
    mode: config.mode, preset: config.preset, theme: config.theme, pins,
    feedbackLinks: prepared.diagrams.length ? prepared.diagrams.every(feedbackEnabled)
      : !prepared.ir || feedbackEnabled({ after: prepared.ir }),
    hasChanges, driftStatus, strictFailed, diagrams, analysis, blindSpots,
    checksTouched: audit?.checksTouched, humanDisposition: audit?.humanDisposition,
    claims: {
      checksTouched: audit?.claims.checksTouched ?? 'not_applicable', runtime: 'unknown',
      diagram: !diagrams.length ? 'not_applicable' : diagrams.some(d => d.failure) ? 'unknown' : diagrams.some(d => d.drift.length) ? 'fail' : 'pass',
      analysis: !analysis ? 'not_applicable' : analysis.failure ? 'unknown' : analysis.drift.length ? 'fail'
        : blindSpots.some(gap => gap.scope === 'code-analysis') ? 'unknown' : 'pass',
    },
  };
}
