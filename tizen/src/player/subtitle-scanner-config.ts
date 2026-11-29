/**
 * Tuning for the adaptive background subtitle scanner.
 *
 * Every value lives here so the network behaviour can be reviewed and adjusted in one place.
 * The defaults follow the task specification: one request at a time, 256 KB ranges, 128 KB/s
 * while playing, 512 KB/s while paused and a three-minute lookahead. The remaining values are
 * conservative safety limits for real network conditions on a 2021 Samsung TV.
 */
export interface SubtitleScannerConfig {
  /** The CDN allows one scanner request at a time; AVPlay always gets the rest of the link. */
  concurrentRequests: 1;
  /** Size of one HTTP Range response. */
  rangeBytes: number;
  /** Sustained scanner rate during playback. */
  playRateBytesPerSecond: number;
  /** Sustained scanner rate while the user has paused playback. */
  pausedRateBytesPerSecond: number;
  /** How far ahead of the playhead subtitles are kept ready. */
  lookaheadMs: number;
  /** Parallel scanning is deliberately disabled. */
  parallelScanning: boolean;
  /** The scanner runs in the background by default. */
  backgroundScanner: boolean;

  /**
   * Before the first cue arrives, allow the paused rate for this many bytes so the first lines
   * are ready within a second or two instead of waiting for the playback rate. AVPlay still has
   * priority: the burst is small and stops as soon as the first cue is delivered.
   */
  startupBurstBytes: number;
  /** After a seek, the new region may use the paused rate for this many bytes. */
  seekBurstBytes: number;
  /** Start this far before the requested position so a cue already on screen is not missed. */
  seekLookBehindMs: number;
  /** The initial scan counts as ready once this much playback has been covered. */
  initialWindowMs: number;
  /** If the cursor falls this far behind the playhead, jump to the indexed position instead. */
  resyncThresholdMs: number;

  /** First byte range used to find the EBML header, SeekHead, Info and Tracks. */
  metadataBytes: number;
  /** Upper bound for the Cues element; larger indexes fall back to sequential scanning. */
  maxCuesBytes: number;

  /** HTTP range request timeout. */
  requestTimeoutMs: number;
  /** Retries for transient range failures before giving up. */
  maxRetries: number;
  /** Base delay for the exponential retry backoff. */
  retryDelayMs: number;
  /** How often progress is reported while scanning. */
  statusIntervalMs: number;
  /** How often partial results may be written to the local cache. */
  cacheSaveIntervalMs: number;

  /**
   * Fallback streaming scanner rate. It only applies when the CDN rejects Range requests or the
   * file has no usable index; the normal adaptive path never uses it.
   */
  fallbackRateBytesPerSecond: number;
  /** Reduced fallback rate while AVPlay is buffering. */
  fallbackBufferingRateBytesPerSecond: number;
}

export const SUBTITLE_SCANNER_CONFIG: SubtitleScannerConfig = {
  concurrentRequests: 1,
  rangeBytes: 256 * 1024,
  playRateBytesPerSecond: 128 * 1024,
  pausedRateBytesPerSecond: 512 * 1024,
  lookaheadMs: 3 * 60 * 1000,
  parallelScanning: false,
  backgroundScanner: true,

  startupBurstBytes: 2 * 1024 * 1024,
  seekBurstBytes: 1024 * 1024,
  seekLookBehindMs: 5 * 1000,
  initialWindowMs: 30 * 1000,
  resyncThresholdMs: 30 * 1000,

  metadataBytes: 64 * 1024,
  maxCuesBytes: 4 * 1024 * 1024,

  requestTimeoutMs: 20 * 1000,
  maxRetries: 3,
  retryDelayMs: 1500,
  statusIntervalMs: 1000,
  cacheSaveIntervalMs: 60 * 1000,

  fallbackRateBytesPerSecond: 512 * 1024,
  fallbackBufferingRateBytesPerSecond: 64 * 1024,
};

/** Values used by tests and by the scanner constructor; never mutated globally at runtime. */
export type SubtitleScannerOverrides = Partial<SubtitleScannerConfig>;

export function scannerConfig(overrides: SubtitleScannerOverrides = {}): SubtitleScannerConfig {
  return { ...SUBTITLE_SCANNER_CONFIG, ...overrides };
}
