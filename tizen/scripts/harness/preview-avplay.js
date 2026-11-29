/**
 * Development-only AVPlay stand-in for `npm run serve`.
 *
 * The desktop preview normally falls back to the HTML5 player, which cannot exercise the TV code
 * path: AVPlay tracks, the in-app subtitle overlay or the adaptive ASS/SSA scanner. This script is
 * injected only when the page is opened with `?harness=1`, so the real bundle (unmodified) chooses
 * `AvPlayAdapter`, draws cues in its own overlay and scans the real MKV over HTTP Range requests.
 *
 * It deliberately reproduces the firmware quirk behind the 1.1.5 bug report: a seek raises
 * `onbufferingstart` and never sends `onbufferingcomplete`, while the playhead still advances.
 *
 * Nothing here ships in `dist/` or the widget; it is served by `scripts/serve.mjs` only.
 */
(function () {
  'use strict';

  var DURATION_MS = 1437080; // S03E10 480p, read from the real MKV Info element
  var TICK_MS = 250;
  var SEEK_STALL_MS = 300;

  var state = 'IDLE';
  var position = 0;
  var playing = false;
  var speed = 1;
  var openedUrl = '';
  var listener = null;
  var timer = 0;
  var lastTick = 0;
  var stallUntil = 0;
  var seekCount = 0;
  var completeAfterSeek = 0;
  var events = [];
  var streamLog = [];

  function now() {
    return Date.now();
  }

  function remember(kind, detail) {
    var entry = { at: now(), kind: kind };
    if (detail) {
      for (var key in detail) {
        if (Object.prototype.hasOwnProperty.call(detail, key)) entry[key] = detail[key];
      }
    }
    events.push(entry);
    if (events.length > 1000) events.shift();
  }

  function emit(name, args) {
    if (!listener || typeof listener[name] !== 'function') return;
    try {
      listener[name].apply(null, args || []);
    } catch (error) {
      console.warn('[harness] listener ' + name + ' threw', error);
    }
  }

  function tick() {
    var stamp = now();
    var elapsed = stamp - lastTick;
    lastTick = stamp;
    if (!playing) return;
    if (stamp < stallUntil) return;
    position = Math.min(DURATION_MS, position + elapsed * speed);
    emit('oncurrentplaytime', [Math.round(position)]);
    if (position >= DURATION_MS) {
      playing = false;
      state = 'ENDED';
      remember('ended', { position: Math.round(position) });
      emit('onstreamcompleted');
    }
  }

  function startClock() {
    lastTick = now();
    if (!timer) timer = window.setInterval(tick, TICK_MS);
  }

  function stopClock() {
    if (timer) window.clearInterval(timer);
    timer = 0;
  }

  var avplay = {
    open: function (url) {
      openedUrl = String(url || '');
      state = 'IDLE';
      position = 0;
      playing = false;
      remember('open', { url: openedUrl });
    },
    close: function () {
      playing = false;
      state = 'IDLE';
      stopClock();
      remember('close', { position: Math.round(position) });
    },
    prepareAsync: function (success, failure) {
      remember('prepare', {});
      window.setTimeout(function () {
        state = 'READY';
        if (typeof success === 'function') success();
        else if (typeof failure === 'function') failure('PLAYER_ERROR_INVALID_STATE');
      }, 200);
    },
    play: function () {
      if (state === 'ENDED') position = 0;
      state = 'PLAYING';
      playing = true;
      startClock();
      remember('play', { position: Math.round(position) });
    },
    pause: function () {
      if (playing) tick();
      playing = false;
      state = 'PAUSED';
      remember('pause', { position: Math.round(position) });
    },
    stop: function () {
      playing = false;
      state = 'IDLE';
      stopClock();
      remember('stop', { position: Math.round(position) });
    },
    seekTo: function (ms) {
      var resume = playing;
      position = Math.max(0, Math.min(DURATION_MS, Math.round(Number(ms) || 0)));
      seekCount += 1;
      state = resume ? 'PLAYING' : 'PAUSED';
      playing = resume;
      lastTick = now();
      stallUntil = now() + SEEK_STALL_MS;
      if (resume) startClock();
      // Reproduce the TV: a seek during playback raises buffering and `onbufferingcomplete` is
      // never delivered; only the advancing playhead proves playback resumed. A seek while
      // paused (or during startup) stays paused and raises no buffering state.
      remember('seek', { position: position, bufferingComplete: false, paused: !resume });
      if (resume) emit('onbufferingstart');
    },
    getCurrentTime: function () {
      return Math.round(position);
    },
    getDuration: function () {
      return DURATION_MS;
    },
    getState: function () {
      return state;
    },
    setDisplayRect: function () {
      /* the web layer still owns the overlay; no native plane in a browser */
    },
    setListener: function (value) {
      listener = value;
    },
    setSpeed: function (value) {
      var rate = Number(value);
      if (Number.isFinite(rate) && rate > 0) speed = rate;
    },
    setSelectTrack: function (type, index) {
      var kind = String(type || '').toUpperCase();
      if (kind === 'TEXT') {
        // The real UA50AU8000 rejects text selection for these streams; the app must fall back
        // to its own scanner.
        throw new Error('PLAYER_ERROR_INVALID_PARAMETER');
      }
      remember('selectTrack', { type: kind, index: Number(index) });
    },
    setSilentSubtitle: function () {
      /* accepted and ignored */
    },
    setSubtitlePosition: function () {
      /* accepted and ignored */
    },
    getTotalTrackInfo: function () {
      return [
        { index: 0, type: 'VIDEO', extra_info: '{"fourCC":"H264"}' },
        { index: 1, type: 'AUDIO', extra_info: '{"language":"jpn","fourCC":"AAC"}' },
      ];
    },
  };

  // Minimal Tizen object so `platform()` reports a TV and the TV-only code runs.
  window.tizen = window.tizen || {};
  window.webapis = window.webapis || {};
  window.webapis.avplay = avplay;
  window.webapis.productinfo = window.webapis.productinfo || {
    getModel: function () {
      return 'UA50AU8000 (browser harness)';
    },
    getVersion: function () {
      return '6.0';
    },
    getFirmware: function () {
      return 'harness';
    },
  };

  // The real CDN sends no CORS headers. The scanner's absolute Range requests are rewritten to
  // the same-origin `/__stream` proxy so the production code can read the real MKV unchanged.
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var raw = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    var absolute;
    try {
      absolute = new URL(raw, window.location.href);
    } catch (error) {
      return nativeFetch(input, init);
    }
    if (absolute.origin === window.location.origin) return nativeFetch(input, init);

    var headers = (init && init.headers) || {};
    var range = headers.Range || headers.range || null;
    streamLog.push({ at: now(), range: range, url: absolute.href });
    if (streamLog.length > 2000) streamLog.shift();
    var proxied = window.location.origin + '/__stream?url=' + encodeURIComponent(absolute.href);
    return nativeFetch(proxied, init);
  };

  // Read-only diagnostics for the browser-driven test. No product code reads this object.
  window.__HARNESS__ = {
    durationMs: DURATION_MS,
    position: function () {
      return Math.round(position);
    },
    state: function () {
      return state;
    },
    seekCount: function () {
      return seekCount;
    },
    bufferingCompleteAfterSeek: function () {
      return completeAfterSeek;
    },
    events: events,
    streamLog: streamLog,
    clearLogs: function () {
      events.length = 0;
      streamLog.length = 0;
    },
  };

  remember('boot', { durationMs: DURATION_MS });
  console.info('[harness] AVPlay stand-in ready; duration ' + DURATION_MS + ' ms');
})();
