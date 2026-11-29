import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractSubtitlesFromVideo, looksLikeMatroska } from '../src/player/subtitle-sidecar';
import { buildMkvFixture } from './mkv-fixture';

/** Serves the whole fixture as one ReadableStream chunk, larger than the bucket capacity. */
function stubFetch(bytes: Uint8Array): { restore: () => void } {
  const original = globalThis.fetch;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  globalThis.fetch = (async () =>
    new Response(stream as unknown as BodyInit, {
      status: 200,
      headers: { 'content-length': String(bytes.length) },
    })) as typeof fetch;
  return {
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

describe('sequential subtitle sidecar fallback', () => {
  it('extracts cues from a single large network chunk without stalling the limiter', async () => {
    const fixture = buildMkvFixture({ videoPadding: 300_000 });
    assert.ok(fixture.totalBytes > 256 * 1024, 'the chunk must exceed the bucket capacity');

    const stub = stubFetch(fixture.bytes);
    let reportedBytes = 0;
    const streamed: Array<{ start: number; text: string }> = [];
    try {
      const result = await extractSubtitlesFromVideo('http://cdn.example/fallback.mkv', {
        onBytes: (bytes) => {
          reportedBytes = bytes;
        },
        onCues: (cues) => {
          for (const cue of cues) streamed.push({ start: cue.start, text: cue.text });
        },
        rateBytesPerSecond: () => Number.POSITIVE_INFINITY,
      });

      assert.equal(result.codecId, 'S_TEXT/ASS');
      assert.equal(reportedBytes, fixture.totalBytes);
      assert.ok(result.cues.length >= 3);
      assert.match(result.cues[0].text, /Line 1/);
      assert.equal(streamed.length, result.cues.length);
      for (let index = 1; index < result.cues.length; index += 1) {
        assert.ok(result.cues[index].start >= result.cues[index - 1].start);
      }
    } finally {
      stub.restore();
    }
  });

  it('recognises Matroska URLs by extension or MIME hint', () => {
    assert.equal(looksLikeMatroska('http://cdn/a.mkv'), true);
    assert.equal(looksLikeMatroska('http://cdn/a.mp4'), false);
    assert.equal(looksLikeMatroska('http://cdn/file', 'MKV'), true);
  });
});
