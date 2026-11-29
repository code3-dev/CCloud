import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SCRUB_STEP_MS,
  MIN_SCRUB_STEP_MS,
  moveScrubTarget,
  scrubStepFor,
} from '../src/player/timeline';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

test('scrub step stays inside 5–30 seconds and scales with duration', () => {
  assert.equal(scrubStepFor(0), MIN_SCRUB_STEP_MS);
  assert.equal(scrubStepFor(60_000), MIN_SCRUB_STEP_MS);
  assert.equal(scrubStepFor(45 * MINUTE), 9_000);
  assert.equal(scrubStepFor(2 * HOUR), 24_000);
  assert.equal(scrubStepFor(10 * HOUR), MAX_SCRUB_STEP_MS);
});

test('scrub step is not the fixed seek step on normal titles', () => {
  assert.notEqual(scrubStepFor(HOUR), 10_000);
  assert.notEqual(scrubStepFor(2 * HOUR), 10_000);
});

test('moveScrubTarget moves both ways and clamps at the edges', () => {
  const duration = HOUR;
  const step = scrubStepFor(duration);
  assert.equal(moveScrubTarget(30 * MINUTE, 1, duration), 30 * MINUTE + step);
  assert.equal(moveScrubTarget(30 * MINUTE, -1, duration), 30 * MINUTE - step);
  assert.equal(moveScrubTarget(0, -1, duration), 0);
  assert.equal(moveScrubTarget(duration, 1, duration), duration);
  assert.equal(moveScrubTarget(1000, -1, duration), 0);
});

test('moveScrubTarget handles unknown duration without going negative', () => {
  assert.equal(moveScrubTarget(0, -1, 0), 0);
  assert.equal(moveScrubTarget(0, 1, 0), MIN_SCRUB_STEP_MS);
});
