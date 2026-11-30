// C7 integration over real public entrypoints. Reports below are authored
// contract fixtures; separately recorded real-repository runs use actual linters.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { extractFacts, buildGraph, evaluateGraph, loadConfig } from '../lib/analysis.mjs';
import { RULES } from '../evaluate/index.mjs';
import { schemaErrors } from '../schemas/index.mjs';
import { startAnalysisView } from '../bin/serve.mjs';
import { formatText, runCheck } from '../bin/check.mjs';
import { buildTask, renderTaskMarkdown } from '../lib/task.mjs';
import { ARCHIFY_AVAILABLE } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECK = path.join(HERE, '..', 'bin', 'check.mjs');
const TASK = path.join(HERE, '..', 'bin', 'task.mjs');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-external-workflow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'app'), { recursive: true });
  fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
  const files = {
    'src/main.ts': 'export function greeting() { const unused = 1; return "hello"; }\n',
    'app/worker.py': `import os\n\nMESSAGE = "${'captured source context '.repeat(12)}"\nprint(MESSAGE)\n`,
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text);
  const reports = {
    eslint: [{ filePath: 'src/main.ts', source: files['src/main.ts'], messages: [{ ruleId: 'no-unused-vars', severity: 2, message: "'unused' is assigned a value but never used.", line: 1, column: 36, endLine: 1, endColumn: 42 }] }],
    ruff: [{ code: 'F401', message: '`os` imported but unused', filename: 'app/worker.py', location: { row: 1, column: 8 }, end_location: { row: 1, column: 10 }, fix: null, url: 'https://docs.astral.sh/ruff/rules/unused-import/' }],
  };
  const sourceFiles = { eslint: ['src/main.ts'], ruff: ['app/worker.py'] };
  const manifest = (tool) => ({
    schema_version: 1, toolVersion: `fixture-${tool}-v1`, configDigest: hash(`original ${tool} configuration`),
    scope: { files: sourceFiles[tool], complete: true },
    files: Object.fromEntries(sourceFiles[tool].map((file) => [file, hash(fs.readFileSync(path.join(root, file)))])),
    command: tool === 'eslint' ? 'eslint src --format json --output-file reports/eslint.json' : 'ruff check app --output-format json --output-file reports/ruff.json', exitCode: 1,
  });
  for (const tool of ['eslint', 'ruff']) {
    write(path.join(root, `reports/${tool}.json`), reports[tool]);
    write(path.join(root, `reports/${tool}.manifest.json`), manifest(tool));
  }
  const config = {
    include: ['src/**/*.ts'], ignore: RULES.map((rule) => rule.code),
    external: { severity: 'source', sources: ['eslint', 'ruff'].map((format) => ({ id: `project-${format}`, format, file: `reports/${format}.json`, manifest: `reports/${format}.manifest.json` })) },
  };
  const configFile = path.join(dir, 'analysis.config.json');
  write(configFile, config);
  const out = path.join(dir, 'check');
  const baseline = path.join(dir, 'baseline.json');
  const args = ['--language', 'ts', '--config', configFile];
  const cli = (bin, arguments_, expected = 0) => {
    const result = spawnSync(process.execPath, [bin, ...arguments_, '--json'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, expected, `${path.basename(bin)} ${arguments_.join(' ')}\n${result.stderr}\n${result.stdout}`);
    return JSON.parse(result.stdout);
  };
  const check = (extra = [], expected = 0) => cli(CHECK, [root, ...args, ...extra], expected);
  // Prepare real comparison artifacts with the same check command. The runs
  // that assert comparison results use the subprocess and its actual exit code.
  const prepareComparison = async () => {
    const { exitCode } = await runCheck([root, ...args, '--out', out, '--fail-on', 'never']);
    assert.equal(exitCode, 0);
  };
  return { dir, root, files, reports, config, configFile, out, baseline, args, cli, check, manifest, prepareComparison };
}

test('external workflow: a passing explicit comparison reseeds automatic checks after a tool upgrade', t => {
  const f = fixture(t);
  f.reports.eslint[0].messages = [];
  write(path.join(f.root, 'reports/eslint.json'), f.reports.eslint);
  write(path.join(f.root, 'reports/ruff.json'), []);
  f.check(['--out', f.out, '--new-only']);
  const manifest = f.manifest('eslint');
  manifest.toolVersion = 'fixture-eslint-v2';
  write(path.join(f.root, 'reports/eslint.manifest.json'), manifest);
  f.check(['--out', f.out, '--new-only'], 2);
  f.check(['--out', f.out]);
  const fresh = path.join(f.dir, 'fresh.json');
  fs.copyFileSync(path.join(f.out, 'findings.json'), fresh);
  const oldGate = fs.readFileSync(path.join(f.out, 'gate-findings.json'));
  f.check(['--out', f.out, '--new-only', '--compare', fresh, '--fail-on', 'never']);
  assert.deepEqual(fs.readFileSync(path.join(f.out, 'gate-findings.json')), oldGate, 'inspection does not promote a comparator');
  f.check(['--out', f.out, '--new-only', '--compare', fresh]);
  f.check(['--out', f.out, '--new-only']);
});

test('external workflow: default TypeScript settings remain comparable with pre-C++ findings', async (t) => {
  const f = fixture(t);
  const originalInclude = ['**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}', '**/*.py', '**/*.java', '**/*.go', '**/*.rs'];
  write(f.configFile, { ...f.config, include: originalInclude });
  await f.prepareComparison();
  delete f.config.include;
  write(f.configFile, f.config);
  const after = f.check(['--compare', path.join(f.out, 'findings.json'), '--new-only', '--fail-on', 'warning']);
  assert.equal(after.review.comparison.comparable, true);
  assert.equal(after.review.comparison.new, 0);
});

test('external workflow: incomplete TypeScript projects still produce a new-only receipt', async t => {
  const f = fixture(t);
  const website = path.join(f.root, 'website');
  fs.mkdirSync(website);
  write(path.join(website, 'package.json'), { devDependencies: { 'shared-config': '1.0.0' } });
  write(path.join(website, 'tsconfig.json'), { extends: 'shared-config/strict' });
  fs.writeFileSync(path.join(website, 'entry.ts'), 'export const unavailable = 1;\n');
  f.config.include = ['src/**/*.ts', 'website/**/*.ts'];
  write(f.configFile, f.config);
  const packageDir = path.join(website, 'node_modules', 'shared-config');
  fs.mkdirSync(packageDir, { recursive: true });
  write(path.join(packageDir, 'package.json'), { name: 'shared-config', version: '1.0.0' });
  write(path.join(packageDir, 'strict.json'), { compilerOptions: { strict: true } });
  fs.writeFileSync(path.join(website, 'entry.ts'), "import '../src/main'; export const unavailable = 1;\n");
  await f.prepareComparison();
  fs.rmSync(packageDir, { recursive: true });
  const out = path.join(f.dir, 'partial-comparison');
  const result = f.check(['--compare', path.join(f.out, 'findings.json'), '--new-only', '--fail-on', 'never', '--out', out]);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.coverage.unavailableTypeScriptFiles, 1);
  assert.ok(result.comparisonReasons.some(reason => reason.code === 'typescript-project-coverage-incomplete'));
  assert.ok(fs.existsSync(path.join(out, 'findings.json')));
  const gated = f.check(['--compare', path.join(f.out, 'findings.json'), '--new-only', '--out', path.join(f.dir, 'partial-gate')], 2);
  assert.equal(gated.status, 'incomplete');
  assert.equal(gated.gate.blocked, 'typescript-project-coverage-incomplete');
  const manifest = f.manifest('eslint');
  manifest.configDigest = hash('changed eslint configuration');
  write(path.join(f.root, 'reports/eslint.manifest.json'), manifest);
  const unverified = f.check(['--compare', path.join(f.out, 'findings.json'), '--new-only', '--fail-on', 'never'], 2);
  assert.equal(unverified.diagnostics[0].code, 'external/comparison-unverified');
});

test('external workflow: evaluateGraph validates combined findings and records checked sources even for valid empty reports', (t) => {
  const f = fixture(t);
  const config = loadConfig(f.configFile);
  const { facts } = extractFacts(f.root, { language: 'ts', config });
  const graph = buildGraph(facts, config);
  const findings = evaluateGraph(graph, config, facts, { root: f.root });
  assert.deepEqual(schemaErrors('findings', findings), []);
  assert.equal(findings.diagnostics.length, 2);
  assert.deepEqual([findings.summary.errors, findings.summary.warnings, findings.summary.info], [1, 1, 0]);
  assert.deepEqual(findings.externalEvidence.map((file) => file.path), ['app/worker.py']);
  assert.ok(findings.analysis.external.every((source) => source.binding === 'verified' && source.coverage.complete));
  assert.deepEqual(evaluateGraph(graph, config, facts, { root: f.root }).diagnostics.map((d) => d.id), findings.diagnostics.map((d) => d.id), 're-reading a report replaces its result rather than appending duplicates');
  for (const tool of ['eslint', 'ruff']) write(path.join(f.root, `reports/${tool}.json`), []);
  const empty = evaluateGraph(graph, config, facts, { root: f.root });
  assert.deepEqual(schemaErrors('findings', empty), []);
  assert.equal(empty.diagnostics.length, 0);
  for (const code of ['conventions/eslint', 'conventions/ruff']) {
    assert.ok(empty.rules.includes(code), `${code} ran even though it found no issue`);
    assert.equal(empty.analysis.ruleVersions[code], 1);
  }
  const checked = f.check(['--out', f.out]);
  assert.equal(checked.counts.findings, 0);
  assert.equal(checked.coverage.external.length, 2);
  assert.equal(read(path.join(f.out, 'overview.json')).coverage.rules.run.includes('conventions/ruff'), true);
  assert.match(formatText(checked), /External project-eslint: .*coverage complete \(1 declared file\).*source binding verified/);
  assert.doesNotMatch(formatText(checked), /do not establish a clean scan/);

  delete f.config.external.sources[0].manifest;
  write(f.configFile, f.config);
  const partial = f.manifest('ruff');
  partial.scope.complete = false;
  write(path.join(f.root, 'reports/ruff.manifest.json'), partial);
  const uncertain = f.check();
  assert.equal(uncertain.counts.findings, 0, 'an empty imported report keeps its coverage limitations');
  assert.match(formatText(uncertain), /External project-eslint: .*coverage unknown .*source binding unverified/);
  assert.match(formatText(uncertain), /External project-ruff: .*coverage incomplete .*source binding verified/);
  assert.match(formatText(uncertain), /Empty external reports .*do not establish a clean scan/);
  for (const external of [false, 0, '']) assert.throws(
    () => evaluateGraph(graph, { ...config, external }, facts, { root: f.root }),
    (error) => error.diagnostics?.[0]?.code === 'external/config-invalid',
    'malformed external configuration must not silently disable the import',
  );
});

test('verified ESLint comparison keeps existing locations and gates a genuinely new repeated warning', async (t) => {
  const f = fixture(t);
  const block = '{ const unused = 1; }\n';
  const gap = `// ${'separator '.repeat(16)}\n`;
  const original = block + gap + block;
  const file = path.join(f.root, 'src/main.ts');
  const report = path.join(f.root, 'reports/eslint.json');
  const manifest = path.join(f.root, 'reports/eslint.manifest.json');
  const writeEslint = (source, lines) => {
    fs.writeFileSync(file, source);
    write(report, [{ filePath: 'src/main.ts', messages: lines.map(line => ({
      ruleId: 'no-unused-vars', severity: 1, message: "'unused' is assigned a value but never used.",
      line, column: 9, endLine: line, endColumn: 15,
    })) }]);
    write(manifest, f.manifest('eslint'));
  };
  writeEslint(original, [1, 3]);
  await f.prepareComparison();
  const compare = ['--compare', path.join(f.out, 'findings.json'), '--new-only', '--fail-on', 'warning'];

  fs.writeFileSync(file, original + '\n');
  assert.equal(f.check(compare, 2).diagnostics[0].code, 'external/comparison-unverified');
  writeEslint(original + '\n', [1, 3]);
  const blank = f.check(compare);
  assert.equal(blank.review.comparison.new, 0);
  assert.equal(blank.review.comparison.notDetected, 0);

  writeEslint(original + gap + block, [1, 3, 5]);
  const afterOut = path.join(f.dir, 'repeated');
  const repeated = f.check([...compare, '--out', afterOut], 1);
  assert.equal(repeated.review.comparison.new, 1);
  assert.equal(repeated.review.comparison.notDetected, 0);
  assert.deepEqual(repeated.gate.failing.map(item => item.where), ['src/main.ts:5']);

  // Older ESLint snapshots have stable IDs but no line fingerprints. Retain
  // ID matching even when the new report has enough data to pair by position.
  const legacy = read(path.join(f.out, 'findings.json'));
  for (const finding of legacy.diagnostics) if (finding.external) delete finding.external.comparisonLineSha256;
  const legacyPath = path.join(f.dir, 'legacy-findings.json');
  write(legacyPath, legacy);
  const legacyOut = path.join(f.dir, 'legacy-comparison');
  f.check(['--compare', legacyPath, '--out', legacyOut, '--fail-on', 'never']);
  const legacyReview = read(path.join(legacyOut, 'review.json'));
  const oldIds = new Set(legacy.diagnostics.map(finding => finding.id));
  const current = read(path.join(legacyOut, 'findings.json')).diagnostics;
  assert.equal(legacyReview.comparison.comparable, true);
  assert.ok(current.some(finding => oldIds.has(finding.id)));
  assert.ok(current.some(finding => !oldIds.has(finding.id)));
  assert.deepEqual(current.filter(finding => legacyReview.findings[finding.id].since === 'new').map(finding => finding.id),
    current.filter(finding => !oldIds.has(finding.id)).map(finding => finding.id));
});

test('verified ESLint comparison keeps a warning on an empty line after a nearby edit', async (t) => {
  const f = fixture(t);
  const writeEslint = (source) => {
    fs.writeFileSync(path.join(f.root, 'src/main.ts'), source);
    write(path.join(f.root, 'reports/eslint.json'), [{ filePath: 'src/main.ts', messages: [{
      ruleId: 'no-multiple-empty-lines', severity: 1, message: 'More than 1 blank line not allowed.', line: 3, column: 1,
    }] }]);
    write(path.join(f.root, 'reports/eslint.manifest.json'), f.manifest('eslint'));
  };
  writeEslint('export const first = 1;\n\n\nexport const last = 2;\n');
  await f.prepareComparison();
  writeEslint('export const first = 1;\n\n\n\nexport const last = 2;\n');
  const out = path.join(f.dir, 'empty-line-comparison');
  const previous = path.join(f.out, 'findings.json');
  const result = f.check(['--compare', previous, '--new-only', '--fail-on', 'warning', '--out', out]);
  const warning = data => data.diagnostics.find(finding => finding.external?.ruleId === 'no-multiple-empty-lines');
  const before = warning(read(previous));
  const after = warning(read(path.join(out, 'findings.json')));
  assert.notEqual(after.id, before.id, 'exercise comparison after the context ID changes');
  assert.equal(after.external.comparisonLineSha256, hash(''));
  assert.equal(result.review.comparison.new, 0);
  assert.equal(result.review.comparison.notDetected, 0);
});

test('external workflow: warning defaults preserve CLI gates and require re-review when the source policy changes', (t) => {
  const f = fixture(t);
  write(path.join(f.root, 'reports/ruff.json'), []);
  const sourceOut = path.join(f.dir, 'source-policy');
  f.check(['--out', sourceOut, '--fail-on', 'error'], 1);
  const before = read(path.join(sourceOut, 'findings.json'));
  const original = before.diagnostics[0];
  assert.equal(original.severity, 'error');
  f.check(['--baseline', f.baseline, '--accept', original.id, '--reason', 'Reviewed under explicit source severity.']);
  const baselineBefore = read(f.baseline);

  delete f.config.external.severity;
  write(f.configFile, f.config);
  const normal = f.check(['--out', f.out], 1);
  assert.deepEqual([normal.counts.error, normal.counts.warning], [0, 1], 'default fail-on warning still fails an open capped diagnostic');
  const after = read(path.join(f.out, 'findings.json'));
  assert.equal(after.diagnostics[0].severity, 'warning');
  assert.equal(after.diagnostics[0].external.originalSeverity, 2);
  assert.equal(after.diagnostics[0].id, original.id);
  assert.deepEqual(after.diagnostics[0].evidenceDigest, original.evidenceDigest);
  assert.ok(after.analysis.external.every(source => source.severityPolicy === 'warning'));
  const errorGate = f.check(['--out', f.out, '--baseline', f.baseline, '--compare', path.join(sourceOut, 'findings.json'), '--fail-on', 'error']);
  assert.equal(errorGate.counts.warning, 1, 'the error gate passes despite the warning that still needs review');
  const reviewed = read(path.join(f.out, 'review.json'));
  assert.equal(reviewed.findings[original.id].status, 'accepted-changed');
  assert.equal(reviewed.findings[original.id].since, 'evidence-changed');
  assert.equal(reviewed.comparison.comparable, false);
  assert.ok(reviewed.comparison.reasons.some(reason => reason.code === 'external-import-settings-changed'));
  assert.deepEqual(reviewed.comparison.notDetected, []);
  assert.deepEqual(read(f.baseline), baselineBefore, 'changing the default never silently rewrites acceptance');
  const refused = f.check(['--baseline', f.baseline, '--compare', path.join(sourceOut, 'findings.json'), '--new-only'], 2);
  assert.equal(refused.diagnostics[0].code, 'external/comparison-unverified');

  for (const [input, code] of [['{', 'external/input-not-json'], [{}, 'external/report-invalid'], [null, 'external/input-unreadable']]) {
    const reportFile = path.join(f.root, 'reports/eslint.json');
    if (input === null) fs.rmSync(reportFile);
    else if (typeof input === 'string') fs.writeFileSync(reportFile, input);
    else write(reportFile, input);
    const failed = f.check([], 2);
    assert.equal(failed.diagnostics[0].code, code, 'input failures remain analysis errors under the warning default');
  }
});

test('external workflow: check, task, explicit acceptance, revocation and changed source share one captured result', (t) => {
  const f = fixture(t);
  const first = f.check(['--out', f.out], 1);
  assert.equal(first.counts.findings, 2);
  const findings = read(path.join(f.out, 'findings.json'));
  assert.deepEqual(schemaErrors('findings', findings), []);
  const ruff = findings.diagnostics.find((d) => d.code === 'conventions/ruff');
  const eslint = findings.diagnostics.find((d) => d.code === 'conventions/eslint');
  const exported = path.join(f.dir, 'task.json');
  assert.equal(f.cli(TASK, [f.out, '--finding', ruff.id, '--root', f.root, '--format', 'json', '--out', exported, '--require-valid']).evidence, 'valid');
  const task = read(exported);
  assert.equal(task.findings[0].external.ruleId, 'F401');
  assert.match(task.locations[0].excerpt.segments[0].lines.join('\n'), /import os/);
  assert.match(task.verification.commands[0].command, /^ruff check/);

  f.check(['--baseline', f.baseline, '--accept', eslint.id], 2);
  f.check(['--baseline', f.baseline, '--accept', eslint.id, '--reason', 'Reviewed the existing convention in this integration fixture.']);
  const oneAccepted = f.check(['--out', f.out, '--baseline', f.baseline], 1);
  assert.equal(oneAccepted.counts.accepted, 1);
  assert.match(formatText(oneAccepted), /accepted error is still present: .*the finding remains/);
  const baselineBefore = fs.readFileSync(f.baseline, 'utf8');
  assert.equal(f.check(['--baseline', f.baseline, '--update-baseline'], 2).diagnostics[0].code, 'baseline/reason-required');
  assert.equal(fs.readFileSync(f.baseline, 'utf8'), baselineBefore);
  f.check(['--baseline', f.baseline, '--update-baseline', '--reason', 'Reviewed both source claims; retain until follow-up.']);
  const accepted = f.check(['--out', f.out, '--baseline', f.baseline]);
  assert.equal(accepted.counts.accepted, 2);
  assert.ok(read(f.baseline).accepted.every((entry) => /^[0-9a-f]{64}$/.test(entry.externalReviewDigest)));

  fs.rmSync(path.join(f.root, 'reports/ruff.json'));
  f.check(['--baseline', f.baseline, '--revoke', ruff.id]);
  assert.deepEqual(read(f.baseline).accepted.map((entry) => entry.id), [eslint.id], 'revocation works without a readable report or a new scan');
  write(path.join(f.root, 'reports/ruff.json'), f.reports.ruff);
  f.check(['--baseline', f.baseline, '--accept', ruff.id, '--reason', 'Reviewed this source claim again.']);
  fs.appendFileSync(path.join(f.root, 'app/worker.py'), '# later code changed, outside the matching anchor\n');
  const changed = f.check(['--out', f.out, '--baseline', f.baseline], 1);
  assert.equal(changed.review.baseline.changed, 1);
  const current = read(path.join(f.out, 'findings.json')).diagnostics.find((d) => d.code === 'conventions/ruff');
  assert.equal(current.id, ruff.id, 'a source change away from the location does not turn the same source claim into a new issue');
  assert.equal(current.external.binding, 'changed');
  assert.equal(read(path.join(f.out, 'review.json')).findings[ruff.id].status, 'accepted-changed');
  assert.equal(f.cli(TASK, ['--verify', exported, '--root', f.root, '--require-valid'], 1).evidence, 'changed');
});

test('external workflow: fresh empty reports remain comparable; removing a source cannot pass new-only gating', (t) => {
  const f = fixture(t);
  f.check(['--out', f.out], 1);
  const previous = path.join(f.out, 'findings.json');
  for (const tool of ['eslint', 'ruff']) write(path.join(f.root, `reports/${tool}.json`), []);
  const next = path.join(f.dir, 'empty');
  const empty = f.check(['--out', next, '--compare', previous, '--new-only']);
  assert.equal(empty.review.comparison.comparable, true, 'changing report content is expected and is not a tool/configuration change');
  const comparison = read(path.join(next, 'review.json')).comparison;
  assert.equal(comparison.notDetected.length, 2);
  assert.ok(comparison.notDetected.every((item) => !item.likelyCause), 'declared external scan scope covers a file even when no current finding needs its supplemental capture');
  f.config.external.sources = f.config.external.sources.filter((source) => source.format !== 'ruff');
  write(f.configFile, f.config);
  const missing = f.check(['--compare', previous, '--new-only'], 2);
  assert.equal(missing.diagnostics[0].code, 'external/comparison-unverified');
  assert.ok(missing.diagnostics[0].evidence.reasons.some((reason) => reason.code === 'external-source-missing' && reason.sourceId === 'project-ruff'));
});

test('external workflow: serve keeps the last complete analysis and tasks after malformed or missing native reports', { skip: !ARCHIFY_AVAILABLE && 'needs an Archify checkout' }, async (t) => {
  const f = fixture(t);
  const ir = path.join(f.dir, 'input.architecture.json');
  write(ir, {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'External import workflow', output: 'architecture.html', quality_profile: 'standard' },
    components: [{ id: 'app', type: 'backend', label: 'App', pos: [40, 40], size: [170, 64] }], connections: [],
  });
  const out = path.join(f.dir, 'view');
  const view = await startAnalysisView([f.root, '--ir', ir, '--out', out, ...f.args]);
  t.after(() => new Promise((resolve) => { view.server.close(resolve); view.server.closeAllConnections?.(); }));
  const headers = { Origin: view.url, 'X-Analysis-Token': view.token, 'Content-Type': 'application/json' };
  const analyze = (refresh = false) => fetch(`${view.url}/analyze`, { method: 'POST', headers: { ...headers, ...(refresh ? { 'X-Analysis-Refresh': '1' } : {}) } });
  const initial = await analyze();
  const html = await initial.text();
  assert.equal(initial.status, 200, html);
  const findingsFile = path.join(out, 'analysis/findings.json');
  const saved = fs.readFileSync(findingsFile, 'utf8');
  const findings = JSON.parse(saved);
  const ruff = findings.diagnostics.find((d) => d.code === 'conventions/ruff');
  assert.ok(ruff, 'the page path imports the same external sources as the CLI');
  const payload = JSON.parse(html.match(/id="bauify-analysis">([\s\S]*?)<\/script>/)[1]);
  assert.ok(payload.findings.some((finding) => finding.id === ruff.id));
  for (const [breakReport, expected] of [
    [() => fs.writeFileSync(path.join(f.root, 'reports/ruff.json'), '{broken'), 'external/input-not-json'],
    [() => fs.rmSync(path.join(f.root, 'reports/ruff.json')), 'external/input-unreadable'],
  ]) {
    breakReport();
    const failed = await analyze(true);
    assert.equal(failed.status, 500);
    assert.equal((await failed.json()).diagnostics[0].code, expected);
    assert.equal(fs.readFileSync(findingsFile, 'utf8'), saved);
    assert.equal(fs.readFileSync(path.join(out, 'analysis/repo.analysis.html'), 'utf8'), html);
    assert.equal(fs.existsSync(path.join(out, '.archify-analysis.lock')), false, 'the failed run releases its staging directory');
    const response = await fetch(`${view.url}/task`, { method: 'POST', headers, body: JSON.stringify({ ids: [ruff.id] }) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).task.findings[0].external.ruleId, 'F401');
  }
  write(path.join(f.root, 'reports/ruff.json'), []);
  const recovered = await analyze(true);
  assert.equal(recovered.status, 200, await recovered.text());
  assert.equal(read(findingsFile).diagnostics.some((d) => d.code === 'conventions/ruff'), false);
  const stale = await fetch(`${view.url}/task`, { method: 'POST', headers, body: JSON.stringify({ ids: [ruff.id] }) });
  assert.equal(stale.status, 422, 'a retired source result cannot be exported as a current task');
});

test('tasks with imported ESLint output require a fresh report without requiring a comparable comparison', (t) => {
  const f = fixture(t);
  fs.appendFileSync(path.join(f.root, 'src/main.ts'), 'import "./other";\n');
  fs.writeFileSync(path.join(f.root, 'src/other.ts'), 'import "./main";\n');
  write(path.join(f.root, 'reports/eslint.manifest.json'), f.manifest('eslint'));
  f.config.ignore = f.config.ignore.filter(code => code !== 'coupling/import-cycle');
  write(f.configFile, f.config);
  const config = loadConfig(f.configFile);
  const { facts } = extractFacts(f.root, { language: 'ts', config });
  const findings = evaluateGraph(buildGraph(facts, config), config, facts, { root: f.root });
  const native = findings.diagnostics.find(d => d.code === 'coupling/import-cycle');
  const externalId = findings.diagnostics.find(d => d.code === 'conventions/eslint').id;
  assert.ok(native, 'fixture produces a native import cycle');
  for (const ids of [[externalId], [native.id, externalId], [native.id]]) {
    const task = buildTask({ findings, facts, ids });
    assert.match(task.toConfirm.join(' '), /producer command and output path/);
    assert.match(task.acceptance.join(' '), /disappearance alone is not proof/i);
    assert.match(task.acceptance.join(' '), /verify that no new finding appears in the files changed/);
    assert.match(task.acceptance.join(' '), /If the comparison is limited, check the previous findings, fresh reports and current source directly before treating this criterion as met/);
    assert.doesNotMatch(task.acceptance.join(' '), /is marked comparable/);
    assert.match(task.verification.reanalyze.purpose, /does not run the external tools/);
    assert.match(task.verification.reanalyze.purpose, /Verify no new finding appears in changed files/);
  }
  const nativeOnly = buildTask({ findings, facts, ids: [native.id] });
  const mixed = buildTask({ findings, facts, ids: [native.id, externalId] });
  assert.match(renderTaskMarkdown(nativeOnly), /project-eslint .* from reports\/eslint\.json/);
  assert.match(renderTaskMarkdown(nativeOnly), /project-ruff .* from reports\/ruff\.json/);
  assert.equal(nativeOnly.source.external, undefined, 'run-level sources are replay context, not evidence for the selected finding');
  assert.deepEqual(nativeOnly.verification.commands, [], 'commands from unselected sources are not exported');
  assert.match(renderTaskMarkdown(mixed), /project-ruff .* from reports\/ruff\.json/);
  assert.deepEqual(mixed.source.external.map(s => s.id), ['project-eslint']);
  assert.deepEqual(mixed.verification.commands.map(c => c.source), ['external source manifest: project-eslint']);
  const imported = findings.analysis.external.map(source => ({ ...source,
    tool: 'untrusted-tool-marker', toolVersion: 'untrusted-version-marker',
    ...(source.format === 'ruff' ? { reportFile: 'reports/ruff.json\nuntrusted-path-marker' } : {}),
  }));
  const untrusted = buildTask({ findings: { ...findings, analysis: { ...findings.analysis, external: imported } }, facts, ids: [native.id] });
  const exported = renderTaskMarkdown(untrusted);
  assert.match(exported, /project-eslint .* from .*reports\/eslint\.json/);
  assert.match(exported, /project-ruff/);
  assert.doesNotMatch(exported, /untrusted-(?:tool|version|path)-marker/);
  const rustFacts = { ...facts, repository: { ...facts.repository, language: 'rust' } };
  const rust = buildTask({ findings, facts: rustFacts, ids: [native.id] });
  assert.match(rust.acceptance.join(' '), /intentionally retained structural cycle/);
  assert.match(rust.verification.reanalyze.purpose, /refresh the external reports/);
  const plain = buildTask({ findings: { ...findings, analysis: { ...findings.analysis, external: [] } }, facts, ids: [native.id] });
  assert.match(plain.acceptance.join(' '), /comparison is marked comparable/);
  assert.doesNotMatch(plain.verification.reanalyze.purpose, /external reports/);
});
