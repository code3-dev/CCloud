/**
 * HTTP Range primitives for the subtitle scanner.
 *
 * The scanner must never compete with AVPlay. This layer therefore performs exactly one range
 * request at a time, validates every response (206 + matching Content-Range), enforces a leaky
 * bucket rate, and lets the caller cancel an obsolete request when the user seeks.
 */

export class RangeUnsupportedError extends Error {
  constructor(message = 'The video server does not support HTTP Range requests.') {
    super(message);
    this.name = 'RangeUnsupportedError';
  }
}

export class RangeRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean
  ) {
    super(message);
    this.name = 'RangeRequestError';
  }
}

export class RangeTimeoutError extends RangeRequestError {
  constructor(message = 'The video server did not answer the subtitle scan in time.') {
    super(message, 0, true);
    this.name = 'RangeTimeoutError';
  }
}

export interface ContentRange {
  start: number;
  end: number;
  /** Total file size, or null when the server sent an asterisk. */
  total: number | null;
}

/** Parses `bytes 0-1023/148915268`. */
export function parseContentRange(value: string | null): ContentRange | null {
  if (!value) return null;
  const match = /^bytes\s+(\d+)-(\d+)\s*\/\s*(\d+|\*)$/i.exec(value.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  if (total !== null && (!Number.isFinite(total) || total < 0)) return null;
  return { start, end, total };
}

export interface RangeResult {
  bytes: Uint8Array;
  /** Absolute offset of the first returned byte. */
  start: number;
  total: number | null;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RangeSourceOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Called immediately before every HTTP request, for metrics and tests. */
  onRequest?: (start: number, length: number) => void;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const abort = (): void => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abort);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', abort, { once: true });
  });
}

/**
 * Sequential HTTP Range reader. The class itself refuses a second concurrent read so a future
 * refactor cannot accidentally start parallel scanner downloads.
 */
export class HttpRangeSource {
  private busy = false;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly onRequest?: (start: number, length: number) => void;

  constructor(
    private readonly url: string,
    options: RangeSourceOptions = {}
  ) {
    this.fetchImpl = options.fetchImpl || ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs === undefined ? 20_000 : options.timeoutMs;
    this.onRequest = options.onRequest;
  }

  /** Two bytes are enough to prove Range support and read ETag / total size. */
  async probe(signal?: AbortSignal): Promise<RangeResult> {
    return this.read(0, 2, signal);
  }

  async read(start: number, length: number, signal?: AbortSignal): Promise<RangeResult> {
    if (this.busy) throw new Error('Subtitle range reader already has a request in flight.');
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(length) || length <= 0) {
      throw new RangeRequestError('Invalid byte range.', 0, false);
    }
    this.busy = true;

    const controller = new AbortController();
    let timedOut = false;
    const relay = (): void => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', relay, { once: true });
    }
    const timer = this.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, this.timeoutMs)
      : null;

    try {
      const end = start + length - 1;
      this.onRequest?.(start, length);
      let response: Response;
      try {
        response = await this.fetchImpl(this.url, {
          method: 'GET',
          cache: 'no-store',
          headers: { Range: `bytes=${start}-${end}` },
          signal: controller.signal,
        });
      } catch (error) {
        if (timedOut) throw new RangeTimeoutError();
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        throw new RangeRequestError(
          `The video server could not answer the subtitle scan (${
            error instanceof Error ? error.message : 'network error'
          }).`,
          0,
          true
        );
      }

      if (response.status === 200) {
        await cancelBody(response);
        throw new RangeUnsupportedError();
      }
      if (response.status !== 206) {
        await cancelBody(response);
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        throw new RangeRequestError(
          `The video server rejected the subtitle scan (HTTP ${response.status}).`,
          response.status,
          retryable
        );
      }

      const contentRange = parseContentRange(response.headers.get('content-range'));
      if (!contentRange) {
        await cancelBody(response);
        throw new RangeUnsupportedError(
          'The video server did not expose Content-Range, so partial reads cannot be verified.'
        );
      }
      if (contentRange.start !== start) {
        await cancelBody(response);
        throw new RangeRequestError(
          `The video server returned the wrong byte range (${contentRange.start} instead of ${start}).`,
          206,
          true
        );
      }
      if (contentRange.total !== null && contentRange.end >= contentRange.total) {
        await cancelBody(response);
        throw new RangeRequestError('The video server returned an invalid Content-Range.', 206, false);
      }
      if (contentRange.end > end) {
        await cancelBody(response);
        throw new RangeRequestError('The video server returned more bytes than requested.', 206, false);
      }

      const etag = response.headers.get('etag');
      const lastModified = response.headers.get('last-modified');
      const contentType = response.headers.get('content-type');
      let body: ArrayBuffer;
      try {
        body = await response.arrayBuffer();
      } catch (error) {
        if (timedOut) throw new RangeTimeoutError();
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        throw new RangeRequestError('The subtitle scan response was interrupted.', 206, true);
      }
      const bytes = new Uint8Array(body);
      if (bytes.length === 0) {
        throw new RangeRequestError('The video server returned an empty range.', 206, true);
      }
      if (bytes.length !== contentRange.end - start + 1) {
        throw new RangeRequestError(
          `The video server returned a short range (${bytes.length} of ${length} bytes).`,
          206,
          true
        );
      }

      return {
        bytes,
        start,
        total: contentRange.total,
        etag,
        lastModified,
        contentType,
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', relay);
      this.busy = false;
    }
  }
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch (error) {
    /* the connection is already gone */
  }
}

/**
 * Token bucket used to keep the scanner's average rate at the configured value even when the
 * CDN answers a 256 KB range faster than real time. Capacity is one range, so a single request
 * can start immediately; every following request waits for tokens.
 */
export class LeakyBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly now: () => number = Date.now
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Number of bytes that can be sent immediately, for tests and diagnostics. */
  available(): number {
    return this.tokens;
  }

  reset(): void {
    this.tokens = this.capacity;
    this.last = this.now();
  }

  private refill(rate: number): void {
    const time = this.now();
    const elapsed = Math.max(0, time - this.last);
    this.last = time;
    if (!Number.isFinite(rate)) {
      this.tokens = this.capacity;
      return;
    }
    if (rate <= 0) return;
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * rate);
  }

  async take(bytes: number, rate: number, signal?: AbortSignal): Promise<void> {
    if (bytes <= 0) return;
    if (rate <= 0) {
      throw new RangeRequestError('The subtitle scanner is paused.', 0, true);
    }
    if (!Number.isFinite(rate)) {
      this.refill(rate);
      this.tokens = Math.max(0, this.tokens - bytes);
      return;
    }
    for (;;) {
      this.refill(rate);
      if (this.tokens >= bytes) {
        this.tokens -= bytes;
        return;
      }
      const missing = bytes - this.tokens;
      const wait = Math.min(1000, Math.max(1, Math.ceil((missing / rate) * 1000)));
      await sleepAbortable(wait, signal);
      this.refill(rate);
    }
  }
}

export { sleepAbortable };
