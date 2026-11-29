import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECTIVITY_PROBE_PATH,
  ConnectivityService,
  connectivityProbeUrl,
  probeReachable,
  type ConnectionStatus,
  type FetchLike,
} from '../src/data/connectivity';

function installTimerWindow(): void {
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    setTimeout: (handler: () => void, timeout?: number) => setTimeout(handler, timeout),
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  };
}

test('connectivityProbeUrl targets the live API with a cache buster', () => {
  const url = connectivityProbeUrl(1763700000000);
  assert.equal(url.startsWith(CONNECTIVITY_PROBE_PATH), true);
  assert.equal(url.includes('probe=1763700000000'), true);
});

test('probeReachable treats a real server answer as reachable', async () => {
  installTimerWindow();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { status: 404 };
  };
  assert.equal(await probeReachable('https://probe.test/', { fetchImpl }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.method, 'HEAD');
  assert.equal(calls[0].init?.cache, 'no-store');
});

test('probeReachable rejects transport failures, gateway errors and invalid statuses', async () => {
  installTimerWindow();
  const failing: FetchLike = async () => {
    throw new Error('offline');
  };
  assert.equal(await probeReachable('https://probe.test/', { fetchImpl: failing }), false);
  assert.equal(
    await probeReachable('https://probe.test/', { fetchImpl: async () => ({ status: 0 }) }),
    false
  );
  // A router/proxy 502 means the request never reached the content server.
  assert.equal(
    await probeReachable('https://probe.test/', { fetchImpl: async () => ({ status: 502 }) }),
    false
  );
  assert.equal(
    await probeReachable('https://probe.test/', { fetchImpl: async () => ({ status: 503 }) }),
    false
  );
});

test('probeReachable aborts a hanging request after the timeout', async () => {
  installTimerWindow();
  const hanging: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      const signal = init?.signal;
      if (signal) signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const started = Date.now();
  assert.equal(
    await probeReachable('https://probe.test/', { fetchImpl: hanging, timeoutMs: 30 }),
    false
  );
  assert.ok(Date.now() - started >= 20);
});

test('ConnectivityService follows probe results and API traffic', async () => {
  installTimerWindow();
  const results = [true, false];
  let index = 0;
  const states: ConnectionStatus[] = [];
  const service = new ConnectivityService({
    probe: async () => results[index++] ?? false,
    onlineIntervalMs: 600_000,
    offlineIntervalMs: 600_000,
  });
  service.onChange.on((status) => states.push(status));

  assert.equal(service.status(), 'checking');
  assert.equal(await service.checkNow(), 'online');
  assert.equal(await service.checkNow(), 'offline');
  // A real API response is immediate evidence and must recover the label.
  service.noteResponse();
  assert.equal(service.status(), 'online');
  // A failure alone only schedules a confirming probe, so it must not flip the label yet.
  service.noteNetworkError();
  assert.equal(service.status(), 'online');

  service.dispose();
  assert.deepEqual(states, ['online', 'checking', 'offline', 'online']);
});
