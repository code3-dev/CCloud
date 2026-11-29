/**
 * Real-CDN benchmark for the adaptive subtitle scanner.
 *
 * This is a developer tool, not part of the widget build. It runs the exact production scanner
 * (`AdaptiveSubtitleScanner`) against the two verified episode URLs and reports the numbers the
 * task asks for: time to first cue, time to the first twenty packets, bytes and requests used,
 * response after a mid-file seek, and a cache-only restart.
 *
 * Run with:  npx tsx scripts/subtitle-scan-bench.ts [S03E10|S03E11|both]
 */
import {
  AdaptiveSubtitleScanner,
  type AdaptivePlayback,
  type SubtitleScanStats,
} from '../src/player/adaptive-subtitles';
import { parseContentRange } from '../src/player/subtitle-range';
import type { CachedSubtitleScan } from '../src/player/subtitle-cache';

interface Episode {
  label: string;
  url: string;
  expectedBytes: number;
}

const EPISODES: Record<string, Episode> = {
  S03E10: {
    label: 'S03E10',
    url: 'http://peer.tct.146.giftmond.ir/tv/Demon%20Slayer%3A%20Kimetsu%20No%20Yaiba/fasl3480/Kimetsu%20no%20Yaiba%20-%20Katanakaji%20no%20Sato-hen%20-%2010.%5BSS%5D%5B480%5D%5BAioFilm.com%5D.mkv',
    expectedBytes: 148_915_268,
  },
  S03E11: {
    label: 'S03E11',
    url: 'http://peer.tct.146.giftmond.ir/tv/Demon%20Slayer%3A%20Kimetsu%20No%20Yaiba/fasl3480/%5BAnimBin%5D%20Kimetsu%20no%20Yaiba%20Katanakaji%20no%20Sato-hen%20-%2011%20%28480p%20SoftSub%20WEBRip%20x264-AnimBin%29%20%5B29788F59%5D.mkv',
    expectedBytes: 305_081_977,
  },
};

interface RequestLog {
  atMs: number;
  start: number;
  requested: number;
  returned: number;
  status: number;
}

interface TimingLog {
  atMs: number;
  phase: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function runEpisode(episode: Episode): Promise<void> {
  console.log(`\n===== ${episode.label} =====`);
  console.log(`URL: ${episode.url}`);
  console.log(`Declared size: ${formatBytes(episode.expectedBytes)}`);

  const startedAt = Date.now();
  const requests: RequestLog[] = [];
  const timings: TimingLog[] = [];

  // Wrap fetch to record every scanner request without consuming its body.
  const trackingFetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const headerBag = new Headers(init?.headers as HeadersInit | undefined);
    const rangeHeader = headerBag.get('range') || '';
    const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
    const start = match ? Number(match[1]) : 0;
    const requested = match ? Number(match[2]) - start + 1 : 0;
    const atMs = Date.now() - startedAt;
    const response = await fetch(input, init);
    const contentRange = parseContentRange(response.headers.get('content-range'));
    const returned = contentRange ? contentRange.end - contentRange.start + 1 : 0;
    requests.push({ atMs, start, requested, returned, status: response.status });
    return response;
  };

  const controller = new AbortController();
  const view: AdaptivePlayback = { state: 'playing', positionMs: 0 };
  const cueTimeline: number[] = [];
  let cached: CachedSubtitleScan | null = null;
  let scanStatus = '';

  const scanner = new AdaptiveSubtitleScanner(episode.url, {
    signal: controller.signal,
    playback: () => view,
    onCues: (cues) => {
      cueTimeline.push(Date.now() - startedAt);
      if (cues.length) scanStatus = `${cues[0].start}ms ${cues[0].text.slice(0, 40)}`;
    },
    onProgress: (progress) => {
      timings.push({ atMs: Date.now() - startedAt, phase: progress.phase });
    },
    onCache: (entry) => {
      cached = entry;
    },
    fetchImpl: trackingFetch,
  });

  try {
    const t0 = Date.now();
    await scanner.startInitial();
    const firstCueMs = Date.now() - t0;
    const initial = scanner.stats();
    console.log(`First cue after ${firstCueMs} ms (${scanStatus})`);
    console.log(
      `Initial window: ${formatBytes(initial.bytesRead)} in ${initial.requests} requests, ` +
        `${initial.packets} packets, ${initial.firstTwentyMs ?? '—'} ms to 20 packets`
    );

    // Simulate the user seeking to five minutes: the scanner must jump to the indexed cluster.
    const seekTarget = 5 * 60 * 1000;
    view.positionMs = seekTarget;
    const beforeSeek = requests.length;
    const seekAt = Date.now();
    scanner.seek(seekTarget);
    await sleep(6000);

    const seekRequests = requests.slice(beforeSeek);
    const seekBytes = seekRequests.reduce((sum, item) => sum + item.returned, 0);
    console.log(
      `Seek to 5:00: ${seekRequests.length} new requests (${formatBytes(seekBytes)}), ` +
        `first start byte ${seekRequests.length ? seekRequests[0].start : '—'} ` +
        `after ${seekRequests.length ? seekRequests[0].atMs - (seekAt - startedAt) : 0} ms`
    );

    view.positionMs = 0;
    scanner.seek(0);
    await sleep(1500);

    const stats = scanner.stats();
    console.log(`Totals before cache test: ${formatBytes(stats.bytesRead)} / ${stats.requests} requests`);
    console.log(`Covered ranges: ${JSON.stringify(stats.coveredRanges)}`);

    // Force a cache write now instead of waiting for the normal save interval.
    scanner.stop();
    const saved = cached as CachedSubtitleScan | null;
    if (!saved) {
      console.log('Cache: no partial entry was produced (unexpected).');
      return;
    }
    console.log(
      `Cache entry: ${saved.cues.length} cues, ${saved.ranges.length} ranges, complete=${saved.complete}`
    );

    // Restart with the cache: only the two-byte validator probe should be needed.
    const cacheRequests: RequestLog[] = [];
    const cacheController = new AbortController();
    const cacheFetch = async (input: string, init?: RequestInit): Promise<Response> => {
      const response = await trackingFetch(input, init);
      const headerBag = new Headers(init?.headers as HeadersInit | undefined);
      const match = /^bytes=(\d+)-(\d+)$/.exec(headerBag.get('range') || '');
      cacheRequests.push({
        atMs: 0,
        start: match ? Number(match[1]) : 0,
        requested: 0,
        returned: 0,
        status: response.status,
      });
      return response;
    };
    const cachedScanner = new AdaptiveSubtitleScanner(episode.url, {
      signal: cacheController.signal,
      playback: () => ({ state: 'playing', positionMs: 0 }),
      cached: saved,
      onCues: () => undefined,
      onProgress: () => undefined,
      fetchImpl: cacheFetch,
    });
    const cacheT0 = Date.now();
    await cachedScanner.startInitial();
    const cacheStats = cachedScanner.stats();
    console.log(
      `Cache restart: ready in ${Date.now() - cacheT0} ms, ` +
        `${cacheRequests.length} request(s), cacheHit=${cacheStats.cacheHit}`
    );
    cacheController.abort();
    cachedScanner.stop();

    printSummary(episode, initial, stats);
  } catch (error) {
    console.error('Benchmark failed:', error instanceof Error ? error.message : error);
    console.error('Requests so far:', JSON.stringify(requests.slice(-5)));
  } finally {
    controller.abort();
    scanner.stop();
  }
}

function printSummary(episode: Episode, initial: SubtitleScanStats, final: SubtitleScanStats): void {
  const percent = ((final.bytesRead / episode.expectedBytes) * 100).toFixed(3);
  console.log('\n--- summary ---');
  console.log(`mode:                 ${final.mode}`);
  console.log(`initial bytes:        ${formatBytes(initial.bytesRead)}`);
  console.log(`session bytes:        ${formatBytes(final.bytesRead)} (${percent}% of the file)`);
  console.log(`requests:             ${final.requests}`);
  console.log(`subtitle packets:     ${final.packets}`);
  console.log(`seeks:                ${final.seeks}`);
  console.log(`cancelled requests:   ${final.cancelledRequests}`);
  console.log(`first cue:            ${final.firstCueMs ?? '—'} ms`);
  console.log(`first 20 packets:     ${final.firstTwentyMs ?? '—'} ms`);
  console.log(`peak buffered bytes:  ${formatBytes(final.peakBufferedBytes)}`);
  console.log(
    `Baseline full scan:   ${formatBytes(episode.expectedBytes)} in one request (streamed from byte 0)`
  );
}

(async () => {
  const selection = (process.argv[2] || 'both').toUpperCase();
  const labels =
    selection === 'BOTH' ? ['S03E10', 'S03E11'] : selection.split(',').map((item) => item.trim());
  for (const label of labels) {
    const episode = EPISODES[label];
    if (!episode) {
      console.error(`Unknown episode: ${label}`);
      continue;
    }
    await runEpisode(episode);
  }
})();
