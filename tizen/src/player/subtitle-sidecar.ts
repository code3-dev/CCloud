import { cueAt, SubtitleCue } from './ass-to-srt';
import {
  AdaptiveSubtitleScanner,
  type AdaptivePlayback,
  type ScanPlaybackState,
  type SubtitleScanProgress,
  type SubtitleScanStats,
} from './adaptive-subtitles';
import { IndexUnavailableError } from './mkv-index';
import { CueStream, MkvSubtitleScanner } from './mkv-subtitles';
import {
  loadCachedScan,
  saveCachedCues,
  saveCachedScan,
  type CachedSubtitleScan,
} from './subtitle-cache';
import {
  LeakyBucket,
  RangeUnsupportedError,
  type FetchLike,
} from './subtitle-range';
import {
  scannerConfig,
  type SubtitleScannerConfig,
  type SubtitleScannerOverrides,
} from './subtitle-scanner-config';

/**
 * Turns an embedded ASS/SSA track into app-rendered cues.
 *
 * The video host sends no CORS headers and AVPlay does not expose the ASS track, so the only
 * workable path is to read the container ourselves. Tizen widgets reach declared origins without
 * CORS, which is the same mechanism the API client already relies on.
 *
 * The indexed scanner reads the MKV index and only the clusters around the playhead. When the
 * CDN rejects Range requests or the file has no usable Cues, the original sequential scanner is
 * used instead; that fallback still streams from the beginning, but it is rate-limited and is no
 * longer the normal path.
 */

export interface ExtractOptions {
  signal?: AbortSignal;
  /** Called with the number of bytes read so far and the declared total (0 when unknown). */
  onProgress?: (received: number, total: number) => void;
  /** Called with newly converted cues, in playback order, while the scan is still running. */
  onCues?: (cues: SubtitleCue[]) => void;
  /** Called after each read with the total number of bytes read by this extraction. */
  onBytes?: (bytes: number) => void;
  /** Optional live rate limit for the sequential fallback; omitted means unlimited. */
  rateBytesPerSecond?: () => number;
}

export interface ExtractResult {
  cues: SubtitleCue[];
  codecId: string;
  packets: number;
}

/** How many cues to accumulate before handing them to the player. */
const CUE_BATCH = 20;

export function looksLikeMatroska(url: string, type?: string): boolean {
  if (/\bmkv\b/i.test(type || '')) return true;
  try {
    const path = new URL(url).pathname;
    return /\.mkv$/i.test(path);
  } catch (error) {
    return /\.mkv(\?|#|$)/i.test(url);
  }
}

/**
 * Original streaming scanner. It is kept unchanged for the fallback path and for the existing
 * tests; the adaptive scanner uses the same MKV parser and ASS converter but jumps to clusters.
 */
export async function extractSubtitlesFromVideo(
  url: string,
  options: ExtractOptions = {}
): Promise<ExtractResult> {
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`The video server refused the subtitle scan (HTTP ${response.status}).`);
  }
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    throw new Error('This player cannot stream the video for subtitle extraction.');
  }

  const declared = Number(response.headers.get('content-length') || 0);
  const total = Number.isFinite(declared) && declared > 0 ? declared : 0;

  const collected: SubtitleCue[] = [];
  let batch: SubtitleCue[] = [];
  const streamRef: { current: CueStream | null } = { current: null };
  let packets = 0;
  let bytes = 0;
  let lastReport = 0;

  const limiter = options.rateBytesPerSecond ? new LeakyBucket(256 * 1024) : null;

  const flushCues = (force = false): void => {
    if (!batch.length) return;
    if (!force && batch.length < CUE_BATCH) return;
    if (options.onCues) options.onCues(batch);
    batch = [];
  };

  const scanner = new MkvSubtitleScanner({
    onPacket: (packet) => {
      let active = streamRef.current;
      if (!active) {
        const track = scanner.chosenTrack;
        if (!track) return;
        active = new CueStream(track.codecId, (cue) => {
          collected.push(cue);
          batch.push(cue);
          if (batch.length >= CUE_BATCH) flushCues();
        });
        streamRef.current = active;
      }
      packets += 1;
      active.push(packet);
    },
  });

  const reader = body.getReader();
  options.onProgress?.(0, total);

  const waitForRate = async (bytes: number): Promise<void> => {
    if (!limiter || !options.rateBytesPerSecond) return;
    // A network chunk can be larger than the bucket capacity; spend it in slices so `take` can
    // always reach its target instead of waiting forever.
    let left = bytes;
    while (left > 0) {
      const part = Math.min(left, 256 * 1024);
      await limiter.take(part, options.rateBytesPerSecond(), options.signal);
      left -= part;
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.length) continue;
      scanner.push(value);
      bytes += value.length;
      options.onBytes?.(bytes);
      await waitForRate(value.length);
      if (bytes - lastReport >= 2_000_000) {
        lastReport = bytes;
        // Hand over whatever has been converted so far: the first lines must reach the player
        // within seconds, not after the whole file.
        flushCues(true);
        options.onProgress?.(bytes, total);
      }
    }
    scanner.finish();
  } finally {
    try {
      reader.releaseLock();
    } catch (error) {
      /* already released */
    }
  }

  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const track = scanner.chosenTrack;
  if (!track) {
    throw new Error('This video does not contain an ASS/SSA subtitle track.');
  }
  const stream = streamRef.current;
  if (!stream || !packets) {
    throw new Error('The subtitle track was found but contained no dialogue.');
  }

  const cues = stream.finish();
  flushCues(true);
  if (!cues.length) {
    throw new Error('The subtitle track had no usable dialogue after conversion.');
  }

  return { cues, codecId: track.codecId, packets };
}

/** Convenience for callers that already have cues and only need the current line. */
export function textAt(cues: SubtitleCue[] | null, positionMs: number): string {
  return cues ? cueAt(cues, positionMs) : '';
}

export interface SubtitleScanRequest {
  signal: AbortSignal;
  playback: () => AdaptivePlayback;
  cached?: CachedSubtitleScan | null;
  onCues: (cues: SubtitleCue[]) => void;
  onProgress: (progress: SubtitleScanProgress) => void;
  onReset?: () => void;
  fetchImpl?: FetchLike;
  now?: () => number;
  config?: SubtitleScannerOverrides;
}

export interface SubtitleScanHandle {
  readonly mode: 'indexed' | 'sequential';
  seek(positionMs: number): void;
  setPlayback(state: ScanPlaybackState, positionMs: number): void;
  stop(): void;
  stats(): SubtitleScanStats;
}

/**
 * Starts the best scanner this CDN/file allows and resolves once subtitles for the current
 * position are available (or the initial window has been checked). After that the scanner keeps
 * running in the background until `stop()`.
 */
export async function startSubtitleScan(
  url: string,
  request: SubtitleScanRequest
): Promise<SubtitleScanHandle> {
  const adaptive = new AdaptiveSubtitleScanner(url, {
    signal: request.signal,
    playback: request.playback,
    cached: request.cached || loadCachedScan(url),
    onCues: request.onCues,
    onProgress: request.onProgress,
    onReset: request.onReset,
    onCache: (entry) => saveCachedScan(url, entry),
    fetchImpl: request.fetchImpl,
    now: request.now,
    config: request.config,
  });

  try {
    await adaptive.startInitial();
    return adaptive;
  } catch (error) {
    if (request.signal.aborted) throw error;
    const canFallBack =
      (error instanceof RangeUnsupportedError || error instanceof IndexUnavailableError) &&
      !adaptive.hasCues;
    if (!canFallBack) throw error;
    console.info('[subtitles] indexed scan unavailable, using the sequential fallback');
    adaptive.stop();

    const streaming = new StreamingSubtitleScanner(url, request);
    await streaming.startInitial();
    return streaming;
  }
}

/**
 * Sequential fallback. It is intentionally the old full-file scanner, only gated by the playback
 * state so AVPlay keeps priority. Seeking cannot skip bytes without an index, which is why this
 * path is a fallback rather than the default.
 */
class StreamingSubtitleScanner implements SubtitleScanHandle {
  readonly mode = 'sequential' as const;

  private readonly cfg: SubtitleScannerConfig;
  private readonly controller = new AbortController();
  private state: ScanPlaybackState = 'buffering';
  private bytesRead = 0;
  private cueCount = 0;
  private firstTwentyAt: number | null = null;
  private startedAt: number;
  private firstCueAt: number | null = null;
  private complete = false;
  private failure: Error | null = null;
  private stopped = false;
  private promise: Promise<ExtractResult> | null = null;

  constructor(
    private readonly url: string,
    private readonly request: SubtitleScanRequest
  ) {
    this.cfg = scannerConfig(request.config);
    this.startedAt = (request.now || Date.now)();
    if (request.signal.aborted) this.controller.abort();
    else request.signal.addEventListener('abort', () => this.controller.abort(), { once: true });
  }

  async startInitial(): Promise<void> {
    let settle: { resolve: () => void; reject: (error: unknown) => void } | null = null;
    const ready = new Promise<void>((resolve, reject) => {
      settle = { resolve, reject };
    });

    const emitReady = (): void => {
      if (!settle) return;
      const current = settle;
      settle = null;
      current.resolve();
    };
    const emitFailure = (error: unknown): void => {
      if (!settle) return;
      const current = settle;
      settle = null;
      current.reject(error);
    };

    this.promise = extractSubtitlesFromVideo(this.url, {
      signal: this.controller.signal,
      onBytes: (bytes) => {
        this.bytesRead = bytes;
      },
      onProgress: (received, total) => {
        const percent = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 0;
        this.request.onProgress({
          mode: 'sequential',
          phase: this.firstCueAt === null ? 'first-cues' : 'background',
          percent,
          bytesRead: this.bytesRead,
          requests: 1,
          coveredToMs: 0,
        });
      },
      onCues: (cues) => {
        this.cueCount += cues.length;
        if (this.firstCueAt === null) {
          this.firstCueAt = (this.request.now || Date.now)();
          emitReady();
        }
        if (this.cueCount >= 20 && this.firstTwentyAt === null) {
          this.firstTwentyAt = (this.request.now || Date.now)();
        }
        this.request.onCues(cues);
      },
      rateBytesPerSecond: () => this.currentRate(),
    });

    this.promise
      .then((result) => {
        this.complete = true;
        this.request.onProgress({
          mode: 'sequential',
          phase: 'complete',
          percent: 100,
          bytesRead: this.bytesRead,
          requests: 1,
          coveredToMs: Number.MAX_SAFE_INTEGER,
        });
        saveCachedCues(this.url, result.cues);
        emitReady();
      })
      .catch((error: unknown) => {
        if (this.controller.signal.aborted || this.stopped) {
          emitFailure(error);
          return;
        }
        this.failure = error instanceof Error ? error : new Error('Subtitle extraction failed.');
        if (this.firstCueAt === null) emitFailure(this.failure);
        else {
          this.request.onProgress({
            mode: 'sequential',
            phase: 'failed',
            percent: 0,
            bytesRead: this.bytesRead,
            requests: 1,
            coveredToMs: 0,
            message: this.failure.message,
          });
        }
      });

    await ready;
  }

  seek(positionMs: number): void {
    // No index means no random access. Existing cues remain usable; the scan keeps moving
    // forward and will eventually reach the new position.
    void positionMs;
  }

  setPlayback(state: ScanPlaybackState, _positionMs: number): void {
    this.state = state;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.controller.abort();
  }

  stats(): SubtitleScanStats {
    const now = this.request.now || Date.now;
    return {
      mode: 'sequential',
      bytesRead: this.bytesRead,
      requests: 1,
      packets: 0,
      elapsedMs: now() - this.startedAt,
      firstCueMs: this.firstCueAt === null ? null : this.firstCueAt - this.startedAt,
      firstTwentyMs: this.firstTwentyAt === null ? null : this.firstTwentyAt - this.startedAt,
      seeks: 0,
      cancelledRequests: 0,
      cacheHit: false,
      peakBufferedBytes: 0,
      complete: this.complete,
      coveredRanges: this.complete ? [{ from: 0, to: Number.MAX_SAFE_INTEGER }] : [],
    };
  }

  private currentRate(): number {
    if (this.state === 'buffering') return this.cfg.fallbackBufferingRateBytesPerSecond;
    if (this.firstCueAt === null && this.bytesRead < 8 * 1024 * 1024) return Number.POSITIVE_INFINITY;
    return this.cfg.fallbackRateBytesPerSecond;
  }
}
