import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AdaptiveSubtitleScanner,
  type AdaptivePlayback,
  type SubtitleScanProgress,
} from '../src/player/adaptive-subtitles';
import type { SubtitleCue } from '../src/player/ass-to-srt';
import { cueAt } from '../src/player/ass-to-srt';
import type { CachedSubtitleScan } from '../src/player/subtitle-cache';
import { RangeUnsupportedError } from '../src/player/subtitle-range';
import { buildMkvFixture, createFakeTransport } from './mkv-fixture';

const URL = 'http://cdn.example/fixture.mkv';

const CONFIG = {
  rangeBytes: 4096,
  playRateBytesPerSecond: Number.POSITIVE_INFINITY,
  pausedRateBytesPerSecond: Number.POSITIVE_INFINITY,
  lookaheadMs: 6000,
  initialWindowMs: 5000,
  seekLookBehindMs: 0,
  resyncThresholdMs: 30_000,
  startupBurstBytes: 1024 * 1024,
  seekBurstBytes: 1024 * 1024,
  metadataBytes: 8192,
  statusIntervalMs: 1,
  cacheSaveIntervalMs: 1,
};

async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for the scanner');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface Harness {
  scanner: AdaptiveSubtitleScanner;
  cues: SubtitleCue[];
  progress: SubtitleScanProgress[];
  transport: ReturnType<typeof createFakeTransport>;
  view: AdaptivePlayback;
  stop: () => void;
}

function harness(
  fixture: ReturnType<typeof buildMkvFixture>,
  options: {
    cached?: CachedSubtitleScan | null;
    supportRange?: boolean;
    onReset?: () => void;
    view?: AdaptivePlayback;
    now?: () => number;
    config?: Partial<typeof CONFIG>;
    /** Keeps a read in flight so a test can race it against a seek. */
    gate?: (ordinal: number) => void | Promise<void>;
  } = {}
): Harness {
  const transport = createFakeTransport(fixture.bytes, {
    supportRange: options.supportRange,
    gate: options.gate,
  });
  const controller = new AbortController();
  const cues: SubtitleCue[] = [];
  const progress: SubtitleScanProgress[] = [];
  const view: AdaptivePlayback = options.view || { state: 'playing', positionMs: 0 };
  const scanner = new AdaptiveSubtitleScanner(URL, {
    signal: controller.signal,
    playback: () => view,
    cached: options.cached || null,
    onCues: (batch) => cues.push(...batch),
    onProgress: (entry) => progress.push(entry),
    onReset: options.onReset,
    fetchImpl: transport.fetchImpl,
    now: options.now,
    config: { ...CONFIG, ...options.config },
  });
  return {
    scanner,
    cues,
    progress,
    transport,
    view,
    stop: () => {
      controller.abort();
      scanner.stop();
    },
  };
}

describe('adaptive subtitle scanner', () => {
  it('reads only the clusters around the playhead and delivers cues', async () => {
    const fixture = buildMkvFixture();
    const test = harness(fixture);
    try {
      await test.scanner.startInitial();

      assert.equal(test.scanner.mode, 'indexed');
      assert.ok(test.cues.length >= 1, 'expected at least one cue');
      assert.match(test.cues[0].text, /Line 1/);
      assert.ok(test.transport.requests.length >= 2);
      for (const request of test.transport.requests) {
        assert.equal(request.status, 206, 'every scanner request must be a validated Range read');
      }

      const stats = test.scanner.stats();
      assert.equal(stats.mode, 'indexed');
      assert.equal(stats.cacheHit, false);
      assert.ok(stats.bytesRead > 0);
      assert.ok(
        stats.bytesRead < fixture.totalBytes,
        `expected ${stats.bytesRead} to stay below the ${fixture.totalBytes}-byte file`
      );
      assert.ok(stats.firstCueMs !== null);
    } finally {
      test.stop();
    }
  });

  it('re-anchors on seek without reading from byte zero again', async () => {
    const fixture = buildMkvFixture();
    const test = harness(fixture);
    try {
      await test.scanner.startInitial();
      const baseline = test.transport.requests.length;

      const target = fixture.clusters[fixture.clusters.length - 2];
      test.view.positionMs = target.timeMs;
      test.scanner.seek(target.timeMs);

      await waitFor(() =>
        test.transport.requests
          .slice(baseline)
          .some((request) => request.start >= target.absoluteOffset)
      );

      const after = test.transport.requests.slice(baseline);
      assert.ok(after.length >= 1);
      assert.equal(
        after[0].start,
        target.absoluteOffset,
        'the first read after a seek must start at the indexed cluster'
      );
      assert.ok(
        after.every((request) => request.start !== 0),
        'a seek must never restart the scan from byte zero'
      );
      assert.equal(test.scanner.stats().seeks, 1);
    } finally {
      test.stop();
    }
  });

  it('reuses a cached complete scan without downloading clusters', async () => {
    const fixture = buildMkvFixture();
    const transport = createFakeTransport(fixture.bytes);
    const controller = new AbortController();
    const cues: SubtitleCue[] = [];
    const view: AdaptivePlayback = { state: 'playing', positionMs: 12_000 };
    const scanner = new AdaptiveSubtitleScanner(URL, {
      signal: controller.signal,
      playback: () => view,
      cached: {
        url: URL,
        cues: [{ start: 11_000, end: 12_500, text: 'Cached line' }],
        ranges: [{ from: 0, to: Number.MAX_SAFE_INTEGER }],
        complete: true,
        etag: transport.etag,
        lastModified: transport.lastModified,
        totalBytes: fixture.totalBytes,
        savedAt: 1,
      },
      onCues: (batch) => cues.push(...batch),
      onProgress: () => undefined,
      fetchImpl: transport.fetchImpl,
      config: CONFIG,
    });

    try {
      await scanner.startInitial();
      assert.equal(scanner.stats().cacheHit, true);
      assert.equal(scanner.hasCues, true);
      assert.equal(transport.requests.length, 1, 'only the two-byte validation probe is allowed');
      assert.equal(transport.requests[0].start, 0);
      assert.equal(transport.requests[0].end, 1);
    } finally {
      controller.abort();
      scanner.stop();
    }
  });

  it('reuses cached cues even when only part of the timeline was scanned', async () => {
    const fixture = buildMkvFixture();
    const transport = createFakeTransport(fixture.bytes);
    const controller = new AbortController();
    const cues: SubtitleCue[] = [];
    const scanner = new AdaptiveSubtitleScanner(URL, {
      signal: controller.signal,
      playback: () => ({ state: 'playing', positionMs: 0 }),
      cached: {
        url: URL,
        cues: [{ start: 0, end: 2000, text: 'Cached partial' }],
        ranges: [{ from: 0, to: 3000 }],
        complete: false,
        etag: transport.etag,
        lastModified: transport.lastModified,
        totalBytes: fixture.totalBytes,
        savedAt: 1,
      },
      onCues: (batch) => cues.push(...batch),
      onProgress: () => undefined,
      fetchImpl: transport.fetchImpl,
      config: CONFIG,
    });

    try {
      await scanner.startInitial();
      assert.equal(scanner.stats().cacheHit, true);
      assert.equal(scanner.hasCues, true);
      assert.equal(
        transport.requests.length,
        1,
        'the cached cues already cover the playhead, so only the probe is needed'
      );
    } finally {
      controller.abort();
      scanner.stop();
    }
  });

  it('discards cached cues when the file validators changed', async () => {
    const fixture = buildMkvFixture();
    let resets = 0;
    const test = harness(fixture, {
      cached: {
        url: URL,
        cues: [{ start: 0, end: 1000, text: 'Stale line' }],
        ranges: [{ from: 0, to: Number.MAX_SAFE_INTEGER }],
        complete: true,
        etag: '"a-different-file"',
        totalBytes: fixture.totalBytes,
        savedAt: 1,
      },
      onReset: () => {
        resets += 1;
      },
    });
    try {
      await test.scanner.startInitial();
      assert.equal(resets, 1);
      assert.equal(test.scanner.stats().cacheHit, false);
      assert.ok(test.cues.length >= 1);
      assert.ok(test.cues.every((cue) => cue.text !== 'Stale line'));
    } finally {
      test.stop();
    }
  });

  it('surfaces an unsupported Range server so the sidecar can fall back', async () => {
    const fixture = buildMkvFixture();
    const test = harness(fixture, { supportRange: false });
    try {
      await assert.rejects(test.scanner.startInitial(), RangeUnsupportedError);
    } finally {
      test.stop();
    }
  });

  it('delivers the cues parsed for a seek even when the scan round then pauses', async () => {
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(48_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 0 };
    // Frozen clock: the 1s batch timer can never fire by itself, so only the end-of-round
    // flush can hand the post-seek cues to the player.
    const test = harness(fixture, {
      view,
      now: () => 1_000_000,
      config: { seekLookBehindMs: 5000, lookaheadMs: 8000, initialWindowMs: 4000 },
    });
    try {
      await test.scanner.startInitial();
      assert.equal(cueAt(test.cues, 500), 'Line 1');

      view.positionMs = 30_000;
      test.scanner.seek(30_000);

      await waitFor(() => cueAt(test.cues, 30_000) !== '');
      assert.equal(cueAt(test.cues, 30_000), 'Line 8');
      assert.ok(test.cues.length >= 2, 'the rest of the seek window must not stay in the batch');
    } finally {
      test.stop();
    }
  });

  it('keeps scanning after a seek when AVPlay never clears its buffering flag', async () => {
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(52_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 30_000 };
    const test = harness(fixture, {
      view,
      config: {
        seekLookBehindMs: 0,
        lookaheadMs: 6000,
        initialWindowMs: 4000,
        startupBurstBytes: 4096,
        seekBurstBytes: 4096,
      },
    });
    try {
      await test.scanner.startInitial();
      assert.equal(cueAt(test.cues, 30_000), 'Line 8');
      assert.equal(test.scanner.stats().bytesRead > 0, true);

      // The firmware skipped onbufferingcomplete: the state stays `buffering` while the picture
      // keeps playing. The playhead moving forward must keep the scanner alive.
      view.state = 'buffering';
      view.positionMs = 44_000;

      await waitFor(() => cueAt(test.cues, 44_000) !== '');
      assert.equal(cueAt(test.cues, 44_000), 'Line 12');
    } finally {
      test.stop();
    }
  });

  it('keeps scanning when the controller keeps pushing buffering from its ticker', async () => {
    // The controller calls setPlayback() every 500 ms. Those pushes must not erase the playhead
    // sample the scanner uses to detect that playback really resumed.
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(64_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 30_000 };
    const test = harness(fixture, {
      view,
      config: {
        seekLookBehindMs: 0,
        lookaheadMs: 6000,
        initialWindowMs: 4000,
        startupBurstBytes: 4096,
        seekBurstBytes: 4096,
      },
    });
    const timer = setInterval(() => {
      view.state = 'buffering';
      view.positionMs += 500;
      test.scanner.setPlayback('buffering', view.positionMs);
    }, 100);
    try {
      await test.scanner.startInitial();
      await waitFor(() => test.cues.some((cue) => cue.start >= 44_000), 8000);
      const target = test.cues.find((cue) => cue.start >= 44_000);
      assert.equal(target?.text, 'Line 12');
    } finally {
      clearInterval(timer);
      test.stop();
    }
  });

  it('does not re-read the same cluster when the subtitle index is sparse', async () => {
    // A real file marks a cue point for a subtitle block only where that track has one, so the
    // last cue point before a seek target can be minutes old. Anchoring there would put the
    // scanner before the target, the resync check would reject it and the loop would read the
    // same bytes forever. The bounded anchor must jump next to the target instead.
    const fixture = buildMkvFixture({
      clusterTimes: clusterTimes(92_000),
      subtitleCueIndices: [0],
    });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 0 };
    const test = harness(fixture, { view, config: { seekLookBehindMs: 0, lookaheadMs: 8000 } });
    try {
      await test.scanner.startInitial();
      const baseline = test.transport.requests.length;

      view.positionMs = 48_000;
      test.scanner.seek(48_000);

      await waitFor(() => cueAt(test.cues, 48_000) !== '');
      assert.equal(cueAt(test.cues, 48_000), 'Line 13');

      const after = test.transport.requests.slice(baseline);
      const starts = after.map((request) => request.start);
      assert.ok(after.length > 0, 'the seek must read the new region');
      assert.equal(
        new Set(starts).size,
        starts.length,
        `the scanner re-read an offset: ${starts.join(', ')}`
      );
    } finally {
      test.stop();
    }
  });

  it('drops the stale window when a seek aborts a read that is still in flight', async () => {
    // The window bounds belong to the round that computed them. A seek during a read must not
    // let the round re-anchor onto the old window: that reads the video the user just left and
    // leaves the seek target without subtitles until the sequential read crawls back to it.
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(92_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 0 };
    let hold = false;
    let releaseGate: () => void = () => undefined;
    let enteredGate: () => void = () => undefined;
    const gateOpen = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const gateEntered = new Promise<void>((resolve) => {
      enteredGate = resolve;
    });
    const test = harness(fixture, {
      view,
      config: { seekLookBehindMs: 0, lookaheadMs: 8000, initialWindowMs: 4000 },
      gate: async () => {
        if (!hold) return;
        hold = false;
        enteredGate();
        await gateOpen;
      },
    });
    try {
      await test.scanner.startInitial();
      // The pump has not started yet (it runs on a timer), so this read is the first of it.
      hold = true;
      await gateEntered;

      const baseline = test.transport.requests.length;
      view.positionMs = 48_000;
      test.scanner.seek(48_000);
      releaseGate();

      await waitFor(() => cueAt(test.cues, 48_000) !== '');
      assert.equal(cueAt(test.cues, 48_000), 'Line 13');

      const after = test.transport.requests.slice(baseline);
      assert.ok(after.length >= 2, 'the seek must read the new region');
      // The first entry was already in flight when the seek arrived; its bytes are discarded.
      assert.equal(
        after[1].start,
        fixture.clusters[12].absoluteOffset,
        `the scanner anchored to the old window: ${after.map((request) => request.start).join(', ')}`
      );
      assert.ok(
        after.slice(1).every((request) => request.start >= fixture.clusters[12].absoluteOffset),
        `the scanner went back to the stale window: ${after.map((request) => request.start).join(', ')}`
      );
    } finally {
      test.stop();
    }
  });

  it('honours the last of several rapid seeks', async () => {
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(92_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 2000 };
    const test = harness(fixture, {
      view,
      config: { seekLookBehindMs: 0, lookaheadMs: 8000 },
    });
    try {
      await test.scanner.startInitial();

      for (const target of [60_000, 20_000, 80_000]) {
        view.positionMs = target;
        test.scanner.seek(target);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }

      await waitFor(() => cueAt(test.cues, 80_000) !== '');
      assert.equal(cueAt(test.cues, 80_000), 'Line 21');
      assert.equal(test.scanner.stats().seeks, 3);
    } finally {
      test.stop();
    }
  });

  it('delivers the last cue when seeking close to the end of the file', async () => {
    const fixture = buildMkvFixture({ clusterTimes: clusterTimes(92_000) });
    const view: AdaptivePlayback = { state: 'playing', positionMs: 0 };
    const test = harness(fixture, { view, config: { seekLookBehindMs: 0, lookaheadMs: 8000 } });
    try {
      await test.scanner.startInitial();

      view.positionMs = 89_000;
      test.scanner.seek(89_000);

      await waitFor(() => cueAt(test.cues, 89_000) !== '');
      assert.equal(cueAt(test.cues, 89_000), 'Line 23');
      assert.equal(test.scanner.stats().complete, true);
    } finally {
      test.stop();
    }
  });
});

/** Cluster timestamps every 4 s, up to and including `lastMs`. */
function clusterTimes(lastMs: number): number[] {
  const times: number[] = [];
  for (let time = 0; time <= lastMs; time += 4000) times.push(time);
  return times;
}
