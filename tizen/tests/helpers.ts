/**
 * Minimal localStorage stand-in for Node tests. The real storage module feature-detects
 * localStorage at import time, so tests install this before importing it.
 */
export class MemoryStorage implements Storage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    const value = this.map.get(key);
    return value === undefined ? null : value;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

export function installBrowserStorage(): MemoryStorage {
  const storage = new MemoryStorage();
  (globalThis as unknown as { window: { localStorage: Storage } }).window = {
    localStorage: storage,
  };
  return storage;
}

export function removeBrowserStorage(): void {
  delete (globalThis as unknown as { window?: unknown }).window;
}
