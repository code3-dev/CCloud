/**
 * Diagnostic only: runs the real PlayerController against a fake AVPlay and the real adaptive
 * subtitle scanner over a synthetic MKV, to see what reaches the screen after a seek.
 */
import { MemoryStorage } from '../tests/helpers';
import { buildMkvFixture, createFakeTransport, type FakeTransport } from '../tests/mkv-fixture';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class FakeAvplay {
  listeners: Record<string, (...args: never[]) => void> = {};
  current = 0;
  durationMs = 96_000;
  state = 'IDLE';
  opened = false;
  seekFiresComplete = true;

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
  setListener(listener: Record<string, (...args: never[]) => void>): void {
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

function installGlobals(avplay: FakeAvplay): void {
  const storage = new MemoryStorage();
  const classes = new Set<string>();
  const documentStub = {
    documentElement: {
      setAttribute: () => undefined,
      style: { setProperty: () => undefined },
      classList: {
        toggle: (name: string) => classes.add(name),
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
      },
    },
  };
  const win = {
    localStorage: storage,
    document: documentStub,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    setTimeout,
    clearTimeout,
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
    MediaQueryList: undefined,
  };
  (globalThis as unknown as { window: unknown }).window = win;
  (globalThis as unknown as { document: unknown }).document = documentStub;
}

interface Transcript {
  at: number;
  text: string;
}

async function runScenario(
  name: string,
  options: { completeBuffering: boolean; seekTargets: number[]; stepsAfterSeek?: number }
): Promise<void> {
  const avplay = new FakeAvplay();
  avplay.seekFiresComplete = options.completeBuffering;
  installGlobals(avplay);

  const time = Array.from({ length: 30 }, (_, index) => index * 4000);
  const fixture = buildMkvFixture({ clusterTimes: time, videoPadding: 5000 });
  const transport: FakeTransport = createFakeTransport(fixture.bytes);
  (globalThis as unknown as { fetch: unknown }).fetch = transport.fetchImpl;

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

  const url = `http://cdn.example/${name}.mkv`;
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
  );

  const transcript: Transcript[] = [];
  controller.onSubtitleText.on((text) => {
    transcript.push({ at: avplay.current, text });
    console.log(`[cue] at ${(avplay.current / 1000).toFixed(2)}s ${JSON.stringify(text)}`);
  });
  controller.onSidecarStatus.on((status) => {
    console.log(
      `[sidecar] ${status.state} mode=${status.mode} phase=${status.phase} bytes=${status.bytesRead} req=${status.requests}`
    );
  });

  await controller.start();
  // Advance playback from 0 to 6 s before the seek.
  for (let step = 0; step < 24; step += 1) {
    avplay.current += 250;
    avplay.emitTime();
    await sleep(10);
  }
  const beforeSeek = transcript.slice();

  for (const target of options.seekTargets) {
    controller.seekTo(target);
    // Give AVPlay a moment, then simulate its bufferingcomplete (if this firmware sends it).
    for (let step = 0; step < (options.stepsAfterSeek || 40); step += 1) {
      if (step === 4 && options.completeBuffering) avplay.completeBuffering();
      avplay.current += 250;
      avplay.emitTime();
      await sleep(10);
    }
    // The scanner batches cues for up to one real second; let that timer fire.
    await sleep(1300);
  }

  const after = transcript.slice(beforeSeek.length);
  console.log(`\n=== ${name} ===`);
  console.log('before last text:', JSON.stringify(beforeSeek[beforeSeek.length - 1]));
  console.log('after-seek transcripts:');
  for (const item of after) {
    if (item.text) console.log(`   at ${(item.at / 1000).toFixed(2)}s -> ${JSON.stringify(item.text)}`);
  }
  console.log('final position', (avplay.current / 1000).toFixed(2), 'state', controller.snapshot().state);
  console.log('scan stats', JSON.stringify(controller.subtitleScanStats()));
  console.log('requests', transport.requests.length);
  console.log(
    'request ranges',
    transport.requests.map((request) => `${request.start}-${request.end}`).join(' ')
  );
  console.log(
    'cluster offsets',
    fixture.clusters
      .map((cluster) => `${cluster.timeMs}:${cluster.absoluteOffset}`)
      .join(' ')
  );

  controller.destroy();
  settings.destroy();
  await sleep(20);
}

async function main(): Promise<void> {
  await runScenario('faithful', { completeBuffering: true, seekTargets: [30_000] });
  await runScenario('long-watch', {
    completeBuffering: true,
    seekTargets: [30_000],
    stepsAfterSeek: 200,
  });
  await runScenario('no-complete', { completeBuffering: false, seekTargets: [30_000] });
  await runScenario('double', { completeBuffering: true, seekTargets: [30_000, 10_000] });
}

void main();
