import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IndexUnavailableError,
  loadMkvIndex,
  selectAnchor,
  type MkvIndex,
} from '../src/player/mkv-index';
import { buildMkvFixture, createFakeByteSource } from './mkv-fixture';

const OPTIONS = {
  metadataBytes: 64 * 1024,
  rangeBytes: 256 * 1024,
  maxCuesBytes: 4 * 1024 * 1024,
};

describe('MKV index reader', () => {
  it('reads SeekHead, Info, Tracks and Cues from a Range source', async () => {
    const fixture = buildMkvFixture();
    const source = createFakeByteSource(fixture.bytes);
    const loaded = await loadMkvIndex(source, OPTIONS);

    assert.equal(loaded.index.segmentDataStart, fixture.segmentDataStart);
    assert.equal(loaded.index.totalBytes, fixture.totalBytes);
    assert.equal(loaded.index.timestampScaleNs, 1_000_000);
    assert.equal(loaded.index.tracks.length, 3);
    assert.ok(loaded.index.subtitleTrack);
    assert.equal(loaded.index.subtitleTrack.number, fixture.subtitleTrack);
    assert.equal(loaded.index.subtitleTrack.language, 'per');
    assert.equal(loaded.index.subtitleTrack.codecId, 'S_TEXT/ASS');
    assert.equal(loaded.index.videoTrack, fixture.videoTrack);
    assert.equal(loaded.etag, '"fixture-etag"');
    assert.equal(loaded.lastModified, 'Mon, 01 Jan 2024 00:00:00 GMT');
  });

  it('maps cue times to absolute cluster offsets for every track', async () => {
    const fixture = buildMkvFixture();
    const source = createFakeByteSource(fixture.bytes);
    const loaded = await loadMkvIndex(source, OPTIONS);

    const subtitleCues = loaded.index.cueGroups.get(fixture.subtitleTrack) || [];
    assert.equal(subtitleCues.length, fixture.clusters.length);
    fixture.clusters.forEach((cluster, index) => {
      assert.equal(subtitleCues[index].timeMs, cluster.timeMs);
      assert.equal(subtitleCues[index].clusterOffset, cluster.absoluteOffset);
    });

    const videoCues = loaded.index.cueGroups.get(fixture.videoTrack) || [];
    assert.equal(videoCues.length, fixture.clusters.length);
    assert.equal(loaded.index.firstClusterOffset, fixture.clusters[0].absoluteOffset);
  });

  it('only reads the metadata prefix and the Cues element', async () => {
    const fixture = buildMkvFixture();
    const source = createFakeByteSource(fixture.bytes);
    await loadMkvIndex(source, OPTIONS);

    assert.ok(source.requests.length >= 2);
    assert.equal(source.requests[0].start, 0);
    for (const request of source.requests) {
      assert.ok(request.start < 64 * 1024, `unexpected read at byte ${request.start}`);
    }
    const cueRequest = source.requests[source.requests.length - 1];
    assert.ok(cueRequest.start > fixture.totalBytes - 4096);
  });

  it('fails cleanly when the file has no Cues index', async () => {
    const fixture = buildMkvFixture({ cues: false });
    const source = createFakeByteSource(fixture.bytes);
    await assert.rejects(loadMkvIndex(source, OPTIONS), IndexUnavailableError);
  });

  it('fails cleanly when the Cues element exceeds the configured budget', async () => {
    const fixture = buildMkvFixture();
    const source = createFakeByteSource(fixture.bytes);
    await assert.rejects(
      loadMkvIndex(source, { ...OPTIONS, maxCuesBytes: 64 }),
      IndexUnavailableError
    );
  });

  it('fails cleanly when the file is not Matroska', async () => {
    const source = createFakeByteSource(new Uint8Array(1024));
    await assert.rejects(loadMkvIndex(source, OPTIONS), IndexUnavailableError);
  });
});

function indexWith(
  cues: MkvIndex['cues'],
  subtitleTrack = 3,
  videoTrack: number | null = 1
): MkvIndex {
  const cueGroups = new Map<number, MkvIndex['cues']>();
  for (const cue of cues) {
    const list = cueGroups.get(cue.track) || [];
    list.push(cue);
    cueGroups.set(cue.track, list);
  }
  for (const list of cueGroups.values()) {
    list.sort((a, b) => a.timeMs - b.timeMs || a.clusterOffset - b.clusterOffset);
  }
  return {
    segmentDataStart: 52,
    totalBytes: 1_000_000,
    timestampScaleNs: 1_000_000,
    durationMs: 60_000,
    tracks: [],
    subtitleTrack: {
      number: subtitleTrack,
      codecId: 'S_TEXT/ASS',
      language: 'per',
      name: 'Persian',
    },
    videoTrack,
    cues,
    cueGroups,
    firstClusterOffset: cues.length ? Math.min(...cues.map((cue) => cue.clusterOffset)) : null,
  };
}

describe('selectAnchor', () => {
  it('picks the cluster at or before the target time', () => {
    const index = indexWith([
      { timeMs: 0, track: 1, clusterOffset: 1000, relativePosition: null },
      { timeMs: 4000, track: 1, clusterOffset: 20_000, relativePosition: null },
      { timeMs: 8000, track: 1, clusterOffset: 40_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 5000);
    assert.ok(anchor);
    assert.equal(anchor.timeMs, 4000);
    assert.equal(anchor.clusterOffset, 20_000);
  });

  it('uses the earliest candidate across all tracks', () => {
    const index = indexWith([
      // A long subtitle block starts in an earlier cluster than the nearest video keyframe.
      { timeMs: 4000, track: 3, clusterOffset: 15_000, relativePosition: null },
      { timeMs: 7000, track: 1, clusterOffset: 35_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 8000);
    assert.ok(anchor);
    assert.equal(anchor.clusterOffset, 15_000);
  });

  it('falls back to the first cue before the first indexed time', () => {
    const index = indexWith([
      { timeMs: 2000, track: 3, clusterOffset: 5000, relativePosition: null },
      { timeMs: 9000, track: 3, clusterOffset: 60_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 0);
    assert.ok(anchor);
    assert.equal(anchor.timeMs, 2000);
    assert.equal(anchor.clusterOffset, 5000);
  });

  it('bounds the backtrack so a sparse track cannot drag the scanner backwards', () => {
    const index = indexWith([
      // The subtitle track's last cue point is more than four minutes behind the target; the
      // video keyframe is right next to it. Only the bounded anchor can be reached quickly.
      { timeMs: 20_000, track: 3, clusterOffset: 10_000, relativePosition: null },
      { timeMs: 290_000, track: 1, clusterOffset: 60_000, relativePosition: null },
      { timeMs: 320_000, track: 1, clusterOffset: 90_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 300_000, { maxBacktrackMs: 30_000 });
    assert.ok(anchor);
    assert.equal(anchor.timeMs, 290_000);
    assert.equal(anchor.clusterOffset, 60_000);
  });

  it('keeps the earliest cluster when every candidate is inside the backtrack window', () => {
    const index = indexWith([
      { timeMs: 290_000, track: 3, clusterOffset: 45_000, relativePosition: null },
      { timeMs: 297_000, track: 1, clusterOffset: 48_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 300_000, { maxBacktrackMs: 30_000 });
    assert.ok(anchor);
    assert.equal(anchor.clusterOffset, 45_000);
  });

  it('uses the closest older cue point when the whole index predates the window', () => {
    const index = indexWith([
      { timeMs: 10_000, track: 3, clusterOffset: 10_000, relativePosition: null },
      { timeMs: 40_000, track: 1, clusterOffset: 40_000, relativePosition: null },
    ]);
    const anchor = selectAnchor(index, 300_000, { maxBacktrackMs: 30_000 });
    assert.ok(anchor);
    assert.equal(anchor.timeMs, 40_000);
    assert.equal(anchor.clusterOffset, 40_000);
  });

  it('ignores tracks with no cues and returns null for an empty index', () => {
    const index = indexWith([{ timeMs: 1000, track: 9, clusterOffset: 900, relativePosition: null }]);
    assert.ok(selectAnchor(index, 1000));
    assert.equal(selectAnchor(indexWith([]), 1000), null);
  });
});
