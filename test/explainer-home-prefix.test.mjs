import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homePrefix, isWithinHome } from '../archify/explainer/render.mjs';

test('homePrefix keeps the Windows volume in a home identity', () => {
  assert.equal(homePrefix('C:/Users/alice/project/page.html'), 'C:/Users/alice');
  assert.equal(homePrefix('c:/Users/alice/project/page.html'), 'C:/Users/alice');
  assert.equal(homePrefix('D:/Users/alice/project/page.html'), 'D:/Users/alice');
  assert.equal(homePrefix('/Users/alice/project/page.html'), '/Users/alice');
  assert.equal(homePrefix('/home/bob/project/page.html'), '/home/bob');
  assert.equal(homePrefix('/workspaces/archify/page.html'), null);
});

test('homePrefix normalizes Windows backslashes', () => {
  const sep = String.fromCharCode(92);
  assert.equal(homePrefix('C:' + sep + 'Users' + sep + 'alice' + sep + 'project'), 'C:/Users/alice');
});

test('isWithinHome accepts a Windows page under the same home', () => {
  assert.equal(isWithinHome('C:/Users/alice/project', 'C:/Users/alice'), true);
  assert.equal(isWithinHome('C:/Users/alice', 'C:/Users/alice'), true);
});

test('isWithinHome rejects a path on a different volume', () => {
  assert.equal(isWithinHome('D:/Users/alice/project', 'C:/Users/alice'), false);
});

test('home detection recognizes mixed-case roots while comparisons follow the path platform', () => {
  const home = homePrefix('c:\\uSeRs\\Alice\\private');
  assert.equal(home, 'C:/uSeRs/Alice');
  assert.equal(isWithinHome('c:\\USERS\\alice\\project', home), true);
  assert.equal(isWithinHome('C:/users/Alice2/project', home), false);
  assert.equal(homePrefix('/HOME/Alice/private'), '/HOME/Alice');
  assert.equal(isWithinHome('/home/alice/project', '/home/Alice'), process.platform === 'win32');
});

test('isWithinHome requires a directory boundary', () => {
  assert.equal(isWithinHome('/Users/alice2/project', '/Users/alice'), false);
  assert.equal(isWithinHome('/Users/alice/project', '/Users/alice'), true);
  assert.equal(isWithinHome('/Users/alice', '/Users/alice'), true);
  assert.equal(isWithinHome('/home/bob2/project', '/home/bob'), false);
  assert.equal(isWithinHome('/home/bob/project', '/home/bob'), true);
});
