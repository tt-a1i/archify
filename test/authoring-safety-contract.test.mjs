import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const skill = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
const authoringDefaults = fs.readFileSync(path.join(skillRoot, 'references', 'authoring-defaults.md'), 'utf8');
const authoringContract = fs.readFileSync(
  path.join(skillRoot, 'references', 'authoring-contract.md'),
  'utf8',
);

test('semantic relationship labels are preserved and deletion is not a geometry repair', () => {
  assert.match(authoringDefaults, /Relationship labels carry meaning/);
  assert.match(authoringDefaults, /preserve action, protocol, direction, async behavior, or cross-boundary meaning/);
  assert.match(authoringDefaults, /both endpoints already fully imply it/);
  assert.match(authoringDefaults, /Label repair\]\(authoring-contract\.md#label-repair\)/);
  assert.match(authoringContract, /## Label repair/);
  for (const [name, source] of [['authoring contract', authoringContract]]) {
    assert.match(source, /Relationship labels are semantic data/i, name);
    assert.match(source, /move the label[\s\S]*adjust the route or spacing[\s\S]*shorten/i, name);
    assert.match(source, /protocol[\s\S]*action[\s\S]*direction[\s\S]*synchronous[\s\S]*asynchronous[\s\S]*cross-boundary mechanism/i, name);
    assert.match(source, /Omit only wording[\s\S]*fully implied by both endpoints/i, name);
    assert.match(source, /Preserve every meaningful label/i, name);
    assert.match(source, /deleting it is not\s+a (?:geometry|spacing) repair/i, name);
  }
});

test('Class authoring and renderer guidance agree on automatic first drafts and complete placement when pinned', () => {
  const readme = fs.readFileSync(path.join(skillRoot, 'renderers/class/README.md'), 'utf8');
  const contract = authoringContract.split('### Class')[1].split('### Timeline')[0];
  for (const guidance of [contract, readme.split('## Layout')[1]]) {
    const text = guidance.replace(/\s+/g, ' ');
    assert.match(text, /first draft[^.]*omit[^.]*`row`[^.]*`col`[^.]*`pos`[^.]*every type/i);
    assert.match(text, /pin[^.]*`row` and `col`[^.]*or[^.]*`pos`[^.]*every type/i);
  }
  assert.match(contract, /`parameters`[^.]*string/);
  assert.match(contract, /`returns`/);
});

test('deployment ownership stays explicit, fact-backed, and cannot be removed to pass', () => {
  assert.match(authoringDefaults, /`meta\.engineering_profile` for an ordinary system overview/);
  assert.match(authoringDefaults, /engineering profile\]\(authoring-contract\.md#engineering-profile-default\)/);
  assert.match(authoringContract, /Region,[\s\S]*cluster,[\s\S]*security boundary[\s\S]*do not[\s\S]*engineering profile/i);
  assert.match(authoringContract, /production deployment topology, ownership handoff, or\s+fail-closed deployment review/i);
  assert.match(authoringContract, /do not remove the engineering profile merely to pass validation/i);
});

test('visual-check stays a pending sidecar receipt instead of a polish claim', () => {
  const deliveryContract = fs.readFileSync(
    path.join(skillRoot, 'references', 'delivery-contract.md'),
    'utf8',
  );
  assert.match(skill, /Optional capture evidence\]\(references\/delivery-contract\.md#optional-capture-evidence\)/);
  assert.match(skill, /references\/delivery-contract\.md/);
  assert.match(deliveryContract, /Both browser commands inspect the exact delivered HTML without modifying or rerendering it/);

  assert.match(deliveryContract, /visual-check <output\.html> --summary/);
  assert.match(deliveryContract, /visualReview: "pending"/);
  assert.match(deliveryContract, /never changes.*delivered|without (?:rerendering or )?modifying/i);
});
