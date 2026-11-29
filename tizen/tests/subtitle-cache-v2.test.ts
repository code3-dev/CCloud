import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  loadCachedCues,
  loadCachedScan,
  mergeTimeRanges,
  saveCachedCues,
  saveCachedScan,
} from '../src/player/subtitle-cache';

function cues(count: number, prefix: string) {
  const list = [];
  for (let index = 0; index < count; index += 1) {
    list.push({ start: index * 1000, end: index * 1000 + 900, text: `${prefix} ${index}` });
  }
  return list;
}

describe('subtitle cache v2', () => {
  it('round-trips a partial scan with its covered ranges and validators', () => {
    const url = 'http://cdn.example/partial.mkv';
    const entry = {
      url,
      cues: cues(3, 'partial'),
      ranges: [
        { from: 0, to: 30_000 },
        { from: 90_000, to: 120_000 },
      ],
      complete: false,
      etag: '"etag-1"',
      lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT',
      totalBytes: 148_915_268,
      savedAt: 1234,
    };
    saveCachedScan(url, entry);
    const loaded = loadCachedScan(url);
    assert.deepEqual(loaded, entry);
  });

  it('refuses to store an entry without a covered range', () => {
    const url = 'http://cdn.example/no-ranges.mkv';
    saveCachedScan(url, {
      url,
      cues: cues(2, 'x'),
      ranges: [],
      complete: false,
      savedAt: 1,
    });
    assert.equal(loadCachedScan(url), null);
  });

  it('ignores an entry saved under a different URL', () => {
    const url = 'http://cdn.example/owner.mkv';
    saveCachedScan(url, {
      url,
      cues: cues(2, 'owner'),
      ranges: [{ from: 0, to: 10_000 }],
      complete: false,
      savedAt: 1,
    });
    assert.equal(loadCachedScan('http://cdn.example/other.mkv'), null);
  });

  it('treats legacy cue-only entries as complete full-file scans', () => {
    const url = 'http://cdn.example/legacy.mkv';
    const saved = cues(2, 'legacy');
    saveCachedCues(url, saved);

    const scan = loadCachedScan(url);
    assert.ok(scan);
    assert.equal(scan.complete, true);
    assert.deepEqual(scan.ranges, [{ from: 0, to: Number.MAX_SAFE_INTEGER }]);
    assert.deepEqual(loadCachedCues(url), saved);
  });
});

describe('mergeTimeRanges', () => {
  it('merges overlapping and adjacent ranges', () => {
    assert.deepEqual(
      mergeTimeRanges([
        { from: 30, to: 50 },
        { from: 0, to: 10 },
        { from: 10, to: 20 },
        { from: 45, to: 70 },
      ]),
      [
        { from: 0, to: 20 },
        { from: 30, to: 70 },
      ]
    );
  });

  it('keeps real gaps and drops invalid input', () => {
    assert.deepEqual(
      mergeTimeRanges([
        { from: 0, to: 10 },
        { from: 20, to: 10 },
        { from: 30, to: 40 },
        { from: Number.NaN, to: 10 },
      ]),
      [
        { from: 0, to: 10 },
        { from: 30, to: 40 },
      ]
    );
  });

  it('represents the end of the file with MAX_SAFE_INTEGER', () => {
    assert.deepEqual(mergeTimeRanges([{ from: 90_000, to: Number.MAX_SAFE_INTEGER }]), [
      { from: 90_000, to: Number.MAX_SAFE_INTEGER },
    ]);
  });
});
