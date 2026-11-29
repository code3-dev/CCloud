# Build progress log

Status: **delivered and device-verified through 1.1.4** — build, live API checks, desktop
verification, signing and packaging are complete. 1.1.3 and 1.1.4 were installed and launched on a
UA50AU8000UXTW (Tizen 6.0) over `sdb`. 1.1.5 contains the seek fix below and passes the full build
and 162 tests plus a signed package, but the TV was unreachable from this machine's network during
the session, so 1.1.5 is not installed yet. The adaptive scanner's byte/timing numbers were measured
with the production modules against the live CDN on the PC.

Last updated: 29 November 2026.

---

## Phase 12 — Subtitles after AVPlay seeks (1.1.5)

Bug: embedded ASS/SSA subtitles showed at the start and disappeared after a forward seek while the
video kept playing. Reproduced with `scripts/repro-controller.ts` (real `PlayerController`, real
`AdaptiveSubtitleScanner`, fake AVPlay, fake Range CDN, synthetic MKV). The scanner **did** re-anchor
at the target cluster and read it, so the defect was not in the index or the byte budget itself.

Root causes:

- `currentRate()` is 0 while the scanner believes AVPlay is `buffering`, and the pump cannot read at
  rate 0. AVPlay emits `onbufferingstart` on every seek; on this firmware `onbufferingcomplete` can
  be missed, so the controller stayed `buffering` for the rest of the session and the scanner never
  read the new region. The loop exits before any request, so nothing reported an error.
- `flushCues` delivered a batch only when 20 cues had accumulated or a 1 s timer fired, and that
  timer is only evaluated when the next cue arrives. A round that ended after parsing the seek
  window left its cues in `this.batch`; they reached the overlay only if another cue happened to
  arrive later. Correct extraction was therefore invisible.

Also fixed: a seek issued before `SubtitleScanHandle` existed was dropped (now kept and applied when
the handle resolves); `setPlayback()` was never called by the controller (now pushed from the ticker
and from AVPlay state changes); a stale cue could remain on screen during a seek (now redrawn
immediately); the controller reconciles the same stale `buffering` flag from playhead movement.

Cue delivery change: every scan round now flushes its batch at the end (`scanWindow`'s `finally`).
Buffering recovery: a playhead that advances by more than 250 ms between samples is treated as
`playing` even if AVPlay still says `buffering`, and is forgotten after 1.5 s without movement.
Neither change adds network traffic; generation checks still discard obsolete requests so the last
seek wins.

Tests: `tests/player-seek.test.ts` (real controller + real scanner + fake AVPlay: initial, forward,
backward, rapid seeks, missing `onbufferingcomplete`, seek during handle creation) and four new
`tests/adaptive-subtitles.test.ts` cases (end-of-round delivery with a frozen clock, scanning while
`buffering`, last rapid seek, EOF). These failed before the fix. `npm test` 162/162,
`tsc --noEmit` clean, build OK.

### Phase 12b — the real 480p file (still 1.1.5)

Testing the reported episode itself (148,915,268 B, 1,115 cue points, track 4 `per`) instead of a
synthetic fixture found three more causes of the same symptom:

- `selectAnchor` picked the earliest cluster at/before the target across all tracks. Track 4 marks
  only the blocks it contains, so at 120 s its last cue point is 41.20 s while the video keyframe is
  110.99 s; anchoring at the earliest candidate sent the scan minutes back. `selectAnchor(index,
  targetMs, { maxBacktrackMs })` now keeps the earliest candidate inside the window (the scanner
  passes `resyncThresholdMs`, 30 s), otherwise the closest cue point, and prefers a cue after the
  target only when the target precedes the whole index.
- `reanchor` could move onto bytes already read when the index was sparse, so the resync check
  rejected the anchor and the same range was requested again. It now keeps the cursor when the
  anchor is behind `feedPos` and the cursor has not yet reached the requested time.
- `scanWindow` kept its `from`/`to` for the whole round. A seek that arrived while a Range request
  was in flight cleared the cursor but the round then re-anchored onto the *old* window and read
  forward from there; `readChunk` also pushed the superseded bytes into the old cursor. The round
  now records the generation at entry and returns as soon as it changes, and a completed-but-
  superseded read is discarded.

Also: `CueStream` holds a packet back only when it has no `BlockDuration`. Every packet in this file
has one, so cues are emitted at once instead of waiting ~13 s for the next dialogue.

Tests added: a sparse-index regression (fails with the unbounded anchor), a read-in-flight seek
regression (`createFakeTransport` gained a `gate` hook so the race is deterministic; fails without
the generation guard), bounded-anchor cases in `tests/mkv-index.test.ts`, and immediate emission in
`tests/mkv-subtitles.test.ts`. `npm test` 168/168, `tsc --noEmit` clean, build OK.

Browser verification: `scripts/serve.mjs` serves the unmodified bundle with `?harness=1` and injects
`scripts/harness/preview-avplay.js` (fake AVPlay that reproduces the firmware's missing
`onbufferingcomplete`, plus `/__stream` Range proxy). On the real 480p file: 290.4 s → `!پنجه باد`,
1269.0 s → `!ای تخم حروم`, 17.9 s → `ماه بالا`, two seeks in one tick → only the last target's cue,
playback after a seek → cues in step with the packets, 1419–1430 s → ten cues in order, one `open`
for the session, no repeated offsets on a single seek. `scripts/serve.mjs` was hardened at the same
time so an aborted Range request cannot crash the dev server (the CDN closes the socket mid-body).

**Not done:** no TV install or visual test of 1.1.5. On 29 November the TV was not reachable: the PC
was on 10.192.164.0/24 and 172.16.255.0/16, SSDP found no device, the last known address
192.168.1.102:26101 timed out, and local scans found no host with ports 8001 or 26101 open. The signed
1.1.5 widget is ready at `artifacts/CCloud.wgt` (build `2026-11-29-3`); 1.1.4 remains the last
on-device build.

## Phase 11 — Adaptive background subtitle scanner (1.1.4)

The 1.1.3 fix worked but re-downloaded the entire episode (`Promp2.md` requirement). New modules:

- `src/player/subtitle-scanner-config.ts` — one place for every tuning value: 1 concurrent request,
  256 KB ranges, 128 KB/s playing, 512 KB/s paused, 3-minute lookahead, startup/seek burst budgets,
  retry/timeout/cache intervals, fallback rates.
- `src/player/subtitle-range.ts` — validated HTTP Range reads (must be `206` with a matching
  `Content-Range`), ETag/Last-Modified capture, a hard single-flight guard, abortable timeout and a
  leaky bucket. A `200`, missing `Content-Range`, short/oversized body or wrong start offset is
  rejected rather than guessed around.
- `src/player/mkv-index.ts` — selective EBML reader for `SeekHead` → `Info`/`Tracks`/`Cues`;
  chooses the subtitle track, groups cue points per track and maps time → absolute cluster offset.
  `selectAnchor` takes the earliest candidate across tracks so a long subtitle block that starts in
  an earlier cluster is not missed.
- `src/player/adaptive-subtitles.ts` — playback-aware loop. Anchors at the indexed cluster, reads
  forward only to the lookahead, re-anchors on forward seeks, reuses cues on backward seeks, pauses
  while AVPlay buffers, and reports real bytes/requests. No parallel requests and no rescan from
  byte 0.
- `src/player/subtitle-cache.ts` v2 — cues + covered time ranges + ETag/Last-Modified/size, so a
  partial scan is safe to reuse. 1.1.3 entries (cues only) are treated as complete.
- `src/player/subtitle-merge.ts` — sorted, deduplicated cue merge for forward append and backward
  seeks.
- `src/player/mkv-subtitles.ts` — now accepts a seeded track (needed when a read starts at a
  cluster), reports cluster timestamps, and shares `chooseSubtitleTrack`.
- `src/player/subtitle-sidecar.ts` — adaptive first, throttled sequential scan as the fallback.
- `PlayerController` feeds the scanner the AVPlay state/position, forwards seek/replay, and exposes
  `subtitleScanStats()` / `subtitleScanMode()`; the UI shows an indeterminate badge with real bytes
  for indexed scans and keeps the real percentage for the fallback.

Validated with the production modules against the real CDN (both target URLs): first cue 1.33 s /
1.94 s, initial window 349 KB / 885 KB, full start+seek+rewind session 2.34 MB (1.65 %) / 2.86 MB
(0.98 %) versus the 142 MB / 291 MB files. A seek to 5:00 jumped to byte 45,976,066 / 42,411,324
without touching byte 0; the cache restart needed only the 2-byte validator probe.
`npm test` 151/151, `tsc --noEmit` clean, signed 1.1.4 widget installed and launched on
`192.168.1.102:26101`; ECP reports `running: true, visible: true, version: 1.1.4`.

**Not independently measured on the TV:** the TV exposes no shell/`dlog`/`appcmd`, and ECP only
reports app state. Range timing and byte counts therefore come from the same modules on the PC
against the live hosts. On-device visual confirmation of the new badge/menu copy is the user's.

## Phase 10 — Embedded ASS/SSA subtitles (1.1.3)

The remaining subtitle defect: episodes whose only text tracks are `S_TEXT/ASS` play with no
subtitles at all. AVPlay lists only VIDEO/AUDIO for those files and rejects guessed text indices
(`PLAYER_ERROR_INVALID_PARAMETER`); `S_TEXT/UTF8` episodes in the same catalogue (S03E09) work,
so the app's cue pipeline was not at fault.

Fix — the app now reads the container itself, with no new dependency, no WASM, no native code and
no backend:

- `src/player/ass-to-srt.ts` — pure ASS/SSA→SRT converter + SRT parser + `cueAt`. Handles BOM/CRLF,
  dynamic `Format:` order, commas in dialogue, `H:MM:SS.cc`, tag/karaoke/drawing removal,
  `\N`/`\n`/`\h`, overlapping and zero-length events, Persian UTF-8. 21 tests.
- `src/player/mkv-subtitles.ts` — incremental EBML/Matroska scanner (Segment, Tracks, TrackEntry,
  Cluster, BlockGroup, SimpleBlock, Block, BlockDuration, Timestamp), Persian track preference, the
  three lacing schemes, bounded memory, and `CueStream` for incremental packet→cue conversion.
- `src/player/subtitle-sidecar.ts` — fetch + scan, hands cues to the player every ~2 MB.
- `src/player/subtitle-cache.ts` — 5-entry LRU in `localStorage`, so a rewatch is instant.
- `PlayerController` starts the scan when AVPlay reports no text track on an MKV, renders the cues
  through the existing overlay, exposes progress/state/retry.
- `PlayerScreen` shows a `Subtitles · NN%` badge, a one-time toast, and an ASS/SSA-aware subtitle
  menu (Prepare/retry, Choose quality, Close) plus a "Subtitle source" row in Playback info.

Verified against the real CDN (Node, production modules):

| Episode | File | Tracks | Result |
|---|---|---|---|
| S03E10 (141510) 480p | 149 MB | `qad`, `per` | Persian chosen, 388 cues, first 3 cues delivered after 4 s, full scan 132 s |
| S03E11 (142139) 480p | 305 MB | `per`, `mul` | Persian chosen, 637 cues, last cue at 48:49 |

No replacement characters, no out-of-order cues, and the streamed cues equal the final list.
`npm test` 111/111, `tsc --noEmit` clean, build OK.

**Not yet verified on the TV emulator:** the Tizen virtual TV (10.0, `T-samsung`/`t-1126-1`)
rejects the widget with `signature1.xml has got unrecognized root CA certificate` for every Tizen
Studio distributor profile: the old `Tizen Public Distributor Signer` chain (expired 2022, accepted
by the physical TV) and the current `Tizen Studio Partner Signer` chain (valid to 2032, root
`Tizen Studio Partner Root Class`). `cert-svc` stops at `BaseValidator.cpp preStep`, so this is a
trust-store decision, not a chain-building problem. A Samsung (Seller Office) certificate is
required for Samsung TV devices and their emulator; that needs the account login in Certificate
Manager. An extra VM created for a serial-console experiment was removed again; the base images
under `C:\tizen-studio` are untouched.

The physical TV *was* reached later over `sdb` at `192.168.1.102:26101`; 1.1.3 and then 1.1.4 were
installed and launched, with ECP confirming the running package version. See Phase 11.

## Phase 9 — Real TV defect fixes

1. Genre chips overflowed the filter panel → `.genre-rail-host` shrinks (`min-width: 0`) and the
   rail wraps.
2. Video with sound but no picture → AVPlay composites behind the web layer; `html.avplay-mode`
   makes the page transparent while AVPlay owns the screen.
3. Embedded subtitles missing and a bare "0" on screen →
   - `setSelectTrack` was called in `READY` and rejected (`PLAYER_ERROR_INVALID_STATE`); tracks are
     now refreshed after playback starts;
   - `onsubtitlechange(duration, text, type, …)` was parsed as "last string", which is the numeric
     type. Cue text now comes from argument 2 and is cleaned by `src/player/subtitle-text.ts`
     (tested with payloads captured from the TV);
   - this firmware never paints the stream's text track (`subtitle_type: "-1"`), so the app draws
     the cues itself; `setSilentSubtitle(true)` is used only as the off switch because it also
     stops the cue callbacks.

All three were confirmed fixed by the user on the TV: genre chips stay inside the panel, video
appears with sound, and Persian subtitles display correctly on the clean build (no diagnostic code).

## Phase 1 — Analysis

- Read `Promp.md` and the Android sources: screens, models, settings, storage, player, API
  client, OkHttp failover, source/quality handling.
- Confirmed the Android UI strings are English (`res/values/strings.xml`); Persian appears as
  catalogue data. The Tizen UI therefore stays English, with Persian content rendered as-is.
- Probed the live API and recorded exact contracts, pagination, headers and CORS behaviour in
  `.ai/PROJECT_ANALYSIS.md`, `FEATURE_MATRIX.md`, `ARCHITECTURE.md`, `TV_COMPATIBILITY.md`,
  `IMPLEMENTATION_PLAN.md`.

Key findings:

- 30 items per page; movies, series, genres, countries, search and country posters endpoints.
- Sources are `{id, quality, type, url}`; series list items have no sources, episodes do.
- Media URLs are direct HTTP on CDN hosts with range support; probes return `200` and
  `video/x-matroska`.
- Subtitle sidecars return `401`; subtitles are embedded in the media files.
- The API sends **no CORS headers** (important for desktop preview only).

## Phase 2 — Scaffolding

- Vanilla TypeScript + esbuild, target `chrome76`, IIFE bundle, no runtime framework.
- `config.xml` for `tv-samsung`, privileges `internet`, `tv.inputdevice`, `avplay`,
  `<access origin="*">`, `required_version="6.0"`.
- Copied Vazirmatn fonts and logo; generated the 512×512 icon.
- Design system in `src/styles/app.css` (dark/light, TV focus rings, grids, player).

## Phase 3 — Core

- `dom` (safe text-only element factory), `events`, `keys`, `storage`, `settings`, `platform`,
  `toast`, `modal`, `context`, `router`.
- Geometric `FocusManager` over `[data-focusable]` with a scope stack.
- Stack router keeps previous screens mounted and hidden; BACK restores the exact focus.
- Settings persist to `localStorage` and apply immediately.

## Phase 4 — Data

- `models`, defensive `parsers`, `HttpClient` (timeout, abort, mirror failover),
  `CCloudApi`, `favorites`, `watched`, `resume`, lazy `images`.
- All API URL builders mirror the verified paths.

## Phase 5 — UI and player

- Shell, shared components, and screens: catalog, detail, search, favourites, settings, player.
- Player: `PlayerController` state machine, `AvPlayAdapter`, `Html5Adapter`, formatting.
- Quality switching reopens at the same position; resume, watched, retry, next episode.
- Remote colour shortcuts; on-screen keyboard with English/Persian layouts.

## Phase 6 — Tests and live verification

- 48 unit tests across formatting, parsers, models, focus geometry, URL builders, HTTP errors,
  storage, favourites, watched and resume. All pass.
- `tests/integration.live.ts` passes against the live service:
  - 30 movies, 30 series, 50 genres, 85 countries.
  - page 1 adds 30 non-duplicate items.
  - search returns 100 results.
  - series 36031 → 1 season / 2 episodes; episode 379346 → 1 source.
  - stream HEAD → `200 video/x-matroska` (`1080 زیرنویس`).

## Phase 7 — Desktop verification (real data)

Added a preview-only API proxy to `scripts/serve.mjs` because the live API has no CORS headers.
The bundle uses `/__api` only when `window.__CCLOUD_PREVIEW__` is set by the preview server; the
TV build calls the API directly.

Observed in Chromium:

- catalogue rendered 60 live posters (30 + one infinite-scroll page), 50 genre chips, no console
  errors;
- search "avatar" → 11 real results across movies and series;
- detail "Appofeniacs" → 4 streams, real 1080p MKV played (`readyState 4`, duration `1:29:30`);
- BACK from player restored focus to **Play**; BACK from detail restored focus to the **same
  poster card**;
- settings (theme, autoplay) persisted across reload and applied immediately;
- favourite added and listed under Favourites;
- series "Jerax" → 1 season, 2 episodes with sources.

This phase found and fixed a real defect: `h()` never set `tabindex` on non-native focusable
elements (`<article>` poster cards), so `.focus()` silently did nothing. Fixed in
`src/core/dom.ts`; the whole grid now navigates and scrolls correctly.

## Phase 8 — Signing and packaging

- Author certificate: `C:\tizen-studio-data\keystore\author\ccloudtv-author.p12`
  (alias `ccloudtv`, password `Ccloud2026x`).
- Security profile `ccloud-tv`, created with the author certificate; the Tizen CLI attached the
  bundled distributor (`tizen-distributor-signer.p12`) and its generated `.pwd`.
- `tizen package -t wgt -s ccloud-tv -o artifacts -- dist` succeeds.
- `artifacts/CCloud.wgt` — 329,655 bytes; contains `index.html`, `config.xml`,
  `author-signature.xml`, `signature1.xml`, bundle, styles, fonts and icon.

Earlier dead end: adding `public_signer.p12` manually failed with `Invalid file or password`.
It is not the certificate the CLI expects; letting the CLI choose its default distributor is the
supported path.

## Phase 9 — Delivery tooling and docs

- PowerShell scripts: environment check, SSDP discovery, connect, build, package, install,
  launch, log streaming, deploy, clean. All validated except the TV-dependent steps.
- `scripts/serve.mjs` static preview + live-API proxy.
- `README.md`, `INSTALL.md`, `TROUBLESHOOTING.md`, `REPORT.md`, this log.

## Remaining work

1. Connect a TV, enable Developer Mode, install and launch the signed widget.
2. Exercise AVPlay on the target model: startup, seek, quality switch, audio/subtitle track
   selection, speed, buffering/retry, next-episode countdown.
3. Confirm remote key codes on the physical remote (colour keys, media keys, BACK).
4. Replace the development certificate with Samsung's distributor certificate for store
   distribution.
