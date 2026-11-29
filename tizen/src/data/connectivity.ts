import { Emitter } from '../core/events';
import { API_BASE, API_KEY } from './models';

export type ConnectionStatus = 'checking' | 'online' | 'offline';

/**
 * `navigator.onLine` only describes the local link (Wi-Fi/Ethernet). On a TV it stays `true`
 * when the router is up but the ISP/internet path is down, which is the bug this service fixes.
 * Reachability is probed against the real content API instead.
 */
export const CONNECTIVITY_PROBE_PATH = `${API_BASE}/genre/all/${API_KEY}`;

export const CONNECTIVITY_TIMEOUT_MS = 6000;
export const ONLINE_POLL_MS = 15_000;
export const OFFLINE_POLL_MS = 5_000;

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<{ status: number }>;

export function connectivityProbeUrl(now = Date.now()): string {
  // A cache-buster matters: some TV firmware caches HEAD responses, which would keep reporting
  // Online after the internet is gone. Query strings are ignored by the API route.
  const separator = CONNECTIVITY_PROBE_PATH.indexOf('?') >= 0 ? '&' : '?';
  return `${CONNECTIVITY_PROBE_PATH}${separator}probe=${now}`;
}

/**
 * A 2xx–4xx response proves DNS, TCP and TLS reached the server (404 for an unknown route still
 * means the server answered). Transport failures, timeouts, and gateway errors (5xx) count as
 * offline: a 502 from a router or proxy means the request never reached the content service, which
 * is exactly the "Wi-Fi is up but the internet is down" case this probe exists to catch.
 */
export async function probeReachable(
  url: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<boolean> {
  const fetchImpl =
    options.fetchImpl ||
    (typeof fetch === 'function' ? (fetch as unknown as FetchLike) : null);
  if (!fetchImpl) return false;
  const timeoutMs = options.timeoutMs === undefined ? CONNECTIVITY_TIMEOUT_MS : options.timeoutMs;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'HEAD',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    return typeof response.status === 'number' && response.status >= 200 && response.status < 500;
  } catch (error) {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface ConnectivityOptions {
  probe?: (url: string) => Promise<boolean>;
  onlineIntervalMs?: number;
  offlineIntervalMs?: number;
}

/**
 * Owns the single source of truth for the sidebar status. It combines:
 *  - periodic HEAD probes (online every 15 s, offline every 5 s),
 *  - immediate hints from real API traffic (`noteResponse` / `noteNetworkError`),
 *  - browser `online`/`offline` events and app visibility changes.
 */
export class ConnectivityService {
  readonly onChange = new Emitter<ConnectionStatus>();

  private state: ConnectionStatus = 'checking';
  private timer = 0;
  private quickTimer = 0;
  private probing = false;
  private disposed = false;
  private started = false;
  private lastCheckAt = 0;
  private readonly probe: (url: string) => Promise<boolean>;
  private readonly onlineInterval: number;
  private readonly offlineInterval: number;

  constructor(options: ConnectivityOptions = {}) {
    this.probe = options.probe || ((url) => probeReachable(url));
    this.onlineInterval =
      options.onlineIntervalMs === undefined ? ONLINE_POLL_MS : options.onlineIntervalMs;
    this.offlineInterval =
      options.offlineIntervalMs === undefined ? OFFLINE_POLL_MS : options.offlineIntervalMs;
  }

  status(): ConnectionStatus {
    return this.state;
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    document.addEventListener('visibilitychange', this.handleVisibility);
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);

    // A hard link-down is definitive and needs no probe.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.apply('offline');
      this.lastCheckAt = Date.now();
      this.schedule();
      return;
    }
    void this.check(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimers();
    if (this.started) {
      document.removeEventListener('visibilitychange', this.handleVisibility);
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
    this.onChange.clear();
  }

  /** A completed API response is end-to-end evidence that the network works. */
  noteResponse(): void {
    if (this.disposed) return;
    this.apply('online');
    this.lastCheckAt = Date.now();
    this.schedule();
  }

  /** A transport failure is only a hint; confirm it with an immediate probe. */
  noteNetworkError(): void {
    if (this.disposed || this.probing) return;
    if (this.state === 'offline') {
      this.schedule();
      return;
    }
    if (this.quickTimer) return;
    this.quickTimer = window.setTimeout(() => {
      this.quickTimer = 0;
      if (!this.probing) void this.check(false);
    }, 400);
  }

  checkNow(): Promise<ConnectionStatus> {
    return this.check(true);
  }

  private async check(announce: boolean): Promise<ConnectionStatus> {
    if (this.disposed) return this.state;
    if (this.probing) {
      this.schedule();
      return this.state;
    }
    this.probing = true;
    this.clearTimers();
    if (announce && this.state !== 'checking') this.setState('checking');
    let online = false;
    try {
      online = await this.probe(connectivityProbeUrl());
    } finally {
      this.probing = false;
    }
    if (this.disposed) return this.state;
    this.lastCheckAt = Date.now();
    this.apply(online ? 'online' : 'offline');
    this.schedule();
    return this.state;
  }

  private apply(status: ConnectionStatus): void {
    if (this.state === status) return;
    this.state = status;
    this.onChange.emit(status);
  }

  private setState(status: ConnectionStatus): void {
    this.state = status;
    this.onChange.emit(status);
  }

  private schedule(): void {
    this.clearTimers();
    if (this.disposed) return;
    const delay = this.state === 'offline' ? this.offlineInterval : this.onlineInterval;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      void this.check(false);
    }, delay);
  }

  private clearTimers(): void {
    if (this.timer) window.clearTimeout(this.timer);
    if (this.quickTimer) window.clearTimeout(this.quickTimer);
    this.timer = 0;
    this.quickTimer = 0;
  }

  private handleVisibility = (): void => {
    if (this.disposed || document.hidden) return;
    if (Date.now() - this.lastCheckAt < 5000) return;
    void this.check(false);
  };

  private handleOnline = (): void => {
    if (this.disposed) return;
    void this.check(false);
  };

  private handleOffline = (): void => {
    if (this.disposed) return;
    this.lastCheckAt = Date.now();
    this.apply('offline');
    this.schedule();
  };
}
