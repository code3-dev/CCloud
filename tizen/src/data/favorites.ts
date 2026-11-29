import { Emitter } from '../core/events';
import { readJson, writeJson } from '../core/storage';
import { Media, mediaKey } from './models';
import { parseMedia } from './parsers';

const KEY = 'ccloud.favorites.v1';
const MAX_ITEMS = 200;

export class FavoritesService {
  readonly onChange = new Emitter<Media[]>();
  private items: Media[] = [];

  constructor() {
    this.items = this.load();
  }

  list(): Media[] {
    return this.items.slice();
  }

  has(kind: Media['kind'], id: number): boolean {
    return this.items.some((item) => item.kind === kind && item.id === id);
  }

  toggle(media: Media): boolean {
    const key = mediaKey(media);
    const existing = this.items.findIndex((item) => mediaKey(item) === key);
    let added = false;
    if (existing >= 0) {
      this.items.splice(existing, 1);
    } else {
      this.items.unshift(snapshot(media));
      if (this.items.length > MAX_ITEMS) this.items.length = MAX_ITEMS;
      added = true;
    }
    this.persist();
    this.onChange.emit(this.list());
    return added;
  }

  remove(kind: Media['kind'], id: number): void {
    const before = this.items.length;
    this.items = this.items.filter((item) => !(item.kind === kind && item.id === id));
    if (this.items.length !== before) {
      this.persist();
      this.onChange.emit(this.list());
    }
  }

  clear(): void {
    if (!this.items.length) return;
    this.items = [];
    this.persist();
    this.onChange.emit(this.list());
  }

  private load(): Media[] {
    const raw = readJson<unknown>(KEY, []);
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const items: Media[] = [];
    for (const entry of raw) {
      const media = parseMedia(entry);
      if (!media) continue;
      const key = mediaKey(media);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(media);
      if (items.length >= MAX_ITEMS) break;
    }
    return items;
  }

  private persist(): void {
    writeJson(KEY, this.items.map(snapshot));
  }
}

function snapshot(media: Media): Media {
  return {
    ...media,
    genres: media.genres.map((genre) => ({ ...genre })),
    countries: media.countries.map((country) => ({ ...country })),
    sources: media.sources.map((source) => ({ ...source })),
  };
}
