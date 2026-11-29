import type { Media, Source } from '../data/models';

export type PlayState =
  | 'idle'
  | 'opening'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export type TrackType = 'AUDIO' | 'TEXT' | 'VIDEO';

export interface TrackInfo {
  index: number;
  type: TrackType;
  language: string;
  label: string;
}

export interface AdapterCallbacks {
  onState: (state: PlayState) => void;
  onTime: (position: number, duration: number) => void;
  onBuffering: (active: boolean, percent: number) => void;
  onError: (message: string) => void;
  onEnded: () => void;
  onTracks: (tracks: TrackInfo[]) => void;
  onSubtitleText: (text: string) => void;
}

export interface PlaybackAdapter {
  readonly kind: 'avplay' | 'html5';
  open(url: string, startMs: number, autoplay: boolean): Promise<void>;
  play(): void;
  pause(): void;
  seekTo(ms: number): void;
  setSpeed(rate: number): void;
  setSubtitlesEnabled(enabled: boolean): void;
  selectTrack(type: TrackType, index: number): boolean;
  refreshTracks(): void;
  position(): number;
  duration(): number;
  destroy(): void;
}

/** Everything the player needs, independent of which screen opened it. */
export interface PlaybackRequest {
  media: Media;
  source: Source;
  sources: Source[];
  mode: 'movie' | 'episode';
  title: string;
  subtitle?: string;
  seasonId?: number;
  seasonTitle?: string;
  episodeId?: number;
  episodeTitle?: string;
  /** Lazily builds the next episode request so long series never recurse eagerly. */
  next?: () => PlaybackRequest | null;
}

export interface PlayerSnapshot {
  state: PlayState;
  position: number;
  duration: number;
  buffering: boolean;
  bufferingPercent: number;
  tracks: TrackInfo[];
  selectedAudio: number;
  selectedText: number;
  subtitlesEnabled: boolean;
  speed: number;
  error: string | null;
  autoRetryIn: number;
  adapter: 'avplay' | 'html5';
  source: Source;
}
