/**
 * Storage adapter.
 *
 * Tizen Web applications persist localStorage per widget across restarts. It is synchronous,
 * needs no privilege and survives reboots, which fits the small metadata we keep (settings,
 * favourites, watched marks, resume positions). If localStorage is unavailable (private mode,
 * a broken runtime) the adapter falls back to memory and reports that persistence is degraded.
 */
const memory = new Map<string, string>();
let persistent = false;
let warned = false;

try {
  const probe = '__ccloud_probe__';
  window.localStorage.setItem(probe, '1');
  window.localStorage.removeItem(probe);
  persistent = true;
} catch (error) {
  persistent = false;
}

export function isPersistent(): boolean {
  return persistent;
}

export function storageGet(key: string): string | null {
  if (persistent) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      warnOnce(error);
    }
  }
  return memory.has(key) ? (memory.get(key) as string) : null;
}

export function storageSet(key: string, value: string): boolean {
  if (persistent) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      warnOnce(error);
    }
  }
  memory.set(key, value);
  return false;
}

export function storageRemove(key: string): void {
  if (persistent) {
    try {
      window.localStorage.removeItem(key);
    } catch (error) {
      warnOnce(error);
    }
  }
  memory.delete(key);
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = storageGet(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    console.warn(`[storage] corrupt JSON for ${key}; using defaults`);
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    return storageSet(key, JSON.stringify(value));
  } catch (error) {
    warnOnce(error);
    return false;
  }
}

function warnOnce(error: unknown): void {
  if (warned) return;
  warned = true;
  console.warn('[storage] persistence unavailable; using memory fallback', error);
}
