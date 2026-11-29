import { API_KEY } from './models';

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'parse' | 'aborted';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;

  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
  }

  static aborted(): ApiError {
    return new ApiError('aborted', 'Request cancelled');
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Lets the connectivity service learn from real traffic without coupling the two modules. */
export interface NetworkObserver {
  /** A server responded, even with an error status: DNS/TCP/TLS are working. */
  onReachable?: () => void;
  /** The request failed before any HTTP response (offline, DNS failure, timeout). */
  onUnreachable?: () => void;
}

export function redactUrl(url: string): string {
  try {
    const base = typeof window !== 'undefined' ? window.location?.href : undefined;
    const parsed = new URL(url, base);
    return `${parsed.origin}${parsed.pathname.replace(API_KEY, '***')}`;
  } catch (error) {
    return '(invalid url)';
  }
}

function abortError(): ApiError {
  return ApiError.aborted();
}

/**
 * HTTP transport with per-request timeout, cancellation and optional mirror retry.
 * Mirrors are only tried for the exact failure modes the original OkHttp failover handled
 * (connection errors and non-2xx responses), never after a caller abort.
 */
export class HttpClient {
  private inflight = new Map<string, Promise<string>>();

  constructor(private readonly observer: NetworkObserver = {}) {}

  async getText(
    url: string,
    fallbacks: string[] = [],
    options: RequestOptions = {}
  ): Promise<string> {
    if (options.signal && options.signal.aborted) throw abortError();

    const timeoutMs = options.timeoutMs === undefined ? 25_000 : options.timeoutMs;
    const urls = [url, ...fallbacks];
    let lastError: unknown = null;

    for (let index = 0; index < urls.length; index += 1) {
      const target = urls[index];
      try {
        return await this.requestOnce(target, options.signal, timeoutMs);
      } catch (error) {
        lastError = error;
        if (error instanceof ApiError && error.kind === 'aborted') throw error;
        if (options.signal && options.signal.aborted) throw abortError();
        console.warn(
          `[api] request failed (${index + 1}/${urls.length}): ${redactUrl(target)}`,
          error instanceof Error ? error.message : error
        );
      }
    }

    if (lastError instanceof ApiError) throw lastError;
    throw new ApiError('network', 'Unable to reach the content server');
  }

  async getJson<T>(url: string, fallbacks: string[], options: RequestOptions = {}): Promise<T> {
    const key = options.signal ? null : `${url}|${fallbacks.join(',')}`;
    if (key) {
      const existing = this.inflight.get(key);
      if (existing) return this.parse<T>(await existing);
    }
    const promise = this.getText(url, fallbacks, options);
    if (key) {
      this.inflight.set(key, promise);
      promise.then(
        () => this.inflight.delete(key),
        () => this.inflight.delete(key)
      );
    }
    return this.parse<T>(await promise);
  }

  private parse<T>(text: string): T {
    const trimmed = text.trim();
    if (!trimmed) throw new ApiError('parse', 'The server returned an empty response');
    try {
      return JSON.parse(trimmed) as T;
    } catch (error) {
      throw new ApiError('parse', 'The server returned an unexpected response');
    }
  }

  private requestOnce(
    url: string,
    externalSignal: AbortSignal | undefined,
    timeoutMs: number
  ): Promise<string> {
    if (typeof fetch === 'function') {
      return this.fetchOnce(url, externalSignal, timeoutMs);
    }
    return this.xhrOnce(url, externalSignal, timeoutMs);
  }

  private fetchOnce(
    url: string,
    externalSignal: AbortSignal | undefined,
    timeoutMs: number
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      const onExternalAbort = (): void => controller.abort();
      if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort);

      const cleanup = (): void => {
        window.clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      };

      fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        headers: { Accept: 'application/json, text/plain, */*' },
        signal: controller.signal,
      })
        .then((response) => {
          // 5xx usually comes from a router or proxy that could not reach the service, so it is
          // not evidence of a working internet path (see connectivity.ts).
          if (response.status >= 500) {
            this.observer.onUnreachable?.();
            throw new ApiError('http', `Server responded with ${response.status}`, response.status);
          }
          this.observer.onReachable?.();
          if (!response.ok) {
            throw new ApiError('http', `Server responded with ${response.status}`, response.status);
          }
          return response.text();
        })
        .then((text) => {
          cleanup();
          resolve(text);
        })
        .catch((error) => {
          cleanup();
          if (error instanceof ApiError) reject(error);
          else if (timedOut) {
            this.observer.onUnreachable?.();
            reject(new ApiError('timeout', 'The request timed out'));
          } else if (externalSignal && externalSignal.aborted) reject(abortError());
          else {
            this.observer.onUnreachable?.();
            reject(new ApiError('network', 'Network request failed'));
          }
        });
    });
  }

  private xhrOnce(
    url: string,
    externalSignal: AbortSignal | undefined,
    timeoutMs: number
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      const done = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        fn();
      };
      const onAbort = (): void => {
        try {
          xhr.abort();
        } catch (error) {
          /* ignore */
        }
        done(() => reject(abortError()));
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          onAbort();
          return;
        }
        externalSignal.addEventListener('abort', onAbort);
      }
      xhr.open('GET', url, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
      xhr.onload = () => {
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
        if (xhr.status >= 500) this.observer.onUnreachable?.();
        else this.observer.onReachable?.();
        if (xhr.status >= 200 && xhr.status < 300) done(() => resolve(xhr.responseText));
        else done(() => reject(new ApiError('http', `Server responded with ${xhr.status}`, xhr.status)));
      };
      xhr.onerror = () => {
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
        this.observer.onUnreachable?.();
        done(() => reject(new ApiError('network', 'Network request failed')));
      };
      xhr.ontimeout = () => {
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
        this.observer.onUnreachable?.();
        done(() => reject(new ApiError('timeout', 'The request timed out')));
      };
      xhr.onabort = () => {
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
        done(() => reject(abortError()));
      };
      xhr.send();
    });
  }
}

export function userMessageFor(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.kind) {
      case 'timeout':
        return 'The server took too long to respond. Check your connection and try again.';
      case 'network':
        return 'Cannot reach the content server. Check the TV network connection.';
      case 'http':
        return error.status
          ? `The content server returned an error (${error.status}). Please try again.`
          : 'The content server returned an error. Please try again.';
      case 'parse':
        return 'The content server sent data this app could not read. Please try again later.';
      case 'aborted':
        return 'Request cancelled.';
      default:
        return 'Something went wrong. Please try again.';
    }
  }
  return 'Something went wrong. Please try again.';
}
