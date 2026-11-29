export type MediaKind = 'movie' | 'series';
export type SortMode = 'created' | 'year' | 'imdb';

export interface Genre {
  id: number;
  title: string;
}

export interface Country {
  id: number;
  title: string;
  image: string;
}

export interface Source {
  id: number;
  quality: string;
  type: string;
  url: string;
}

export interface Media {
  id: number;
  kind: MediaKind;
  title: string;
  description: string;
  year: number;
  imdb: number;
  rating: number;
  duration: string | null;
  classification: string | null;
  image: string;
  cover: string;
  genres: Genre[];
  countries: Country[];
  sources: Source[];
}

export interface Episode {
  id: number;
  title: string;
  description: string;
  duration: string | null;
  image: string;
  sources: Source[];
}

export interface Season {
  id: number;
  title: string;
  episodes: Episode[];
}

export interface SearchResult {
  posters: Media[];
  channelCount: number;
}

export interface PageResult {
  items: Media[];
  page: number;
}

export const API_ORIGIN = 'https://server-hi-speed-iran.info';
/**
 * The live API does not send CORS headers. Tizen widgets reach it directly because
 * config.xml declares `<access origin="*">`; a desktop browser cannot. scripts/serve.mjs
 * injects `window.__CCLOUD_PREVIEW__` and proxies `/__api` so the same bundle can be
 * exercised against the real service during development. The flag is never set on a TV.
 */
const PREVIEW_API = typeof window !== 'undefined' && window.__CCLOUD_PREVIEW__ === true;
export const API_BASE = PREVIEW_API ? '/__api' : `${API_ORIGIN}/api`;
export const API_KEY = '4F5A9C3D9A86FA54EACEDDD635185';
export const PAGE_SIZE = 30;
export const HELPER_ORIGINS = ['https://hostinnegar.com', 'https://windowsdiba.info'];

export function mediaKey(media: Pick<Media, 'kind' | 'id'>): string {
  return `${media.kind}:${media.id}`;
}

export function isTrailerSource(source: Source): boolean {
  return /تیزر|trailer|tizer/i.test(source.quality || '');
}

export function isDubbedSource(source: Source): boolean {
  return /دوبله|dubbed|dub\b/i.test(source.quality || '');
}

export function mentionsSubtitles(source: Source): boolean {
  return /زیرنویس|subtitle|sub\b/i.test(source.quality || '');
}

export function sourceLabel(source: Source): string {
  const quality = (source.quality || '').trim();
  if (quality) return quality;
  return isTrailerSource(source) ? 'Trailer' : source.type ? source.type.toUpperCase() : 'Stream';
}

export function sourceDedupeKey(source: Source): string {
  return `${source.id}|${source.url}`;
}

/** Order for quality menus: real qualities first (1080 → 480), trailers last. */
export function sortSources(sources: Source[]): Source[] {
  return sources.slice().sort((a, b) => {
    const trailerA = isTrailerSource(a) ? 1 : 0;
    const trailerB = isTrailerSource(b) ? 1 : 0;
    if (trailerA !== trailerB) return trailerA - trailerB;
    const rankA = qualityRank(a);
    const rankB = qualityRank(b);
    if (rankA !== rankB) return rankB - rankA;
    return a.id - b.id;
  });
}

function qualityRank(source: Source): number {
  const text = `${source.quality} ${source.url}`;
  if (/2160|4k/i.test(text)) return 4;
  if (/1080/i.test(text)) return 3;
  if (/720/i.test(text)) return 2;
  if (/480|360/i.test(text)) return 1;
  return 0;
}

/** Best stream for one-tap play: highest non-trailer quality, then trailer as a last resort. */
export function pickBestSource(sources: Source[]): Source | null {
  const ordered = sortSources(sources);
  return ordered.find((source) => !isTrailerSource(source)) || ordered[0] || null;
}
