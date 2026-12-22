import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cppPythonCandidates, cppPythonUnusable } from '../extract/cpp/index.mjs';

test('Windows tries python3, python and the py launcher, POSIX keeps python3', () => {
  assert.deepEqual(cppPythonCandidates('win32', {}), [['python3'], ['python'], ['py', '-3']]);
  assert.deepEqual(cppPythonCandidates('linux', {}), [['python3']]);
  assert.deepEqual(cppPythonCandidates('darwin', {}), [['python3']]);
});

test('ARCHIFY_CPP_PYTHON is the only candidate when it is set', () => {
  assert.deepEqual(cppPythonCandidates('win32', { ARCHIFY_CPP_PYTHON: 'C:\\Python\\python.exe' }), [
    ['C:\\Python\\python.exe'],
  ]);
  assert.deepEqual(cppPythonCandidates('linux', { ARCHIFY_CPP_PYTHON: 'python3.13' }), [['python3.13']]);
});

test('a missing or Store alias interpreter is unusable, a real helper failure is not', () => {
  const missing = Object.assign(new Error('spawn python3 ENOENT'), { code: 'ENOENT' });
  assert.equal(cppPythonUnusable({ error: missing }), true);
  assert.equal(cppPythonUnusable({ status: 9009, stderr: '' }), true);
  assert.equal(
    cppPythonUnusable({
      status: 1,
      stderr: 'Python was not found; run without arguments to install from the Microsoft Store',
    }),
    true,
  );
  assert.equal(cppPythonUnusable({ status: 1, stderr: 'Traceback: No module named clang' }), false);
  assert.equal(cppPythonUnusable({ status: 0, stdout: '{}' }), false);
});
