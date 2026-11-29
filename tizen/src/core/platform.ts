import { TIZEN_REGISTERED_KEYS } from './keys';
import { isPersistent } from './storage';

export interface PlatformInfo {
  isTizen: boolean;
  model: string;
  version: string;
  firmware: string;
  hasAvplay: boolean;
  persistentStorage: boolean;
}

let cached: PlatformInfo | null = null;

/** Fallback when the Tizen app-info bridge is unavailable (desktop preview, early boot). */
export const APP_VERSION = '1.1.5';
/** Stamped by hand on every packaging run so a build on the TV can be identified at a glance. */
export const APP_BUILD = '2026-11-29-3';

function safe(call: () => string | undefined | null, fallback = 'unknown'): string {
  try {
    const value = call();
    return value ? String(value) : fallback;
  } catch (error) {
    return fallback;
  }
}

export function platform(): PlatformInfo {
  if (cached) return cached;
  const tizen = typeof window !== 'undefined' ? window.tizen : undefined;
  const webapis = typeof window !== 'undefined' ? window.webapis : undefined;
  const isTizen = Boolean(tizen);
  cached = {
    isTizen,
    model: safe(() => webapis?.productinfo?.getModel?.(), isTizen ? 'Samsung TV' : 'Browser'),
    version: safe(() => webapis?.productinfo?.getVersion?.(), isTizen ? 'unknown' : 'n/a'),
    firmware: safe(() => webapis?.productinfo?.getFirmware?.(), 'unknown'),
    hasAvplay: Boolean(webapis?.avplay),
    persistentStorage: isPersistent(),
  };
  return cached;
}

/**
 * Reserve the remote keys that do not arrive as ordinary DOM key events on Tizen.
 * Registration is best-effort: unsupported keys and older runtimes are ignored.
 */
export function registerRemoteKeys(): void {
  const tizen = typeof window !== 'undefined' ? window.tizen : undefined;
  const device = tizen?.tvinputdevice;
  if (!device || typeof device.registerKey !== 'function') return;

  let supported: Set<string> | null = null;
  try {
    const keys = device.getSupportedKeys ? device.getSupportedKeys() : null;
    if (keys && keys.length) supported = new Set(keys.map((key) => key.name));
  } catch (error) {
    supported = null;
  }

  for (const name of TIZEN_REGISTERED_KEYS) {
    if (supported && !supported.has(name)) continue;
    try {
      device.registerKey(name);
    } catch (error) {
      console.warn(`[platform] registerKey(${name}) failed`, error);
    }
  }
}

export function exitApplication(): boolean {
  const tizen = typeof window !== 'undefined' ? window.tizen : undefined;
  try {
    const app = tizen?.application?.getCurrentApplication?.();
    if (app && typeof app.exit === 'function') {
      app.exit();
      return true;
    }
  } catch (error) {
    console.warn('[platform] application.exit failed', error);
  }
  try {
    window.close();
  } catch (error) {
    /* ignore */
  }
  return false;
}

export function getAppVersion(): string {
  const tizen = typeof window !== 'undefined' ? window.tizen : undefined;
  try {
    return tizen?.application?.getCurrentApplication?.()?.getAppInfo?.()?.version || APP_VERSION;
  } catch (error) {
    return APP_VERSION;
  }
}
