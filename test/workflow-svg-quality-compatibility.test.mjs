import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const compilerUrl = new URL('../archify/renderers/workflow/workflow-compiler.mjs', import.meta.url).href;
const workflow = {
  schema_version: 1, diagram_type: 'workflow',
  meta: { title: 'SVG quality compatibility', output: 'quality.html', legend: { mode: 'hidden' } },
  lanes: [{ id: 'main', label: 'M' }],
  nodes: [
    { id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' },
    { id: 'b', lane: 'main', col: 4, type: 'backend', label: 'B' },
  ],
  edges: [{ id: 'ab', from: 'a', to: 'b', fromSide: 'right', toSide: 'left',
    via: [[144, 119], [144, 124], [444, 124], [444, 119]] }],
};
const cases = [
  { name: 'default', profile: 'standard', advisory: true },
  { name: 'ENV standard', env: 'standard', profile: 'standard', advisory: false },
  { name: 'ENV showcase does not change layout gates', env: 'showcase', profile: 'showcase', advisory: false },
  { name: 'empty ENV', env: '', profile: 'standard', advisory: true },
  { name: 'legacy invalid ENV', env: 'bogus', profile: 'standard', advisory: false },
  { name: 'document standard precedes ENV showcase', meta: 'standard', env: 'showcase', profile: 'standard', advisory: false },
  { name: 'document showcase precedes ENV standard', meta: 'showcase', env: 'standard', codes: ['composition/micro-segment', 'composition/micro-segment'] },
  { name: 'explicit standard precedes document and ENV', explicit: 'standard', meta: 'showcase', env: 'showcase', profile: 'standard', advisory: false },
  { name: 'explicit showcase precedes document and ENV', explicit: 'showcase', meta: 'standard', env: 'standard', codes: ['composition/micro-segment', 'composition/micro-segment'] },
  { name: 'empty explicit falls through to ENV', explicit: '', env: 'showcase', profile: 'showcase', advisory: false },
  { name: 'null explicit falls through to document', explicit: null, meta: 'standard', env: 'showcase', profile: 'standard', advisory: false },
  { name: 'invalid explicit is rejected', explicit: 'bogus', meta: 'standard', env: 'showcase', codes: ['schema/enum'] },
  { name: 'empty document profile is rejected', meta: '', env: 'showcase', codes: ['schema/enum'] },
  { name: 'ENV is read at call time', afterImport: 'showcase', profile: 'showcase', advisory: false },
];

for (const scenario of cases) {
  test(`Workflow SVG quality: ${scenario.name}`, () => {
    const env = { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json' };
    delete env.ARCHIFY_QUALITY_PROFILE;
    if (Object.hasOwn(scenario, 'env')) env.ARCHIFY_QUALITY_PROFILE = scenario.env;
    const source = `
      const scenario = ${JSON.stringify(scenario)};
      const workflow = ${JSON.stringify(workflow)};
      if (Object.hasOwn(scenario, 'meta')) workflow.meta.quality_profile = scenario.meta;
      const before = JSON.stringify(workflow);
      const { compileWorkflow } = await import(${JSON.stringify(compilerUrl)});
      if (Object.hasOwn(scenario, 'afterImport')) process.env.ARCHIFY_QUALITY_PROFILE = scenario.afterImport;
      const result = compileWorkflow({ workflow, ...(Object.hasOwn(scenario, 'explicit') ? { qualityProfile: scenario.explicit } : {}) });
      console.log(JSON.stringify({ result, inputUnchanged: JSON.stringify(workflow) === before }));
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      env, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(child.status, 0, child.stderr || child.error?.message);
    const { result, inputUnchanged } = JSON.parse(child.stdout);
    assert.equal(inputUnchanged, true);
    assert.equal(result.ok, !scenario.codes);
    assert.equal(Array.isArray(result.receipt.diagnostics), true);
    assert.deepEqual((result.diagnostics ?? result.receipt.diagnostics).map(d => d.code), scenario.codes ?? []);
    if (scenario.codes) {
      assert.equal(result.svg, undefined);
      assert.deepEqual(result.receipt.diagnostics, result.diagnostics);
    } else {
      assert.match(result.svg, new RegExp(`data-quality-profile="${scenario.profile}"`));
      assert.equal(result.svg.includes('data-quality-gates="advisory"'), scenario.advisory);
    }
  });
}
