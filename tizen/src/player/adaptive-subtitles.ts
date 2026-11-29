import type { SubtitleCue } from './ass-to-srt';
import { IndexUnavailableError, loadMkvIndex, selectAnchor, type MkvIndex } from './mkv-index';
import { CueStream, MkvSubtitleScanner, type SubtitlePacket } from './mkv-subtitles';
import {
  type CachedSubtitleScan,
  mergeTimeRanges,
  type SubtitleTimeRange,
} from './subtitle-cache';
import {
  HttpRangeSource,
  LeakyBucket,
  RangeRequestError,
  RangeUnsupportedError,
  sleepAbortable,
  type FetchLike,
} from './subtitle-range';
import {
  scannerConfig,
  type SubtitleScannerConfig,
  type SubtitleScannerOverrides,
} from './subtitle-scanner-config';
import { mergeCues } from './subtitle-merge';

export type ScanPlaybackState = 'playing' | 'paused' | 'buffering' | 'stopped';

export interface AdaptivePlayback {
  state: ScanPlaybackState;
  positionMs: number;
}

export type ScanPhase = 'metadata' | 'first-cues' | 'ahead' | 'background' | 'complete' | 'failed';

export interface SubtitleScanProgress {
  mode: 'indexed' | 'sequential';
  phase: ScanPhase;
  /** Only meaningful for the sequential fallback; the indexed scan is never "40% done". */
  percent: number;
  bytesRead: number;
  requests: number;
  /** End of the contiguous subtitle coverage, in milliseconds. */
  coveredToMs: number;
  message?: string;
}

export interface SubtitleScanStats {
  mode: 'indexed' | 'sequential';
  bytesRead: number;
  requests: number;
  /** Subtitle packets parsed so far; useful to tell "few lines" from "track has no dialogue". */
  packets: number;
  elapsedMs: number;
  firstCueMs: number | null;
  firstTwentyMs: number | null;
  seeks: number;
  cancelledRequests: number;
  cacheHit: boolean;
  peakBufferedBytes: number;
  complete: boolean;
  coveredRanges: SubtitleTimeRange[];
}

export interface AdaptiveScannerOptions {
  signal: AbortSignal;
  /** Polled by the background loop; never blocks playback. */
  playback: () => AdaptivePlayback;
  cached?: CachedSubtitleScan | null;
  onCues: (cues: SubtitleCue[]) => void;
  onProgress: (progress: SubtitleScanProgress) => void;
  /** Called when the cached result belongs to a different version of the file. */
  onReset?: () => void;
  onCache?: (entry: CachedSubtitleScan) => void;
  onMetrics?: (stats: SubtitleScanStats) => void;
  fetchImpl?: FetchLike;
  now?: () => number;
  config?: SubtitleScannerOverrides;
}

interface ScanCursor {
  scanner: MkvSubtitleScanner;
  /** Absolute file offset of the first byte fed to the scanner. */
  base: number;
  /** Absolute offset of the next byte to request. */
  feedPos: number;
  /** Position the anchor was chosen for (used for the first coverage interval). */
  requestedFrom: number;
  lastClusterMs: number | null;
  eof: boolean;
}

const EOF_TO = Number.MAX_SAFE_INTEGER;
const CUE_BATCH = 20;
/** A playhead that moves this far between samples proves playback is really progressing. */
const BUFFERING_RECOVERY_MS = 250;
/** Stop trusting the recovery latch once the playhead has been still for this long again. */
const BUFFERING_RECOVERY_WINDOW_MS = 1500;

function isAbortError(error: unknown): boolean {
  return Boolean(error) && (error as { name?: string }).name === 'AbortError';
}

/**
 * Playback-aware background extractor.
 *
 * The index tells us which cluster carries each cue. A run therefore starts at the cluster for
 * the current position instead of byte zero, reads forward only until the lookahead is covered,
 * and joins the configured rate limit. All movement is sequential: one HTTP Range request is in
 * flight at any time and a seek cancels the obsolete one.
 */
export class AdaptiveSubtitleScanner {
  readonly mode = 'indexed' as const;

  private readonly cfg: SubtitleScannerConfig;
  private readonly source: HttpRangeSource;
  private readonly bucket: LeakyBucket;
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly url: string;

  private stopped = false;
  private generation = 0;
  private requestController: AbortController | null = null;
  private pumpHandle: ReturnType<typeof setTimeout> | null = null;
  private pumping = false;

  private index: MkvIndex | null = null;
  private cached: CachedSubtitleScan | null;
  private coverage: SubtitleTimeRange[] = [];
  private allCues: SubtitleCue[] = [];
  private cueStream: CueStream | null = null;
  private batch: SubtitleCue[] = [];
  private lastFlushAt = 0;
  private cursor: ScanCursor | null = null;

  private playState: ScanPlaybackState = 'buffering';
  private positionMs = 0;
  /** Last position observed through `playback()`, used to detect a playhead that keeps moving. */
  private pollPosition = -1;
  private bufferingRecovered = false;
  private lastAdvanceAt = 0;
  private priorityBudget: number;
  private retries = 0;
  private fatal: Error | null = null;

  private bytesRead = 0;
  private requests = 0;
  private packetCount = 0;
  private firstCueAt: number | null = null;
  private firstTwentyAt: number | null = null;
  private seeks = 0;
  private cancelledRequests = 0;
  private cacheHit = false;
  private peakBufferedBytes = 0;
  private complete = false;

  private etag: string | null = null;
  private lastModified: string | null = null;
  private totalBytes: number | null = null;
  private lastStatusAt = 0;
  private lastPhase: ScanPhase | null = null;
  private lastCacheAt = 0;

  constructor(
    url: string,
    private readonly options: AdaptiveScannerOptions
  ) {
    this.url = url;
    this.cfg = scannerConfig(options.config);
    this.now = options.now || Date.now;
    this.startedAt = this.now();
    this.cached = options.cached || null;
    this.priorityBudget = this.cfg.startupBurstBytes;
    this.source = new HttpRangeSource(url, {
      fetchImpl: options.fetchImpl,
      timeoutMs: this.cfg.requestTimeoutMs,
    });
    this.bucket = new LeakyBucket(this.cfg.rangeBytes, this.now);
    if (options.signal.aborted) this.stopped = true;
    else options.signal.addEventListener('abort', () => this.stop(), { once: true });
  }

  /**
   * Resolves once the first cues are available (or the initial window is fully covered). The
   * background loop keeps filling the lookahead afterwards without delaying the player.
   */
  async startInitial(): Promise<void> {
    this.emitProgress('metadata', true);

    try {
      const probe = await this.source.read(0, 2, this.options.signal);
      this.requests += 1;
      this.bytesRead += probe.bytes.length;
      this.totalBytes = probe.total;
      this.etag = probe.etag;
      this.lastModified = probe.lastModified;
      this.applyCached(probe.etag, probe.lastModified, probe.total);

      // Wait for the first cues (or a covered initial window). While AVPlay is still buffering
      // and the small startup burst is spent, wait instead of pretending subtitles are ready.
      for (;;) {
        if (this.stopped || this.options.signal.aborted) break;
        const view = this.observe();
        if (view.state === 'stopped') break;
        const initialFrom = Math.max(0, this.positionMs - this.cfg.seekLookBehindMs);
        const initialTo = this.positionMs + Math.min(this.cfg.lookaheadMs, this.cfg.initialWindowMs);
        // Cached cues are immediately usable; there is no reason to read the gap first.
        if (this.allCues.length > 0 || this.coverageCovers(initialFrom, initialTo)) break;
        if (this.currentRate() <= 0) {
          await sleepAbortable(400, this.options.signal);
          continue;
        }
        await this.ensureIndex();
        await this.scanWindow(initialFrom, initialTo, true);
        if (this.fatal) throw this.fatal;
      }
      if (this.fatal) throw this.fatal;
      if (this.options.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      this.emitProgress('background', true);
      this.schedulePump(0);
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  seek(positionMs: number): void {
    if (this.stopped) return;
    this.positionMs = Math.max(0, positionMs);
    this.pollPosition = this.positionMs;
    this.bufferingRecovered = false;
    this.lastAdvanceAt = 0;
    this.generation += 1;
    this.seeks += 1;
    this.requestController?.abort();
    this.requestController = null;
    if (this.cursor) {
      try {
        this.cursor.scanner.finish();
      } catch (error) {
        /* the old scanner is being discarded */
      }
      this.cursor = null;
    }
    this.finishCueStream();
    this.bucket.reset();
    this.priorityBudget = Math.max(this.priorityBudget, this.cfg.seekBurstBytes);
    this.retries = 0;
    this.emitProgress('background', true);
    this.schedulePump(0);
  }

  setPlayback(state: ScanPlaybackState, positionMs: number): void {
    this.positionMs = Math.max(0, positionMs);
    this.playState = state;
    // `pollPosition` is deliberately left to `observe()`: the controller pushes a position every
    // tick, and using that as the reference sample would hide the playhead movement that proves
    // playback resumed while AVPlay still reports `buffering`.
    if (state !== 'buffering') this.bufferingRecovered = false;
    if (state !== 'buffering') this.schedulePump(0);
  }

  /**
   * Samples the playhead for the pump.
   *
   * AVPlay on this firmware can skip `onbufferingcomplete` after a seek; the controller then keeps
   * reporting `buffering` even though the picture is playing. Trusting that sample would pin
   * `currentRate()` to zero and the scanner would never read the new region - the exact symptom
   * of missing subtitles after a seek. A playhead that keeps advancing is proof that playback
   * resumed, so the stale sample is treated as `playing` until it stops moving again.
   */
  private observe(): AdaptivePlayback {
    const view = this.options.playback();
    const position = Math.max(0, view.positionMs);
    if (view.state === 'buffering') {
      if (this.pollPosition >= 0 && position > this.pollPosition + BUFFERING_RECOVERY_MS) {
        this.bufferingRecovered = true;
        this.lastAdvanceAt = this.now();
      } else if (
        this.bufferingRecovered &&
        this.now() - this.lastAdvanceAt > BUFFERING_RECOVERY_WINDOW_MS
      ) {
        this.bufferingRecovered = false;
      }
    } else {
      this.bufferingRecovered = false;
    }
    this.positionMs = position;
    this.pollPosition = position;
    this.playState =
      view.state === 'buffering' && this.bufferingRecovered ? 'playing' : view.state;
    return { state: this.playState, positionMs: this.positionMs };
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.requestController?.abort();
    this.requestController = null;
    if (this.pumpHandle !== null) {
      clearTimeout(this.pumpHandle);
      this.pumpHandle = null;
    }
    if (this.cursor) {
      try {
        this.cursor.scanner.finish();
      } catch (error) {
        /* ignore a partially parsed cluster when the player is leaving */
      }
    }
    this.finishCueStream();
    this.flushCues(true);
    this.saveCache(true);
    this.options.onMetrics?.(this.stats());
  }

  /** True once any cue (including a cached one) is available. */
  get hasCues(): boolean {
    return this.allCues.length > 0;
  }

  stats(): SubtitleScanStats {
    return {
      mode: 'indexed',
      bytesRead: this.bytesRead,
      requests: this.requests,
      packets: this.packetCount,
      elapsedMs: this.now() - this.startedAt,
      firstCueMs: this.firstCueAt === null ? null : this.firstCueAt - this.startedAt,
      firstTwentyMs: this.firstTwentyAt === null ? null : this.firstTwentyAt - this.startedAt,
      seeks: this.seeks,
      cancelledRequests: this.cancelledRequests,
      cacheHit: this.cacheHit,
      peakBufferedBytes: this.peakBufferedBytes,
      complete: this.complete,
      coveredRanges: this.coverage.slice(),
    };
  }

  private applyCached(etag: string | null, lastModified: string | null, total: number | null): void {
    const entry = this.cached;
    if (!entry) return;
    const etagChanged = Boolean(entry.etag && etag && entry.etag !== etag);
    const modifiedChanged = Boolean(
      entry.lastModified && lastModified && entry.lastModified !== lastModified
    );
    const sizeChanged = Boolean(entry.totalBytes && total && entry.totalBytes !== total);
    if (etagChanged || modifiedChanged || sizeChanged) {
      this.cached = null;
      this.options.onReset?.();
      return;
    }
    this.cacheHit = true;
    this.etag = entry.etag || etag;
    this.lastModified = entry.lastModified || lastModified;
    this.totalBytes = entry.totalBytes || total;
    this.allCues = mergeCues([], entry.cues);
    this.coverage = mergeTimeRanges(entry.ranges);
    this.complete = entry.complete;
  }

  private async ensureIndex(): Promise<void> {
    if (this.index) return;
    const loaded = await loadMkvIndex(this.source, {
      metadataBytes: this.cfg.metadataBytes,
      rangeBytes: this.cfg.rangeBytes,
      maxCuesBytes: this.cfg.maxCuesBytes,
      signal: this.options.signal,
    });
    this.index = loaded.index;
    this.requests += loaded.requests;
    this.bytesRead += loaded.bytes;
    if (loaded.totalBytes !== null) this.totalBytes = loaded.totalBytes;
    if (loaded.etag) this.etag = loaded.etag;
    if (loaded.lastModified) this.lastModified = loaded.lastModified;
  }

  private schedulePump(delayMs: number): void {
    if (this.stopped || this.pumpHandle !== null) return;
    this.pumpHandle = setTimeout(() => {
      this.pumpHandle = null;
      void this.pump();
    }, delayMs);
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.stopped) return;
    this.pumping = true;
    try {
      for (;;) {
        if (this.stopped || this.options.signal.aborted) break;
        const view = this.observe();
        if (view.state === 'stopped') break;

        const from = Math.max(0, view.positionMs - this.cfg.seekLookBehindMs);
        const to = view.positionMs + this.cfg.lookaheadMs;
        if (this.coverageCovers(from, to)) {
          this.emitProgressThrottled();
          break;
        }
        if (this.currentRate() <= 0) break;

        try {
          await this.ensureIndex();
          await this.scanWindow(from, to, false);
        } catch (error) {
          if (this.stopped || this.options.signal.aborted) break;
          if (isAbortError(error)) break;
          if (!(await this.recover(error))) break;
        }
        if (this.coverageCovers(from, to)) break;
      }
    } finally {
      this.pumping = false;
      if (!this.stopped) this.schedulePump(500);
    }
  }

  private async scanWindow(from: number, to: number, stopOnFirstCue: boolean): Promise<void> {
    // The window bounds belong to the round that computed them. A seek increments the
    // generation and throws the cursor away, so continuing this round would re-anchor onto the
    // old window instead of the new playhead — the scan then reads video the user has left, and
    // the subtitle for the seek target arrives minutes late. Returning lets the pump recompute
    // the window from the current position.
    const round = this.generation;
    let iterations = 0;
    try {
      for (;;) {
        if (this.stopped || this.options.signal.aborted) return;
        if (this.generation !== round) return;
        if (stopOnFirstCue && this.firstCueAt !== null) return;

        const gap = this.coverageGap(from, to);
        if (!gap) return;

        const view = this.observe();
        if (view.state === 'stopped') return;

        const rate = this.currentRate();
        if (rate <= 0) return;

        if (!this.cursor || !this.canContinue(this.cursor, gap.from)) {
          this.reanchor(gap.from);
        }
        const cursor = this.cursor;
        if (!cursor) return;

        const remaining =
          this.totalBytes !== null ? this.totalBytes - cursor.feedPos : this.cfg.rangeBytes;
        if (remaining <= 0) {
          this.finishAtEof(cursor);
          return;
        }
        const length = Math.min(this.cfg.rangeBytes, Math.max(1, remaining));

        const generation = this.generation;
        await this.bucket.take(length, rate, this.options.signal);
        if (this.stopped || generation !== this.generation) return;
        await this.readChunk(cursor, generation);
        if (this.priorityBudget > 0) this.priorityBudget = Math.max(0, this.priorityBudget - length);

        iterations += 1;
        if (iterations > 100_000) {
          this.fail(new Error('The subtitle scanner stalled.'));
          return;
        }
      }
    } finally {
      // A round ends whenever the window is covered or the scanner yields to AVPlay. The cues
      // parsed in this round must reach the player now: the batch is otherwise only flushed when
      // another cue happens to arrive, which never happens while the scanner is paused after a
      // seek. That is how correctly extracted cues used to stay invisible.
      this.flushCues(true);
    }
  }

  private canContinue(cursor: ScanCursor, gapStart: number): boolean {
    if (cursor.eof) return false;
    if (this.totalBytes !== null && cursor.feedPos >= this.totalBytes) return false;
    if (cursor.lastClusterMs === null) return true;
    if (cursor.lastClusterMs < gapStart - this.cfg.resyncThresholdMs) return false;
    if (cursor.lastClusterMs > gapStart + this.cfg.lookaheadMs) return false;
    return true;
  }

  private reanchor(fromMs: number): void {
    if (!this.index) throw new IndexUnavailableError('The subtitle index is not loaded.');
    const track = this.index.subtitleTrack;
    if (!track) throw new IndexUnavailableError('This video does not contain an ASS/SSA subtitle track.');
    const anchor = selectAnchor(this.index, Math.max(0, fromMs), {
      maxBacktrackMs: this.cfg.resyncThresholdMs,
    });
    if (!anchor) throw new IndexUnavailableError('No cluster in the index matches this position.');
    if (this.totalBytes !== null && anchor.clusterOffset >= this.totalBytes) {
      throw new IndexUnavailableError('The subtitle index points past the end of the file.');
    }
    // Never jump back onto bytes that are already read and still moving forward. A sparse index
    // can point behind the cursor; restarting there would re-read the same range on every round,
    // which is exactly the loop that left a seek without subtitles. Keeping the cursor lets the
    // sequential read reach the target instead.
    if (
      this.cursor &&
      !this.cursor.eof &&
      anchor.clusterOffset <= this.cursor.feedPos &&
      this.cursor.base <= anchor.clusterOffset &&
      (this.cursor.lastClusterMs === null || this.cursor.lastClusterMs < fromMs)
    ) {
      return;
    }

    this.finishCueStream();
    const cursor = {
      base: anchor.clusterOffset,
      feedPos: anchor.clusterOffset,
      requestedFrom: Math.max(0, fromMs),
      lastClusterMs: null,
      eof: false,
    } as ScanCursor;
    cursor.scanner = new MkvSubtitleScanner({
      track,
      onPacket: (packet) => this.acceptPacket(packet),
      onCluster: (cluster) => this.acceptCluster(cursor, cluster.timestampMs),
    });
    this.cueStream = new CueStream(track.codecId, (cue) => this.acceptCue(cue));
    this.cursor = cursor;
  }

  private acceptCluster(cursor: ScanCursor, timestampMs: number): void {
    if (this.cursor !== cursor) return;
    if (cursor.lastClusterMs === null) {
      const start = Math.min(cursor.requestedFrom, timestampMs);
      if (timestampMs - 1 > start) this.addCoverage(start, timestampMs - 1);
      cursor.lastClusterMs = timestampMs;
    } else if (timestampMs > cursor.lastClusterMs) {
      if (timestampMs - 1 > cursor.lastClusterMs) {
        this.addCoverage(cursor.lastClusterMs, timestampMs - 1);
      }
      cursor.lastClusterMs = timestampMs;
    } else if (timestampMs < cursor.lastClusterMs) {
      cursor.lastClusterMs = timestampMs;
    }
    this.emitProgressThrottled();
  }

  private acceptPacket(packet: SubtitlePacket): void {
    this.packetCount += 1;
    if (this.packetCount === 20 && this.firstTwentyAt === null) this.firstTwentyAt = this.now();
    this.cueStream?.push(packet);
  }

  private acceptCue(cue: SubtitleCue): void {
    this.allCues.push(cue);
    this.batch.push(cue);
    if (this.firstCueAt === null) {
      this.firstCueAt = this.now();
      this.emitProgress('first-cues', true);
      this.flushCues(true);
      return;
    }
    if (this.batch.length >= CUE_BATCH || this.now() - this.lastFlushAt >= 1000) {
      this.flushCues(false);
    }
  }

  private flushCues(force: boolean): void {
    if (!this.batch.length) return;
    if (!force && this.batch.length < CUE_BATCH && this.now() - this.lastFlushAt < 1000) return;
    const cues = this.batch;
    this.batch = [];
    this.lastFlushAt = this.now();
    this.options.onCues(cues);
  }

  private finishCueStream(): void {
    const stream = this.cueStream;
    if (!stream) return;
    this.cueStream = null;
    stream.finish();
    this.flushCues(true);
  }

  private async readChunk(cursor: ScanCursor, generation: number): Promise<void> {
    const start = cursor.feedPos;
    const remaining = this.totalBytes !== null ? this.totalBytes - start : this.cfg.rangeBytes;
    if (remaining <= 0) {
      this.finishAtEof(cursor);
      return;
    }
    const length = Math.min(this.cfg.rangeBytes, Math.max(1, remaining));
    const controller = new AbortController();
    this.requestController = controller;

    let result;
    try {
      result = await this.source.read(start, length, controller.signal);
    } catch (error) {
      if (isAbortError(error) && this.generation !== generation) {
        this.cancelledRequests += 1;
        return;
      }
      throw error;
    } finally {
      if (this.requestController === controller) this.requestController = null;
    }
    if (this.stopped) return;
    // A seek during the request aborted it, but a slow abort can still hand back bytes. They
    // belong to the region the user left, so they must not move the old cursor or reach the
    // scanner that now serves the new position.
    if (this.generation !== generation) {
      this.cancelledRequests += 1;
      return;
    }

    this.bytesRead += result.bytes.length;
    this.requests += 1;
    this.retries = 0;
    if (result.total !== null) this.totalBytes = result.total;
    if (result.etag) this.etag = result.etag;
    if (result.lastModified) this.lastModified = result.lastModified;

    cursor.feedPos = start + result.bytes.length;
    // The parser consumes synchronously, so trim the queue here would always report zero.
    // Record the real transient: any bytes already queued plus this chunk.
    this.peakBufferedBytes = Math.max(
      this.peakBufferedBytes,
      cursor.scanner.bufferedBytes + result.bytes.length
    );
    cursor.scanner.push(result.bytes);
    this.peakBufferedBytes = Math.max(this.peakBufferedBytes, cursor.scanner.bufferedBytes);

    if (this.totalBytes !== null && cursor.feedPos >= this.totalBytes) this.finishAtEof(cursor);
    else this.emitProgressThrottled();
  }

  private finishAtEof(cursor: ScanCursor): void {
    if (cursor.eof) return;
    cursor.eof = true;
    try {
      cursor.scanner.finish();
    } catch (error) {
      /* keep the cues already parsed */
    }
    this.finishCueStream();
    if (cursor.lastClusterMs !== null) this.addCoverage(cursor.lastClusterMs, EOF_TO);
    this.complete = true;
    this.emitProgress('complete', true);
    this.saveCache(true);
  }

  private currentRate(): number {
    if (this.playState === 'paused') return this.cfg.pausedRateBytesPerSecond;
    if (this.playState === 'buffering') {
      return this.priorityBudget > 0 ? this.cfg.pausedRateBytesPerSecond : 0;
    }
    if (this.priorityBudget > 0) return this.cfg.pausedRateBytesPerSecond;
    return this.cfg.playRateBytesPerSecond;
  }

  private addCoverage(from: number, to: number): void {
    if (to <= from) return;
    this.coverage = mergeTimeRanges(this.coverage.concat([{ from, to }]));
  }

  private coverageGap(from: number, to: number): SubtitleTimeRange | null {
    let cursor = Math.max(0, from);
    const end = Math.max(cursor, to);
    for (const range of this.coverage) {
      if (range.to <= cursor) continue;
      if (range.from >= end) break;
      if (range.from > cursor) {
        return { from: cursor, to: Math.min(range.from, end) };
      }
      cursor = Math.max(cursor, range.to);
      if (cursor >= end) return null;
    }
    return cursor >= end ? null : { from: cursor, to: end };
  }

  private coverageCovers(from: number, to: number): boolean {
    return this.coverageGap(from, to) === null;
  }

  private async recover(error: unknown): Promise<boolean> {
    if (error instanceof RangeUnsupportedError || error instanceof IndexUnavailableError) {
      this.fail(error);
      return false;
    }
    if (error instanceof RangeRequestError && error.retryable) {
      this.retries += 1;
      if (this.retries > this.cfg.maxRetries) {
        this.fail(error);
        return false;
      }
      this.emitProgress(
        'background',
        true,
        `Retrying the subtitle scan (${this.retries}/${this.cfg.maxRetries}).`
      );
      await sleepAbortable(
        Math.min(30_000, this.cfg.retryDelayMs * Math.pow(2, this.retries - 1)),
        this.options.signal
      );
      return true;
    }
    this.fail(error instanceof Error ? error : new Error('Subtitle scanning failed.'));
    return false;
  }

  private fail(error: Error): void {
    if (this.fatal) return;
    this.fatal = error;
    this.emitProgress('failed', true, error.message);
    this.stopped = true;
    this.requestController?.abort();
    this.requestController = null;
    this.finishCueStream();
    this.flushCues(true);
    this.saveCache(true);
    this.options.onMetrics?.(this.stats());
  }

  private saveCache(force: boolean): void {
    if (!this.allCues.length || !this.coverage.length) return;
    const now = this.now();
    if (!force && now - this.lastCacheAt < this.cfg.cacheSaveIntervalMs) return;
    this.lastCacheAt = now;
    this.options.onCache?.({
      url: this.url,
      cues: mergeCues([], this.allCues),
      ranges: mergeTimeRanges(this.coverage),
      complete: this.complete,
      etag: this.etag || undefined,
      lastModified: this.lastModified || undefined,
      totalBytes: this.totalBytes || undefined,
      savedAt: Date.now(),
    });
  }

  private emitProgress(phase: ScanPhase, force: boolean, message?: string): void {
    const now = this.now();
    if (!force && phase === this.lastPhase && now - this.lastStatusAt < this.cfg.statusIntervalMs) {
      return;
    }
    this.lastStatusAt = now;
    this.lastPhase = phase;
    let coveredToMs = 0;
    for (const range of this.coverage) {
      if (range.to === EOF_TO) {
        coveredToMs = EOF_TO;
        break;
      }
      coveredToMs = Math.max(coveredToMs, range.to);
    }
    this.options.onProgress({
      mode: 'indexed',
      phase,
      percent: 0,
      bytesRead: this.bytesRead,
      requests: this.requests,
      coveredToMs,
      message,
    });
  }

  private emitProgressThrottled(): void {
    this.emitProgress(this.firstCueAt === null ? 'first-cues' : 'background', false);
  }
}
