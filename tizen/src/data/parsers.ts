import {
  API_ORIGIN,
  Country,
  Episode,
  Genre,
  Media,
  MediaKind,
  Season,
  SearchResult,
  Source,
} from './models';

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeKind(value: unknown): MediaKind | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'movie' || normalized === 'film') return 'movie';
  if (
    normalized === 'serie' ||
    normalized === 'series' ||
    normalized === 'tv' ||
    normalized === 'tvshow' ||
    normalized === 'show'
  ) {
    return 'series';
  }
  return null;
}

export function safeHttpUrl(raw: unknown, base = `${API_ORIGIN}/`): string {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  if (!text) return '';
  try {
    const url = new URL(text, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString();
  } catch (error) {
    return '';
  }
}

function nullableDuration(value: unknown): string | null {
  const text = asString(value).trim();
  if (!text || text === 'null' || text === 'N/A' || text === 'N/A ') return null;
  return text;
}

function nullableText(value: unknown): string | null {
  const text = asString(value).trim();
  if (!text || text === 'null' || text === 'N/A') return null;
  return text;
}

export function parseGenre(raw: unknown): Genre | null {
  const object = asRecord(raw);
  if (!object) return null;
  const title = asString(object.title).trim();
  if (!title) return null;
  return { id: Math.trunc(asNumber(object.id)), title };
}

export function parseCountry(raw: unknown): Country | null {
  const object = asRecord(raw);
  if (!object) return null;
  const title = asString(object.title).trim();
  if (!title) return null;
  return {
    id: Math.trunc(asNumber(object.id)),
    title,
    image: safeHttpUrl(object.image),
  };
}

export function parseSource(raw: unknown): Source | null {
  const object = asRecord(raw);
  if (!object) return null;
  const url = safeHttpUrl(object.url);
  if (!url) return null;
  return {
    id: Math.trunc(asNumber(object.id)),
    quality: asString(object.quality).trim(),
    type: asString(object.type).trim().toLowerCase(),
    url,
  };
}

export function parseMedia(raw: unknown, kindHint?: MediaKind): Media | null {
  const object = asRecord(raw);
  if (!object) return null;
  const id = Math.trunc(asNumber(object.id));
  if (id <= 0) return null;
  const kind = normalizeKind(object.kind) || normalizeKind(object.type) || kindHint || 'movie';
  const title = asString(object.title).trim() || 'Untitled';
  const genres = asArray(object.genres)
    .map(parseGenre)
    .filter((genre): genre is Genre => Boolean(genre));
  const countriesRaw = Array.isArray(object.country) ? object.country : object.countries;
  const countries = asArray(countriesRaw)
    .map(parseCountry)
    .filter((country): country is Country => Boolean(country));
  const sources = asArray(object.sources)
    .map(parseSource)
    .filter((source): source is Source => Boolean(source));

  return {
    id,
    kind,
    title,
    description: asString(object.description).trim(),
    year: Math.trunc(clamp(asNumber(object.year), 0, 3000)),
    imdb: clamp(asNumber(object.imdb), 0, 10),
    rating: clamp(asNumber(object.rating), 0, 10),
    duration: nullableDuration(object.duration),
    classification: nullableText(object.classification),
    image: safeHttpUrl(object.image),
    cover: safeHttpUrl(object.cover) || safeHttpUrl(object.image),
    genres,
    countries,
    sources,
  };
}

export function parseMediaList(raw: unknown, kindHint?: MediaKind): Media[] {
  return asArray(raw)
    .map((item) => parseMedia(item, kindHint))
    .filter((item): item is Media => Boolean(item));
}

export function parseGenres(raw: unknown): Genre[] {
  const genres = asArray(raw)
    .map(parseGenre)
    .filter((genre): genre is Genre => Boolean(genre));
  return genres.sort((a, b) => a.title.localeCompare(b.title, 'fa'));
}

export function parseCountries(raw: unknown): Country[] {
  return asArray(raw)
    .map(parseCountry)
    .filter((country): country is Country => Boolean(country));
}

export function parseEpisodes(raw: unknown): Episode[] {
  const items = asArray(raw);
  const episodes: Episode[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const object = asRecord(items[index]);
    if (!object) continue;
    const id = Math.trunc(asNumber(object.id));
    if (id <= 0) continue;
    const sources = asArray(object.sources)
      .map(parseSource)
      .filter((source): source is Source => Boolean(source));
    episodes.push({
      id,
      title: asString(object.title).trim() || `Episode ${index + 1}`,
      description: asString(object.description).trim(),
      duration: nullableDuration(object.duration),
      image: safeHttpUrl(object.image),
      sources,
    });
  }
  return episodes;
}

export function parseSeasons(raw: unknown): Season[] {
  const seasons: Season[] = [];
  for (const item of asArray(raw)) {
    const object = asRecord(item);
    if (!object) continue;
    const id = Math.trunc(asNumber(object.id));
    if (id <= 0) continue;
    seasons.push({
      id,
      title: asString(object.title).trim() || 'Season',
      episodes: parseEpisodes(object.episodes),
    });
  }
  return seasons;
}

export function parseSearchResult(raw: unknown): SearchResult {
  const object = asRecord(raw);
  if (object) {
    return {
      posters: parseMediaList(object.posters),
      channelCount: asArray(object.channels).length,
    };
  }
  // Some deployments answer with a bare array.
  if (Array.isArray(raw)) {
    return { posters: parseMediaList(raw), channelCount: 0 };
  }
  return { posters: [], channelCount: 0 };
}
