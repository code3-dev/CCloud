import { Emitter } from '../core/events';
import type { SettingsService } from '../core/settings';
import type { Source } from '../data/models';
import { ResumeService, resumeKey } from '../data/resume';
import type { WatchedService } from '../data/watched';
import { cueAt, SubtitleCue } from './ass-to-srt';
import { createAdapter } from './adapters';
import { clampPosition, isEffectivelyComplete } from './format';
import type { ScanPlaybackState, SubtitleScanProgress, SubtitleScanStats } from './adaptive-subtitles';
import { loadCachedScan, type CachedSubtitleScan } from './subtitle-cache';
import { looksLikeMatroska, startSubtitleScan, type SubtitleScanHandle } from './subtitle-sidecar';
import { mergeCues } from './subtitle-merge';
import type {
  AdapterCallbacks,
  PlaybackAdapter,
  PlaybackRequest,
  PlayerSnapshot,
  PlayState,
  TrackInfo,
} from './types';

export type SubtitleSidecarState = 'idle' | 'working' | 'ready' | 'failed';

export interface SubtitleSidecarStatus {
  state: SubtitleSidecarState;
  message?: string;
  /** 0-100 while reading the video; stays 0 when the length is unknown or the scan is indexed. */
  percent: number;
  mode?: 'indexed' | 'sequential';
  phase?: SubtitleScanProgress['phase'];
  bytesRead?: number;
  requests?: number;
}

export interface PlayerDeps {
  settings: SettingsService;
  resume: ResumeService;
  watched: WatchedService;
}

const MAX_AUTO_RETRIES = 2;
const RETRY_DELAY_SECONDS = 3;
const RESUME_SAVE_INTERVAL = 10_000;

/**
 * Owns one playback session: adapter lifecycle, resume points, tracks, retry, watched marks.
 * The UI only reads snapshots and calls intention methods; no player logic lives in the DOM.
 */
export class PlayerController {
  readonly onChange = new Emitter<PlayerSnapshot>();

  private request: PlaybackRequest;
  private adapter: PlaybackAdapter;
  private state: PlayState = 'idle';
  private position = 0;
  private duration = 0;
  private buffering = false;
  private bufferingPercent = 0;
  private tracks: TrackInfo[] = [];
  private selectedAudio = -1;
  private selectedText = -1;
  private subtitlesEnabled: boolean;
  private speed = 1;
  private error: string | null = null;
  private autoRetryIn = 0;
  private retries = 0;
  private startPosition = 0;
  private lastErrorAt = 0;
  private lastSaveAt = 0;
  private watchedMarked = false;
  private destroyed = false;
  private ticker = 0;
  private retryTimer = 0;
  private applyingTracks = false;
  private sidecarCues: SubtitleCue[] | null = null;
  private sidecarState: SubtitleSidecarState = 'idle';
  private sidecarMessage = '';
  private sidecarAttempt = '';
  private sidecarController: AbortController | null = null;
  private sidecarHandle: SubtitleScanHandle | null = null;
  private sidecarMode: 'indexed' | 'sequential' | null = null;
  private sidecarProgress: SubtitleScanProgress | null = null;
  private sidecarStats: SubtitleScanStats | null = null;
  private sidecarCache: CachedSubtitleScan | null = null;
  private sidecarPercent = 0;
  private lastSidecarText = '';
  /** A seek issued while the scan handle is still being created, applied as soon as it exists. */
  private sidecarPendingSeek: number | null = null;
  /** Position at the previous ticker sample; used to detect a playhead that keeps moving. */
  private tickerPosition = -1;

  private readonly callbacks: AdapterCallbacks = {
    onState: (state) => this.handleState(state),
    onTime: (position, duration) => this.handleTime(position, duration),
    onBuffering: (active, percent) => this.handleBuffering(active, percent),
    onError: (message) => this.reportError(message),
    onEnded: () => this.handleEnded(),
    onTracks: (tracks) => this.handleTracks(tracks),
    onSubtitleText: (text) => this.emitSubtitle(text),
  };

  /** Last cue text the platform pushed to the web layer (AVPlay limitation, see TV_COMPATIBILITY). */
  readonly onSubtitleText = new Emitter<string>();
  /** Progress of the ASS/SSA extraction fallback; the player screen turns it into small notices. */
  readonly onSidecarStatus = new Emitter<SubtitleSidecarStatus>();

  constructor(
    private readonly container: HTMLElement,
    request: PlaybackRequest,
    private readonly deps: PlayerDeps
  ) {
    this.request = request;
    this.subtitlesEnabled = deps.settings.get().subtitleEnabled;
    this.adapter = createAdapter(container, this.callbacks);
  }

  snapshot(): PlayerSnapshot {
    return {
      state: this.state,
      position: this.position,
      duration: this.duration,
      buffering: this.buffering,
      bufferingPercent: this.bufferingPercent,
      tracks: this.tracks.slice(),
      selectedAudio: this.selectedAudio,
      selectedText: this.selectedText,
      subtitlesEnabled: this.subtitlesEnabled,
      speed: this.speed,
      error: this.error,
      autoRetryIn: this.autoRetryIn,
      adapter: this.adapter.kind,
      source: this.request.source,
    };
  }

  getRequest(): PlaybackRequest {
    return this.request;
  }

  getKind(): 'avplay' | 'html5' {
    return this.adapter.kind;
  }

  /** State of the ASS/SSA extraction fallback, used by the subtitle menu and notices. */
  subtitleState(): SubtitleSidecarState {
    return this.sidecarState;
  }

  subtitleStateMessage(): string {
    return this.sidecarMessage;
  }

  retrySubtitleExtraction(): void {
    if (this.destroyed || this.sidecarState === 'working') return;
    if (!this.subtitlesEnabled) {
      this.subtitlesEnabled = true;
      this.adapter.setSubtitlesEnabled(true);
    }
    this.abortSidecarExtraction();
    this.sidecarAttempt = '';
    this.sidecarState = 'idle';
    this.sidecarMessage = '';
    this.sidecarPercent = 0;
    this.sidecarCues = null;
    this.sidecarMode = null;
    this.sidecarProgress = null;
    this.sidecarStats = null;
    this.sidecarCache = null;
    this.clearSidecarCue();
    this.emitSidecarStatus();
    this.maybeExtractSidecar();
    this.emit();
  }

  async start(): Promise<void> {
    const point = this.deps.resume.get(this.resumeKey());
    this.startPosition = point ? point.position : 0;
    await this.openCurrent();
  }

  togglePlay(): void {
    if (this.destroyed) return;
    if (this.state === 'ended') {
      this.replay();
      return;
    }
    if (this.state === 'error') {
      this.retry();
      return;
    }
    if (this.state === 'playing' || this.state === 'buffering') {
      this.adapter.pause();
      this.setState('paused');
      this.saveResume(true);
    } else if (this.state === 'paused' || this.state === 'opening') {
      this.adapter.play();
    } else {
      this.adapter.play();
    }
  }

  replay(): void {
    if (this.destroyed) return;
    this.position = 0;
    this.tickerPosition = -1;
    this.adapter.seekTo(0);
    this.adapter.play();
    this.applySidecarSeek(0);
    this.emitSidecarCue(true);
    this.setState('playing');
  }

  seekBy(seconds: number): void {
    const target = clampPosition(this.position + seconds * 1000, this.duration);
    this.seekTo(target);
  }

  seekTo(ms: number): void {
    if (this.destroyed) return;
    const target = clampPosition(ms, this.duration);
    this.position = target;
    this.tickerPosition = -1;
    this.adapter.seekTo(target);
    this.applySidecarSeek(target);
    // Redraw now with the new position so a cue from the old region cannot linger on screen
    // while AVPlay is still moving the playhead.
    this.emitSidecarCue(true);
    this.emit();
  }

  /**
   * Routes a seek to the subtitle scanner. When the scan is still starting its handle does not
   * exist yet; the target is remembered and applied the moment `startSubtitleScan` resolves,
   * instead of being silently dropped.
   */
  private applySidecarSeek(target: number): void {
    if (this.sidecarHandle) {
      this.sidecarHandle.seek(target);
      this.sidecarHandle.setPlayback(this.subtitlePlaybackState(), target);
      return;
    }
    if (this.sidecarController) this.sidecarPendingSeek = target;
  }

  setSpeed(rate: number): void {
    this.speed = rate;
    this.adapter.setSpeed(rate);
    this.emit();
  }

  setSubtitlesEnabled(enabled: boolean): void {
    this.subtitlesEnabled = enabled;
    this.adapter.setSubtitlesEnabled(enabled);
    if (enabled) {
      this.emitSidecarCue(true);
      this.maybeExtractSidecar();
    } else {
      this.clearSidecarCue();
    }
    this.emit();
  }

  selectAudio(index: number): void {
    if (this.adapter.selectTrack('AUDIO', index)) {
      this.selectedAudio = index;
      this.emit();
    }
  }

  selectText(index: number): void {
    if (index < 0) {
      this.setSubtitlesEnabled(false);
      return;
    }
    // Re-enable first: the adapter only opens the cue stream for a text track while subtitles are
    // on, so picking a track after "Off" must turn them back on before the track is selected.
    if (!this.subtitlesEnabled) {
      this.subtitlesEnabled = true;
      this.adapter.setSubtitlesEnabled(true);
    }
    if (this.adapter.selectTrack('TEXT', index)) {
      this.selectedText = index;
      this.subtitlesEnabled = true;
      this.emit();
    }
  }

  switchSource(source: Source): void {
    if (this.destroyed || source.id === this.request.source.id) return;
    this.saveResume(true);
    this.startPosition = this.position;
    this.request = { ...this.request, source };
    this.retries = 0;
    this.error = null;
    this.rebuildAdapter();
    void this.openCurrent();
  }

  retry(): void {
    if (this.destroyed) return;
    this.clearRetryTimer();
    this.retries = 0;
    this.error = null;
    this.autoRetryIn = 0;
    this.startPosition = this.position;
    this.rebuildAdapter();
    void this.openCurrent();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.abortSidecarExtraction();
    this.saveResume(true);
    this.markWatched(false);
    window.clearInterval(this.ticker);
    this.clearRetryTimer();
    this.onChange.clear();
    this.onSubtitleText.clear();
    this.onSidecarStatus.clear();
    try {
      this.adapter.destroy();
    } catch (error) {
      console.warn('[player] adapter teardown failed', error);
    }
  }

  private async openCurrent(): Promise<void> {
    if (this.destroyed) return;
    this.setState('opening');
    this.buffering = false;
    this.error = null;
    try {
      await this.adapter.open(this.request.source.url, this.startPosition, true);
      if (this.destroyed) return;
      this.adapter.setSubtitlesEnabled(this.subtitlesEnabled);
      this.adapter.refreshTracks();
      this.startTicker();
      this.emit();
    } catch (error) {
      if (this.destroyed) return;
      const message = error instanceof Error ? error.message : 'Playback failed. Please retry.';
      this.reportError(message);
    }
  }

  private rebuildAdapter(): void {
    this.stopTicker();
    this.abortSidecarExtraction();
    this.sidecarCues = null;
    this.sidecarState = 'idle';
    this.sidecarMessage = '';
    this.sidecarAttempt = '';
    this.sidecarMode = null;
    this.sidecarProgress = null;
    this.sidecarStats = null;
    this.sidecarCache = null;
    this.sidecarPercent = 0;
    this.lastSidecarText = '';
    try {
      this.adapter.destroy();
    } catch (error) {
      /* ignore */
    }
    this.adapter = createAdapter(this.container, this.callbacks);
    this.tracks = [];
    this.selectedAudio = -1;
    this.selectedText = -1;
    this.emit();
  }

  private startTicker(): void {
    this.stopTicker();
    this.ticker = window.setInterval(() => {
      if (this.destroyed) return;
      if (this.state !== 'playing' && this.state !== 'buffering' && this.state !== 'paused') return;
      const position = this.adapter.position();
      const duration = this.adapter.duration();
      if (duration > 0) this.duration = duration;
      this.reconcileBuffering(position);
      this.tickerPosition = position;
      this.position = clampPosition(position, this.duration);
      if (Date.now() - this.lastSaveAt > RESUME_SAVE_INTERVAL) this.saveResume(false);
      this.markWatched(false);
      this.sidecarHandle?.setPlayback(this.subtitlePlaybackState(), this.position);
      this.emitSidecarCue();
      // AVPlay can report its track list before reaching PLAYING, so re-check from the ticker;
      // the call returns immediately once a scan has started or a text track exists.
      this.maybeExtractSidecar();
      this.emit();
    }, 500);
  }

  /**
   * AVPlay on this firmware can skip `onbufferingcomplete` after a seek, which used to leave the
   * controller in `buffering` for the rest of the session. The subtitle scanner treats buffering
   * as "no bandwidth", so it stopped reading the new region and the picture played on without
   * subtitles. A playhead that keeps moving is proof that playback resumed, so the stale flag is
   * cleared from the one signal AVPlay never stops sending.
   */
  private reconcileBuffering(position: number): void {
    if (this.state !== 'buffering') return;
    if (this.tickerPosition < 0) return;
    if (position < this.tickerPosition + 250) return;
    this.state = 'playing';
    this.buffering = false;
    this.bufferingPercent = 0;
  }

  private stopTicker(): void {
    if (this.ticker) window.clearInterval(this.ticker);
    this.ticker = 0;
  }

  private handleState(state: PlayState): void {
    if (this.destroyed) return;
    if (state === 'playing') this.retries = 0;
    if (state === 'error' && this.error) return;
    this.state = state;
    this.sidecarHandle?.setPlayback(this.subtitlePlaybackState(), this.position);
    this.emit();
  }

  private handleTime(position: number, duration: number): void {
    if (this.destroyed) return;
    if (duration > 0) this.duration = duration;
    this.position = clampPosition(position, this.duration);
    this.markWatched(false);
    this.emitSidecarCue();
    this.emit();
  }

  private handleBuffering(active: boolean, percent: number): void {
    this.buffering = active;
    this.bufferingPercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
    this.emit();
  }

  private handleTracks(tracks: TrackInfo[]): void {
    if (this.destroyed) return;
    this.tracks = tracks.slice();
    if (!this.applyingTracks) {
      this.applyingTracks = true;
      try {
        if (this.selectedAudio < 0) {
          const audio = tracks.find((track) => track.type === 'AUDIO');
          if (audio && this.adapter.selectTrack('AUDIO', audio.index)) {
            this.selectedAudio = audio.index;
          }
        }
        if (this.subtitlesEnabled && this.selectedText < 0) {
          const text = tracks.find((track) => track.type === 'TEXT');
          if (text && this.adapter.selectTrack('TEXT', text.index)) {
            this.selectedText = text.index;
          }
        }
      } finally {
        this.applyingTracks = false;
      }
    }
    this.maybeExtractSidecar();
    this.emit();
  }

  /**
   * ASS/SSA tracks are invisible to AVPlay, so when a Matroska stream reports no usable text
   * track the app reads the container itself and renders the converted cues through the same
   * overlay that already draws SRT cues. The scanner observes the playhead and reads only the
   * clusters around it; the old sequential scan remains as a fallback.
   */
  private maybeExtractSidecar(): void {
    if (this.destroyed || this.adapter.kind !== 'avplay') return;
    if (!this.subtitlesEnabled || this.sidecarCues) return;
    if (this.sidecarState === 'working') return;
    if (this.tracks.some((track) => track.type === 'TEXT')) return;
    if (this.state !== 'playing' && this.state !== 'buffering' && this.state !== 'paused') return;

    const url = this.request.source.url;
    if (!url || this.sidecarAttempt === url) return;
    if (!looksLikeMatroska(url, this.request.source.type)) return;

    this.sidecarAttempt = url;
    const cached = loadCachedScan(url);
    this.sidecarCache = cached;
    if (cached) {
      // Cues from an earlier session are usable immediately. The scanner still validates the
      // ETag / Last-Modified / size and fills any uncovered region in the background.
      this.sidecarCues = mergeCues([], cached.cues);
      this.sidecarMode = 'indexed';
      this.sidecarState = 'ready';
      this.sidecarMessage = '';
      this.sidecarPercent = 100;
    } else {
      this.sidecarState = 'working';
      this.sidecarMessage = '';
      this.sidecarPercent = 0;
      // Present from the start so cues can be appended as they are found; also blocks re-entry.
      this.sidecarCues = [];
    }
    this.emitSidecarStatus();
    if (cached) this.emitSidecarCue(true);
    console.info('[subtitles] scanning the video for an ASS/SSA track');

    const controller = new AbortController();
    this.sidecarController = controller;
    this.sidecarHandle = null;
    startSubtitleScan(url, {
      signal: controller.signal,
      playback: () => ({
        state: this.subtitlePlaybackState(),
        positionMs: this.position,
      }),
      cached,
      onCues: (cues) => {
        if (this.destroyed || this.sidecarController !== controller) return;
        this.sidecarCues = mergeCues(this.sidecarCues || [], cues);
        this.emitSidecarCue(true);
      },
      onProgress: (progress) => {
        if (this.destroyed || this.sidecarController !== controller) return;
        this.sidecarProgress = progress;
        this.sidecarMode = progress.mode;
        this.sidecarStats = {
          mode: progress.mode,
          bytesRead: progress.bytesRead,
          requests: progress.requests,
          packets: this.sidecarStats ? this.sidecarStats.packets : 0,
          elapsedMs: this.sidecarStats ? this.sidecarStats.elapsedMs : 0,
          firstCueMs: this.sidecarStats ? this.sidecarStats.firstCueMs : null,
          firstTwentyMs: this.sidecarStats ? this.sidecarStats.firstTwentyMs : null,
          seeks: this.sidecarStats ? this.sidecarStats.seeks : 0,
          cancelledRequests: this.sidecarStats ? this.sidecarStats.cancelledRequests : 0,
          cacheHit: this.sidecarStats ? this.sidecarStats.cacheHit : false,
          peakBufferedBytes: this.sidecarStats ? this.sidecarStats.peakBufferedBytes : 0,
          complete: progress.phase === 'complete',
          coveredRanges: this.sidecarStats ? this.sidecarStats.coveredRanges : [],
        };
        if (progress.phase === 'failed') {
          // A background failure must not hide cues that are already working.
          if (!this.sidecarCues || !this.sidecarCues.length) {
            this.sidecarState = 'failed';
            this.sidecarMessage = progress.message || 'Subtitle extraction failed.';
          } else {
            this.sidecarState = 'ready';
            console.warn('[player] subtitle scanning stopped', progress.message);
          }
          this.sidecarPercent = 100;
          this.emitSidecarStatus();
          return;
        }
        if (progress.mode === 'sequential') {
          this.sidecarPercent = progress.percent;
        } else {
          this.sidecarPercent = 0;
        }
        if (this.sidecarState !== 'ready') this.emitSidecarStatus();
      },
      onReset: () => {
        if (this.destroyed || this.sidecarController !== controller) return;
        // The URL now serves a different file; cached cues no longer describe it.
        this.sidecarCues = [];
        this.sidecarCache = null;
        this.sidecarState = 'working';
        this.sidecarMessage = '';
        this.sidecarPercent = 0;
        this.clearSidecarCue();
        this.emitSidecarStatus();
      },
    })
      .then((handle) => {
        if (this.destroyed || this.sidecarController !== controller) {
          handle.stop();
          return;
        }
        this.sidecarHandle = handle;
        this.sidecarMode = handle.mode;
        this.sidecarState = 'ready';
        this.sidecarMessage = '';
        this.sidecarPercent = 100;
        this.emitSidecarStatus();
        this.emitSidecarCue(true);
        // A seek issued while the handle was being created was kept; apply it now so the scanner
        // re-anchors at the position the user actually chose instead of the startup position.
        const pendingSeek = this.sidecarPendingSeek;
        this.sidecarPendingSeek = null;
        if (pendingSeek !== null) {
          handle.seek(pendingSeek);
          handle.setPlayback(this.subtitlePlaybackState(), this.position);
        }
        console.info(`[subtitles] ${handle.mode} subtitle scanner ready`);
      })
      .catch((error: unknown) => {
        if (this.destroyed || this.sidecarController !== controller) return;
        this.sidecarController = null;
        if (controller.signal.aborted) return;
        if (this.sidecarCues && this.sidecarCues.length) {
          // Partial results are still useful; keep drawing them instead of showing an error.
          this.sidecarState = 'ready';
          this.sidecarMessage = '';
          this.emitSidecarStatus();
          console.warn('[player] subtitle scan stopped after partial results', error);
          return;
        }
        this.sidecarState = 'failed';
        this.sidecarMessage =
          error instanceof Error ? error.message : 'Subtitle extraction failed.';
        console.warn('[player] subtitle extraction failed', error);
        this.emitSidecarStatus();
      });
  }

  private subtitlePlaybackState(): ScanPlaybackState {
    if (this.state === 'playing') return 'playing';
    if (this.state === 'paused') return 'paused';
    if (this.state === 'buffering' || this.state === 'opening') return 'buffering';
    return 'stopped';
  }

  /** Scan metrics for the subtitle menu; never used to fake progress. */
  subtitleScanStats(): SubtitleScanStats | null {
    return this.sidecarStats;
  }

  subtitleScanMode(): 'indexed' | 'sequential' | null {
    return this.sidecarMode;
  }

  private emitSidecarCue(force = false): void {
    if (!this.sidecarCues || !this.subtitlesEnabled) return;
    if (this.tracks.some((track) => track.type === 'TEXT')) return;
    const text = cueAt(this.sidecarCues, this.position);
    if (!force && text === this.lastSidecarText) return;
    this.lastSidecarText = text;
    this.onSubtitleText.emit(text);
  }

  private clearSidecarCue(): void {
    if (!this.lastSidecarText) return;
    this.lastSidecarText = '';
    this.onSubtitleText.emit('');
  }

  private abortSidecarExtraction(): void {
    const handle = this.sidecarHandle;
    this.sidecarHandle = null;
    this.sidecarPendingSeek = null;
    if (handle) {
      try {
        handle.stop();
      } catch (error) {
        /* the scan may already be finished */
      }
    }
    if (!this.sidecarController) return;
    try {
      this.sidecarController.abort();
    } catch (error) {
      /* ignore */
    }
    this.sidecarController = null;
  }

  private emitSidecarStatus(): void {
    this.onSidecarStatus.emit({
      state: this.sidecarState,
      message: this.sidecarMessage || undefined,
      percent: this.sidecarPercent,
      mode: this.sidecarMode || undefined,
      phase: this.sidecarProgress ? this.sidecarProgress.phase : undefined,
      bytesRead: this.sidecarStats ? this.sidecarStats.bytesRead : undefined,
      requests: this.sidecarStats ? this.sidecarStats.requests : undefined,
    });
  }

  private handleEnded(): void {
    if (this.destroyed) return;
    this.state = 'ended';
    this.position = this.duration || this.position;
    this.stopTicker();
    this.markWatched(true);
    this.deps.resume.clear(this.resumeKey());
    this.emit();
  }

  private reportError(message: string): void {
    if (this.destroyed) return;
    const now = Date.now();
    if (this.state === 'error' && now - this.lastErrorAt < 2000) return;
    this.lastErrorAt = now;
    this.stopTicker();
    this.saveResume(true);
    this.error = message;
    this.state = 'error';
    const fatalFormat = /cannot decode|not supported|unsupported/i.test(message);
    if (!fatalFormat && this.retries < MAX_AUTO_RETRIES) {
      this.retries += 1;
      this.autoRetryIn = RETRY_DELAY_SECONDS;
      this.emit();
      this.retryTimer = window.setInterval(() => {
        this.autoRetryIn -= 1;
        if (this.autoRetryIn <= 0) {
          this.clearRetryTimer();
          this.startPosition = this.position;
          this.rebuildAdapter();
          void this.openCurrent();
        } else {
          this.emit();
        }
      }, 1000);
      return;
    }
    this.autoRetryIn = 0;
    this.emit();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) window.clearInterval(this.retryTimer);
    this.retryTimer = 0;
    this.autoRetryIn = 0;
  }

  private setState(state: PlayState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    this.onChange.emit(this.snapshot());
  }

  private emitSubtitle(text: string): void {
    this.onSubtitleText.emit(text);
  }

  private resumeKey(): string {
    const request = this.request;
    const kind = request.mode === 'episode' ? `episode:${request.media.id}` : request.media.kind;
    const id =
      request.mode === 'episode' && request.episodeId ? request.episodeId : request.media.id;
    return resumeKey(kind, id, request.source.id, request.source.url);
  }

  private saveResume(force: boolean): void {
    if (this.destroyed && !force) return;
    if (this.position < 15_000 || this.duration <= 0) return;
    if (this.state === 'ended') {
      this.deps.resume.clear(this.resumeKey());
      return;
    }
    if (this.position > this.duration - 10_000) {
      this.deps.resume.clear(this.resumeKey());
      return;
    }
    this.deps.resume.set(this.resumeKey(), this.position, this.duration);
    this.lastSaveAt = Date.now();
  }

  private markWatched(force: boolean): void {
    if (this.watchedMarked) return;
    const request = this.request;
    if (request.mode !== 'episode' || !request.seasonId || !request.episodeId) return;
    if (!force && !isEffectivelyComplete(this.position, this.duration)) return;
    this.watchedMarked = true;
    this.deps.watched.mark(request.media.id, request.seasonId, request.episodeId);
  }
}
