/**
 * End-to-end guard for the reported bug: embedded ASS/SSA subtitles disappearing after an
 * AVPlay seek. A fake AVPlay drives the real PlayerController and the real adaptive scanner over
 * a synthetic MKV, so the test covers the controller/scanner/AVPlay-event boundary that unit
 * tests of either side miss.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MemoryStorage } from './helpers';
import { buildMkvFixture, createFakeTransport, type FakeTransport } from './mkv-fixture';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class FakeAvplay {
  listeners: Record<string, (...args: unknown[]) => void> = {};
  current = 0;
  durationMs = 120_000;
  state = 'IDLE';
  opened = false;

  open(): void {
    this.opened = true;
    this.state = 'READY';
  }
  prepareAsync(success?: () => void): void {
    setTimeout(() => success?.(), 0);
  }
  play(): void {
    this.state = 'PLAYING';
  }
  pause(): void {
    this.state = 'PAUSED';
  }
  stop(): void {
    this.state = 'IDLE';
  }
  close(): void {
    this.opened = false;
  }
  /** Mirrors this firmware: a seek always reports buffering start. */
  seekTo(ms: number): void {
    this.current = ms;
    this.state = 'PLAYING';
    this.listeners.onbufferingstart?.();
  }
  completeBuffering(): void {
    this.listeners.onbufferingcomplete?.();
  }
  getCurrentTime(): number {
    return this.current;
  }
  getDuration(): number {
    return this.durationMs;
  }
  getState(): string {
    return this.state;
  }
  setDisplayRect(): void {}
  setSpeed(): void {}
  setSelectTrack(): void {}
  setSilentSubtitle(): void {}
  setListener(listener: Record<string, (...args: unknown[]) => void>): void {
    this.listeners = listener;
  }
  getTotalTrackInfo(): Array<{ index: number; type: string; extra_info: string }> {
    return [
      { index: 0, type: 'VIDEO', extra_info: 'V_MPEG4/ISO/AVC' },
      { index: 1, type: 'AUDIO', extra_info: 'A_AAC' },
    ];
  }
  emitTime(): void {
    this.listeners.oncurrentplaytime?.(this.current);
  }
}

class MemoryStorageShim extends MemoryStorage {}

function installGlobals(avplay: FakeAvplay): void {
  const storage = new MemoryStorageShim();
  const documentStub = {
    documentElement: {
      setAttribute: () => undefined,
      style: { setProperty: () => undefined },
      classList: { toggle: () => undefined, add: () => undefined, remove: () => undefined },
    },
  };
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: storage,
    document: documentStub,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setTimeout,
    clearTimeout,
    // Keep the controller ticker fast; the production interval is 500 ms.
    setInterval: (fn: () => void, _ms: number) => setInterval(fn, 20),
    clearInterval,
    innerWidth: 1920,
    innerHeight: 1080,
    matchMedia: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
    webapis: { avplay },
    tizen: undefined,
    close: () => undefined,
  };
  (globalThis as unknown as { document: unknown }).document = documentStub;
}

interface Session {
  avplay: FakeAvplay;
  controller: {
    start: () => Promise<void>;
    seekTo: (ms: number) => void;
    snapshot: () => { state: string; position: number };
    subtitleScanStats: () => unknown;
    destroy: () => void;
  };
  settings: { destroy: () => void };
  transport: FakeTransport;
  texts: string[];
  currentText: () => string;
  dispose: () => Promise<void>;
}

function clusterTimes(lastMs: number): number[] {
  const times: number[] = [];
  for (let time = 0; time <= lastMs; time += 4000) times.push(time);
  return times;
}

let counter = 0;

async function startSession(options: { delayFetchMs?: number } = {}): Promise<Session> {
  const avplay = new FakeAvplay();
  installGlobals(avplay);

  const fixture = buildMkvFixture({ clusterTimes: clusterTimes(116_000) });
  const transport = createFakeTransport(fixture.bytes);
  const delayFetchMs = options.delayFetchMs;
  const fetchImpl =
    delayFetchMs === undefined
      ? transport.fetchImpl
      : async (input: string, init?: RequestInit) => {
          await sleep(delayFetchMs);
          return transport.fetchImpl(input, init);
        };
  (globalThis as unknown as { fetch: unknown }).fetch = fetchImpl;

  const { PlayerController } = await import('../src/player/player-controller');
  const { SettingsService } = await import('../src/core/settings');
  const { ResumeService } = await import('../src/data/resume');
  const { WatchedService } = await import('../src/data/watched');
  const { SUBTITLE_SCANNER_CONFIG } = await import('../src/player/subtitle-scanner-config');

  Object.assign(SUBTITLE_SCANNER_CONFIG, {
    rangeBytes: 4096,
    playRateBytesPerSecond: 64 * 1024 * 1024,
    pausedRateBytesPerSecond: 64 * 1024 * 1024,
    startupBurstBytes: 1024 * 1024,
    seekBurstBytes: 1024 * 1024,
    lookaheadMs: 12_000,
    initialWindowMs: 12_000,
    seekLookBehindMs: 5000,
    resyncThresholdMs: 30_000,
    metadataBytes: 8192,
    statusIntervalMs: 1,
    cacheSaveIntervalMs: 1,
  });

  counter += 1;
  const url = `http://cdn.example/seek-${counter}.mkv`;
  const container = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080 }),
  } as unknown as HTMLElement;
  const settings = new SettingsService();
  const controller = new PlayerController(
    container,
    {
      media: {
        id: 1,
        kind: 'movie',
        title: 'Fixture',
        description: '',
        year: 2024,
        imdb: 0,
        rating: 0,
        duration: null,
        classification: null,
        image: '',
        cover: '',
        genres: [],
        countries: [],
        sources: [],
      },
      source: { id: 1, quality: '480p', type: 'mkv', url },
      sources: [],
      mode: 'movie',
      title: 'Fixture',
    },
    { settings, resume: new ResumeService(), watched: new WatchedService() }
  ) as unknown as Session['controller'];

  const texts: string[] = [];
  (controller as unknown as { onSubtitleText: { on: (fn: (text: string) => void) => void } })
    .onSubtitleText.on((text) => texts.push(text));

  await controller.start();

  return {
    avplay,
    controller,
    settings,
    transport,
    texts,
    currentText: () => {
      const spoken = texts.filter((text) => text.length > 0);
      return spoken.length ? spoken[spoken.length - 1] : '';
    },
    dispose: async () => {
      controller.destroy();
      settings.destroy();
      await sleep(20);
    },
  };
}

/** Advances the simulated playhead in real time so the controller ticker and scanner poll it. */
async function advance(session: Session, from: number, to: number, stepMs = 250): Promise<void> {
  for (let position = from; position <= to; position += stepMs) {
    session.avplay.current = position;
    session.avplay.emitTime();
    await sleep(8);
  }
}

async function waitForText(session: Session, expected: string, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (session.currentText() === expected) return;
    await sleep(20);
  }
  throw new Error(
    `timed out waiting for ${JSON.stringify(expected)}; got ${JSON.stringify(session.currentText())}`
  );
}

describe('player subtitles after AVPlay seeks', () => {
  beforeEach(() => undefined);

  it('shows subtitles before, after a forward seek and after a backward seek', async () => {
    const session = await startSession();
    try {
      await advance(session, 0, 3000);
      await waitForText(session, 'Line 1');

      session.controller.seekTo(60_000);
      await sleep(30);
      session.avplay.completeBuffering();
      await advance(session, 60_000, 61_000);
      await waitForText(session, 'Line 16');

      session.controller.seekTo(20_000);
      await sleep(30);
      session.avplay.completeBuffering();
      await advance(session, 20_000, 21_000);
      await waitForText(session, 'Line 6');
    } finally {
      await session.dispose();
    }
  });

  it('still shows subtitles when this firmware never sends onbufferingcomplete', async () => {
    const session = await startSession();
    try {
      await advance(session, 0, 3000);
      await waitForText(session, 'Line 1');

      session.controller.seekTo(60_000);
      // Deliberately never call completeBuffering: only the moving playhead proves playback
      // resumed. Without the recovery this left the scanner at rate 0 for the whole session.
      await advance(session, 60_000, 61_000);

      await waitForText(session, 'Line 16');
      assert.notEqual(session.controller.snapshot().state, 'buffering');
    } finally {
      await session.dispose();
    }
  });

  it('applies the last of several rapid seeks without stale subtitles', async () => {
    const session = await startSession();
    try {
      await advance(session, 0, 2000);
      await waitForText(session, 'Line 1');

      session.controller.seekTo(30_000);
      session.controller.seekTo(50_000);
      session.controller.seekTo(80_000);
      await advance(session, 80_000, 81_000);

      await waitForText(session, 'Line 21');
    } finally {
      await session.dispose();
    }
  });

  it('honours a seek issued while the scan handle is still being created', async () => {
    const session = await startSession({ delayFetchMs: 20 });
    try {
      // Right after start() the probe/index reads are still in flight and no handle exists yet.
      session.controller.seekTo(60_000);
      await sleep(30);
      session.avplay.completeBuffering();
      await advance(session, 60_000, 61_000);

      await waitForText(session, 'Line 16');
    } finally {
      await session.dispose();
    }
  });
});
