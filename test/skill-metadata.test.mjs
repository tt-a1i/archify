import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.join(here, '..', 'archify');
const skill = readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
const defaults = readFileSync(path.join(skillRoot, 'references', 'authoring-defaults.md'), 'utf8');
const updateAwareness = readFileSync(path.join(skillRoot, 'references', 'update-awareness.md'), 'utf8');
const authoringContract = readFileSync(path.join(skillRoot, 'references', 'authoring-contract.md'), 'utf8');
const repositoryAuthoring = readFileSync(path.join(skillRoot, 'references', 'repository-authoring.md'), 'utf8');
const explainerAuthoring = readFileSync(path.join(skillRoot, 'references', 'explainer-authoring.md'), 'utf8');
const repositoryRoot = path.join(skillRoot, '..');
const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
const companionRoot = path.join(repositoryRoot, 'archify-pr');
const companionSkill = readFileSync(path.join(companionRoot, 'SKILL.md'), 'utf8');
const companionFrontmatter = companionSkill.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);

test('skill description is portable across 1024-character runtimes and remains searchable', () => {
  assert.ok(frontmatter, 'SKILL.md must start with YAML frontmatter');
  const metadata = parse(frontmatter[1]);
  assert.equal(metadata.name, 'archify');
  const description = metadata.description;
  assert.equal(typeof description, 'string', 'frontmatter description must be a YAML string');
  assert.ok(description.trim(), 'frontmatter must include a nonempty description');
  assert.ok(description.length <= 1024, `description is ${description.length} characters; maximum is 1024`);
  assert.ok(Buffer.byteLength(description, 'utf8') <= 1024, 'description must also fit a 1024-byte runtime limit');

  for (const trigger of ['architecture', 'workflow', 'sequence', 'data-flow', 'lifecycle', 'Mermaid', 'WebM', 'video']) {
    assert.match(description, new RegExp(`\\b${trigger}\\b`, 'i'), `description must retain the ${trigger} trigger`);
  }
  assert.match(description, /standalone HTML/i);
  assert.match(description, /\brepository evidence\b/i);
  assert.match(description, /\bNot for dashboards\./i);
  assert.match(description, /Use when/i);
});

test('literal packaged-skill path references resolve inside the installed skill root', () => {
  const references = [...skill.matchAll(/`((?:assets|bin|examples|explainer|recipes|references|renderers|schemas|scripts)\/[^`\s]+)`/g)]
    .map((match) => match[1])
    .filter((reference) => !/[<>{}*\[\]]/.test(reference));

  assert.ok(references.length > 0, 'expected literal packaged-skill references');
  for (const reference of new Set(references)) {
    assert.equal(existsSync(path.join(skillRoot, reference)), true, `SKILL.md references missing packaged path ${reference}`);
  }
});

test('Architecture examples in the Type router leave placement and routing automatic', () => {
  const router = skill.split(/^## Type router\r?$/m)[1]?.split(/^## /m)[0] ?? '';
  const row = router.match(/^\|\s*`architecture`\s*\|.*$/m)?.[0] ?? '';
  const examples = new Set(row.match(/examples\/[^\s`|]+\.json/g));
  assert.ok(examples.size >= 2, 'expected system and deployment examples in the Architecture row');

  for (const file of examples) {
    const diagram = JSON.parse(readFileSync(path.join(skillRoot, file), 'utf8'));
    assert.equal(diagram.diagram_type, 'architecture', file);
    assert.deepEqual(diagram.layout, { mode: 'auto' }, file);
    function assertOmitted(object, fields) {
      for (const field of fields) assert.ok(!Object.hasOwn(object, field), `${file} must omit ${field}`);
    }
    assertOmitted(diagram.meta, ['viewBox', 'animation', 'visual_preset', 'subtitle']);
    for (const node of diagram.components) assertOmitted(node, ['pos', 'row', 'col', 'size']);
    for (const boundary of diagram.boundaries ?? []) assertOmitted(boundary, ['pad']);
    for (const edge of diagram.connections ?? []) {
      assertOmitted(edge, [
        'fromSide', 'toSide', 'route', 'via', 'channelX', 'channelY',
        'labelAt', 'labelDx', 'labelDy', 'labelSegment',
      ]);
    }
  }
});

test('main skill stays a bounded authoring router with progressive references', () => {
  const lines = skill.trimEnd().split('\n');
  assert.ok(lines.length <= 160, `SKILL.md is ${lines.length} lines; keep the entrypoint at 160 or fewer`);
  for (const reference of [
    'references/authoring-contract.md',
    'references/viewer-runtime.md',
    'references/delivery-contract.md',
  ]) {
    assert.match(skill, new RegExp(reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(existsSync(path.join(skillRoot, reference)), true, `${reference} must ship with the skill`);
  }
});

test('update awareness is notification-only and never replaces the requested workflow', () => {
  assert.match(skill + updateAwareness, /`finalize` and standalone `deliver` include `update`/);
  assert.match(skill + updateAwareness, /`update\.noticeRequired`[\s\S]*final response/i);
  assert.match(skill + updateAwareness, /several diagrams[\s\S]*once in the final response/i);
  assert.match(skill + updateAwareness, /information, not permission/i);
  assert.match(skill, /Snooze or ignore a reminder only when the user explicitly asks/);
  assert.match(updateAwareness, /explicitly asks to pause or stop[\s\S]*--snooze "<eventKey>"[\s\S]*--ignore "<eventKey>"[\s\S]*Never run them on your own initiative/);
  assert.match(updateAwareness, /Keep the installed version unchanged/i);
  assert.doesNotMatch(skill, /npx skills update|gh skill update/i);
});

test('language behavior stays within the bounded locale contract', () => {
  assert.match(defaults, /one primary authored language/);
  assert.match(defaults, /user's choice or the request\/conversation/);
  assert.match(defaults, /`en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, and `pt-BR` select a bundled Viewer catalog/);
  assert.match(defaults, /meta\.translations/);
  assert.match(defaults, /exact product, code, protocol, command, API, and environment names/);
  assert.match(defaults, /Language consistency\]\(authoring-contract\.md#language-consistency\)/);
  assert.match(authoringContract, /`meta\.locale` controls only renderer-owned reader surfaces/);
  assert.match(authoringContract, /valid\s+`meta\.translations` value → the selected bundled catalog → English/);
  assert.match(authoringContract, /supply only the keys whose wording the diagram needs to change/);
  assert.match(authoringContract, /For a language without a bundled catalog, supply the catalog here/);
  assert.match(authoringContract, /Reuse suitable translations/);
  assert.match(authoringContract, /artifact is\s+not fully localized/);
  assert.match(authoringContract, /Do not silently substitute\s+`zh-CN` for another language or Chinese locale/);
  assert.match(authoringContract, /It never translates authored content/);
  assert.match(authoringContract, /Renderer-owned default legend labels follow `meta\.locale`/);
  assert.match(authoringContract, /The fallback\s+applies only to renderer-owned surfaces/);
});

test('skill keeps the title hierarchy compact by default', () => {
  assert.match(defaults, /`meta\.subtitle` for a title-only header/);
  assert.match(defaults, /Explicit styles and a subtitle require a user request/);
  assert.match(authoringContract, /never use it to restate the title, nodes, edges,\s+or cards/);
  assert.match(authoringContract, /omitted or blank subtitle must not leave an empty visual row/);
});

function authoringSection(source, heading) {
  return source.split(heading)[1]?.split(/^#/m)[0].replace(/\s+/g, ' ') ?? '';
}

test('Workflow drafts and repairs keep phase lanes and automatic vertical spacing', () => {
  const layout = authoringSection(authoringContract, '## Workflow layout contracts');
  assert.match(layout, /omit [^.]*every `yOffset`/i);
  assert.match(layout, /`yOffset` only[^.]*manual/i);
  assert.doesNotMatch(layout, /-90\s*\/\s*0\s*\/\s*90/);
  for (const source of [defaults, authoringContract]) {
    const workflow = authoringSection(source, /^#{2,3} Workflow\r?$/m);
    assert.match(workflow, /responsibility[^.]*phase/i);
    assert.match(workflow, /avoid [^.]*one lane per step/i);
    assert.match(workflow, /same lane and column/i);
    assert.match(workflow, /terminal outcomes in other lanes/i);
    assert.match(workflow, /omit (?:all|every) `yOffset`[^.]*including[^.]*outcomes/i);
    assert.match(workflow, /rejection[^.]*cancellation[^.]*rollback[^.]*recovery/i);
    assert.match(workflow, /`evidence\.verifiedRepair`[^.]*before[^.]*route/i);
    assert.match(workflow, /only if[^.]*positions can change/i);
  }
});

test('repository guidance follows task identity through the recipient’s read', () => {
  const guidance = repositoryAuthoring.replace(/\s+/g, ' ');
  assert.match(guidance, /same request, job,? or dispatch identifier[^.]*creation[^.]*storage/i);
  assert.match(guidance, /recipient['’]s query or subscription/i);
  assert.match(guidance, /verify (?:any )?identifier mappings/i);
  assert.match(guidance, /different objects or scopes/i);
});

test('repository cards and edge notes retain source-dependent qualifiers', () => {
  const evidence = authoringSection(repositoryAuthoring, /^## Explore on demand\r?$/m);
  assert.match(evidence, /every factual claim[^.]*cards and edge notes[^.]*consumes the value or enforces the rule/i);
  assert.match(evidence, /provider[^.]*format[^.]*mode[^.]*completion time[^.]*changes? the claim/i);
  assert.match(evidence, /preserve the qualifier/i);
  assert.match(evidence, /defaults from limits/i);
  assert.match(evidence, /ordered pairs from sets/i);
  assert.match(evidence, /declared fields from returned values/i);
});

test('Sequence drafts specify the minimum message position', () => {
  const sequence = authoringSection(defaults, '## Sequence');
  assert.match(sequence, /every message[^.]*numeric `y`[^.]*at least `160`/i);
});

test('Dataflow drafts budget sublabels and keep repaired labels with their arrows', () => {
  const dataflow = authoringSection(defaults, /^## Dataflow\r?$/m);
  assert.match(dataflow, /single-line node sublabels[^.]*first stage[^.]*automatic Showcase[^.]*at most 152\s*px[^.]*including padding/i);
  assert.match(dataflow, /automatic rows or distinct `\(stage, row\)` slots/i);
  assert.match(dataflow, /repairing a label[^.]*first release optional coordinates/i);
  assert.match(dataflow, /readers[^.]*associate[^.]*own arrow/i);
});

test('Lifecycle drafts keep guards visible and distinguish retries from new attempts', () => {
  const lifecycle = authoringSection(defaults, /^## Lifecycle\r?$/m);
  assert.match(lifecycle, /behavior-changing guards[^.]*transition label/i);
  assert.match(lifecycle, /notes[^.]*widen the same label box[^.]*hidden in (?:the default )?Read view/i);
  assert.match(lifecycle, /before drawing a retry loop[^.]*which identifier survives/i);
  const readme = readFileSync(path.join(skillRoot, 'renderers', 'lifecycle', 'README.md'), 'utf8');
  for (const [name, guidance] of [
    ['authoring-defaults', lifecycle],
    ['authoring-contract', authoringSection(authoringContract, '### Lifecycle')],
    ['Lifecycle README', authoringSection(readme, '## Design rules')],
  ]) {
    assert.match(guidance, /same attempt resumes[^.]*transition back to an active state/i, name);
    assert.match(guidance, /new attempt ID[^.]*`failed`[^.]*no outgoing transitions/i, name);
    assert.match(guidance, /branch[^.]*terminal handoff/i, name);
    assert.match(guidance, /Workflow[^.]*lanes/i, name);
  }
});

test('the Viewer starts in Still without a saved preference', () => {
  for (const source of [skill, defaults]) {
    assert.match(source, /starts in Still[^.]*no saved preference/i);
    assert.doesNotMatch(source, /Motion is enabled automatically/i);
  }
});

// The review Skill remains available to repository maintainers, but must not
// enter an unfiltered consumer install from the repository root.
test('main skill description does not claim pull-request or diff triggers', () => {
  const metadata = parse(frontmatter[1]);
  assert.doesNotMatch(metadata.description, /\bpull requests?\b|\bPRs?\b|\bdiffs?\b|\bgit diff\b/i);
});

test('companion PR skill frontmatter stays portable and owns the PR triggers', () => {
  assert.ok(companionFrontmatter, 'archify-pr/SKILL.md must start with YAML frontmatter');
  const metadata = parse(companionFrontmatter[1]);
  const main = parse(frontmatter[1]);
  assert.equal(metadata.name, 'archify-pr');
  assert.equal(metadata.license, 'Apache-2.0');
  assert.equal(metadata.metadata?.version, main.metadata?.version);
  const description = metadata.description;
  assert.equal(typeof description, 'string');
  assert.ok(description.trim());
  assert.ok(description.length <= 1024, `companion description is ${description.length} characters; maximum is 1024`);
  assert.ok(Buffer.byteLength(description, 'utf8') <= 1024, 'companion description must also fit a 1024-byte runtime limit');
  for (const trigger of ['git', 'diff', 'pull request']) {
    assert.match(description, new RegExp(trigger, 'i'), `companion description must retain the ${trigger} trigger`);
  }
});

test('companion PR skill stays bounded and resolves its packaged references', () => {
  const lines = companionSkill.trimEnd().split('\n');
  assert.ok(lines.length <= 160, `archify-pr/SKILL.md is ${lines.length} lines; keep it at 160 or fewer`);
  const references = [...companionSkill.matchAll(/`((?:bin|references)\/[^`\s]+)`/g)]
    .map((match) => match[1])
    .filter((reference) => !/[<>{}*\[\]]/.test(reference));
  assert.ok(references.length > 0, 'expected literal companion-skill references');
  for (const reference of new Set(references)) {
    assert.equal(existsSync(path.join(companionRoot, reference)), true,
      `archify-pr/SKILL.md references missing packaged path ${reference}`);
  }
});

test('companion PR skill keeps ask-first filtering, install boundaries and the rules switch', () => {
  const firstScreen = companionSkill.split('\n').slice(0, 20).join('\n');
  assert.match(firstScreen, /Prerequisite:[^\n]*core `archify` Skill/);
  assert.match(firstScreen, /npx -y skills@latest add https:\/\/archify\.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes/);
  assert.match(companionSkill, /(?:default[^.\n]*`ask`|`ask`[^.\n]*default)/i);
  assert.match(companionSkill, /Materiality filter[\s\S]*Stay silent/);
  assert.match(companionSkill, /small single-point edit/);
  assert.match(companionSkill, /at most three short lines/);
  assert.match(companionSkill, /\[archify pr: on-demand\]/);
  assert.match(companionSkill, /Never switch to `proactive` unasked/);
  assert.match(companionSkill, /Never run `npx skills add`[\s\S]*unless the user explicitly asks/);
  assert.match(companionSkill, /archify-pr\/core-skill-missing/);
  assert.match(companionSkill, /bin\/archify-pr\.mjs/);
  const workflow = readFileSync(path.join(companionRoot, 'references/pr-workflow.md'), 'utf8');
  const documentation = `${companionSkill}\n${workflow}`;
  for (const command of ['preflight', 'validate', 'build', 'attach']) {
    assert.ok(documentation.includes(`pr ${command}`), `companion workflow must document pr ${command}`);
  }
  for (const rule of ['[archify pr: on-demand]', '[archify pr: proactive]', '[archify pr: ask, target=comment]']) assert.ok(companionSkill.includes(rule), `missing rule example: ${rule}`);
});

test('core and companion PR guides agree on manifest, evidence and publication boundaries', () => {
  for (const file of [path.join(skillRoot, 'references/pr-review.md'), path.join(companionRoot, 'references/pr-workflow.md')]) {
    const guide = readFileSync(file, 'utf8');
    const prose = guide.replace(/\s+/g, ' ');
    for (const term of [
      'schema_version: 1', 'kind: "pr-pack"', 'payload/missing-id', 'pr-preflight/init-exists',
      'pr-attach/base-sha-outdated', 'pr-attach/base-sha-unavailable', 'pr-attach/gitlab-api-host',
    ]) {
      assert.ok(guide.includes(term), `${file} must cover ${term}`);
    }
    assert.match(prose, /Class attributes and methods[^.]*`change`[^.]*reject `emphasis`/i, file);
    assert.match(prose, /`messages\[\]\.payload`.*?`flows\[\]\.payload` requires [^.]*`id`/, file);
    assert.match(guide, /export-svg [^\n]*--repo-root /, file);
    assert.match(prose, /`--init` exits non-zero.*?without `--init`/i, file);
    assert.match(prose, /stop at the local pack/i, file);
    assert.match(prose, /`pr attach --dry-run`[^.]*`gh pr view`/i, file);
    assert.match(prose, /`gh --version`.*?`gh auth status`.*?`gh pr view`/, file);
    assert.match(prose, /GitLab[^.]*single theme/i, file);
    assert.match(prose, /`ask` \(default\)[^.]*attachment/i, file);
    assert.match(prose, /`on-demand`[^.]*never offer/i, file);
    assert.match(prose, /`proactive`[^.]*opt-in/i, file);
    assert.match(prose, /attempts to restore.*?`rollback`/i, file);
    assert.match(prose, /GitLab uploads may remain/i, file);
  }
});

test('contributor review skill is internal and retains its repository references', () => {
  const reviewRoot = path.resolve(skillRoot, '..', '.agents', 'skills', 'archify-review');
  const review = readFileSync(path.join(reviewRoot, 'SKILL.md'), 'utf8');
  const metadata = parse(review.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)[1]);
  assert.equal(metadata.name, 'archify-review');
  assert.equal(metadata.metadata?.internal, true);
  for (const document of ['../../../REVIEWING.md', '../../../CONTRIBUTING.md']) {
    assert.ok(review.includes(document));
    assert.ok(existsSync(path.resolve(reviewRoot, document)));
  }
});

test('explainer instructions default to one offer per conversation and require opt-in for automatic pages', () => {
  const { description } = parse(frontmatter[1]);
  assert.match(description, /by default, briefly offer/i);
  assert.match(description, /generate only on request/i);
  for (const mode of ['on-demand', 'proactive']) {
    assert.ok(description.includes('[archify explainer: ' + mode + ']'));
  }

  assert.match(skill, /Use `explainer` directly when the user asks/);
  assert.match(skill, /Explainer mode is `offer` by default/);
  const offer = skill.match(/^  - `offer`.*$/m)?.[0];
  assert.ok(offer, 'the offer mode must define its own policy');
  assert.match(offer, /Never generate a page unasked/);
  assert.match(offer, /answer in text first/);
  assert.match(offer, /at most one brief offer per conversation/);
  assert.match(skill, /`on-demand`\. Make a page only when asked and never offer one/);
  assert.match(skill, /`proactive` \(opt-in\)[^.]*\. Also make a page unasked/);
  assert.match(skill, /`always-on` \(opt-in only\)[^.]*\. Every eligible reply[^\n]*at most four panels/);
  for (const mode of ['on-demand', 'proactive', 'always-on']) {
    assert.ok(skill.includes('`[archify explainer: ' + mode + ']`'));
  }
  assert.match(skill, /Only when the user asks to switch modes[^\n]*global rules file/);
  assert.match(skill, /Deleting the line restores `offer`/);
  assert.match(skill, /Never switch to `proactive` or `always-on` unasked/);
  assert.match(explainerAuthoring, /default `offer` mode[^\n]*at most once per conversation/);
});

test('explainer exclusions suppress both offers and pages in every mode', () => {
  const exclusions = skill.match(/^- In every mode, neither generate nor offer a page[^\n]*/m)?.[0];
  assert.ok(exclusions, 'the same exclusions must apply to pages and offers');
  for (const trigger of ['small talk', 'short or one-line answers', 'ordinary code edits', 'routine status updates',
    'raw command output', 'requested native diagram', 'text-only or no-page requests', 'another page tool',
    'another skill already made a page']) {
    assert.ok(exclusions.includes(trigger), 'missing exclusion: ' + trigger);
  }
});

test('failed explainers leave a text answer without a page link', () => {
  assert.match(skill, /When `finalize explainer` fails or the renderer is unavailable, answer in text, say in one line that the page was not produced, and give no page link/);
  assert.match(explainerAuthoring, /When finalize does not pass and repair stops, answer in text, say the page was not produced, and give no page link/);
});

test('a delivered explainer ends its reply with a descriptive absolute-path link', () => {
  for (const [name, text] of [['SKILL.md', skill], ['explainer-authoring.md', explainerAuthoring]]) {
    assert.match(text, /conclusion in one to three lines/, `${name} keeps a directly readable conclusion`);
    assert.match(text, /last line, a Markdown link[^\n]*descriptive title in the user's language/, `${name} puts the link last`);
    assert.match(text, /\[查看测试报告\]\(\/abs\/path\/test-report\.html\)/, `${name} shows a descriptive link example`);
  }
  assert.match(skill, /Use the absolute path, wrapped in `<\.\.\.>` when it contains spaces, not `file:\/\/`; put any update notice before it/);
  assert.match(skill, /Never offer a directory, terminal log or auto-open \(`--open`\) instead of the link/);
  assert.match(explainerAuthoring, /Hosts differ[^\n]*do not tell the user a link is clickable or was opened in a host where you have not seen that happen/);
});

test('every README documents the once-per-conversation default and all mode switches', () => {
  const readmes = {
    'README.md': /once per conversation/,
    'README_EN.md': /once per conversation/,
    'README_ZH.md': /每次对话最多提一次/,
    'README_JA.md': /会話につき一度だけ/,
    'README_KO.md': /대화당 한 번만/,
  };
  for (const [name, frequency] of Object.entries(readmes)) {
    const readme = readFileSync(path.join(repositoryRoot, name), 'utf8');
    assert.match(readme, /`offer`/, name + ' names the default mode');
    assert.match(readme, frequency, name + ' describes offer frequency');
    for (const mode of ['on-demand', 'proactive', 'always-on']) {
      assert.ok(readme.includes('`[archify explainer: ' + mode + ']`'), name + ' names the ' + mode + ' switch');
    }
    assert.match(readme, /~\/\.codex\/AGENTS\.md/, name + ' names a global rules file');
  }
});

test('explainer authoring documents role naming and narrow-screen two-to-three column tables', () => {
  assert.match(explainerAuthoring, /role <type> \| <label>/);
  assert.match(explainerAuthoring, /Keep tables to two or three columns/);
});
