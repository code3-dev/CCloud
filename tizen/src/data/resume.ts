import { readJson, writeJson } from '../core/storage';

const KEY = 'ccloud.resume.v1';
const MAX_ITEMS = 120;
const MIN_POSITION_MS = 15_000;

export interface ResumePoint {
  position: number;
  duration: number;
  updatedAt: number;
}

type ResumeMap = Record<string, ResumePoint>;

function hash(text: string): string {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    value = (value * 31 + text.charCodeAt(index)) | 0;
  }
  return Math.abs(value).toString(36);
}

export function resumeKey(kind: string, id: number, sourceId: number, url: string): string {
  return `${kind}:${id}:${sourceId || hash(url)}`;
}

export class ResumeService {
  private points: ResumeMap;

  constructor() {
    this.points = this.load();
  }

  get(key: string): ResumePoint | null {
    const point = this.points[key];
    if (!point) return null;
    if (!Number.isFinite(point.position) || point.position < MIN_POSITION_MS) return null;
    if (point.duration > 0 && point.position > point.duration - 10_000) return null;
    return point;
  }

  set(key: string, position: number, duration: number): void {
    if (!Number.isFinite(position) || position < MIN_POSITION_MS) return;
    if (Number.isFinite(duration) && duration > 0 && position > duration - 10_000) {
      this.clear(key);
      return;
    }
    this.points[key] = { position: Math.round(position), duration: Math.round(duration || 0), updatedAt: Date.now() };
    const keys = Object.keys(this.points);
    if (keys.length > MAX_ITEMS) {
      keys
        .sort((a, b) => this.points[a].updatedAt - this.points[b].updatedAt)
        .slice(0, keys.length - MAX_ITEMS)
        .forEach((oldKey) => delete this.points[oldKey]);
    }
    this.persist();
  }

  clear(key: string): void {
    if (!this.points[key]) return;
    delete this.points[key];
    this.persist();
  }

  private load(): ResumeMap {
    const raw = readJson<unknown>(KEY, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result: ResumeMap = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const record = value as Record<string, unknown>;
      const position = Number(record.position);
      const duration = Number(record.duration);
      if (!Number.isFinite(position) || position <= 0) continue;
      result[key] = {
        position: Math.round(position),
        duration: Number.isFinite(duration) ? Math.round(duration) : 0,
        updatedAt: Math.trunc(Number(record.updatedAt)) || 0,
      };
    }
    return result;
  }

  private persist(): void {
    writeJson(KEY, this.points);
  }
}
