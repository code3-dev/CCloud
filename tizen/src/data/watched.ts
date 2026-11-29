import { Emitter } from '../core/events';
import { readJson, writeJson } from '../core/storage';

const KEY = 'ccloud.watched.v1';
const MAX_ITEMS = 3000;

export interface WatchedEpisode {
  seriesId: number;
  seasonId: number;
  episodeId: number;
  at: number;
}

export class WatchedService {
  readonly onChange = new Emitter<WatchedEpisode[]>();
  private items: WatchedEpisode[] = [];

  constructor() {
    this.items = this.load();
  }

  has(seriesId: number, seasonId: number, episodeId: number): boolean {
    return this.items.some(
      (item) =>
        item.seriesId === seriesId && item.seasonId === seasonId && item.episodeId === episodeId
    );
  }

  mark(seriesId: number, seasonId: number, episodeId: number): void {
    if (!validIds([seriesId, seasonId, episodeId])) return;
    if (this.has(seriesId, seasonId, episodeId)) return;
    this.items.push({ seriesId, seasonId, episodeId, at: Date.now() });
    if (this.items.length > MAX_ITEMS) this.items = this.items.slice(-MAX_ITEMS);
    this.persist();
    this.onChange.emit(this.list());
  }

  unmark(seriesId: number, seasonId: number, episodeId: number): void {
    const before = this.items.length;
    this.items = this.items.filter(
      (item) =>
        !(item.seriesId === seriesId && item.seasonId === seasonId && item.episodeId === episodeId)
    );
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

  count(): number {
    return this.items.length;
  }

  list(): WatchedEpisode[] {
    return this.items.slice();
  }

  private load(): WatchedEpisode[] {
    const raw = readJson<unknown>(KEY, []);
    if (!Array.isArray(raw)) return [];
    const items: WatchedEpisode[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const seriesId = Math.trunc(Number(record.seriesId));
      const seasonId = Math.trunc(Number(record.seasonId));
      const episodeId = Math.trunc(Number(record.episodeId));
      if (!validIds([seriesId, seasonId, episodeId])) continue;
      items.push({
        seriesId,
        seasonId,
        episodeId,
        at: Math.trunc(Number(record.at)) || 0,
      });
    }
    return items;
  }

  private persist(): void {
    writeJson(KEY, this.items);
  }
}

function validIds(ids: number[]): boolean {
  return ids.every((id) => Number.isFinite(id) && id > 0);
}
