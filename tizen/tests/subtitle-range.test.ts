import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  HttpRangeSource,
  LeakyBucket,
  RangeRequestError,
  RangeUnsupportedError,
  parseContentRange,
} from '../src/player/subtitle-range';

function respond(options: {
  status?: number;
  headers?: Record<string, string>;
  body?: Uint8Array;
}): Response {
  const status = options.status === undefined ? 206 : options.status;
  const body = options.body ? (options.body.slice().buffer as ArrayBuffer) : new Uint8Array(0).buffer;
  const permission = status === 204 || status === 304;
  return new Response(permission ? null : body, {
    status,
    headers: options.headers,
  });
}

describe('parseContentRange', () => {
  it('parses a normal byte range', () => {
    assert.deepEqual(parseContentRange('bytes 0-1023/148915268'), {
      start: 0,
      end: 1023,
      total: 148915268,
    });
  });

  it('accepts an unknown total', () => {
    assert.deepEqual(parseContentRange('bytes 5-9/*'), { start: 5, end: 9, total: null });
  });

  it('rejects malformed or inverted ranges', () => {
    assert.equal(parseContentRange(null), null);
    assert.equal(parseContentRange(''), null);
    assert.equal(parseContentRange('items 0-1/2'), null);
    assert.equal(parseContentRange('bytes 9-5/10'), null);
    assert.equal(parseContentRange('bytes 0-1/abc'), null);
    assert.equal(parseContentRange('bytes 0-1'), null);
  });
});

describe('HttpRangeSource', () => {
  it('returns the valid 206 body and captures the validators', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () =>
        respond({
          headers: {
            'content-range': 'bytes 0-3/10',
            etag: '"abc"',
            'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT',
            'content-type': 'application/octet-stream',
          },
          body: new Uint8Array([1, 2, 3, 4]),
        }),
    });

    const result = await source.read(0, 4);
    assert.deepEqual(Array.from(result.bytes), [1, 2, 3, 4]);
    assert.equal(result.total, 10);
    assert.equal(result.etag, '"abc"');
    assert.equal(result.lastModified, 'Mon, 01 Jan 2024 00:00:00 GMT');
  });

  it('rejects a server that ignores Range (200)', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () => respond({ status: 200, body: new Uint8Array([1]) }),
    });
    await assert.rejects(source.read(0, 1), (error: unknown) => {
      assert.ok(error instanceof RangeUnsupportedError);
      return true;
    });
  });

  it('rejects a 206 without Content-Range', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () => respond({ body: new Uint8Array([1]) }),
    });
    await assert.rejects(source.read(0, 1), RangeUnsupportedError);
  });

  it('rejects a mismatched start offset', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () =>
        respond({
          headers: { 'content-range': 'bytes 2-5/10' },
          body: new Uint8Array([1, 2, 3, 4]),
        }),
    });
    await assert.rejects(source.read(0, 4), (error: unknown) => {
      assert.ok(error instanceof RangeRequestError);
      assert.equal((error as RangeRequestError).retryable, true);
      assert.match((error as Error).message, /wrong byte range/);
      return true;
    });
  });

  it('rejects a short body', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () =>
        respond({
          headers: { 'content-range': 'bytes 0-3/10' },
          body: new Uint8Array([1, 2]),
        }),
    });
    await assert.rejects(source.read(0, 4), /short range/);
  });

  it('rejects Content-Range beyond the file size', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () =>
        respond({
          headers: { 'content-range': 'bytes 0-4/4' },
          body: new Uint8Array([1, 2, 3, 4, 5]),
        }),
    });
    await assert.rejects(source.read(0, 5), /invalid Content-Range/);
  });

  it('rejects a server that returns more than requested', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () =>
        respond({
          headers: { 'content-range': 'bytes 0-4/10' },
          body: new Uint8Array([1, 2, 3, 4, 5]),
        }),
    });
    await assert.rejects(source.read(0, 4), /more bytes than requested/);
  });

  it('reports 416 as a non-retryable request error', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () => respond({ status: 416 }),
    });
    await assert.rejects(source.read(20, 4), (error: unknown) => {
      assert.ok(error instanceof RangeRequestError);
      assert.equal((error as RangeRequestError).status, 416);
      assert.equal((error as RangeRequestError).retryable, false);
      return true;
    });
  });

  it('allows one request at a time', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const source = new HttpRangeSource('http://cdn/file.mkv', {
      fetchImpl: async () => {
        await gate;
        return respond({
          headers: { 'content-range': 'bytes 0-3/10' },
          body: new Uint8Array([1, 2, 3, 4]),
        });
      },
    });

    const first = source.read(0, 4);
    await assert.rejects(source.read(0, 4), /already has a request in flight/);
    release();
    await first;
  });

  it('validates its arguments', async () => {
    const source = new HttpRangeSource('http://cdn/file.mkv');
    await assert.rejects(source.read(-1, 4), /Invalid byte range/);
    await assert.rejects(source.read(0, 0), /Invalid byte range/);
  });
});

describe('LeakyBucket', () => {
  it('never throttles when the rate is unlimited', async () => {
    const bucket = new LeakyBucket(1024, () => 0);
    await bucket.take(1024, Number.POSITIVE_INFINITY);
    await bucket.take(1024, Number.POSITIVE_INFINITY);
    await bucket.take(500, Number.POSITIVE_INFINITY);
    assert.ok(bucket.available() >= 0);
  });

  it('spends tokens for a limited rate and refills over time', async () => {
    let now = 0;
    const bucket = new LeakyBucket(1024, () => now);
    const startedAt = Date.now();
    await bucket.take(1024, 1024);
    assert.equal(bucket.available(), 0);
    now += 500;
    await bucket.take(256, 1024);
    assert.ok(Date.now() - startedAt < 500, 'was allowed to wait only for its own tokens');
  });

  it('refuses to run when the rate is zero', async () => {
    const bucket = new LeakyBucket(1024);
    await assert.rejects(bucket.take(10, 0), RangeRequestError);
  });

  it('resets to a full bucket after a seek', () => {
    const bucket = new LeakyBucket(512, () => 0);
    bucket.reset();
    assert.equal(bucket.available(), 512);
  });
});
