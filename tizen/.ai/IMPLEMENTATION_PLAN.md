# IMPLEMENTATION_PLAN

Phases follow `Promp.md` §15. Each phase ends with a build/test checkpoint.

## Phase 1 — Analysis ✅
- Clone original read-only, read every repository/screen/model/settings/storage file.
- Probe the live API, pagination, sort orders, search, seasons, image/video headers.
- Produce `PROJECT_ANALYSIS.md`, `FEATURE_MATRIX.md`, `ARCHITECTURE.md`, `TV_COMPATIBILITY.md`.

## Phase 2 — Architecture ✅
- Vanilla TypeScript + esbuild, target Chromium 76.
- Screen stack router, geometric focus manager, central remote handler.
- Data layer mirroring the original endpoints and failover.
- AVPlay adapter behind a player interface, plus HTML5 adapter for desktop verification.

## Phase 3 — Foundation
1. `package.json`, `tsconfig.json`, esbuild build script.
2. Tizen `config.xml`, icon/splash, CSP.
3. Core: dom helpers, storage, settings, store, router, focus, keys, platform.
4. Shell (sidebar/topbar/modal/toast), design system CSS.

## Phase 4 — Features
1. API client + parsers (+ tests for hostile/partial payloads).
2. Movies/series catalogue: hero, filters, sort, country picker, grid, paging, skeleton,
   error/retry, refresh, image loader.
3. Detail screen: movie + series (seasons/episodes/sources), favourites, watched marks.
4. Search screen: TV keyboard, physical keyboard, debounce, empty/error/clear.
5. Favourites screen: list, remove, clear, persistence.
6. Settings: theme/accent, subtitle style + preview, seek step, autoplay, font, clear watched,
   reset, about/limitations.

## Phase 5 — Player
1. `AvPlayAdapter` (listener, display rect, prepare, tracks, speed, seek, teardown).
2. `Html5Adapter` (same contract).
3. `PlayerController` (state machine, retry, resume, quality switch, watched marking).
4. Player overlay: progress, controls, modals for quality/audio/subtitle/speed, buffering,
   error/retry, exit, remote keys.
5. Desktop verification with the HTML5 adapter; TV verification when hardware is reachable.

## Phase 6 — Performance/quality
- Request de-dup/abort, lazy images with concurrency limit, page cache, debounce, listener cleanup,
  no layout thrash, memory check for repeated navigation/playback.

## Phase 7 — Testing
- `node:test` unit suites: parsers, URL validation, pagination reducer, favourite/watch/settings
  persistence, focus scoring, player state/retry decisions.
- Integration scripts against the live API (movies, series, seasons, search, genres, countries,
  video HEAD).
- Build + install + launch on the TV when discovered; log collection and fixes.

## Phase 8 — Release
- `scripts/*.ps1` (environment, discover, connect, build, test, package, install, launch, logs,
  deploy), README/INSTALL/TROUBLESHOOTING, final report, WGT path.
