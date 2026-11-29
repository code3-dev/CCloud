import { HttpClient, RequestOptions } from './api-client';
import {
  API_BASE,
  API_KEY,
  Country,
  Genre,
  HELPER_ORIGINS,
  Media,
  Season,
  SearchResult,
  SortMode,
} from './models';
import {
  parseCountries,
  parseGenres,
  parseMediaList,
  parseSearchResult,
  parseSeasons,
} from './parsers';

function mirrorUrls(url: string): string[] {
  try {
    const parsed = new URL(url);
    if (HELPER_ORIGINS.indexOf(parsed.origin) >= 0) return [];
    return HELPER_ORIGINS.map((origin) => `${origin}${parsed.pathname}${parsed.search}`);
  } catch (error) {
    return [];
  }
}

export function moviesUrl(page: number, genreId = 0, sort: SortMode = 'created'): string {
  return `${API_BASE}/movie/by/filtres/${genreId}/${sort}/${page}/${API_KEY}`;
}

export function seriesUrl(page: number, genreId = 0, sort: SortMode = 'created'): string {
  return `${API_BASE}/serie/by/filtres/${genreId}/${sort}/${page}/${API_KEY}`;
}

export function seasonsUrl(seriesId: number): string {
  return `${API_BASE}/season/by/serie/${seriesId}/${API_KEY}/`;
}

export function searchUrl(query: string): string {
  const encoded = encodeURIComponent(query.trim());
  return `${API_BASE}/search/${encoded}/${API_KEY}/`;
}

export function genresUrl(): string {
  return `${API_BASE}/genre/all/${API_KEY}`;
}

export function countriesUrl(): string {
  return `${API_BASE}/country/all/${API_KEY}/`;
}

export function countryPostersUrl(countryId: number, page: number, sort: SortMode = 'created'): string {
  return `${API_BASE}/poster/by/filtres/0/${countryId}/${sort}/${page}/${API_KEY}`;
}

export class CCloudApi {
  private readonly client: HttpClient;
  private genresPromise: Promise<Genre[]> | null = null;
  private countriesPromise: Promise<Country[]> | null = null;

  constructor(http: HttpClient = new HttpClient()) {
    this.client = http;
  }

  movies(page: number, genreId = 0, sort: SortMode = 'created', options: RequestOptions = {}): Promise<Media[]> {
    const url = moviesUrl(page, genreId, sort);
    return this.getList(url, 'movie', options);
  }

  series(page: number, genreId = 0, sort: SortMode = 'created', options: RequestOptions = {}): Promise<Media[]> {
    const url = seriesUrl(page, genreId, sort);
    return this.getList(url, 'series', options);
  }

  countryPosters(
    countryId: number,
    page: number,
    sort: SortMode = 'created',
    options: RequestOptions = {}
  ): Promise<Media[]> {
    return this.getList(countryPostersUrl(countryId, page, sort), undefined, options);
  }

  async seasons(seriesId: number, options: RequestOptions = {}): Promise<Season[]> {
    const url = seasonsUrl(seriesId);
    const raw = await this.client.getJson<unknown>(url, mirrorUrls(url), options);
    return parseSeasons(raw);
  }

  async search(query: string, options: RequestOptions = {}): Promise<SearchResult> {
    const url = searchUrl(query);
    const raw = await this.client.getJson<unknown>(url, mirrorUrls(url), options);
    return parseSearchResult(raw);
  }

  genres(options: RequestOptions = {}): Promise<Genre[]> {
    if (options.signal) {
      const url = genresUrl();
      return this.client
        .getJson<unknown>(url, mirrorUrls(url), options)
        .then((raw) => parseGenres(raw));
    }
    if (!this.genresPromise) {
      const url = genresUrl();
      const promise = this.client
        .getJson<unknown>(url, mirrorUrls(url))
        .then((raw) => parseGenres(raw));
      this.genresPromise = promise;
      promise.catch(() => {
        if (this.genresPromise === promise) this.genresPromise = null;
      });
    }
    return this.genresPromise;
  }

  countries(options: RequestOptions = {}): Promise<Country[]> {
    if (options.signal) {
      const url = countriesUrl();
      return this.client
        .getJson<unknown>(url, mirrorUrls(url), options)
        .then((raw) => parseCountries(raw));
    }
    if (!this.countriesPromise) {
      const url = countriesUrl();
      const promise = this.client
        .getJson<unknown>(url, mirrorUrls(url))
        .then((raw) => parseCountries(raw));
      this.countriesPromise = promise;
      promise.catch(() => {
        if (this.countriesPromise === promise) this.countriesPromise = null;
      });
    }
    return this.countriesPromise;
  }

  /** Used by integration tests: confirms the API and one playable stream are reachable. */
  async probeStream(url: string, timeoutMs = 15_000): Promise<{ status: number; contentType: string }> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        signal: controller.signal,
        cache: 'no-store',
      });
      return {
        status: response.status,
        contentType: response.headers.get('content-type') || '',
      };
    } finally {
      window.clearTimeout(timer);
    }
  }

  private async getList(
    url: string,
    kindHint: 'movie' | 'series' | undefined,
    options: RequestOptions
  ): Promise<Media[]> {
    const raw = await this.client.getJson<unknown>(url, mirrorUrls(url), options);
    return parseMediaList(raw, kindHint);
  }
}
