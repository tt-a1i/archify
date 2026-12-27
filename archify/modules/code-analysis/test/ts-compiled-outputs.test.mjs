import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildGraph, evaluateGraph, extractFacts, loadConfig } from '../lib/analysis.mjs';
import { buildChangeQuestion, captureChangeSide } from '../lib/change-question.mjs';
import { comparability } from '../lib/review.mjs';

// ARCHIFY_TEST_TYPESCRIPT_SDK selects a boundary SDK; the bundled SDK is the default.
const sdk = process.env.ARCHIFY_TEST_TYPESCRIPT_SDK;
const config = { ...loadConfig(null), ...(sdk ? { typescript: { sdk, requireProjectSdk: false } } : {}) };

function temporary(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-ts-outputs-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// A null file content deletes that file from an inherited layout.
function write(root, files, links = {}) {
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  for (const [link, target] of Object.entries(links)) {
    const file = path.join(root, link);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(process.platform === 'win32' ? path.join(root, target) : path.relative(path.dirname(file), path.join(root, target)),
      file, process.platform === 'win32' ? 'junction' : 'dir');
  }
  return root;
}

const workspace = (t, files, links) => write(temporary(t), files, links);
const analyze = (root, options = config) => extractFacts(root, { language: 'ts', config: options }).facts;
const edge = (facts, from, specifier) => facts.imports.find(item => item.from === from && item.specifier === specifier);
const correspondence = facts => facts.languageScope.limitations.some(text => text.includes('compiled output'));

// The reporter's pnpm layout (#1776): @demo/lib exports only compiled dist
// files, and the CLI package links it through its own node_modules.
const base = { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, declaration: true, skipLibCheck: true };
const dist = {
  'packages/lib/dist/greet/index.js': 'export function greet(name) { return `hi ${name}`; }\n',
  'packages/lib/dist/greet/index.d.ts': 'export declare function greet(name: string): string;\n',
};
const unbuilt = {
  'package.json': { private: true, type: 'module' },
  'tsconfig.base.json': { compilerOptions: base },
  'packages/lib/package.json': { name: '@demo/lib', type: 'module',
    exports: { './*': { types: './dist/*/index.d.ts', import: './dist/*/index.js' } } },
  'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src', outDir: 'dist' }, include: ['src'] },
  'packages/lib/src/greet/index.ts': 'export function greet(name: string): string { return `hi ${name}`; }\n',
  'apps/cli/package.json': { name: '@demo/cli', type: 'module', dependencies: { '@demo/lib': 'workspace:*', zod: '3.25.76' } },
  'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src', outDir: 'dist' }, include: ['src'] },
  'apps/cli/src/main.ts': 'import { greet } from "@demo/lib/greet";\nimport { banner } from "./banner.js";\nimport { z } from "zod";\nconsole.log(banner(), greet("world"), z);\n',
  'apps/cli/src/banner.ts': 'export function banner(): string { return "cli"; }\n',
  'apps/cli/node_modules/zod/package.json': { name: 'zod', version: '3.25.76', type: 'module', types: './index.d.ts', main: './index.js' },
  'apps/cli/node_modules/zod/index.d.ts': 'export declare const z: unknown;\n',
  'apps/cli/node_modules/zod/index.js': 'export const z = {};\n',
};
const built = { ...unbuilt, ...dist };
const linked = { 'apps/cli/node_modules/@demo/lib': 'packages/lib' };
const MAIN = 'apps/cli/src/main.ts', GREET = 'packages/lib/src/greet/index.ts', DECLARATION = 'packages/lib/dist/greet/index.d.ts';

test('a built workspace package import resolves through its compiled exports to the captured source', t => {
  const root = workspace(t, built, linked);
  const facts = analyze(root);
  const workspaceImport = edge(facts, MAIN, '@demo/lib/greet');
  assert.equal(workspaceImport.to, GREET, 'the compiled declaration corresponds to one captured source');
  assert.equal(edge(facts, MAIN, './banner.js').to, 'apps/cli/src/banner.ts', 'relative imports are unchanged');
  assert.equal(edge(facts, MAIN, 'zod').resolved, false, 'an installed third-party package stays external');
  assert.deepEqual(facts.unresolved, { external: 1, outside: 0, unknown: 0, opaque: 0 });
  assert.deepEqual(facts.languageScope.compiledOutputs, [{ path: DECLARATION, present: true, source: GREET }]);
  assert.ok(correspondence(facts), 'the facts state that the link is correspondence, not provenance');
  const graph = buildGraph(facts, config);
  const owner = file => graph.fileModules[file];
  assert.notEqual(owner(MAIN), owner(GREET));
  assert.ok(graph.edges.some(item => item.from === owner(MAIN) && item.to === owner(GREET)),
    'the module graph links the two workspace packages');
});

test('an unbuilt workspace package keeps its external classification and records the missing output', t => {
  const facts = analyze(workspace(t, unbuilt, linked));
  assert.equal(edge(facts, MAIN, '@demo/lib/greet').resolved, false);
  assert.deepEqual(facts.unresolved, { external: 2, outside: 0, unknown: 0, opaque: 0 });
  assert.ok(facts.languageScope.compiledOutputs.some(output => output.path === DECLARATION && output.present === false),
    'a later build of this probed output can be detected');
  assert.equal(correspondence(facts), false);
});

test('a workspace root alias preserves linked outputs, missing probes and change attribution', t => {
  // Like a Windows 8.3 temp path, the alias differs from the native root
  // TypeScript returns when following the package link.
  const parent = temporary(t);
  const root = write(path.join(parent, 'checkout'), built, linked);
  write(parent, {}, { alias: 'checkout' });
  const alias = path.join(parent, 'alias');
  const base = captureChangeSide(alias, config);
  assert.equal(edge(base.facts, MAIN, '@demo/lib/greet').to, GREET);
  assert.deepEqual(base.facts.languageScope.compiledOutputs, [{ path: DECLARATION, present: true, source: GREET }]);
  const head = captureChangeSide(root, config);
  const { comparison } = buildChangeQuestion({ question: 'What changed?', entry: MAIN, config, base, head });
  assert.equal(comparison.bindingAttribution, 'same-observed-settings');

  fs.rmSync(path.join(root, 'packages/lib/dist'), { recursive: true });
  assert.ok(analyze(alias).languageScope.compiledOutputs.some(output => output.path === DECLARATION && !output.present));
});

test('composite layouts, explicit subpaths and agreeing configurations map TypeScript and JavaScript consumers', t => {
  const root = workspace(t, {
    'tsconfig.composite.json': { compilerOptions: { ...base, composite: true, allowJs: true } },
    'packages/util/package.json': { name: 'util-kit', type: 'module',
      exports: { './format': { types: './out/types/lib/format.d.ts', default: './out/js/lib/format.js' } } },
    // composite is inherited, so rootDir is this config's directory.
    'packages/util/tsconfig.json': { extends: '../../tsconfig.composite.json', compilerOptions: { outDir: 'out/js', declarationDir: 'out/types' }, include: ['lib'] },
    // A nearer config inherits the same layout and predicts the same outputs.
    'packages/util/lib/tsconfig.json': { extends: '../tsconfig.json', compilerOptions: { rootDir: '..' }, include: ['.'] },
    'packages/util/lib/format.ts': 'export function format(value: string): string { return value.trim(); }\n',
    'packages/util/out/js/lib/format.js': 'export function format(value) { return value.trim(); }\n',
    'packages/util/out/types/lib/format.d.ts': 'export declare function format(value: string): string;\n',
    'apps/cli/tsconfig.json': { compilerOptions: { ...base, rootDir: 'src', outDir: 'dist' } },
    'apps/cli/src/main.ts': 'import { format } from "util-kit/format";\nformat(" x ");\n',
    'apps/web/src/main.mjs': 'import { format } from "util-kit/format";\nformat(" y ");\n',
  }, { 'apps/cli/node_modules/util-kit': 'packages/util', 'apps/web/node_modules/util-kit': 'packages/util' });
  // Unlike dist and build, out/ is not excluded by default: a captured output would be a source itself.
  const facts = analyze(root, { ...config, exclude: [...config.exclude, '**/out/**'] });
  assert.equal(edge(facts, 'apps/cli/src/main.ts', 'util-kit/format').to, 'packages/util/lib/format.ts', 'the declaration output maps to its source');
  assert.equal(edge(facts, 'apps/web/src/main.mjs', 'util-kit/format').to, 'packages/util/lib/format.ts', 'the runtime JavaScript output maps to its source');
  assert.deepEqual(facts.languageScope.compiledOutputs.filter(output => output.present).map(output => output.path),
    ['packages/util/out/js/lib/format.js', 'packages/util/out/types/lib/format.d.ts']);
});

test('a declaration-only output links a TypeScript consumer but never becomes a JavaScript runtime edge', t => {
  const root = workspace(t, {
    ...built,
    'packages/lib/package.json': { name: '@demo/lib', type: 'module',
      exports: { './greet': { types: './types/greet/index.d.ts', default: './dist/greet/index.js' } } },
    'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: 'src', declarationDir: 'types', emitDeclarationOnly: true }, include: ['src'] },
    'packages/lib/types/greet/index.d.ts': 'export declare function greet(name: string): string;\n',
    'apps/web/src/main.mjs': 'import { greet } from "@demo/lib/greet";\ngreet("web");\n',
    'apps/web/src/view.jsx': 'import { greet } from "@demo/lib/greet";\nexport const View = () => greet("jsx");\n',
  }, { ...linked, 'apps/web/node_modules/@demo/lib': 'packages/lib' });
  const facts = analyze(root);
  assert.equal(edge(facts, MAIN, '@demo/lib/greet').to, GREET);
  const runtime = edge(facts, 'apps/web/src/main.mjs', '@demo/lib/greet');
  assert.equal(runtime.resolved, false, 'the hand-written dist JavaScript is not a predicted output of this config');
  assert.equal(edge(facts, 'apps/web/src/view.jsx', '@demo/lib/greet').resolved, false, 'JSX keeps the declaration but never links through it');
  assert.equal(facts.unresolved.unknown, 2);
});

test('conditional exports keep their selected target: ESM maps the emitted output, CommonJS keeps an unpredicted file', t => {
  const root = workspace(t, {
    ...built,
    'packages/lib/package.json': { name: '@demo/lib',
      exports: { '.': { types: './dist/greet/index.d.ts', import: './dist/greet/index.js', require: './dist/greet/index.cjs' } } },
    'packages/lib/dist/greet/index.cjs': 'exports.greet = name => `hi ${name}`;\n',
    'apps/web/src/main.mjs': 'import { greet } from "@demo/lib";\ngreet("esm");\n',
    'apps/web/src/main.cjs': 'const { greet } = require("@demo/lib");\ngreet("cjs");\n',
  }, { 'apps/web/node_modules/@demo/lib': 'packages/lib' });
  const facts = analyze(root);
  assert.equal(edge(facts, 'apps/web/src/main.mjs', '@demo/lib').to, GREET);
  assert.equal(edge(facts, 'apps/web/src/main.cjs', '@demo/lib').resolved, false, 'the require condition is not substituted');
});

test('a package that exports its sources directly keeps the direct edge and records no compiled output', t => {
  const facts = analyze(workspace(t, {
    ...built,
    'packages/lib/package.json': { name: '@demo/lib', type: 'module',
      exports: { './*': { types: './src/*/index.ts', import: './dist/*/index.js' } } },
  }, linked));
  assert.equal(edge(facts, MAIN, '@demo/lib/greet').to, GREET);
  assert.equal(facts.languageScope.compiledOutputs, undefined);
  assert.equal(correspondence(facts), false);
});

test('entry-only configs claim imported sources and missed aliases still fall back to package exports', t => {
  const facts = analyze(workspace(t, {
    ...built,
    'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: 'src', outDir: 'dist' }, files: ['src/entry.ts'] },
    'packages/lib/src/entry.ts': 'export * from "./greet/index.js";',
    'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'],
      compilerOptions: { baseUrl: '.', paths: { '@demo/lib/*': ['./missing/*'] } } },
  }, linked));
  assert.equal(edge(facts, MAIN, '@demo/lib/greet').to, GREET);
});

test('a marker cannot compete with an output that would overwrite its own declaration input', t => {
  const facts = analyze(workspace(t, {
    ...built,
    'packages/lib/tsconfig.build.json': { extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: 'legacy', outDir: 'dist', emitDeclarationOnly: true },
      files: ['legacy/greet/index.ts', 'dist/greet/index.d.ts'] },
    'packages/lib/legacy/greet/index.ts': 'export const greet = 1;',
  }, linked));
  assert.equal(edge(facts, MAIN, '@demo/lib/greet').to, GREET);
});

test('an excluded entry can block only outputs its project could emit', t => {
  const root = workspace(t, {
    ...built,
    'tools/tsconfig.json': { extends: '../tsconfig.base.json',
      compilerOptions: { rootDir: 'src', outDir: 'dist' }, files: ['src/ignored.ts'] },
    'tools/src/ignored.ts': 'export * from "./greet/index.js";',
    'tools/src/greet/index.ts': 'export const greet = 1;',
  }, linked);
  const options = { ...config, exclude: [...config.exclude, 'tools/src/ignored.ts'] };
  assert.equal(edge(analyze(root, options), MAIN, '@demo/lib/greet').to, GREET);
  for (const compilerOptions of [{ outDir: 'dist' }, { outDir: '../packages/lib/dist' }, { rootDir: 'src', outDir: '../packages/lib/dist' }]) {
    write(root, { 'tools/tsconfig.json': { extends: '../tsconfig.base.json', compilerOptions, files: ['src/ignored.ts'] } });
    assert.equal(edge(analyze(root, options), MAIN, '@demo/lib/greet').resolved, compilerOptions.outDir === 'dist');
  }
});

test('an excluded entry can move the inferred emit root above the analysis root', t => {
  const parent = workspace(t, { 'shared/helper.ts': 'export const helper = 1;' });
  const root = write(path.join(parent, 'repo'), {
    ...built,
    'packages/lib/package.json': { name: '@demo/lib', type: 'module', exports: { './greet': './dist/repo/tools/ignored.d.ts' } },
    'packages/lib/src/repo/tools/ignored.ts': 'export const greet = 1;',
    'packages/lib/dist/repo/tools/ignored.d.ts': 'export declare const greet = 1;',
    'tools/ignored.ts': 'export { helper as greet } from "../../shared/helper.js";',
    'tools/tsconfig.build.json': { extends: '../tsconfig.base.json', compilerOptions: { outDir: '../packages/lib/dist' }, files: ['ignored.ts'] },
  }, linked);
  const options = { ...config, exclude: [...config.exclude, 'tools/ignored.ts'] };
  assert.equal(edge(analyze(root, options), MAIN, '@demo/lib/greet').resolved, false);
  fs.rmSync(path.join(root, 'tools/tsconfig.build.json'));
  assert.equal(edge(analyze(root, options), MAIN, '@demo/lib/greet').to, 'packages/lib/src/repo/tools/ignored.ts');
});

test('ambiguous, ineligible or unsupported output correspondences stay unresolved', async t => {
  const libConfig = compilerOptions => ({ extends: '../../tsconfig.base.json', compilerOptions, include: ['src'] });
  const cases = [
    ['noEmit project', { 'packages/lib/tsconfig.json': libConfig({ rootDir: 'src', outDir: 'dist', noEmit: true }) }],
    // TS 5.x infers src/greet as the common source directory and emits
    // dist/index.d.ts; TS 6 uses the config directory instead.
    ['inferred rootDir', {
      'packages/lib/package.json': { name: '@demo/lib', type: 'module', exports: { './greet': { types: './dist/index.d.ts' } } },
      'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { outDir: 'dist' }, include: ['src/greet'] },
      'packages/lib/dist/index.d.ts': 'export declare function greet(name: string): string;\n',
    }],
    ['missing source', { [GREET]: null }],
    // A second project predicts the same output for a different source.
    ['conflicting ownership', {
      'packages/lib/legacy/tsconfig.json': { extends: '../../../tsconfig.base.json', compilerOptions: { rootDir: '.', outDir: '../dist' }, include: ['.'] },
      'packages/lib/legacy/greet/index.ts': 'export function greet(name: string): string { return name; }\n',
    }],
    // A root project whose directory contains the output predicts it for another source.
    ['conflicting eligible ownership', {
      'tsconfig.json': { extends: './tsconfig.base.json', compilerOptions: { rootDir: 'packages/lib/legacy', outDir: 'packages/lib/dist' }, include: ['packages/lib/legacy'] },
      'packages/lib/legacy/greet/index.ts': 'export function greet(name: string): string { return name; }\n',
    }],
    // Without rootDir, TS 5.x and 6.0 both emit legacy/greet to dist/greet;
    // that project marks the output ambiguous but never supplies the source.
    ['competing project without explicit rootDir', {
      'packages/lib/legacy/tsconfig.json': { extends: '../../../tsconfig.base.json', compilerOptions: { outDir: '../dist' }, include: ['.'] },
      'packages/lib/legacy/greet/index.ts': 'export function greet(name: string): string { return name; }\n',
      'packages/lib/legacy/other.ts': 'export const other = 1;\n',
    }],
    // A build-only configuration Archify does not load still emits into dist.
    ['undiscovered build configuration', {
      'packages/lib/tsconfig.build.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'legacy', outDir: 'dist' }, include: ['legacy'] },
      'packages/lib/legacy/greet/index.ts': 'export function greet(name: string): string { return name; }\n',
    }],
    ...['tsconfig.json', 'tsconfig.build.json'].map(name => [`imported competitor in ${name}`, {
      [`packages/lib/legacy/${name}`]: { extends: '../../../tsconfig.base.json',
        compilerOptions: { rootDir: '.', outDir: '../dist' }, files: ['entry.ts'] },
      'packages/lib/legacy/entry.ts': 'export * from "./greet/index.js";',
      'packages/lib/legacy/greet/index.ts': 'export const greet = 1;',
    }]),
    ['declaration output would overwrite an uncaptured input', {
      'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json',
        compilerOptions: { rootDir: 'src', outDir: 'dist', emitDeclarationOnly: true },
        files: ['src/greet/index.ts', 'dist/greet/index.d.ts'] },
    }],
    ['same-name paths alias even when exports would select the same file', {
      'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'],
        compilerOptions: { paths: { '@demo/lib/*': ['../../packages/lib/dist/*/index.js'] } } },
    }],
    ['same-name baseUrl lookup', {
      'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'],
        compilerOptions: { baseUrl: '../../packages/lib/dist' } },
      'apps/cli/src/main.ts': 'import "@demo/lib/greet.js";',
      'packages/lib/src/@demo/lib/greet.ts': 'export const greet = 1;',
      'packages/lib/dist/@demo/lib/greet.js': 'export const greet = 1;',
    }],
    // A path alias names the output file itself, not the package that encloses it.
    ['path alias to an output', {
      'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'],
        compilerOptions: { rootDir: 'src', outDir: 'dist', paths: { '@demo/lib-dist/*': ['../../packages/lib/dist/*/index.js'] } } },
      'apps/cli/src/main.ts': 'import { greet } from "@demo/lib-dist/greet";\ngreet("alias");\n',
    }],
    // The inherited rootDir resolves outside the package; TypeScript predicts in-place outputs it would not emit.
    ['source outside effective rootDir', {
      'tsconfig.base.json': { compilerOptions: { ...base, rootDir: './src' } },
      'packages/lib/package.json': { name: '@demo/lib', type: 'module', exports: { './*': { types: './src/*/index.d.ts' } } },
      'packages/lib/tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'] },
      'packages/lib/src/greet/index.d.ts': 'export declare function greet(name: string): string;\n',
    }],
  ];
  for (const [name, overrides] of cases) await t.test(name, t => {
    const facts = analyze(workspace(t, { ...built, ...overrides }, linked));
    const [result, ...others] = facts.imports.filter(item => item.from === MAIN && item.specifier.startsWith('@demo/'));
    assert.deepEqual([result.resolved, others.length], [false, 0], name);
    assert.equal(facts.unresolved.unknown, 1, name);
    assert.equal(correspondence(facts), false, name);
  });
  await t.test('relative path to an output', t => {
    const facts = analyze(workspace(t, { ...built, 'apps/cli/src/main.ts': 'import "../../../packages/lib/dist/greet/index.js";\n' }, linked));
    assert.equal(edge(facts, MAIN, '../../../packages/lib/dist/greet/index.js').resolved, false, 'a path names the output file itself');
    assert.equal(facts.languageScope.compiledOutputs, undefined);
  });
  await t.test('excluded source', t => {
    // Another captured source keeps the package config in the analysis.
    const root = workspace(t, { ...built, 'packages/lib/src/other/index.ts': 'export const other = 1;\n' }, linked);
    const facts = analyze(root, { ...config, exclude: [...config.exclude, 'packages/lib/src/greet/**'] });
    assert.equal(edge(facts, MAIN, '@demo/lib/greet').resolved, false);
    assert.ok(facts.files.every(file => file.path !== GREET));
    assert.ok(facts.languageScope.projects.some(project => project.config === 'packages/lib/tsconfig.json'));
  });
  await t.test('excluded project emitting into the package', t => {
    const root = workspace(t, { ...built,
      'packages/old/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src', outDir: '../lib/dist' }, include: ['src'] },
      'packages/old/src/greet/index.ts': 'export function greet(name: string): string { return name; }\n',
    }, linked);
    const facts = analyze(root, { ...config, exclude: [...config.exclude, 'packages/old/**'] });
    assert.ok(facts.files.every(file => !file.path.startsWith('packages/old/')));
    assert.equal(edge(facts, MAIN, '@demo/lib/greet').resolved, false, 'exclusion hides the project, not its claim');
  });
  for (const [name, files, exclude] of [
    ['configuration with a missing extended configuration', { 'packages/lib/legacy/tsconfig.json': { extends: '@acme/tsconfig/lib.json', compilerOptions: { rootDir: '.' } },
      'packages/lib/legacy/greet/index.ts': 'export function greet(name: string): string { return name; }\n' }, ['packages/lib/legacy/**']],
    ['unreadable build configuration', { 'packages/lib/tsconfig.build.json': '{ "compilerOptions": ' }, []],
  ]) await t.test(name, t => {
    // Its outputs are unknown, so no output links while the configuration remains.
    const facts = analyze(workspace(t, { ...built, ...files }, linked), { ...config, exclude: [...config.exclude, ...exclude] });
    assert.equal(edge(facts, MAIN, '@demo/lib/greet').resolved, false);
    assert.ok(facts.languageScope.limitations.some(text => text.includes('could not be read')));
  });
  await t.test('preserved symlinks', t => {
    const root = workspace(t, { ...built, 'apps/cli/tsconfig.json': { extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: 'src', outDir: 'dist', preserveSymlinks: true }, include: ['src'] } }, linked);
    const facts = analyze(root);
    assert.equal(edge(facts, MAIN, '@demo/lib/greet').resolved, false);
    assert.equal(facts.unresolved.external, 2, 'a node_modules path stays external');
  });
  await t.test('package outside the analyzed root', t => {
    const facts = analyze(path.join(workspace(t, built, linked), 'apps/cli'));
    assert.equal(edge(facts, 'src/main.ts', '@demo/lib/greet').resolved, false);
    assert.equal(facts.unresolved.external, 2, 'a linked package outside the root keeps its external classification');
    assert.equal(facts.languageScope.compiledOutputs, undefined);
  });
});

test('a JSX importer refused a declaration still records the output it selected', t => {
  const facts = analyze(workspace(t, { ...built, 'apps/cli/src/main.ts': 'export {};\n',
    'apps/cli/src/view.jsx': 'import { greet } from "@demo/lib/greet";\nexport const View = () => greet("jsx");\n' }, linked));
  assert.equal(edge(facts, 'apps/cli/src/view.jsx', '@demo/lib/greet').resolved, false);
  assert.deepEqual(facts.languageScope.compiledOutputs, [{ path: DECLARATION, present: true, source: GREET }],
    'removing only the declaration would let the runtime output link');
});

// NodeNext JavaScript self-references next to a null condition take the
// bounded runtime-target selection, which names a file without probing it.
test('a selected runtime package target links only when its predicted output exists', t => {
  const files = {
    ...unbuilt,
    'packages/lib/package.json': { name: '@demo/lib', type: 'module', exports: { '.': { import: './dist/greet/index.js', require: null } } },
    'packages/lib/scripts/jsconfig.json': { compilerOptions: { module: 'NodeNext' } },
    'packages/lib/scripts/use.mjs': 'import { greet } from "@demo/lib";\ngreet("self");\n',
  };
  const missing = analyze(workspace(t, files));
  assert.equal(edge(missing, 'packages/lib/scripts/use.mjs', '@demo/lib').resolved, false);
  assert.deepEqual(missing.languageScope.compiledOutputs, [{ path: 'packages/lib/dist/greet/index.js', present: false }]);
  const present = analyze(workspace(t, { ...files, ...dist }));
  assert.equal(edge(present, 'packages/lib/scripts/use.mjs', '@demo/lib').to, GREET);
});

// Shared inherited outDir (resolved against the base config) makes two packages
// claim one output; uniqueness is checked across configurations, not per config.
test('a shared inherited outDir makes the root output ambiguous', t => {
  const root = workspace(t, {
    'package.json': { name: '@demo/all', type: 'module', exports: { './*': { types: './dist/*.d.ts', import: './dist/*.js' } } },
    'tsconfig.base.json': { compilerOptions: { ...base, outDir: './dist' } },
    'packages/a/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src' }, include: ['src'] },
    'packages/a/src/greet.ts': 'export const greet = "a";\n',
    'packages/b/tsconfig.json': { extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src' }, include: ['src'] },
    'packages/b/src/greet.ts': 'export const greet = "b";\n',
    'dist/greet.d.ts': 'export declare const greet: string;\n',
    'tools/use.ts': 'import { greet } from "@demo/all/greet";\nconsole.log(greet);\n',
  });
  const facts = analyze(root);
  const result = edge(facts, 'tools/use.ts', '@demo/all/greet');
  assert.equal(result.resolved, false);
  assert.deepEqual(facts.languageScope.compiledOutputs, [{ path: 'dist/greet.d.ts', present: true }]);
  // Excluding the competing project hides its sources, not its configuration's claim.
  const excluded = analyze(root, { ...config, exclude: [...config.exclude, 'packages/b/**'] });
  assert.ok(excluded.files.every(file => !file.path.startsWith('packages/b/')));
  assert.equal(edge(excluded, 'tools/use.ts', '@demo/all/greet').resolved, false, 'the excluded project still makes the output ambiguous');
});

test('change questions detect builds, cleans and workspace link changes after capture, but not rebuilt contents', t => {
  const dir = temporary(t);
  const sides = files => ['base', 'head'].map(side => write(path.join(dir, side), files, linked));
  const ask = () => {
    const [baseRoot, root] = [path.join(dir, 'base'), path.join(dir, 'head')];
    return { question: 'What changed?', entry: MAIN, config, base: captureChangeSide(baseRoot, config), head: captureChangeSide(root, config) };
  };
  const stale = captured => buildChangeQuestion(captured).comparison.reasons.filter(reason => reason.code === 'resolution-input-changed').map(reason => reason.side);
  sides(built);
  let captured = ask();
  assert.deepEqual(stale(captured), []);
  fs.writeFileSync(path.join(dir, 'base', DECLARATION), 'export declare function greet(name?: string): string;\n');
  assert.deepEqual(stale(captured), [], 'rebuilt output contents do not change the resolution');
  fs.rmSync(path.join(dir, 'base/packages/lib/dist'), { recursive: true });
  assert.deepEqual(stale(captured), ['base'], 'a clean after capture is detected');
  captured = ask();
  assert.equal(buildChangeQuestion(captured).comparison.reasons.some(reason => reason.code === 'resolution-settings-differ'), true,
    'a built and an unbuilt side do not share resolution settings');
  assert.ok(buildChangeQuestion(captured).comparison.resolutionChanges.inputChanges.items.some(item => item.file === '<root>/' + DECLARATION));
  write(path.join(dir, 'base'), dist);
  assert.deepEqual(stale(captured), ['base'], 'a build after capture is detected');
  captured = ask();
  fs.rmSync(path.join(dir, 'head/apps/cli/node_modules/@demo/lib'));
  assert.deepEqual(stale(captured), ['head'], 'removing the workspace link is detected through the recorded package read');
});

test('report comparisons distinguish a build-state change from a rebuilt output or a code change', t => {
  const context = root => {
    const { facts } = extractFacts(root, { language: 'ts', config });
    return evaluateGraph(buildGraph(facts, config), config, facts, { root }).analysis;
  };
  const root = workspace(t, built, linked);
  const before = context(root);
  fs.writeFileSync(path.join(root, DECLARATION), 'export declare function greet(name?: string): string;\n');
  write(root, { 'packages/lib/src/extra/index.ts': 'export const extra = 1;\n', 'apps/cli/src/extra.ts': 'import "@demo/lib/extra";\n' });
  const changed = context(root);
  assert.ok(changed.tsCompiledOutputs.some(output => output.path === 'packages/lib/dist/extra/index.d.ts' && !output.present));
  assert.deepEqual(comparability(before, changed), { comparable: true, reasons: [] },
    'rebuilt contents and a new import probing an unbuilt output remain comparable');
  fs.rmSync(path.join(root, 'packages/lib/dist'), { recursive: true });
  const cleaned = comparability(before, context(root));
  assert.equal(cleaned.comparable, false);
  assert.deepEqual(cleaned.reasons.map(reason => reason.code), ['typescript-compiled-outputs-changed']);
  fs.writeFileSync(path.join(root, 'packages/lib/tsconfig.json'), JSON.stringify({ extends: '../../tsconfig.base.json', compilerOptions: { rootDir: 'src', outDir: 'build' }, include: ['src'] }));
  assert.ok(comparability(before, context(root)).reasons.some(reason => reason.code === 'typescript-project-scope-changed'),
    'an effective compiler configuration change keeps its existing reason');
});

test('a workspace link retargeted to an identical package invalidates navigation', t => {
  const root = workspace(t, built, linked);
  fs.cpSync(path.join(root, 'packages/lib'), path.join(root, 'packages/copy'), { recursive: true });
  const baseSide = captureChangeSide(root, config);
  fs.rmSync(path.join(root, 'apps/cli/node_modules/@demo/lib'));
  write(root, {}, { 'apps/cli/node_modules/@demo/lib': 'packages/copy' });
  const head = captureChangeSide(root, config);
  assert.equal(edge(baseSide.facts, MAIN, '@demo/lib/greet').to, GREET);
  assert.equal(edge(head.facts, MAIN, '@demo/lib/greet').to, 'packages/copy/src/greet/index.ts');
  const result = buildChangeQuestion({ question: 'What changed?', entry: MAIN, config, base: baseSide, head });
  assert.deepEqual(result.comparison.reasons.filter(r => r.code === 'resolution-input-changed').map(r => r.side), ['base']);
});

test('adding an import of an existing output preserves binding attribution', t => {
  const side = suffix => captureChangeSide(workspace(t, {
    ...built, [MAIN]: built[MAIN] + suffix,
    'packages/lib/src/run/index.ts': 'export const run = 1;',
    'packages/lib/dist/run/index.d.ts': 'export declare const run = 1;',
  }, linked), config);
  const result = buildChangeQuestion({ question: 'What changed?', entry: MAIN, config,
    base: side(''), head: side('import "@demo/lib/run";') });
  assert.equal(result.comparison.bindingAttribution, 'same-observed-settings');
});

test('the first missing output probe checks build configs for freshness without inventing a settings change', t => {
  const marker = 'tools/tsconfig.build.json';
  const side = (probe, noEmit = true) => captureChangeSide(workspace(t, {
    ...unbuilt,
    'packages/lib/package.json': { name: '@demo/lib', type: 'module',
      exports: { './direct': './src/greet/index.ts', './greet': './dist/greet/index.d.ts' } },
    [MAIN]: 'import "@demo/lib/direct";' + (probe ? 'import "@demo/lib/greet";' : ''),
    [marker]: { compilerOptions: { noEmit } },
  }, linked), config);
  const baseSide = side(false), head = side(true);
  const compare = base => buildChangeQuestion({ question: 'What changed?', entry: MAIN, config, base, head }).comparison;
  assert.equal(baseSide.facts.languageScope.compiledOutputs, undefined);
  assert.ok(head.facts.languageScope.compiledOutputs.some(output => output.path === DECLARATION && !output.present));
  assert.equal(compare(baseSide).bindingAttribution, 'same-observed-settings');
  assert.equal(compare(baseSide).resolutionChanges.inputChanges.total, 0);
  assert.ok(compare(side(true, false)).resolutionChanges.inputChanges.items.some(item => item.file === '<root>/' + marker));
  write(head.root, { [marker]: { compilerOptions: { noEmit: false } } });
  assert.ok(compare(baseSide).reasons.some(reason => reason.code === 'resolution-input-changed' && reason.side === 'head'));
});

test('a build-only configuration can invalidate an otherwise unchanged finding comparison', t => {
  const root = workspace(t, { ...built, 'packages/lib/legacy/greet/index.ts': 'export const greet = 1;' }, linked);
  const context = facts => evaluateGraph(buildGraph(facts, config), config, facts, { root }).analysis;
  const before = analyze(root);
  write(root, { 'packages/lib/tsconfig.build.json': { extends: '../../tsconfig.base.json',
    compilerOptions: { rootDir: 'legacy', outDir: 'dist' }, include: ['legacy'] } });
  const after = analyze(root);
  assert.equal(edge(before, MAIN, '@demo/lib/greet').to, GREET);
  assert.equal(edge(after, MAIN, '@demo/lib/greet').resolved, false);
  assert.equal(comparability(context(before), context(after)).comparable, false);
});
