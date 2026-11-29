# CCloud for Samsung Tizen TV

A native Tizen web application (vanilla TypeScript + Samsung AVPlay) that brings the CCloud
streaming catalogue to Samsung smart TVs. It mirrors the Android client's behaviour against the
same live API: movies, series, seasons/episodes, search, favourites, resume points, watched
marks, and a full remote-driven player.

No framework, no mock data, no placeholder screens. The bundle is ~194 KB and targets
Chromium 76 (Tizen 6.0), the engine on the target Samsung UA50AU8000.

Version 1.1.5 · created by **Hossain Pira** and **Esmaeil Hatami**.

---

## What it does

**Catalogue**

- Movies and Series libraries with the live catalogue (30 items per page, infinite scroll).
- Sort by Newest / Year / IMDb; filter by 50 genres and 85 countries.
- Poster lazy-loading with a concurrency cap, retry and graceful placeholders.
- Mirror failover for the API hosts the Android client also retried.

**Detail**

- Poster beside a justified, auto-direction synopsis card (`dir="auto"` handles Persian text).
- Every other field — title, type, year, duration, IMDb, rating, genres, countries, age rating
  and stream count — lives in the Details card below, so the top of the screen carries only the
  synopsis.
- Per-quality stream list (1080/720/480/dubbed/subtitled/trailer) using the real source URLs.
- Favourite toggle and a resume indicator when a position is stored.
- Seasons and episodes, per-episode sources, watched marks, next-episode chain.

**Search**

- On-screen TV keyboard with English and Persian layouts, plus direct USB-keyboard input.
- Real catalogue search across movies and series, with poster results.

**Player**

- Samsung AVPlay on TV; an HTML5 `<video>` adapter for desktop verification.
- Play/pause, ±10/15/30 s seek (configurable), progress bar, duration, buffering state.
- **Timeline scrubbing**, separate from the fixed seek step: press ↑ to show the controls,
  ↑ again to focus the timeline, then ←/→ preview a position (step = runtime ÷ 300, clamped to
  5–30 s), OK jumps there, BACK leaves scrub mode and returns focus to the controls.
- Quality switching reopens the same title at the current position.
- Audio and subtitle track menus from AVPlay's track list; subtitle on/off.
- **ASS/SSA subtitles work even though AVPlay hides them.** When a Matroska episode reports no
  usable text track, the app reads the container's index (`SeekHead`/`Tracks`/`Cues`), anchors at
  the cluster for the current playhead and reads only forward from there. Cues appear in about a
  second or two, forward seeks jump to the indexed cluster instead of rescanning from byte 0, and
  the cache keeps partly scanned ranges safe to reuse. The ASS/SSA→SRT conversion and the overlay
  are unchanged. If the CDN rejects HTTP Range or the file has no usable index, the original
  sequential scan remains as a rate-limited fallback.
- **Subtitles survive seeking (1.1.5).** A seek re-anchors the scanner, the new region's cues are
  delivered as soon as the scan round ends, and a seek issued while the scanner is still starting is
  applied instead of being dropped. If this firmware skips `onbufferingcomplete` after a seek, a
  playhead that keeps moving is enough to resume scanning; a stale cue is cleared immediately on
  seek. The anchor is bounded to 30 s behind the playhead, so a subtitle track that only marks the
  blocks it contains cannot send the scan minutes backwards, and a seek that lands while a read is
  in flight discards that round instead of re-reading the region the user just left. See `REPORT.md`
  §5 items 10–11 for the root causes.
- Speed 1× / 2× / 4× / 8× (the rates AVPlay supports).
- Resume points, watched marks, retry with a 3-second auto-retry countdown.
- Next-episode prompt/auto-advance with a countdown.
- Remote colour shortcuts: red quality, green audio, yellow subtitles, blue speed.

**App shell**

- Sidebar + content focus model with geometric navigation, one focus manager for both.
- Screen-stack router: BACK returns to the exact previous screen *and* the exact previous focus.
- Content below the last control (the About card, notes, card tails) stays reachable: when no
  focusable element lies further down, the page itself pages by ~60 % of the viewport, and the
  fixed sidebar is excluded from vertical navigation inside a scrolling page.
- Every pushed screen opens at its own top, so detail always starts on the poster/synopsis row.
- Modal scope stack (menus, confirms, country picker) with BACK closing only the modal.
- Settings apply immediately and persist: theme, primary/accent colour, subtitle size/colour/
  background/opacity/border, seek step, autoplay next, font (system/Vazirmatn), reduce motion.
- Clear watched history and reset settings, both confirmed.
- **Real connectivity status**: a HEAD probe to the live API every 15 s while online and every
  5 s while offline, plus hints from real API traffic. A gateway error (5xx), timeout or
  transport failure reads Offline even when the Wi-Fi link is still up. Settings → Connection
  shows the status with a "Check now" button.
- Per-screen error panels with retry and safe failure on bad payloads.

---

## Requirements

| Tool | Version used | Notes |
| --- | --- | --- |
| Node.js | 20.20.2 | 18+ works; used only for build/test tooling |
| npm | 10.8.2 | |
| Tizen Studio | CLI 2.5.25 | `tizen` + `sdb` on the machine that packages/deploys |
| TV | Tizen 6.0 | Target: Samsung UA50AU8000UXTW (2021, Tizen 6.0) |

---

## Quick start

```powershell
npm install

# Type-check, 151 unit tests, production build
npm run verify

# Desktop preview against the live API (HTML5 player)
npm run serve
# open http://127.0.0.1:4173/
```

Package and deploy:

```powershell
npm run check:env                  # verifies Node, Tizen CLI, sdb, certificate, profile
npm run package                    # build + sign -> artifacts\CCloud.wgt

powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Connect
powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1 -SkipBuild
```

Full instructions: [INSTALL.md](INSTALL.md). Failure modes: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

---

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run build` | Bundle `src/` into `dist/` with esbuild (`chrome76` target) |
| `npm run watch` | Rebuild on change (also re-copies HTML/CSS/assets/config) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | 151 unit tests (`node:test` + `tsx`) |
| `npm run test:integration` | Live API/stream verification (needs internet) |
| `npm run verify` | typecheck + tests + build |
| `npm run serve` | Desktop preview at `http://127.0.0.1:4173` |
| `npm run package` | `scripts\package.ps1`: build, sign, verify artifact |
| `npm run deploy` | `scripts\deploy.ps1`: package, install, launch |
| `npm run check:env` | Environment report |

PowerShell helpers in `scripts\`: `check-environment`, `discover-tv`, `connect-tv`, `build`,
`package`, `install`, `launch`, `logs`, `deploy`, `clean`.

### Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `TIZEN_STUDIO` | `C:\tizen-studio` | every PowerShell script |
| `TIZEN_PROFILE` | `ccloud-tv` | package/install |
| `CCLOUD_AUTHOR_CERT` | `C:\tizen-studio-data\keystore\author\ccloudtv-author.p12` | package |
| `CCLOUD_AUTHOR_PASSWORD` | prompted once | package |
| `TV_IP` | last connected device | connect/install/launch |

---

## Project layout

```
src/
  core/        dom, events, keys, storage, focus, router, modal, settings, platform, toast
  data/        models, parsers, HTTP client, CCloud API, favourites, watched, resume, images
  player/      player controller, AVPlay adapter, HTML5 adapter, formatting, types
  ui/          shell, shared components, screens (catalog, detail, search, favorites, settings, player)
  styles/      app.css design system (dark/light, TV-safe focus rings)
  index.html   widget shell + boot layer
  main.ts      bootstrap, routes, global key handling, onboarding
config.xml     Tizen widget manifest (tv-samsung, privileges, <access origin="*">)
scripts/       esbuild build, preview server, PowerShell delivery workflow
tests/         unit tests + live integration script
```

Runtime flow: `main.ts` boots services → `Shell` + `Router` + `FocusManager` → screens render
into a shared scroll host. The router keeps previous screens mounted and hidden; BACK pops one
screen and the focus scope stack restores the previous element. Only the top scope is navigable.

---

## Verification performed

On 20–26 November 2026, on this machine:

- `npm run verify` - typecheck clean, **168/168 unit tests pass**, production build succeeds.
- `npm run test:integration` against the live service:
  - 30 movies and 30 series on page 0, page 1 adds 30 non-duplicate items.
  - 50 genres, 85 countries.
  - search returns 100 results.
  - series 36031 → 1 season / 2 episodes; episode 379346 → 1 source.
  - stream HEAD → `200 video/x-matroska` for a `1080 زیرنویس` source.
- Desktop (Chromium via the in-app browser, `npm run serve`):
  - catalogue rendered 60 live posters; 50 genre chips; no console errors.
  - search "avatar" → 11 real results (movies + series).
  - detail for "Appofeniacs" → 4 streams; player opened the real 1080p MKV and advanced
    (`readyState 4`, duration `1:29:30`).
  - BACK from player → detail restored focus to **Play**; BACK again → catalogue restored focus
    to the **same poster card**.
  - settings changed theme/autoplay, persisted across reload; favourite added and shown under
    Favourites; series detail showed a season and episodes.
  - detail layout: top row contains only the poster (340×505) and the synopsis card, which fills
    the rest of the row (1182 px) and is exactly as tall as the poster; the card heading is
    «خلاصه» on the right, the story is right-to-left and justified at 20 px, starts at the top of
    the card, and the card itself is translucent (`rgba(11,16,26,0.58)` + 10 px backdrop blur) so
    the artwork shows through. All metadata rows are in the Details card below, aligned to the
    same left and right edges; no horizontal overflow.
  - synopsis source: the API's `description` is a Persian metadata sheet, not a plot. The app now
    parses it (`src/data/description.ts`), shows only «خلاصه داستان / خلاصه سریال» in the synopsis
    card, and moves original title, Persian title, language, age rating, director, cast, network,
    status and episode count into the Details card. The same extraction feeds the home hero and
    the favourites cards.
  - icons: every inline SVG keeps the `.icon` class and explicit 22 px attributes. The sidebar nav
    icons had been built with only `nav-icon`, so they had no width/height (107×107 in the preview,
    collapsed on the TV); they now measure 22×22.
  - About paging: from the last setting ("Reset all settings"), ↓ paged 648 → 1296 → 1944 → 2234
    (the maximum) and left the whole About card, including its last limitation, inside the
    viewport. Focus stayed on the settings content instead of jumping into the fixed sidebar.
  - detail opens at `scrollTop: 0` on a simulated 1920×1080 screen, so the top of the page is the
    poster/synopsis row rather than the action buttons.
  - timeline scrubbing: ↑ from the hidden controls shows them, ↑ again focuses the timeline,
    three → presses moved the preview exactly 3 × 7,100 ms on a 35:29 title (not the 10 s seek
    step), OK committed the position to the video (`currentTime` matched the preview), and BACK
    cancelled scrub mode, returned focus to the play button and kept the player open.
  - connectivity: with the preview server stopped the probe receives a 502 gateway response and
    the status leaves Online (unit tests cover transport failure, timeout and 5xx paths).
- Packaging: `artifacts\CCloud.wgt` signed with the author certificate and the bundled distributor
  certificate; archive contains `index.html`, `config.xml`, `author-signature.xml`,
  `signature1.xml` and `LICENSE`.

**ASS/SSA subtitle pipeline (1.1.3), run against the live CDN on 26 November 2026:** the production
modules (`subtitle-sidecar` → `mkv-subtitles` → `ass-to-srt`) extracted Persian cues from the real
480p files of episodes 141510 (149 MB, 388 cues, first cues after 4 s, complete in 132 s) and
142139 (305 MB, 637 cues, last cue at 48:49) with no replacement characters and no out-of-order
cues. Track languages and the chosen track were reported by the scanner (`per` won over `qad`/`mul`).

**Adaptive background scanner (1.1.4), run against the same live URLs on 26 November 2026:** the
production `AdaptiveSubtitleScanner` was driven by `scripts/subtitle-scan-bench.ts` with the real
configuration (one request at a time, 256 KB ranges, 128 KB/s playing, 512 KB/s paused, three-minute
lookahead). Both files advertise `Accept-Ranges: bytes`, answer `206` with exact `Content-Range`,
ETag and Last-Modified, and store `Cues` at the end (`SeekHead` → 1,115 points for 141510, 2,168 for
142139).

| Episode | File | First cue | Initial window | Full session | Seek to 5:00 | Cache restart |
|---|---|---|---|---|---|---|
| S03E10 | 142.02 MB | 1.33 s | 349 KB / 4 requests | 2.34 MB / 12 requests (1.65 %) | new cluster at byte 45,976,066, 1 ms | 1 request, `cacheHit` |
| S03E11 | 290.95 MB | 1.94 s | 885 KB / 6 requests | 2.86 MB / 14 requests (0.98 %) | new cluster at byte 42,411,324, 0 ms | 1 request, 50 ms |

The baseline before this change was the whole file in one second download (132 s for S03E10 and
roughly 4–5 minutes for S03E11). The scanner never opened a second concurrent request and never
restarted from byte 0 after a seek. `npm test` 151/151 at that build.

**Seeking fix (1.1.5), verified off-device on 29 November 2026:** the defect and its causes are
described in `REPORT.md` §5 items 10–11. The regression suite drives the real `PlayerController`, the
real `AdaptiveSubtitleScanner` and a fake AVPlay over a synthetic MKV: initial playback, a forward
seek, a backward seek, repeated rapid seeks, a seek during scanner startup, a firmware that never
sends `onbufferingcomplete`, a sparse subtitle index, and a seek that lands while a read is still in
flight. `npm test` **168/168**, `tsc --noEmit` clean, build and signed package OK
(`artifacts/CCloud.wgt`, version 1.1.5, build `2026-11-29-3`). The suite also asserts that a scan
round ends by delivering the cues it parsed (previously they waited in a batch that never flushed),
that a duration-bearing packet is emitted at once instead of waiting for the next dialogue, and that
a seek near the end of the file still yields the final cue. The production bundle was then run in a
desktop browser on the TV player path (`npm run serve`, `?harness=1`) against the real 480p file:
cues appeared after forward, far-forward, backward and rapid seeks, stayed in sync during playback,
and the video was never restarted (`REPORT.md` §3.1e).
**The TV was not reachable for this session** (no SSDP response, the last known address
`192.168.1.102` did not answer, and the ECP/sdb ports were closed), so 1.1.5 is not installed yet;
on-device confirmation remains outstanding and the last installed build was 1.1.4.

**Performed on hardware:** installation and launch of **1.1.4** on the UA50AU8000UXTW over `sdb`
at `192.168.1.102:26101`; Samsung ECP reports
`{"id":"ccloudtv01.ccloud","name":"CCloud","running":true,"version":"1.1.4","visible":true}`.
Earlier device sessions confirmed catalogue browsing, AVPlay playback (1080p H.264/AAC MKV with
picture and sound) and embedded subtitles; the 1.1.3 build was installed and launched the same way.
Settings → About and the sidebar footer carry the same version string, so the running build can be
identified without guessing. The adaptive scanner's byte and timing numbers above come from the
production modules on the PC against the real CDN; this TV exposes no shell/`dlog`/`appcmd`, so its
own Range responses and on-screen scan timing were not independently logged. See
[REPORT.md](REPORT.md) §3.2 and §4.

---

## Known limitations

- **Embedded text subtitles are drawn by the app.** On this firmware AVPlay reports the text track
  and delivers every cue through `onsubtitlechange`, but its own renderer paints nothing for these
  files (`subtitle_type: "-1"`). The app therefore renders the cues in its overlay, so the subtitle
  appearance settings really apply. Bitmap tracks (PGS/VobSub) stay with the TV renderer.
- **ASS/SSA episodes use HTTP Range reads, with a full-scan fallback.** AVPlay does not expose those
  tracks, so the app reads the Matroska index and only the part of the file around the playhead
  (measured at 0.98–1.65 % of the two sample episodes for a start + seek + rewind session). If the
  CDN answers a `Range` request with `200`, hides `Content-Range`, or the file has no usable `Cues`,
  the app falls back to the original sequential scan, throttled to keep AVPlay first. The indexed
  badge shows real kilobytes and an indeterminate sweep, not a made-up full-file percentage; the
  subtitle menu shows bytes and request count.
- **Speed is limited to 1×/2×/4×/8×** because those are the rates AVPlay accepts.
- **The live API has no CORS headers.** Tizen widgets reach it through `<access origin="*">`;
  browsers cannot. `npm run serve` proxies the live API through `/__api` for desktop preview
  only. No data is generated locally.
- **Desktop preview uses the HTML5 player**, so AVPlay-specific behaviour can only be confirmed
  on a TV.
- **HTTP media on some CDN hosts**: playback depends on the TV accepting the stream; the app
  surfaces AVPlay errors instead of hiding them.
- The packaged app is signed for **sideloading**. It is not a Samsung Store submission and the
  bundled distributor certificate is the SDK public signer.

---

## Documentation

- [INSTALL.md](INSTALL.md) — Tizen Studio, certificate/profile, TV developer mode, install/launch.
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — connection, signing, playback and packaging failures.
- [REPORT.md](REPORT.md) — final delivery report and honest test disclosure.
- `.ai/` — project analysis, feature matrix, architecture, TV compatibility, implementation plan,
  progress log.
