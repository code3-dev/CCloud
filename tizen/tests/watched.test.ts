import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStorage } from './helpers';

installBrowserStorage();

const { WatchedService } = await import('../src/data/watched');

test('mark, unmark and count watched episodes', () => {
  const watched = new WatchedService();
  watched.clear();
  assert.equal(watched.has(4, 2, 9), false);
  watched.mark(4, 2, 9);
  assert.equal(watched.has(4, 2, 9), true);
  assert.equal(watched.has(4, 2, 10), false);
  assert.equal(watched.count(), 1);
  watched.unmark(4, 2, 9);
  assert.equal(watched.count(), 0);
});

test('marking twice is idempotent and emits once', () => {
  const watched = new WatchedService();
  watched.clear();
  let changes = 0;
  const off = watched.onChange.on(() => {
    changes += 1;
  });
  watched.mark(1, 1, 1);
  watched.mark(1, 1, 1);
  off();
  assert.equal(watched.count(), 1);
  assert.equal(changes, 1);
});

test('invalid ids are ignored', () => {
  const watched = new WatchedService();
  watched.clear();
  watched.mark(0, 1, 1);
  watched.mark(1, -1, 1);
  watched.mark(1, 1, Number.NaN);
  assert.equal(watched.count(), 0);
});

test('watched marks persist across instances', () => {
  const first = new WatchedService();
  first.clear();
  first.mark(7, 3, 12);
  const second = new WatchedService();
  assert.equal(second.has(7, 3, 12), true);
});
