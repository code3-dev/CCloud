import { AdapterCallbacks, PlaybackAdapter, TrackInfo, TrackType } from './types';

interface AudioTrackLike {
  enabled: boolean;
  label?: string;
  language?: string;
}

interface AudioTrackListLike {
  length: number;
  [index: number]: AudioTrackLike;
}

interface VideoWithTracks extends HTMLVideoElement {
  audioTracks?: AudioTrackListLike;
}

function codeMessage(code: number | undefined): string {
  switch (code) {
    case 1:
      return 'Playback was cancelled.';
    case 2:
      return 'The video server closed the connection. Retry playback.';
    case 3:
      return 'The video could not be decoded. Try another quality.';
    case 4:
      return 'This stream is not supported by the browser. Try another quality.';
    default:
      return 'Playback failed. Please retry.';
  }
}

/**
 * HTML5 `<video>` adapter.
 *
 * Used for desktop/emulator verification only (the TV always has AVPlay). It implements the same
 * contract so the whole player UI, resume logic and tests exercise the real code path.
 */
export class Html5Adapter implements PlaybackAdapter {
  readonly kind = 'html5' as const;
  private readonly video: VideoWithTracks;
  private subtitlesEnabled = true;
  private activeTextIndex = -1;
  private lastPosition = 0;
  private lastDuration = 0;
  private destroyed = false;
  private cueWired = new WeakSet<TextTrack>();

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: AdapterCallbacks
  ) {
    this.video = document.createElement('video') as VideoWithTracks;
    this.video.className = 'html5-video';
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('webkit-playsinline', '');
    this.video.setAttribute('preload', 'auto');
    this.video.controls = false;
    this.container.appendChild(this.video);
    this.wireEvents();
  }

  async open(url: string, startMs: number, autoplay: boolean): Promise<void> {
    if (this.destroyed) throw new Error('Player was closed');
    this.callbacks.onState('opening');
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch (error) {
      /* ignore */
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('The stream did not become ready in time. Please retry.'));
      }, 45_000);
      const onReady = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(codeMessage(this.video.error ? this.video.error.code : undefined)));
      };
      const cleanup = (): void => {
        window.clearTimeout(timer);
        this.video.removeEventListener('loadedmetadata', onReady);
        this.video.removeEventListener('canplay', onReady);
        this.video.removeEventListener('error', onError);
      };
      this.video.addEventListener('loadedmetadata', onReady);
      this.video.addEventListener('canplay', onReady);
      this.video.addEventListener('error', onError);
      this.video.src = url;
      this.video.load();
    });

    if (this.destroyed) return;
    this.lastDuration = Number.isFinite(this.video.duration) ? Math.round(this.video.duration * 1000) : 0;
    if (startMs > 2000 && this.lastDuration > startMs) {
      try {
        this.video.currentTime = startMs / 1000;
      } catch (error) {
        /* ignore */
      }
    }
    this.refreshTracks();
    if (autoplay) {
      await this.tryPlay();
    } else {
      this.callbacks.onState('paused');
    }
  }

  play(): void {
    if (this.destroyed) return;
    void this.tryPlay();
  }

  pause(): void {
    if (this.destroyed) return;
    try {
      this.video.pause();
      this.callbacks.onState('paused');
    } catch (error) {
      /* ignore */
    }
  }

  seekTo(ms: number): void {
    if (!this.destroyed) this.safeSeek(ms);
  }

  setSpeed(rate: number): void {
    try {
      this.video.playbackRate = rate;
    } catch (error) {
      this.callbacks.onError('This playback speed is not supported by the browser.');
    }
  }

  setSubtitlesEnabled(enabled: boolean): void {
    this.subtitlesEnabled = enabled;
    const tracks = this.video.textTracks;
    if (!tracks) return;
    for (let index = 0; index < tracks.length; index += 1) {
      const track = tracks[index];
      track.mode = enabled && (this.activeTextIndex < 0 ? index === 0 : index === this.activeTextIndex)
        ? 'showing'
        : 'disabled';
    }
    if (!enabled) this.callbacks.onSubtitleText('');
  }

  selectTrack(type: TrackType, index: number): boolean {
    if (type === 'TEXT') {
      const tracks = this.video.textTracks;
      if (!tracks || index < 0 || index >= tracks.length) return false;
      this.activeTextIndex = index;
      this.subtitlesEnabled = true;
      for (let i = 0; i < tracks.length; i += 1) tracks[i].mode = i === index ? 'showing' : 'disabled';
      this.refreshTracks();
      return true;
    }
    if (type === 'AUDIO') {
      const tracks = this.video.audioTracks;
      if (!tracks || index < 0 || index >= tracks.length) return false;
      for (let i = 0; i < tracks.length; i += 1) tracks[i].enabled = i === index;
      this.refreshTracks();
      return true;
    }
    return false;
  }

  refreshTracks(): void {
    const tracks: TrackInfo[] = [];
    const audio = this.video.audioTracks;
    if (audio) {
      for (let index = 0; index < audio.length; index += 1) {
        const track = audio[index];
        const language = (track.language || '').toLowerCase();
        tracks.push({
          index,
          type: 'AUDIO',
          language: language || 'und',
          label: track.label || (language ? language.toUpperCase() : `Audio ${index + 1}`),
        });
      }
    }
    const text = this.video.textTracks;
    if (text) {
      for (let index = 0; index < text.length; index += 1) {
        const track = text[index];
        this.wireCues(track);
        const language = (track.language || '').toLowerCase();
        tracks.push({
          index,
          type: 'TEXT',
          language: language || 'und',
          label: track.label || (language ? language.toUpperCase() : `Subtitle ${index + 1}`),
        });
      }
    }
    this.callbacks.onTracks(tracks);
  }

  position(): number {
    if (this.destroyed || !Number.isFinite(this.video.currentTime)) return this.lastPosition;
    this.lastPosition = Math.max(0, Math.round(this.video.currentTime * 1000));
    return this.lastPosition;
  }

  duration(): number {
    if (!this.destroyed && Number.isFinite(this.video.duration)) {
      this.lastDuration = Math.max(0, Math.round(this.video.duration * 1000));
    }
    return this.lastDuration;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch (error) {
      /* ignore */
    }
    if (this.video.parentNode) this.video.parentNode.removeChild(this.video);
  }

  private async tryPlay(): Promise<void> {
    try {
      await this.video.play();
      this.callbacks.onState('playing');
    } catch (error) {
      this.callbacks.onState('paused');
    }
  }

  private safeSeek(ms: number): void {
    const duration = this.duration();
    const target = Math.max(0, duration > 0 ? Math.min(ms, duration) : ms);
    try {
      this.video.currentTime = target / 1000;
      this.lastPosition = target;
    } catch (error) {
      console.warn('[html5] seek failed', error);
    }
  }

  private wireCues(track: TextTrack): void {
    if (this.cueWired.has(track)) return;
    this.cueWired.add(track);
    track.addEventListener('cuechange', () => {
      if (!this.subtitlesEnabled || track.mode !== 'showing') return;
      const cues = track.activeCues;
      if (!cues || !cues.length) {
        this.callbacks.onSubtitleText('');
        return;
      }
      const parts: string[] = [];
      for (let index = 0; index < cues.length; index += 1) {
        const cue = cues[index] as VTTCue;
        if (cue && typeof cue.text === 'string') parts.push(cue.text.replace(/<[^>]+>/g, ''));
      }
      this.callbacks.onSubtitleText(parts.join('\n').trim());
    });
  }

  private wireEvents(): void {
    const video = this.video;
    video.addEventListener('timeupdate', () => {
      this.lastPosition = Math.max(0, Math.round(video.currentTime * 1000));
      this.callbacks.onTime(this.lastPosition, this.duration());
    });
    video.addEventListener('durationchange', () => {
      this.callbacks.onTime(this.position(), this.duration());
    });
    video.addEventListener('waiting', () => {
      this.callbacks.onBuffering(true, 0);
      this.callbacks.onState('buffering');
    });
    video.addEventListener('playing', () => {
      this.callbacks.onBuffering(false, 100);
      this.callbacks.onState('playing');
    });
    video.addEventListener('canplay', () => {
      this.callbacks.onBuffering(false, 100);
    });
    video.addEventListener('pause', () => {
      if (!this.destroyed && !video.ended) this.callbacks.onState('paused');
    });
    video.addEventListener('ended', () => {
      this.callbacks.onState('ended');
      this.callbacks.onSubtitleText('');
      this.callbacks.onEnded();
    });
    video.addEventListener('error', () => {
      if (this.destroyed) return;
      this.callbacks.onState('error');
      this.callbacks.onError(codeMessage(video.error ? video.error.code : undefined));
    });
  }
}
