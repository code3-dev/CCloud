import { isPersistent, readJson, storageRemove, writeJson } from '../core/storage';
import type { SubtitleCue } from './ass-to-srt';

/**
 * Extracted subtitles are expensive, so the last few results are kept in localStorage. Entries
 * are keyed by stream URL and pruned least-recently-used first. A failed write (quota) drops the
 * oldest entry and retries once.
 *
 * Version 2 adds the time ranges that have actually been scanned plus the CDN validators
 * (ETag / Last-Modified / size). A partial indexed scan is therefore safe to reuse: the next
 * session can draw from it immediately and continue scanning only the missing region. Legacy
 * entries (URL + cues only) are treated as complete, which is exactly what the old full-file
 * scanner wrote.
 */
const PREFIX = 'ccloud.subtitle.sidecar.v1.';
const INDEX_KEY = `${PREFIX}index`;
const MAX_ENTRIES = 5;
const MAX_CUES = 20_000;

/** `to: Number.MAX_SAFE_INTEGER` means "through the end of the video". */
export interface SubtitleTimeRange {
  from: number;
  to: number;
}

export interface CachedSubtitleScan {
  url: string;
  cues: SubtitleCue[];
  ranges: SubtitleTimeRange[];
  complete: boolean;
  etag?: string;
  lastModified?: string;
  totalBytes?: number;
  savedAt: number;
}

function hashUrl(url: string): string {
  let hash = 5381;
  for (let index = 0; index < url.length; index += 1) {
    hash = ((hash << 5) + hash + url.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

function entryKey(url: string): string {
  return `${PREFIX}${hashUrl(url)}`;
}

function readIndex(): string[] {
  const value = readJson<unknown>(INDEX_KEY, []);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function validCue(cue: SubtitleCue): boolean {
  return (
    Boolean(cue) &&
    typeof cue.start === 'number' &&
    typeof cue.end === 'number' &&
    typeof cue.text === 'string' &&
    cue.text.length > 0
  );
}

function validRange(value: SubtitleTimeRange): boolean {
  return (
    Boolean(value) &&
    typeof value.from === 'number' &&
    typeof value.to === 'number' &&
    Number.isFinite(value.from) &&
    (Number.isFinite(value.to) || value.to === Number.MAX_SAFE_INTEGER) &&
    value.to > value.from
  );
}

function parseEntry(value: unknown, url: string): CachedSubtitleScan | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<CachedSubtitleScan> & { cues?: unknown; ranges?: unknown };
  if (record.url !== url || !Array.isArray(record.cues)) return null;
  const cues = record.cues.filter((cue): cue is SubtitleCue => validCue(cue as SubtitleCue));
  if (!cues.length || cues.length > MAX_CUES) return null;

  let ranges: SubtitleTimeRange[];
  if (Array.isArray(record.ranges)) {
    ranges = record.ranges.filter((range): range is SubtitleTimeRange => validRange(range as SubtitleTimeRange));
  } else {
    // Legacy v1 entries were only written after a complete full-file scan.
    ranges = [{ from: 0, to: Number.MAX_SAFE_INTEGER }];
  }
  if (!ranges.length) return null;

  return {
    url,
    cues,
    ranges,
    complete: typeof record.complete === 'boolean' ? record.complete : true,
    etag: typeof record.etag === 'string' ? record.etag : undefined,
    lastModified: typeof record.lastModified === 'string' ? record.lastModified : undefined,
    totalBytes: typeof record.totalBytes === 'number' ? record.totalBytes : undefined,
    savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0,
  };
}

function persist(url: string, entry: CachedSubtitleScan): void {
  const key = entryKey(url);
  const index = readIndex().filter((item) => item !== key);
  const payload = { ...entry, url };

  let stored = writeJson(key, payload);
  if (!stored && isPersistent()) {
    const oldest = index[index.length - 1];
    if (oldest) {
      storageRemove(oldest);
      index.pop();
    }
    stored = writeJson(key, payload);
  }
  if (!stored && isPersistent()) {
    storageRemove(key);
    return;
  }

  index.unshift(key);
  while (index.length > MAX_ENTRIES) {
    const dropped = index.pop();
    if (dropped) storageRemove(dropped);
  }
  writeJson(INDEX_KEY, index);
}

export function loadCachedScan(url: string): CachedSubtitleScan | null {
  if (!url) return null;
  return parseEntry(readJson<unknown>(entryKey(url), null), url);
}

export function saveCachedScan(url: string, entry: CachedSubtitleScan): void {
  if (!url || entry.url !== url) return;
  const cues = entry.cues.filter(validCue);
  if (!cues.length || cues.length > MAX_CUES) return;
  const ranges = entry.ranges.filter(validRange);
  if (!ranges.length) return;
  persist(url, { ...entry, url, cues, ranges, savedAt: entry.savedAt || Date.now() });
}

/** Backwards-compatible API used by the sequential fallback and existing tests. */
export function loadCachedCues(url: string): SubtitleCue[] | null {
  const entry = loadCachedScan(url);
  return entry ? entry.cues : null;
}

/** Backwards-compatible API: a completed full-file scan. */
export function saveCachedCues(url: string, cues: SubtitleCue[]): void {
  if (!url || !cues.length || cues.length > MAX_CUES) return;
  saveCachedScan(url, {
    url,
    cues,
    ranges: [{ from: 0, to: Number.MAX_SAFE_INTEGER }],
    complete: true,
    savedAt: Date.now(),
  });
}

/** Merges overlapping/adjacent ranges so coverage checks stay cheap. */
export function mergeTimeRanges(ranges: SubtitleTimeRange[]): SubtitleTimeRange[] {
  const sorted = ranges
    .filter(validRange)
    .slice()
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: SubtitleTimeRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to + 1) {
      last.to = Math.max(last.to, range.to);
    } else {
      merged.push({ from: range.from, to: range.to });
    }
  }
  return merged;
}
