import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEEDS,
  clampPosition,
  formatTime,
  isEffectivelyComplete,
  nextSpeed,
  speedLabel,
} from '../src/player/format';

test('formatTime renders minutes and hours', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(9_000), '0:09');
  assert.equal(formatTime(61_000), '1:01');
  assert.equal(formatTime(59 * 60_000 + 59_000), '59:59');
  assert.equal(formatTime(3_661_000), '1:01:01');
});

test('formatTime tolerates invalid and negative values', () => {
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
  assert.equal(formatTime(Number.POSITIVE_INFINITY), '0:00');
});

test('clampPosition keeps positions inside the stream', () => {
  assert.equal(clampPosition(5_000, 10_000), 5_000);
  assert.equal(clampPosition(-1, 10_000), 0);
  assert.equal(clampPosition(20_000, 10_000), 10_000);
  assert.equal(clampPosition(5_000, 0), 5_000);
});

test('speed control cycles through the AVPlay-supported rates', () => {
  assert.deepEqual([...SPEEDS], [1, 2, 4, 8]);
  assert.equal(nextSpeed(1), 2);
  assert.equal(nextSpeed(8), 1);
  assert.equal(nextSpeed(3), 1);
  assert.equal(speedLabel(1), 'Normal');
  assert.equal(speedLabel(4), '4×');
});

test('85% or more counts as effectively complete', () => {
  assert.equal(isEffectivelyComplete(8_500, 10_000), true);
  assert.equal(isEffectivelyComplete(8_499, 10_000), false);
  assert.equal(isEffectivelyComplete(0, 0), false);
});
