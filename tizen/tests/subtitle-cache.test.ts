import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCachedCues, saveCachedCues } from '../src/player/subtitle-cache';

function cues(count: number, prefix: string) {
  const list = [];
  for (let index = 0; index < count; index += 1) {
    list.push({ start: index * 1000, end: index * 1000 + 900, text: `${prefix} ${index}` });
  }
  return list;
}

describe('subtitle sidecar cache', () => {
  it('round-trips cues for the same URL', () => {
    const url = 'http://cdn.example/episode-a.mkv';
    const saved = cues(3, 'first');
    saveCachedCues(url, saved);
    assert.deepEqual(loadCachedCues(url), saved);
  });

  it('returns null for unknown URLs and never confuses two entries', () => {
    const saved = cues(2, 'second');
    saveCachedCues('http://cdn.example/episode-b.mkv', saved);
    assert.equal(loadCachedCues('http://cdn.example/episode-z.mkv'), null);
    assert.deepEqual(loadCachedCues('http://cdn.example/episode-b.mkv'), saved);
  });

  it('ignores empty and malformed cue lists', () => {
    const url = 'http://cdn.example/empty.mkv';
    saveCachedCues(url, []);
    assert.equal(loadCachedCues(url), null);
    saveCachedCues(url, [{ start: 0, end: 1000, text: '' }]);
    assert.equal(loadCachedCues(url), null);
  });

  it('keeps the newest five entries and evicts the oldest', () => {
    const urls = [0, 1, 2, 3, 4, 5, 6].map((index) => `http://cdn.example/lru-${index}.mkv`);
    for (const url of urls) saveCachedCues(url, cues(1, url));

    assert.equal(loadCachedCues(urls[0]), null);
    assert.equal(loadCachedCues(urls[1]), null);
    for (const url of urls.slice(2)) {
      assert.ok(loadCachedCues(url), `expected ${url} to be cached`);
    }
  });

  it('moves a re-saved URL to the front of the eviction order', () => {
    const urls = [0, 1, 2, 3, 4, 5].map((index) => `http://cdn.example/touch-${index}.mkv`);
    for (const url of urls.slice(0, 5)) saveCachedCues(url, cues(1, url));

    // Touch the oldest entry again, then add one more: the untouched one must be evicted.
    saveCachedCues(urls[0], cues(2, 'touched'));
    saveCachedCues(urls[5], cues(1, 'new'));

    assert.ok(loadCachedCues(urls[0]));
    assert.equal(loadCachedCues(urls[1]), null);
    assert.deepEqual(loadCachedCues(urls[0]), cues(2, 'touched'));
  });
});
