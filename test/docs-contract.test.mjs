import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

function readme(file) {
  return fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
}

function installationOptions(text) {
  const table = text.split(/\r?\n\r?\n/).find(block => block.includes('~/.claude/skills/'));
  assert.ok(table, 'missing installation options table');
  return new Map(table.split(/\r?\n/).slice(2).map(row => {
    const agent = row.split('|')[1].replaceAll('**', '').trim();
    return [agent, (row.match(/`[^`]+`/g) ?? []).sort()];
  }));
}

const english = installationOptions(readme('README.md'));
for (const file of ['README_JA.md', 'README_KO.md']) {
  const text = readme(file);
  test(`${file} keeps the same agent installation paths, commands and runtime versions as English`, () => {
    assert.deepEqual(installationOptions(text), english);
  });

  test(`${file} introduces offline editing, exports, code analysis and CI before the demos`, () => {
    const introduction = text.split(/^## /m, 1)[0];
    for (const capability of ['Direct Edit', '.excalidraw', '.pptx', 'Kotlin', 'archify-action', 'Viewer']) {
      assert.ok(introduction.includes(capability), `missing ${capability} from the overview`);
    }
    assert.ok(text.includes('](integrations/github-action/action.yml)'));
  });
}
