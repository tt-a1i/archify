import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = readFileSync(path.join(here, '..', 'archify', 'SKILL.md'), 'utf8');
const delivery = readFileSync(path.join(here, '..', 'archify', 'references', 'delivery-contract.md'), 'utf8');
const schemaReadme = readFileSync(path.join(here, '..', 'archify', 'schemas', 'README.md'), 'utf8');

// Scope instructions to the section an agent actually follows. Ignore line wrapping.
function section(title) {
  const text = delivery.split(/^## /m).find(block => block.split('\n', 1)[0].trim() === title);
  assert.ok(text, 'missing delivery section: ' + title);
  return text.replace(/\s+/g, ' ');
}

const finalizeSection = section('Validate and deliver');
const browserSection = section('Automated browser evidence');
const perceptualReviewSection = section('Perceptual review');
const capture = section('Optional capture evidence');

test('delivery routes reach the commands and decisions needed at handoff', () => {
  for (const [title, markers] of [
    ['Failed finalize and candidate repair', ['--candidate-sha256', 'candidateFrozen: true', 'nextAction.arguments',
      '--quality standard', '--quality showcase', '--repo-root', '--out-dir', 'restore-failed']],
    ['Batch delivery', ['physical directory', 'delivery/concurrent-attempt']],
    ['Architecture Diagnosis offer', ['codeAnalysisOffer', 'start.argv', 'dependencies', 'diagramButton']],
    ['Sequence width review', ['inspect-sequence-width', 'meta.column_fit', '--out-dir <folder>/width-restore']],
    ['Optional capture evidence', ['visual-check <output.html> --summary --require-provenance']],
    ['Optional opening', ['--open', 'open.status']],
  ]) {
    const anchor = title.toLowerCase().replaceAll(' ', '-');
    assert.ok(skill.includes('references/delivery-contract.md#' + anchor), anchor);
    const instructions = section(title);
    for (const marker of markers) assert.ok(instructions.includes(marker), title + ' needs ' + marker);
  }
  assert.match(section('Batch delivery'), /serialize complete `finalize` and `deliver`/i);
  assert.match(section('Architecture Diagnosis offer'), /only after the user agrees/i);
  assert.match(section('Sequence width review'), /only when .*authorized.*restore the candidate/i);
});

test('portable authored output is checked even with a native CLI override', () => {
  const paths = section('Output path contracts');
  assert.match(paths, /`meta\.output`.*portable POSIX-relative/i);
  assert.match(paths, /CLI output arguments.*native syntax/i);
  assert.match(paths, /explicit CLI output does not hide an invalid durable `meta\.output`/i);
  for (const code of ['output/cli-extension', 'output/cli-resolved-extension']) assert.ok(paths.includes(code));
  assert.match(schemaReadme, /portableOutputPath[\s\S]*delivery-contract\.md#output-path-contracts/);
});

test('directory lock recovery preserves the journal, provenance and artifact', () => {
  for (const file of ['.archify-delivery-lock.json', '<output-stem>.delivery-lock.json',
    '<output-stem>.delivery-pending.json', '<output-stem>.delivery.json']) {
    assert.ok(finalizeSection.includes(file), file);
  }
  for (const code of ['concurrent-attempt', 'lock-invalid', 'lock-stale', 'ownership-lost', 'lock-release']) {
    assert.ok(finalizeSection.includes('delivery/' + code), code);
  }
  assert.match(finalizeSection, /confirm that no active delivery owns it.*remove only the reported lock/i);
  assert.match(finalizeSection, /do not remove an artifact, current provenance, or pending journal/i);
});

test('candidate repair preserves the declared quality profile when rerunning finalize', () => {
  const repair = delivery.split(/^## /m).find(block => block.split('\n', 1)[0].trim() === 'Failed finalize and candidate repair') ?? '';
  const rerun = (repair
    .split(/(?:\r?\n\s*\r?\n|\r?\n(?=\d+\.\s))/)
    .find(item => /rerun the complete `finalize`/i.test(item)) ?? '')
    .replace(/\s+/g, ' ');
  assert.match(rerun, /same effective quality/i);
  assert.match(rerun, /`--quality standard`[\s\S]*`--quality showcase`/);
  assert.match(rerun, /`meta\.quality_profile`/);
  assert.doesNotMatch(rerun, /rerun the complete `finalize`[^.]*`--quality showcase`/i);
});

test('ordinary handoff uses one deterministic finalizer without image capability', () => {
  const handoffStart = skill.indexOf('## Existing candidate handoff');
  const authoringStart = skill.indexOf('## Native diagram authoring');
  assert.ok(handoffStart >= 0, 'existing candidate handoff section exists');
  assert.ok(authoringStart > handoffStart, 'handoff precedes native diagram authoring');
  const frozen = skill.slice(handoffStart, authoringStart).replace(/\s+/g, ' ');
  assert.match(frozen, /`finalize` first.*--candidate-sha256 <digest>/);
  assert.match(frozen, /unchanged even on failure/i);
  assert.match(frozen, /only if authorized.*separate editable copy.*without the old digest/i);
  assert.match(frozen, /visual review recommendation/i);

  const command = 'archify.mjs finalize <type> <candidate.json> <output.html> --quality showcase --json';
  assert.ok(skill.slice(authoringStart).includes(command));
  assert.ok(finalizeSection.includes(command));
  assert.doesNotMatch(skill, /node bin\/archify\.mjs deliver <type> <candidate\.json> <output\.html>/);
  assert.match(finalizeSection, /stops at the first failed or skipped stage/i);
  for (const field of ['<output-stem>.finalize.json', '<output-stem>.finalize-summary.json',
    '--receipt <path.json>', 'visualReview: "not-requested"']) {
    assert.ok(finalizeSection.includes(field), field);
  }
});

test('required browser evidence stays deterministic and capture-free', () => {
  assert.match(browserSection, /browser-check <output\.html> --json --require-provenance/);
  assert.match(browserSection, /1440×900, 1600×1000, 1920×1080, and\s+2048×1320/);
  assert.match(browserSection, /creates one\s+`<output-stem>\.browser-check\.json` receipt and no screenshots or contact sheet/i);
  assert.match(browserSection, /visualReview: "not-requested"/);
  assert.match(browserSection, /Reader must reach its readable width/i);
  assert.match(browserSection, /Architecture with an explicit `meta.viewBox`[\s\S]*data-reader-fit="authored-height"/);
  assert.match(browserSection, /explicit viewBoxes in other modes[\s\S]*remain failures/);
});

test('delivery, browser evidence, capture evidence, and perceptual review remain distinct', () => {
  assert.match(skill, /distinguish artifact checks, browser evidence, captures, and\s+actual perceptual review/i);
  assert.match(finalizeSection, /`deliver`.*deterministic artifact checks/i);
  assert.match(capture, /visualReview: "pending"/);
  assert.match(finalizeSection, /never claim that the deterministic receipt includes browser or perceptual review evidence/i);
});

test('strict provenance succeeds before either browser command', () => {
  assert.match(finalizeSection, /check --require-provenance`, then `browser-check --require-provenance/);
  assert.match(finalizeSection, /strict `check` after `deliver` exits zero.*`browser-check` or optional `visual-check` only after that strict check exits zero/i);
  assert.match(skill, /`deliver` → strict provenance `check` → `browser-check`/);
  assert.match(skill, /captures require strict provenance/);
});

test('perceptual review is optional for fresh architectures and available for visual diagnosis', () => {
  assert.match(perceptualReviewSection, /visual_review: not_requested/);
  assert.match(perceptualReviewSection, /Ordinary generation does not require screenshots/);
  assert.match(skill, /Perceptual review is optional for ordinary generation/);
  assert.match(perceptualReviewSection, /user explicitly requests an aesthetic or visual review/i);
  assert.match(perceptualReviewSection, /template, renderer, or Viewer change/i);
  assert.match(perceptualReviewSection, /novel layout or browser diagnostic leaves low confidence/i);
  assert.match(perceptualReviewSection, /sampled audit or dogfood/i);
  assert.match(perceptualReviewSection, /run `visual-check`[\s\S]*contact sheet/i);
  assert.match(perceptualReviewSection, /never exceed two focused correction rounds/i);
  assert.match(perceptualReviewSection, /Never report\s+`visual_review: passed` without inspecting/i);
  assert.match(skill.replace(/\s+/g, ' '), /Inspect captures before claiming visual quality.*automated when perceptual review has not occurred/);
  assert.match(perceptualReviewSection, /visual_review: skipped \(image reader unavailable\)[\s\S]*requested or triggered review could not run/i);
  assert.match(perceptualReviewSection, /visualReviewRecommendation/);
  assert.match(delivery, /Open the HTML contact sheet in a browser or inspect the viewport PNGs/i);
});

test('handoff browser evidence mirrors only browser-check outcomes', () => {
  assert.match(browserSection, /`browser_evidence`[\s\S]*records only the outcome of this automated\s+command/i);
  assert.match(browserSection, /`passed`[\s\S]*exit 0[\s\S]*receipt `status: "pass"`/i);
  assert.match(browserSection, /`failed`[\s\S]*exit 1[\s\S]*receipt `status: "fail"`/i);
  assert.match(browserSection, /`skipped`[\s\S]*exit 2[\s\S]*receipt `status: "skipped"`/i);
  assert.match(browserSection, /Runtime failures[\s\S]*must not be normalized to\s+`skipped`/i);
  assert.match(delivery, /Derive `browser_evidence` only from the latest artifact-bound `browser-check`\s+receipt/i);
  assert.match(delivery, /visual_review: not_requested\|passed\|skipped \(image reader unavailable\)\|failed/);
});

// visual-check.test.mjs exercises slot races and publication. Here protect the
// ownership decision and retry instructions available to the agent.
test('capture conflicts preserve unowned evidence even when inspection cannot run', () => {
  assert.match(capture, /viewer\/evidence-path-conflict/);
  assert.match(capture, /receipt proves ownership.*byte count and SHA-256 digest/i);
  assert.match(capture, /Chrome is unavailable or provenance fails.*never delete unowned evidence/i);
  assert.match(section('A new candidate at an existing output path'), /fresh evidence directory.*--out-dir/);
});

test('recovery distinguishes failed publication from a successful handoff', () => {
  for (const marker of ['archify.mjs deliver <type>', 'output/target-hardlinked',
    'delivery/provenance-hardlink-unsupported', 'provenance: "unrecorded"',
    'publication-recovery-v1.json', 'node bin/recover-output.mjs /absolute/path/to/.archify-remove-<id> --json']) {
    assert.ok(finalizeSection.includes(marker), marker);
  }
  assert.match(finalizeSection, /only replaces the target after all artifact checks pass/i);
  assert.match(finalizeSection, /public path absent.*stop concurrent writers/i);
  assert.match(finalizeSection, /journal.*checkers then fail closed/i);
  assert.match(section('Recovering a failed comparison'), /delta\/commit-rollback-failed.*recoveryDirectory.*recoveryFiles/);
});

test('skill keeps optional opening behind the verified commit and outside automation', () => {
  const opening = section('Optional opening');
  assert.match(opening, /Add `--open` only when the user wants an immediate local preview/);
  assert.match(opening, /runs after[\s\S]*verified pair commit[\s\S]*journal has been removed/i);
  assert.match(opening, /journal has been removed[\s\S]*delivery lock has been released successfully/i);
  assert.match(opening, /Keep it off for CI, unattended agents, and non-interactive\s+environments/i);
  assert.match(delivery, /never invokes an opener/);
});
