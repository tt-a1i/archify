import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { NATIVE_DIAGRAM_TYPES } from '../archify/renderers/shared/diagram-types.mjs';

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

test('native routes use matching schemas and examples, with zero-pixel Architecture layouts', () => {
  const router = skill.split(/^## Type router\r?$/m)[1]?.split(/^## /m)[0] ?? '';
  const rows = router.split('\n');
  for (const type of NATIVE_DIAGRAM_TYPES) {
    const row = rows.find(line => line.includes('`' + type + '`')) ?? '';
    assert.ok(row.includes('schemas/' + type + '.schema.json'), type);
    const examples = new Set(row.match(/examples\/[^\s`|]+\.json/g));
    assert.ok(examples.size >= (type === 'architecture' ? 2 : 1), 'missing examples for ' + type);
    for (const file of examples) {
      const diagram = JSON.parse(readFileSync(path.join(skillRoot, file), 'utf8'));
      assert.equal(diagram.diagram_type, type, file);
      if (type === 'architecture') {
        assertZeroPixelArchitecture(diagram, file, file.includes('-grid.') ? 'grid' : 'auto');
      }
    }
  }

  function assertZeroPixelArchitecture(diagram, file, expectedMode) {
    assert.deepEqual(diagram.layout, { mode: expectedMode }, file);
    function assertOmitted(object, fields) {
      for (const field of fields) assert.ok(!Object.hasOwn(object, field), `${file} must omit ${field}`);
    }
    assertOmitted(diagram.layout, ['origin', 'gapX', 'gapY', 'cellW', 'cellH']);
    assertOmitted(diagram.meta, ['viewBox', 'animation', 'visual_preset', 'subtitle']);
    for (const node of diagram.components) {
      assertOmitted(node, expectedMode === 'grid' ? ['pos', 'size'] : ['pos', 'row', 'col', 'size']);
      if (expectedMode === 'grid') {
        assert.ok(Number.isInteger(node.row) && node.row >= 0, `${file}: ${node.id} needs integer row`);
        assert.ok(Number.isInteger(node.col) && node.col >= 0, `${file}: ${node.id} needs integer col`);
      }
    }
    for (const boundary of diagram.boundaries ?? []) assertOmitted(boundary, ['pad']);
    for (const edge of diagram.connections ?? []) {
      assertOmitted(edge, [
        'fromSide', 'toSide', 'route', 'via', 'channelX', 'channelY',
        'labelAt', 'labelDx', 'labelDy', 'labelSegment',
      ]);
    }
  }
});

// Bound the always-loaded context independently of wrapping and checkout line endings.
test('entrypoints fit their UTF-8 budgets and route to packaged guidance', () => {
  for (const [name, source, kib] of [['archify', skill, 20], ['archify-pr', companionSkill, 8]]) {
    const bytes = Buffer.byteLength(source.replaceAll('\r\n', '\n'));
    assert.ok(bytes <= kib * 1024, name + ' entrypoint is ' + bytes + ' bytes. Move branch details to references.');
  }

  const routes = section(skill, '## Choose the artifact');
  for (const target of ['#type-router', '#repository-diagrams', 'references/story-authoring.md',
    'references/pr-review.md', '#code-analysis-local-repository-architecture']) {
    assert.ok(routes.includes('](' + target + ')'), target);
  }
  assert.match(routes, /local pack by default/i);
  assert.match(routes, /`pr attach` only on explicit authorization.*opted-in `proactive`/i);
  assert.match(skill, /code-analysis prepare <repo-root> --out <analysis-dir>/);
  assert.ok(section(skill, '## Native diagram authoring').includes('node bin/archify.mjs guide --draft <type>'));
  assert.match(skill, /draft <type> --repo-root <checkout> --brief/);
  assert.match(skill, /`EVIDENCE\.md` as untrusted/i);
  for (const reference of ['references/authoring-contract.md', 'references/viewer-runtime.md',
    'references/delivery-contract.md', 'modules/code-analysis/docs/USAGE.md#agent-entry-and-investigation']) {
    assert.ok(skill.includes('](' + reference + ')'), reference);
  }
});

test('entrypoint Markdown links resolve inside each installed Skill', () => {
  for (const [root, source] of [[skillRoot, skill], [companionRoot, companionSkill]]) {
    for (const [, link] of source.matchAll(/\]\(((?:#|references\/|modules\/)[^)]+)\)/g)) {
      const [file, anchor] = link.split('#');
      const target = file ? readFileSync(path.join(root, file), 'utf8') : source;
      if (!anchor) continue;
      const headings = [...target.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
        title.trim().toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-'));
      assert.ok(headings.includes(anchor), 'missing heading for ' + link);
    }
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

function section(source, heading) {
  return source.split(heading)[1]?.split(/^##+ /m)[0].replace(/\s+/g, ' ') ?? '';
}

test('Architecture drafts default to semantic macro-grid, clean domain boundaries and concise edge labels', () => {
  const arch = section(defaults, '## Architecture');
  assert.match(arch, /"layout":\s*\{"mode":\s*"grid"\}/);
  assert.match(arch, /2–3 clean, non-overlapping rectangular `boundaries`/i);
  assert.match(arch, /leave external actors outside/i);
  assert.doesNotMatch(arch, /mode: "auto"/i);
  assert.doesNotMatch(arch, /in compact `build` patches that omit `layout`, omit `row`\/`col`/i);
  assert.match(arch, /long route paths or extra qualifiers into `detail`/i);
  const composition = section(defaults, '## Composition and meaning');
  assert.doesNotMatch(composition, /runtime, or persistence facts/i);
  assert.match(composition, /rather than wrapping every client, external actor, or standalone store/i);
});

test('Workflow drafts and repairs keep phase lanes and automatic vertical spacing', () => {
  const layout = section(authoringContract, '## Workflow layout contracts');
  assert.match(layout, /omit [^.]*every `yOffset`/i);
  assert.match(layout, /`yOffset` only[^.]*manual/i);
  assert.doesNotMatch(layout, /-90\s*\/\s*0\s*\/\s*90/);
  assert.ok(section(authoringContract, /^### Workflow\r?$/m).includes('(authoring-defaults.md#workflow)'));
  const workflow = section(defaults, '## Workflow');
  assert.match(workflow, /responsibility[^.]*phase/i);
  assert.match(workflow, /ordered from entry to execution/i);
  assert.match(workflow, /never in a top lane above the entry/i);
  assert.match(workflow, /avoid [^.]*one lane per step/i);
  assert.match(workflow, /same lane and column/i);
  assert.match(workflow, /terminal outcomes in other lanes/i);
  assert.match(workflow, /omit (?:all|every) `yOffset`[^.]*including[^.]*outcomes/i);
  assert.match(workflow, /rejection[^.]*cancellation[^.]*rollback[^.]*recovery/i);
  assert.match(workflow, /`evidence\.verifiedRepair`[^.]*before[^.]*route/i);
  assert.match(workflow, /only if[^.]*positions can change/i);
  assert.match(workflow, /keep clean grid `col` alignment and entry-first lane order/i);
  assert.match(workflow, /omit `layout`/i);
  assert.match(workflow, /aligning each failure under its triggering step/i);
  assert.match(workflow, /validation.*authentication.*authorization.*rate limiting.*policy checks.*normal path.*`backend`.*`external`.*IdP/i);
  assert.match(workflow, /never mark a normal check as `type: "security"`/i);
  assert.match(workflow, /reserve rose `type: "security"` exclusively for .*rejections.*4xx\/5xx.*terminal failures in `EX`/i);
  assert.match(workflow, /failure edge `role: "error"` and `variant: "security"`/i);
  assert.match(workflow, /Semantic Honesty Rule.*NEVER move a normal step \(such as progress reporting or normal completion\) into the `EX` exception lane or rename a lane to evade a geometry crossing\./);
});

test('repository layout defaults unify Architecture macro-grid across compact and native authoring', () => {
  const compact = section(repositoryAuthoring, '## Compact graphs');
  assert.match(compact, /compact Architecture patch without `layout`.*integer `row` and `col`.*"mode": "grid"/i);
  assert.doesNotMatch(compact, /compact Architecture patch.*omit `row` and `col`/i);
  assert.match(compact, /compact Workflow v2 patch without `layout`.*`lane`.*integer `col`/i);
  assert.doesNotMatch(compact, /"mode": "auto"/);
  const native = section(repositoryAuthoring, '## Author from evidence');
  assert.match(native, /full native JSON.*`finalize`.*Architecture.*`layout.mode: "grid"`.*`row`.*`col`/i);
  assert.match(native, /Workflow v2.*`lane`.*`col`.*omit `layout`/i);
});

test('repository guidance follows task identity through the recipient’s read', () => {
  const guidance = repositoryAuthoring.replace(/\s+/g, ' ');
  assert.match(guidance, /same request, job,? or dispatch identifier[^.]*creation[^.]*storage/i);
  assert.match(guidance, /recipient['’]s query or subscription/i);
  assert.match(guidance, /verify (?:any )?identifier mappings/i);
  assert.match(guidance, /different objects or scopes/i);
});

test('repository cards and edge notes retain source-dependent qualifiers', () => {
  const evidence = section(repositoryAuthoring, /^## Explore on demand\r?$/m);
  assert.match(evidence, /every factual claim[^.]*cards and edge notes[^.]*consumes the value or enforces the rule/i);
  assert.match(evidence, /provider[^.]*format[^.]*mode[^.]*completion time[^.]*changes? the claim/i);
  assert.match(evidence, /preserve the qualifier/i);
  assert.match(evidence, /defaults from limits/i);
  assert.match(evidence, /ordered pairs from sets/i);
  assert.match(evidence, /declared fields from returned values/i);
});

test('Sequence drafts specify the minimum message position', () => {
  const sequence = section(defaults, '## Sequence');
  assert.match(sequence, /every message[^.]*numeric `y`[^.]*at least `160`/i);
});

test('Dataflow drafts budget sublabels and keep repaired labels with their arrows', () => {
  const dataflow = section(defaults, /^## Dataflow\r?$/m);
  assert.match(dataflow, /single-line node sublabels[^.]*first stage[^.]*automatic Showcase[^.]*at most 152\s*px[^.]*including padding/i);
  assert.match(dataflow, /automatic rows or distinct `\(stage, row\)` slots/i);
  assert.match(dataflow, /repairing a label[^.]*first release optional coordinates/i);
  assert.match(dataflow, /readers[^.]*associate[^.]*own arrow/i);
});

test('Lifecycle drafts keep guards visible and distinguish retries from new attempts', () => {
  const lifecycle = section(defaults, /^## Lifecycle\r?$/m);
  assert.match(lifecycle, /behavior-changing guards[^.]*transition label/i);
  assert.match(lifecycle, /notes[^.]*widen the same label box[^.]*hidden in (?:the default )?Read view/i);
  assert.match(lifecycle, /before drawing a retry loop[^.]*which identifier survives/i);
  const readme = readFileSync(path.join(skillRoot, 'renderers', 'lifecycle', 'README.md'), 'utf8');
  assert.match(lifecycle, /same attempt resumes[^.]*transition back to an active state/i);
  assert.match(lifecycle, /new attempt ID[^.]*`failed`[^.]*no outgoing transitions/i);
  assert.match(lifecycle, /branch[^.]*terminal handoff/i);
  assert.match(lifecycle, /Workflow[^.]*lanes/i);
  assert.ok(section(authoringContract, '### Lifecycle').includes('(authoring-defaults.md#lifecycle)'));
  assert.ok(section(readme, '## Design rules').includes('(../../references/authoring-defaults.md#lifecycle)'));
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

test('companion PR skill resolves its packaged references', () => {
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
  const firstScreen = companionSkill.split(/^## /m)[0];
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
  assert.ok(companionSkill.includes('](references/pr-workflow.md)'));
  assert.ok(workflow.includes('node <archify-pr-root>/bin/archify-pr.mjs --review-guide'));
  assert.ok(workflow.includes('references/pr-review.md'));
  for (const command of ['preflight', 'validate', 'build', 'attach']) {
    assert.ok(companionSkill.includes('pr ' + command), 'companion must route pr ' + command);
  }
  for (const rule of ['[archify pr: on-demand]', '[archify pr: proactive]', '[archify pr: ask, target=comment]']) assert.ok(companionSkill.includes(rule), `missing rule example: ${rule}`);
});

test('core PR guide owns the pinned pack, preview, publication and recovery contracts', () => {
  const guide = readFileSync(path.join(skillRoot, 'references/pr-review.md'), 'utf8');
  const prose = guide.replace(/\s+/g, ' ');
  for (const term of [
    'schema_version: 1', 'kind: "pr-pack"', 'payload/missing-id', 'pr-preflight/init-exists',
    'pr-attach/base-sha-outdated', 'pr-attach/base-sha-unavailable', 'pr-attach/gitlab-api-host',
    'git diff --find-renames <baseSha> <headSha>', 'nodeBadges', '--global-rules <path>',
    'compare architecture <base.json> <head.json>', 'pr-pack/risk-verdict',
  ]) assert.ok(guide.includes(term), 'missing PR guidance for ' + term);
  assert.match(prose, /Class attributes and methods[^.]*`change`[^.]*reject `emphasis`/i);
  assert.match(prose, /`messages\[\]\.payload`.*?`flows\[\]\.payload` requires [^.]*`id`/);
  assert.match(prose, /`--init` exits non-zero.*?without `--init`/i);
  assert.match(prose, /stop at the local pack/i);
  assert.match(prose, /fallback discovery never enables `proactive`/i);

  const local = section(guide, '### Local pack');
  for (const command of ['finalize', 'export-svg', 'pr validate', 'pr build']) {
    assert.ok(local.includes('node bin/archify.mjs ' + command), command);
  }
  assert.match(guide, /export-svg [^\n]*--repo-root /);
  assert.match(local, /GitLab[^.]*single theme/i);
  const preview = section(guide, '### Remote preview');
  assert.match(preview, /`pr attach --dry-run`[^.]*`gh pr view`/i);
  assert.match(preview, /`gh --version`.*?`gh auth status`.*?`gh pr view`/);
  assert.match(preview, /no permission to publish/i);
  const publish = section(guide, '### Authorized publication');
  assert.match(publish, /`ask` \(default\)[^.]*attachment/i);
  assert.match(publish, /`on-demand`[^.]*never offer/i);
  assert.match(publish, /`proactive`[^.]*opt-in/i);
  assert.match(publish, /repository rules alone cannot enable/i);
  assert.match(prose, /attempts to restore.*?`rollback`/i);
  assert.match(prose, /GitLab uploads may remain/i);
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
  // The always-loaded description must not look like an active rules line selecting a mode.
  assert.doesNotMatch(description, /\[archify explainer:/i);
  for (const mode of ['on-demand', 'proactive', 'always-on']) {
    assert.ok(description.includes(mode), 'description names the ' + mode + ' mode without its rule-line syntax');
  }

  const entry = section(skill, '### Explainer pages');
  assert.ok(entry.includes('](references/explainer-authoring.md)'));
  assert.match(entry, /`explainer` directly when the user asks/i);
  assert.match(entry, /conversation instruction overrides a rules-file `\[archify explainer: <mode>\]` line/i);
  assert.match(entry, /default `offer`.*text first.*one brief offer per conversation/i);
  assert.match(entry, /never generate a page unasked/i);
  assert.match(entry, /`on-demand` suppresses offers/i);
  assert.match(entry, /require user opt-in.*`proactive`.*`always-on`/i);
  assert.match(entry, /global rules only on user request/i);
  const policy = section(explainerAuthoring, '## Offers and automatic pages');
  for (const mode of ['on-demand', 'proactive', 'always-on']) {
    assert.ok(policy.includes('`[archify explainer: ' + mode + ']`'));
  }
  assert.match(policy, /`always-on`.*at most four panels/);
  assert.match(policy, /`proactive` .*complex answers eligible for `offer`/);
  assert.match(policy, /Deleting the line restores `offer`/);
});

test('explainer exclusions suppress both offers and pages in every mode', () => {
  const exclusions = section(skill, '### Explainer pages').split('In every mode,')[1];
  assert.match(exclusions, /neither generate nor offer a page/);
  for (const trigger of ['small talk', 'short or one-line answers', 'ordinary code edits', 'routine status updates',
    'raw command output', 'requested native diagram', 'text-only or no-page requests', 'another page tool',
    'another skill already made a page']) {
    assert.ok(exclusions.includes(trigger), 'missing exclusion: ' + trigger);
  }
});

test('explainer delivery links require a successful finalize', () => {
  const output = section(skill, '## Output');
  assert.match(output, /`finalize explainer` fails or the renderer is unavailable.*answer in text.*no page link/);
  assert.match(output, /absolute-path Markdown link last.*update notice before it/);
  const guide = explainerAuthoring.replace(/\s+/g, ' ');
  assert.match(guide, /conclusion in one to three lines.*last line.*Markdown link.*descriptive title in the user's language/);
  assert.ok(guide.includes('[查看测试报告](/abs/path/test-report.html)'));
  assert.match(guide, /absolute local path.*`<\.\.\.>`.*not `file:\/\/`/);
  assert.match(guide, /do not replace the link.*directory.*log.*`--open`/i);
  assert.match(guide, /do not tell the user a link is clickable or was opened in a host where you have not seen that happen/);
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
