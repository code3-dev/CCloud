import { cleanCueText, extractCueText } from './subtitle-text';
import { AdapterCallbacks, PlaybackAdapter, PlayState, TrackInfo, TrackType } from './types';

function avState(avplay: { getState?: () => string }): string {
  try {
    return avplay.getState ? String(avplay.getState()) : 'n/a';
  } catch (error) {
    return 'getState-threw';
  }
}

/** Loose shape of the Samsung AVPlay object; every member is feature-checked. */
interface AvPlayTrack {
  index: number;
  type: string;
  extra_info?: string | null;
}

interface AvPlayObject {
  open(url: string): void;
  close(): void;
  prepareAsync(success?: () => void, error?: (error: unknown) => void): void;
  play(): void;
  pause(): void;
  stop(): void;
  seekTo(ms: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getState?(): string;
  setDisplayRect(x: number, y: number, width: number, height: number): void;
  setListener(listener: Record<string, (...args: never[]) => void>): void;
  setSpeed(rate: number): void;
  setSelectTrack(type: string, index: number): void;
  setSilentSubtitle(silent: boolean): void;
  setSubtitlePosition(ms: number): void;
  getTotalTrackInfo?(): AvPlayTrack[] | null;
}

function friendlyError(raw: unknown): string {
  const text = String(raw || '').toUpperCase();
  if (text.indexOf('NOT_SUPPORTED_FORMAT') >= 0 || text.indexOf('NOT_SUPPORTED_FILE') >= 0) {
    return 'The TV cannot decode this stream. Try a different quality from the same title.';
  }
  if (text.indexOf('NOT_SUPPORTED_MEDIA') >= 0) {
    return 'This media type is not supported by the TV. Try another quality.';
  }
  if (text.indexOf('INVALID_STATE') >= 0 || text.indexOf('INVALID_OPERATION') >= 0) {
    return 'The player could not start this stream. Please retry.';
  }
  if (text.indexOf('NETWORK') >= 0 || text.indexOf('CONNECTION') >= 0) {
    return 'The TV lost the connection to the video server. Check the network and retry.';
  }
  if (text) return `Playback failed (${text.replace(/^PLAYER_ERROR_/, '')}).`;
  return 'Playback failed. Please retry.';
}

function parseExtraInfo(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch (error) {
    return {};
  }
}

function languageName(code: string): string {
  const normalized = code.trim().toLowerCase();
  if (!normalized || normalized === 'und') return '';
  const names: Record<string, string> = {
    fa: 'Persian',
    per: 'Persian',
    en: 'English',
    ara: 'Arabic',
    ar: 'Arabic',
    tr: 'Turkish',
    ku: 'Kurdish',
    fr: 'French',
    de: 'German',
    es: 'Spanish',
    ru: 'Russian',
    hi: 'Hindi',
  };
  return names[normalized] || normalized.toUpperCase();
}

/**
 * Track languages arrive as arbitrary strings. Some Samsung firmwares report a bare "0" (or the
 * numeric MKV codec id) when the container has no language tag, which used to surface as a
 * subtitle entry literally named "0". Anything that is not a plausible code is treated as unknown.
 */
function normalizeLanguage(raw: unknown): string {
  const value = String(raw === undefined || raw === null ? '' : raw)
    .trim()
    .toLowerCase();
  if (!value || value === 'und' || value === 'unknown' || value === 'none') return '';
  if (/^[0-9.]+$/.test(value)) return '';
  if (value.length > 8) return '';
  return value;
}

/**
 * Samsung AVPlay adapter (Tizen TV).
 *
 * AVPlay is a native player: the video is presented on the TV's own plane while the web layer
 * provides the UI. One session exists at a time; `destroy()` always stops and closes it so a
 * second `open()` can never leak a decoder.
 */
export class AvPlayAdapter implements PlaybackAdapter {
  readonly kind = 'avplay' as const;
  private avplay: AvPlayObject;
  private opened = false;
  private destroyed = false;
  private lastPosition = 0;
  private lastDuration = 0;
  private cueStream = false;
  private subtitlesEnabled = true;
  private readonly textCodecs = new Map<number, string>();
  private readonly handleResize = (): void => this.updateDisplayRect();

  constructor(
    private readonly callbacks: AdapterCallbacks,
    private readonly container?: HTMLElement
  ) {
    const webapis = (window as unknown as { webapis?: { avplay?: AvPlayObject } }).webapis;
    if (!webapis || !webapis.avplay) {
      throw new Error('AVPlay is not available on this device');
    }
    this.avplay = webapis.avplay;
    window.addEventListener('resize', this.handleResize);
  }

  /**
   * AVPlay draws on the TV's own plane, so the video area is declared in device pixels.
   * Deriving it from the stage element keeps the picture aligned with the UI at any
   * resolution the TV negotiates.
   */
  private updateDisplayRect(): void {
    if (!this.opened) return;
    let x = 0;
    let y = 0;
    let width = window.innerWidth || 1920;
    let height = window.innerHeight || 1080;
    if (this.container) {
      const rect = this.container.getBoundingClientRect();
      if (rect.width >= 1 && rect.height >= 1) {
        x = Math.max(0, Math.round(rect.left));
        y = Math.max(0, Math.round(rect.top));
        width = Math.round(rect.width);
        height = Math.round(rect.height);
      }
    }
    try {
      this.avplay.setDisplayRect(x, y, Math.max(1, width), Math.max(1, height));
    } catch (error) {
      console.warn('[avplay] setDisplayRect failed', error);
    }
  }

  async open(url: string, startMs: number, autoplay: boolean): Promise<void> {
    if (this.destroyed) throw new Error('Player was closed');
    this.closeSession();
    this.installListener();
    this.callbacks.onState('opening');

    try {
      this.avplay.open(url);
      this.opened = true;
      this.updateDisplayRect();
    } catch (error) {
      this.opened = false;
      throw new Error(friendlyError(error));
    }

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('The stream did not become ready in time. Please retry.'));
      }, 45_000);
      try {
        this.avplay.prepareAsync(
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          (error) => {
            window.clearTimeout(timer);
            reject(new Error(friendlyError(error)));
          }
        );
      } catch (error) {
        window.clearTimeout(timer);
        reject(new Error(friendlyError(error)));
      }
    });

    if (this.destroyed) return;
    this.lastDuration = this.safeDuration();
    this.updateDisplayRect();
    if (startMs > 2000) this.safeSeek(startMs);
    if (autoplay) {
      try {
        this.avplay.play();
        this.callbacks.onState('playing');
      } catch (error) {
        this.callbacks.onState('paused');
        throw new Error(friendlyError(error));
      }
    } else {
      this.callbacks.onState('paused');
    }
    // Track selection is only accepted once the player is PLAYING/PAUSED, so the track list is
    // refreshed *after* playback starts. Doing it earlier made every AVPlay firmware answer
    // PLAYER_ERROR_INVALID_STATE and no subtitle track was ever selected.
    this.emitTracks();
  }

  play(): void {
    if (!this.opened) return;
    try {
      this.avplay.play();
      this.callbacks.onState('playing');
    } catch (error) {
      this.callbacks.onError(friendlyError(error));
    }
  }

  pause(): void {
    if (!this.opened) return;
    try {
      this.avplay.pause();
      this.callbacks.onState('paused');
    } catch (error) {
      /* pause can race with buffering; ignore */
    }
  }

  seekTo(ms: number): void {
    this.safeSeek(ms);
  }

  setSpeed(rate: number): void {
    if (!this.opened) return;
    try {
      this.avplay.setSpeed(rate);
    } catch (error) {
      this.callbacks.onError('This playback speed is not supported by the TV for this stream.');
    }
  }

  setSubtitlesEnabled(enabled: boolean): void {
    this.subtitlesEnabled = enabled;
    // `setSilentSubtitle(true)` is the platform's only "hide subtitles" switch: it stops both the
    // TV renderer and the cue callbacks, so it is used only when the user turns subtitles off.
    try {
      this.avplay.setSilentSubtitle(!enabled);
    } catch (error) {
      console.warn('[avplay] setSilentSubtitle failed', error);
    }
    if (!enabled) {
      this.cueStream = false;
      this.callbacks.onSubtitleText('');
    }
  }

  /**
   * Subtitle rendering strategy, verified on a UA50AU8000 (Tizen 6.0).
   *
   * This firmware reports the stream's text track but never paints it: `extra_info` carries
   * `subtitle_type: "-1"` and nothing reaches the screen even with the track selected. It does,
   * however, hand every cue to `onsubtitlechange` with correct timing. So a text track is rendered
   * by the app overlay from that cue stream, which also means the appearance settings apply.
   *
   * Bitmap tracks (PGS/VobSub) carry no text at all, so those are left to the TV renderer.
   */
  selectTrack(type: TrackType, index: number): boolean {
    if (!this.opened) return false;
    const trackIndex = Number(index);
    if (!Number.isFinite(trackIndex) || trackIndex < 0) return false;
    const state = avState(this.avplay);
    if (state !== 'n/a' && state !== 'PLAYING' && state !== 'PAUSED') return false;
    try {
      this.avplay.setSelectTrack(type, trackIndex);
      if (type === 'TEXT') {
        const appRenders = this.isTextTrack(trackIndex);
        this.cueStream = appRenders && this.subtitlesEnabled;
        if (this.subtitlesEnabled) {
          // Keep the TV's subtitle pipeline alive - silencing it also silences the cue callbacks.
          try {
            this.avplay.setSilentSubtitle(false);
          } catch (error) {
            /* firmware without the optional switch */
          }
        }
      }
      this.emitTracks();
      return true;
    } catch (error) {
      console.warn('[avplay] setSelectTrack failed', error);
      return false;
    }
  }

  /** Bitmap subtitle codecs cannot be turned into text for the web layer. */
  private isTextTrack(index: number): boolean {
    const codec = (this.textCodecs.get(index) || '').toLowerCase();
    if (!codec) return true;
    return !/pgs|vobsub|dvb|image\/|dvd/.test(codec);
  }

  refreshTracks(): void {
    this.emitTracks();
  }

  position(): number {
    if (!this.opened) return this.lastPosition;
    try {
      this.lastPosition = Math.max(0, Math.round(this.avplay.getCurrentTime() || 0));
    } catch (error) {
      /* not ready */
    }
    return this.lastPosition;
  }

  duration(): number {
    const value = this.safeDuration();
    if (value > 0) this.lastDuration = value;
    return this.lastDuration;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('resize', this.handleResize);
    this.closeSession();
  }

  private safeDuration(): number {
    if (!this.opened) return 0;
    try {
      return Math.max(0, Math.round(this.avplay.getDuration() || 0));
    } catch (error) {
      return 0;
    }
  }

  private safeSeek(ms: number): void {
    if (!this.opened) return;
    try {
      this.avplay.seekTo(Math.max(0, Math.round(ms)));
      this.lastPosition = Math.max(0, Math.round(ms));
    } catch (error) {
      console.warn('[avplay] seek failed', error);
    }
  }

  private closeSession(): void {
    if (!this.opened) return;
    this.opened = false;
    try {
      this.avplay.stop();
    } catch (error) {
      /* ignore */
    }
    try {
      this.avplay.close();
    } catch (error) {
      /* ignore */
    }
  }

  private emitTracks(): void {
    let raw: AvPlayTrack[] | null = null;
    try {
      raw = this.avplay.getTotalTrackInfo ? this.avplay.getTotalTrackInfo() : null;
    } catch (error) {
      raw = null;
    }
    const tracks: TrackInfo[] = [];
    this.textCodecs.clear();
    for (const track of raw || []) {
      const type = String(track.type || '').toUpperCase();
      if (type !== 'AUDIO' && type !== 'TEXT' && type !== 'VIDEO') continue;
      const index = Number(track.index);
      if (!Number.isFinite(index) || index < 0) continue;
      const extra = parseExtraInfo(track.extra_info);
      const code = normalizeLanguage(extra.track_lang ?? extra.language ?? extra.lang);
      const fourCC = String(extra.fourCC || extra.codec || '').trim();
      if (type === 'TEXT') this.textCodecs.set(index, fourCC);
      const language = languageName(code);
      let label = language || `Track ${index + 1}`;
      if (type === 'TEXT' && !language) label = 'Embedded subtitle';
      if (type === 'AUDIO' && !language) label = 'Audio track';
      if (fourCC && fourCC.length <= 8 && !/^[0-9.]+$/.test(fourCC)) label = `${label} · ${fourCC}`;
      tracks.push({
        index,
        type: type as TrackType,
        language: code || 'und',
        label,
      });
    }
    this.callbacks.onTracks(tracks);
  }

  private installListener(): void {
    const listener = {
      onbufferingstart: () => {
        this.callbacks.onBuffering(true, 0);
        this.callbacks.onState('buffering');
      },
      onbufferingprogress: (percent: number) => {
        this.callbacks.onBuffering(true, Number(percent) || 0);
      },
      onbufferingcomplete: () => {
        this.callbacks.onBuffering(false, 100);
        this.callbacks.onState('playing');
      },
      oncurrentplaytime: (position: number) => {
        const value = Math.max(0, Math.round(Number(position) || 0));
        this.lastPosition = value;
        const duration = this.safeDuration();
        if (duration > 0) this.lastDuration = duration;
        this.callbacks.onTime(value, this.lastDuration);
      },
      onstreamcompleted: () => {
        this.callbacks.onState('ended');
        this.callbacks.onSubtitleText('');
        this.callbacks.onEnded();
      },
      onerror: (eventType: unknown) => {
        this.callbacks.onState('error');
        this.callbacks.onError(friendlyError(eventType));
      },
      onerrormsg: (eventType: unknown, message: unknown) => {
        this.callbacks.onState('error');
        this.callbacks.onError(friendlyError(message || eventType));
      },
      onevent: (eventType: unknown) => {
        const code = String(eventType || '');
        if (code.indexOf('SEEK') >= 0) {
          this.lastPosition = this.position();
          this.callbacks.onTime(this.lastPosition, this.lastDuration);
        }
      },
      onsubtitlechange: (...args: unknown[]) => {
        // Bitmap tracks are drawn by the TV; there is no text for the web layer either way.
        if (!this.cueStream) return;
        this.callbacks.onSubtitleText(cleanCueText(extractCueText(args)));
      },
    };
    try {
      this.avplay.setListener(listener as unknown as Record<string, (...args: never[]) => void>);
    } catch (error) {
      console.warn('[avplay] setListener failed', error);
    }
  }
}

export type { PlayState };
