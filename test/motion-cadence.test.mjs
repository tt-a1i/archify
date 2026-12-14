import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const governor = read('viewer/motion-governor.js');
const relay = Object.fromEntries(
  [...governor.match(/var RELAY = \{([\s\S]*?)\};/)[1].matchAll(/(\w+):\s*([\d.]+)/g)].map(([, key, value]) => [key, Number(value)]),
);

test('default ambient cadence runs at 0.55x of the original relay timings', () => {
  const original = { speed: 280, minTravel: 0.42, maxTravel: 1.5, handoff: 0.1, dwell: 0.55, maxSpan: 9, land: 0.9, rest: 1.4, minCycle: 3.6 };
  for (const [key, value] of Object.entries(original)) {
    const expected = key === 'speed' ? value * 0.55 : value / 0.55;
    assert.ok(Math.abs(relay[key] - expected) / expected < 0.02, `${key} is ${relay[key]}, expected about ${expected.toFixed(2)}`);
  }
});

test('the Story native motion copy and the default WebM capture follow the slowed cycle', () => {
  assert.equal(read('archify/story/native-motion.js'), governor);
  const duration = Number(read('viewer/export.js').match(/var MOTION_DURATION = (\d+);/)[1]);
  assert.ok(duration >= relay.minCycle * 1000, 'default capture covers a full minimum cycle');
});
