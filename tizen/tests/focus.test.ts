import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeScrollTarget, pickInDirection } from '../src/core/focus';

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height };
}

// 2x2 grid: 0 1
//           2 3
const GRID = [
  rect(0, 0, 100, 100),
  rect(120, 0, 100, 100),
  rect(0, 120, 100, 100),
  rect(120, 120, 100, 100),
];

test('picks the adjacent card right and left', () => {
  assert.equal(pickInDirection(GRID[0], GRID, 'right'), 1);
  assert.equal(pickInDirection(GRID[1], GRID, 'left'), 0);
  assert.equal(pickInDirection(GRID[2], GRID, 'right'), 3);
});

test('picks the adjacent card down and up', () => {
  assert.equal(pickInDirection(GRID[0], GRID, 'down'), 2);
  assert.equal(pickInDirection(GRID[1], GRID, 'down'), 3);
  assert.equal(pickInDirection(GRID[3], GRID, 'up'), 1);
});

test('returns -1 when nothing exists in the requested direction', () => {
  assert.equal(pickInDirection(GRID[0], GRID, 'left'), -1);
  assert.equal(pickInDirection(GRID[0], GRID, 'up'), -1);
  assert.equal(pickInDirection(GRID[3], GRID, 'right'), -1);
  assert.equal(pickInDirection(GRID[3], GRID, 'down'), -1);
});

test('prefers alignment over raw distance for vertical navigation', () => {
  const current = rect(0, 0, 100, 100);
  const aligned = rect(10, 300, 100, 100);
  const nearerButOffset = rect(300, 140, 100, 100);
  const index = pickInDirection(current, [current, aligned, nearerButOffset], 'down');
  assert.equal(index, 1);
});

test('sidebar to content navigation crosses columns', () => {
  const sidebar = rect(0, 200, 200, 50);
  const content = rect(240, 190, 300, 80);
  const belowInSidebar = rect(0, 260, 200, 50);
  const index = pickInDirection(sidebar, [sidebar, content, belowInSidebar], 'right');
  assert.equal(index, 1);
});

test('a candidate must be strictly in the direction', () => {
  const current = rect(100, 100, 100, 100);
  const overlapping = rect(100, 100, 100, 100);
  assert.equal(pickInDirection(current, [current, overlapping], 'right'), -1);
});

test('a wide seek bar wins over a distant button above-left', () => {
  // Player layout: [stage] [back at the top-left] [timeline above the control row]
  //                 [play button in the control row]
  const stage = rect(0, 0, 1000, 700);
  const back = rect(36, 41, 44, 44);
  const timeline = rect(122, 563, 756, 28);
  const play = rect(123, 605, 95, 42);
  const down = rect(226, 605, 79, 42);
  const nodes = [stage, back, timeline, play, down];
  assert.equal(pickInDirection(play, nodes, 'up'), 2);
});

test('a wide bar and the centred button below it stay paired', () => {
  const timeline = rect(122, 563, 756, 28);
  const play = rect(452, 605, 96, 42);
  const info = rect(876, 605, 80, 42);
  const nodes = [timeline, play, info];
  assert.equal(pickInDirection(play, nodes, 'up'), 0);
  assert.equal(pickInDirection(timeline, nodes, 'down'), 1);
});

// Settings page at 1920x1080: 3314 px of content, no focusable below the last button
// ("Reset all settings", bottom 2594) while the About card runs to 3210. Without edge
// scrolling the remote can never reach the end of that card.
test('edge scrolling reaches read-only content below the last control', () => {
  const clientHeight = 1080;
  const scrollHeight = 3314;
  let scrollTop = 0;
  // Down presses at the last focusable keep paging until the very bottom.
  const offsets: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const next = edgeScrollTarget(scrollTop, scrollHeight, clientHeight, 'down');
    if (next === null) break;
    scrollTop = next;
    offsets.push(next);
  }
  assert.deepEqual(offsets, [648, 1296, 1944, 2234]);
  assert.equal(scrollTop, scrollHeight - clientHeight);
  assert.equal(edgeScrollTarget(scrollTop, scrollHeight, clientHeight, 'down'), null);
});

test('edge scrolling moves back up and stops at the top', () => {
  assert.equal(edgeScrollTarget(300, 3314, 1080, 'up'), 0);
  assert.equal(edgeScrollTarget(0, 3314, 1080, 'up'), null);
});

