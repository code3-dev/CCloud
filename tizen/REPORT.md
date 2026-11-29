# Final delivery report

**Project:** CCloud for Samsung Tizen TV
**Workspace:** `D:\MyApps\CCloud-Tizen`
**Date:** 26 November 2026
**Target device:** Samsung UA50AU8000UXTW — Tizen 6.0 / Chromium 76
**Status:** feature-complete; 1.1.4 built, tested, signed, packaged, installed and launched on the
target TV (`192.168.1.102:26101`, UA50AU8000UXTW) over `sdb`. 1.1.5 adds the seek fixes described in
§5 items 10–11; it is built, signed (`artifacts/CCloud.wgt`, build `2026-11-29-3`) and passes the
full build and the 168-test suite, but the TV was **not reachable** from this machine during this
session (nothing answered SSDP, the last known address did not respond and ports 8001/26101 were
closed), so it was not installed and on-device confirmation is outstanding. The adaptive scanner's
byte/timing measurements below come from the production modules against the live CDN, including the
TV player path driven through a browser harness (§3.1e).

---

## 1. Summary

A complete Tizen web application that ports the Android CCloud streaming client to Samsung TVs
using vanilla TypeScript, HTML/CSS and Samsung AVPlay. It talks to the same live API, renders the
real catalogue, plays the real stream URLs, and persists settings, favourites, watched marks and
resume positions locally.

There is no mock catalogue, no fake player and no inert control. Every screen calls the live
service; every player control maps to an AVPlay or HTML5 capability; every unsupported platform
feature is documented rather than simulated.

Deliverables:

| Artifact | Path |
| --- | --- |
| Source | `src/` |
| Widget manifest | `config.xml` |
| Production bundle | `dist/` |
| Signed installable | `artifacts/CCloud.wgt` (354,494 bytes, version 1.1.5, build `2026-11-29-3`) |
| Artifact SHA-256 | `0F168690ADCA60B2AA72BB8701891E1224238EBB212CA21E31E8F24AD3F870D6` (the signature makes the digest change on every re-sign) |
| Licensing | `LICENSE` (proprietary, creators listed) and `src/assets/fonts/OFL.txt` (Vazirmatn) |
| Build/tests | `scripts/build.mjs`, `tests/` |
| Delivery workflow | `scripts/*.ps1` |
| Documentation | `README.md`, `INSTALL.md`, `TROUBLESHOOTING.md`, `.ai/` |

---

## 2. Requirements coverage

| Requirement | Result |
| --- | --- |
| Real catalogue, no mock/placeholder data | Live API for movies, series, search, genres, countries, seasons, streams |
| Full movie/series browsing | Sort, genre/country filters, infinite paging, detail with metadata and sources |
| Search | On-screen keyboard (EN/FA), USB keyboard, live results |
| Favourites, resume, watched | Persisted in `localStorage`, restored on launch |
| Settings | Theme, colours, subtitle appearance, seek step, autoplay, font, reduced motion; applied instantly and persisted |
| Player | AVPlay on TV, HTML5 on desktop; quality/audio/subtitle/speed, seek, resume, retry, next episode |
| Samsung remote | Central geometric focus over `[data-focusable]`; colour and media keys; BACK stack |
| BACK behaviour | Modal → router stack → exit confirm; exact previous focus restored |
| Error handling | Timeouts, HTTP/parse errors, offline banner, retry panels, AVPlay error overlay |
| Persistence | Namespaced `localStorage` with corruption-safe reads |
| Signed `.wgt` | Signed with author + bundled distributor certificates |
| Reproducible Windows workflow | PowerShell scripts for check/discover/connect/build/package/install/launch/logs/deploy |
| Tests | 168 unit tests + live integration script |
| Documentation | README, install guide, troubleshooting, analysis docs, this report |
| Target compatibility | `chrome76` bundle; Tizen 6.0 manifest; no optional chaining/nullish coalescing in output |
| No changes to Android repo | Read-only clone at `D:\MyApps\_ccloud-android`; never modified |
| Publication | Sources committed under `tizen/` on a fork (`esmailh/CCloud`) and offered to `code3-dev/CCloud` as a pull request; the available account has no push access to the upstream repository |

---

## 3. Verification evidence

### 3.1 Static and unit

```
npm run verify
```

- `tsc --noEmit`: clean.
- Unit tests: **168 passed, 0 failed** (the Range/index/seek suites cover Range validation, the MKV
  index, anchor selection and its backtrack bound, seek behaviour including a read in flight across
  a seek, the sequential fallback, the v2 cache and the controller/scanner seek path; the rest cover
  ASS/SSA conversion, MKV extraction, the player/UI core and the live API contracts).
- Build: `dist/` produced; `app.js` well under the previous size budget.
- Output check: 0 occurrences of `?.` and `??` (Chrome 76 target).

Coverage adds: `parseContentRange` and every `HttpRangeSource` rejection path (200, missing
`Content-Range`, wrong start, short/oversized body, 416), single-flight enforcement and the
leaky-bucket rate, synthetic Matroska files with `SeekHead`/`Info`/`Tracks`/`Cues`, anchor choice at
and before the target across tracks, cache v2 round-trip/merge/legacy compatibility, an adaptive
scanner run that proves a seek does not read byte 0 again, an unsupported-Range fallback trigger,
and cached-cue startup with only the validator probe.

Coverage: time formatting, URL builders, parsers (defensive shapes, unsafe URL rejection), source
ordering/classification, focus geometry (including a regression for a full-width seek bar above a
control row), HTTP error mapping, storage corruption, favourites, watched, resume, AVPlay subtitle
cue extraction/cleanup (payloads captured from the TV), timeline scrub math, connectivity
probing with transport failure, timeout, 404 and 5xx cases, ASS/SSA→SRT conversion (BOM, CRLF,
comma-safe dialogue, dynamic `Format:` order, karaoke/tag/drawing removal, malformed times,
overlaps, Persian UTF-8, 5000-event files) and the Matroska subtitle scanner (chunk boundaries,
lacing, `BlockDuration`, Persian track choice, incremental cue delivery).

### 3.1b Embedded ASS/SSA extraction against the real CDN

The production modules were run against the API's real stream URLs (Node 20, same `fetch` +
`ReadableStream` API the widget uses):

| Episode | File | Tracks found | Result |
|---|---|---|---|
| S03E10 (141510) 480p | 149 MB | `S_TEXT/ASS` `qad`, `per` | Persian track chosen, 388 cues, first 3 cues in 4 s, complete in 132 s |
| S03E11 (142139) 480p | 305 MB | `S_TEXT/ASS` `per`, `mul` | Persian track chosen, 637 cues, last cue at 48:49 |

No `U+FFFD` characters, cues in ascending order, and the cues handed to the player during the scan
are identical to the final cached list. The video host returns no `Access-Control-Allow-Origin`,
which is why the scan runs in the widget (cross-origin reads work there, as they already do for the
API) and not in the desktop preview.

### 3.1c Adaptive scanner against the real CDN (1.1.4)

`scripts/subtitle-scan-bench.ts` drives the production `AdaptiveSubtitleScanner` (Node's `fetch`
sends the same Range requests; the widget path differs only in not being subject to CORS):

| Episode | File | First cue | Initial window | Session (start + seek + rewind) | Seek to 5:00 | Cache restart |
|---|---|---|---|---|---|---|
| S03E10 | 142.02 MB | 1.33 s | 349 KB / 4 requests | 2.34 MB / 12 requests (1.65 %) | byte 45,976,066 in 1 ms | 1 request, `cacheHit` |
| S03E11 | 290.95 MB | 1.94 s | 885 KB / 6 requests | 2.86 MB / 14 requests (0.98 %) | byte 42,411,324 in 0 ms | 1 request, 50 ms |

Both hosts returned `206`, exact `Content-Range`, `Accept-Ranges: bytes`, ETag and Last-Modified.
The scanner's own request log shows no overlapping reads and no request starting at byte 0 after a
seek. The 1.1.3 baseline was the complete file in a second download (132 s / ~4–5 minutes).

### 3.1d Seek regression suite (1.1.5)

`tests/player-seek.test.ts` instantiates the real `PlayerController` with the real adaptive scanner
and a fake AVPlay that reproduces this firmware's event behaviour (a seek always emits
`onbufferingstart`; `onbufferingcomplete` is optional). The transport is a validated HTTP Range
server over a synthetic Matroska file whose `Cues` point at every cluster. Four tests:

1. start → subtitles → forward seek → subtitles → backward seek → the earlier region's subtitles;
2. a forward seek when `onbufferingcomplete` is never sent;
3. three rapid seeks, only the last target must win;
4. a seek issued while the scanner handle is still being created.

`tests/adaptive-subtitles.test.ts` adds scanner-level tests: cues parsed after a seek are delivered
even with a frozen clock (only the end-of-round flush can do it), scanning continues while the
reported state stays `buffering`, the last of several rapid seeks is honoured, a seek near EOF still
yields the final cue, a sparse subtitle index cannot make the scanner re-read the same cluster, and a
seek that lands while a read is in flight discards the stale window (the transport holds the read
open so the race is deterministic). These tests failed against 1.1.4 and pass now; the same failure
was reproduced first with `scripts/repro-controller.ts`, and the last two were reproduced against
the 1.1.5 working tree before their fix.

### 3.1e The TV player path in a desktop browser (29 November 2026)

To exercise the real bundle against the real CDN without the TV, `scripts/serve.mjs` can open the
page with `?harness=1`. It then injects `scripts/harness/preview-avplay.js`: a fake
`window.webapis.avplay` that drives the unmodified `AvPlayAdapter` and deliberately reproduces the
firmware quirk from item 10 (a seek during playback raises `onbufferingstart` and never
`onbufferingcomplete`, while the playhead keeps moving; a seek while paused stays paused). A
same-origin `/__stream` proxy forwards the scanner's `Range` requests to the real file so the
production scanner validates real `Content-Range` headers. Nothing in `dist/` or the widget changes:
the file is only served when the query flag is present.

Run on the reported episode (S03E10, 480p, track 4 `per`), pausing before each seek so the scanner
works at the paused rate:

| Action | Playhead | Overlay text | Note |
| --- | --- | --- | --- |
| forward seek | 290.455 s | `!پنجه باد` | first read `bytes=44257874-…`, no repeated range |
| far forward seek | 1,269.063 s | `!ای تخم حروم` | first read `bytes=135479257-…` (bounded anchor) |
| backward seek | 17.874 s | `ماه بالا` | first read `bytes=7013012-…`, not byte 0 |
| two seeks in one tick (120.4 s then 132.0 s) | 131.822 s | `:قسمت دهم` | only the last target's cue, no stale line |
| cue from 120.6 s to 132 s | 120.650 s | the episode's credit line | old cue cleared within one sample (200 ms) |
| resume after seek | 301.3 → 309.1 s | `!گرفتمش`, `!خیلی سریعه! ولی خوب نیست`, `...خانم کانرو`, `می‌خواد کاری بکنه؟!`, `!ولی مشکلی ندارم` | cue changes match the packet timestamps |
| near the end | 1,419 → 1,430 s | `!خیلی خوشمزه‌ان`, `. . .در قسمت نهایی`, `«.پیوندی متصل: بامداد و اولین نور»`, `!راه نداره بذاریم شیاطین راه خودشون رو برن`, `.درسته`, `!بیاید بترکونیم` | six cues in packet order; the parsed list continues to `ادامه دارد` at 1433.7 s |

The harness's event log showed one `open` for the whole session (the video was never restarted), one
seek per click, and no duplicate Range offset except across the deliberately repeated clicks. On
this network the first cue after a paused seek arrived in 5.8–12 s, with reads spaced ~1.1 s apart
(256 KB at the configured 512 KB/s paused rate plus the CDN round trip); the delay is throughput,
not a stalled scan, and it shrinks with the 1 MB seek burst when the app is playing.

This is not a substitute for the TV: it proves the production scanner, parser, cue stream and overlay
against the real file, but it cannot prove AVPlay's own event timing on the device. TV confirmation
remains outstanding (§3.2).

### 3.2 Real TV (Samsung UA50AU8000UXTW, Tizen 6.0)

Device reached over `sdb` at `192.168.1.102:26101`:

```
tizen install -n artifacts\CCloud.wgt                            # exit 0
tizen run -p ccloudtv01.ccloud                                   # launched pid, exit 0
GET http://192.168.1.102:8001/api/v2/applications/ccloudtv01.ccloud
-> {"id":"ccloudtv01.ccloud","name":"CCloud","running":true,"version":"1.1.4","visible":true}
```

Verified on the device (recorded against 1.1.3/1.1.4; 1.1.5 could not be installed because the TV was unreachable):

- Signed 1.1.4 widget installs and launches (repeatable across rebuilds).
- Live catalogue loads from the real API; a 1080p MKV plays with picture and sound.
- Genre filter chips stay inside the filter panel.
- Subtitles: the text track is auto-selected in the PLAYING state and the app overlay shows the
  stream's Persian cues. Cue text, track list and overlay state were captured from earlier builds;
  the final (non-diagnostic) builds were confirmed visually on the TV — Persian cues display
  correctly, in sync, and are drawn once.
- Exposed player state, track metadata and cue traffic were read from the device on earlier builds
  (see `.ai/TV_COMPATIBILITY.md`).

1.1.4 is installed and running. The adaptive scanner's byte/timing measurements in §3.1c were made
with the same modules on the PC because this TV exposes no shell, `dlog` or `appcmd`; claiming an
on-device stopwatch reading would be dishonest. On-TV visual confirmation of the new badge and menu
copy is the user's to report.

**1.1.5 install attempt (29 November 2026):** not performed because the TV could not be reached from
the machine used for this work. The PC's active interfaces were `10.192.164.133` and
`172.16.255.46`; SSDP discovery found no Samsung device, the last known address
`192.168.1.102:26101` timed out (no route to that subnet), and TCP scans of the local subnets for the
ECP (`8001`) and sdb (`26101`) ports found nothing. The signed 1.1.5 widget is ready at
`artifacts/CCloud.wgt`; installing it when the TV is back on the same network is the remaining step.

Checklist for that run (all against a 480p `S_TEXT/ASS` episode, e.g. S03E10): subtitles visible at
00:00; play to ~00:30 then seek to 05:00, 30:00; seek back to 02:00 and to 00:10; three rapid seeks
in a row; seek to within two minutes of the end; pause/resume after a seek; then let playback
continue and confirm cues keep appearing as the scanner reads ahead. Expected: the correct line for
each position, no line left over from the previous region, video never restarts, and Settings →
Playback info reports a small number of Range requests that grows only as playback advances. Repeat
the same file a second time to confirm cues come from the cache immediately.

### 3.3 Live service

```
npm run test:integration
```

```
movies: 30 items on page 0
series: 30 items on page 0
genres: 50; countries: 85
pagination: page 1 returned 30 new items
search("به"): 100 results
series 36031: 1 seasons, 2 episodes
episode 379346: 1 sources
stream: 200 video/x-matroska · 1080 زیرنویس
All live checks passed.
```

### 3.4 Desktop UI and playback (Chromium)

Executed through the in-app browser against `npm run serve`, which proxies the live API because
the service sends no CORS headers.

- Catalogue: 60 live posters rendered (page 0 + one infinite-scroll page), 50 genre chips,
  0 console errors.
- Search: typed `avatar` on the on-screen keyboard → **11 real results** (movies and series).
- Detail: `Appofeniacs` → 4 streams (`1080/720/480 زیرنویس`, `تیزر`).
- Playback: the real 1080p MKV opened in the HTML5 adapter and advanced —
  `readyState 4`, duration `1:29:30`, `currentTime` increasing.
- BACK: player → detail restored focus to **Play**; detail → catalogue restored focus to the
  **same poster card**. Confirmed by reading `document.activeElement`.
- Settings: switched to light theme and turned autoplay off; both applied immediately,
  persisted in `ccloud.settings.v1`, and survived a reload.
- Favourites: added a title, button changed to "In favourites", entry appeared under Favourites,
  persisted in `ccloud.favorites.v1`.
- Series: `Jerax` → 1 season, 2 episodes with sources.

### 3.5 Packaging

```
powershell -ExecutionPolicy Bypass -File scripts\package.ps1
```

```
Signed widget: ...\artifacts\CCloud.wgt (329,655 bytes)
Contents OK: 10 files, distributor signature: True
```

Archive contents: `app.js`, `assets/fonts/*`, `assets/img/logo.png`, `author-signature.xml`,
`config.xml`, `icon.png`, `index.html`, `signature1.xml`, `styles/app.css`.

Toolchain: Tizen CLI 2.5.25, sdb 4.2.36, JDK shipped with Tizen Studio.

---

## 4. Not verified (explicit)

A real UA50AU8000 was connected and used for install, launch, catalogue browsing, playback and
subtitles (section 3.2). The following are still unproven on hardware:

- the Tizen TV **emulator** — it demands a Samsung distributor certificate that the SDK rejects
  (`signature1.xml has got unrecognized root CA certificate`), so the TV Web Simulator and the real
  TV were used instead;
- the ASS/SSA extraction path on TV hardware: the converter, MKV scanner and progressive delivery
  were run against the live CDN with the production modules, but not yet inside the TV's web
  runtime (the TV is unreachable and the emulator rejects the SDK's distributor certificate);
- seek, quality switching, audio-track switching, speed and the retry path driven by AVPlay error
  codes on a real network;
- physical remote key delivery for colour/media keys and BACK (10009) — the app's key map is
  implemented and unit-tested, but the remote was not exercised by the agent;
- rendering performance, memory and long-session stability on the TV's Chromium 76;
- formats other than the 1080p H.264/AAC MKV used for the device tests.

The TV also exposes no shell, log or Web Inspector on this firmware (`sdb shell` returns nothing,
`log_enable:disabled`), so on-device evidence was gathered by having the app report its own AVPlay
state over the LAN and reading the captured values.

---

## 5. Defects found and fixed during verification

1. **Non-native focusable elements could not take focus.** `h()` only set `tabindex` when the
   element's default `tabIndex` was `0`; for `<article>` poster cards the default is `-1`, so the
   attribute was never written and `.focus()` silently failed. Result: navigation moved logically
   but the visual focus stayed behind. Fixed in `src/core/dom.ts` by always setting
   `tabIndex = -1` for `focusable: true` controls. Verified by walking the poster grid.
2. **Preview proxy truncated compressed responses.** Forwarding the upstream `content-length`
   after Node decompressed the body caused `ERR_EMPTY_RESPONSE` for the genre endpoint. Fixed by
   letting Node use chunked encoding.
3. **Certificate password with `!`.** `CCloud2026!` was mangled by PowerShell and produced
   "keystore password was incorrect". Regenerated with an alphanumeric password.
4. **Distributor certificate dead end.** Adding `public_signer.p12` manually is rejected by the
   CLI. The supported path is to omit `-d` and let `security-profiles add` attach its bundled
   distributor and generated password file. The `ccloud-tv` profile (author certificate + SDK
   distributor) is the one that installs on the retail TV.

Defects reported by the user on the real TV and fixed:

5. **Genre chips overflowed the filter panel.** `.genre-rail-host` was a flex child without
   `min-width: 0`, so the `nowrap` chip rail sized itself to its content and spilled past the
   panel border. The host now shrinks and the rail wraps, which is the only workable layout on a TV
   where there is no pointer to drag a horizontal scroller.
6. **Video with sound but no picture.** AVPlay composites the decoded picture on a plane *behind*
   the web layer, so the app's opaque backgrounds hid it while audio kept playing. While the AVPlay
   adapter owns the screen, `html.avplay-mode` now makes the whole web chain transparent; the HTML5
   fallback keeps its opaque background.
7. **Embedded subtitles never appeared, and the overlay showed a bare "0".** Two separate causes,
   both proven on the device:
   - the track was selected while AVPlay was still `READY`, which the firmware rejects with
     `InvalidStateError: PLAYER_ERROR_INVALID_STATE`; the track list is now refreshed after
     playback starts, because `setSelectTrack` is only accepted in `PLAYING`/`PAUSED`;
   - `onsubtitlechange(duration, text, type, …)` was parsed by taking the *last* string argument,
     which is the numeric `type` ("0"). Cue text is now taken from the documented position and
     cleaned of markup, NUL terminators and ASS override blocks.

   This TV never paints the stream's text track itself (`subtitle_type: "-1"`), so the app draws
   the cues in its overlay, where the subtitle appearance settings now genuinely apply.

8. **Episodes with only ASS/SSA text tracks had no subtitles at all (1.1.3).** AVPlay hides
   `S_TEXT/ASS` tracks: `getTotalTrackInfo()` returns only VIDEO/AUDIO and any guessed text index
   fails with `PLAYER_ERROR_INVALID_PARAMETER`. `S_TEXT/UTF8` episodes of the same series work, so
   the cue pipeline was fine. The app now reads the Matroska container itself, converts each ASS/SSA
   dialogue line to SRT with a pure-TypeScript converter, and draws the cues through the same
   overlay. Cues are delivered progressively (first ones after ~4 s), cached per URL, and the
   subtitle menu reports progress and can retry. See `.ai/TV_COMPATIBILITY.md` for the measured
   track data and the costs.

9. **The ASS/SSA fallback downloaded the whole file a second time (1.1.4).** The fix in item 8 was
   correct but expensive: 149–305 MB per episode, independent of where the user actually watched.
   The scanner now reads the Matroska index once, maps the playhead to the cluster that carries its
   cue, and reads forward only to the configured lookahead. All movement is sequential and
   single-flight; a seek cancels the obsolete request and anchors at the indexed cluster instead of
   restarting at byte 0. Partial scans are cached with their covered time ranges and the CDN
   validators, so a rewatch starts from the cache and only fills gaps. The old sequential scan
   remains as a throttled fallback when Range or the index is unusable.

   Measured with the production modules against the real URLs on 26 November 2026:

   | Episode | File | First cue | Initial window | Session total | Seek to 5:00 | Cache restart |
   |---|---|---|---|---|---|---|
   | S03E10 (141510) | 142.02 MB | 1.33 s | 349 KB / 4 req | 2.34 MB / 12 req (1.65 %) | byte 45,976,066 in 1 ms | 1 req, `cacheHit` |
   | S03E11 (142139) | 290.95 MB | 1.94 s | 885 KB / 6 req | 2.86 MB / 14 req (0.98 %) | byte 42,411,324 in 0 ms | 1 req, 50 ms |

   The baseline was the complete file in one second download (132 s for S03E10, ~4–5 min for
   S03E11). Both files answer `206` with exact `Content-Range`, ETag and Last-Modified; `Cues` lives
   at the end of each file (`SeekHead`, 1,115 and 2,168 cue points). 40 new unit tests cover
   `Content-Range` validation, the single-flight reader, the throttle, index parsing, anchor
   selection, seek-without-reread, cache v2 and the sequential fallback. `npm test` 151/151.

10. **Embedded ASS/SSA subtitles vanished after a seek (1.1.5).** The reported defect: subtitles
   appeared at the start and stopped appearing after any forward seek, even though the video kept
   playing. Reproduction with the real controller and scanner (fake AVPlay over a synthetic MKV)
   showed the scanner re-anchoring correctly and reading the target clusters, so the bytes were
   never the problem. Two independent faults sat between the parsed cues and the screen:

   - **The scanner's budget was pinned to zero.** `currentRate()` returns 0 while it believes AVPlay
     is buffering, and the pump only reads at a positive rate. After a seek, AVPlay emits
     `onbufferingstart`; on this firmware `onbufferingcomplete` can be missed or arrive late, so the
     controller stayed in `buffering` and the scanner never spent another byte. Nothing was extracted
     for the new position, and because the loop breaks out before any request, no error was raised.
   - **Parsed cues were stranded in the scanner's batch.** `flushCues` sent a batch when 20 cues had
     accumulated or one second had passed; the timer only runs when another cue arrives. A scan round
     that ended after parsing the seek window (covered, or paused for AVPlay) returned with the cues
     still in `this.batch`, so even a correct extraction never reached the overlay. The forward-scan
     case looked identical to the rate bug, which is why they had to be fixed together.

   Three smaller holes made the same symptom worse: a seek issued before `SubtitleScanHandle`
   existed was dropped; `setPlayback()` was defined but never called by the controller, so the
   scanner could not know the real playhead state; and `seekTo` did not force a cue redraw, so a cue
   from the old region could linger during the seek.

   Fixes: the scanner treats a playhead that keeps advancing as `playing` even while AVPlay still
   says `buffering` (250 ms of movement, forgotten after 1.5 s of stillness), and every scan round
   now ends by flushing its batch; the controller keeps a seek issued during handle creation and
   applies it when the handle arrives, pushes `setPlayback` from the ticker and from AVPlay state
   changes, reconciles the same stale buffering flag from the ticker, and forces a cue redraw on
   seek/replay. Generation checks already discarded obsolete requests, so the last seek still wins.
   No extra network traffic is introduced: the changes only let the existing budget and requests do
   their job, and the cached-cue path still starts with the 2-byte validator probe.
   `npm test` **162/162**, `tsc --noEmit` clean, build and signed package OK. Verified off-device
   only: the TV was unreachable from the current network (§3.2), so 1.1.5 is not installed on it.

11. **A real 480p file still lost subtitles after some seeks (1.1.5, second pass).** Testing the
   reported episode itself (`[480]`, 148,915,268 B, 1,115 cue points, track 4 = `per`) instead of a
   synthetic fixture exposed three further faults. They are independent of item 10 and all three
   produced the same symptom: the video kept playing while the subtitle stayed empty for a long time.

   - **The anchor backtracked minutes behind the playhead.** `selectAnchor` took the last cue point
     *at or before* the target on every track and kept the earliest cluster among them. In this file
     track 4 carries a cue point only where a subtitle block exists, so at 120 s its last cue point
     is 41.20 s (offset 13,147,326) while the video keyframe is 110.99 s (offset 24,216,529). The
     scanner anchored at the earliest candidate and then had to read forward through minutes of
     video, so the subtitle for the seek target arrived very late. `selectAnchor` now accepts
     `maxBacktrackMs` and the scanner passes `resyncThresholdMs` (30 s): it keeps the earliest
     cluster that is still within that window, otherwise the closest cue point, and never searches
     for a cue after the target unless the target precedes the whole index.
   - **A sparse anchor could drag the cursor backwards.** With the anchor behind the cursor, the
     scanner re-read the same range on every round; the resync check then rejected the anchor and
     the loop repeated. `reanchor` now refuses to move onto bytes that are already read
     (`anchor.clusterOffset <= feedPos` while `base <= anchor.clusterOffset` and the cursor has not
     yet reached the requested time), so a sparse index can only move it forward.
   - **The stale window survived the seek.** `scanWindow(from, to)` kept its own bounds for the whole
     round. A seek that arrived while a Range request was in flight aborted the request and cleared
     the cursor, but the round then continued with the *old* `from`, so it re-anchored onto the
     region the user had just left and read forward until the sequential scan happened to reach the
     new position. `scanWindow` now records the generation at entry and returns as soon as a seek
     changes it, and `readChunk` discards bytes from a superseded request instead of feeding them
     into a cursor that no longer serves the screen. The pump then recomputes the window from the
     real playhead.

   A fourth, smaller fix belongs to the same symptom: `CueStream` held every packet back so the next
   dialogue could supply its end time. In this file every subtitle packet carries `BlockDuration`, so
   holding it only delayed a cue that was already on screen by the distance to the next packet —
   ~13 s after a seek. Packets that carry their own duration are now emitted immediately.

   `tests/adaptive-subtitles.test.ts` gained a sparse-index regression (fails with the unbounded
   anchor), a stale-window regression driven by a transport that keeps a read in flight across a
   seek (fails without the generation guard), and `tests/mkv-index.test.ts` covers the bounded
   anchor; `tests/mkv-subtitles.test.ts` covers the immediate emission. `npm test` **168/168**,
   `tsc --noEmit` clean, `dist/` rebuilt, `artifacts/CCloud.wgt` re-signed (build `2026-11-29-3`).

Earlier compile-time issues (wrong player import paths, `Screen` re-export, modal confirm ordering,
lazy next-episode recursion, player request shape) were fixed before the test phase.

---

## 6. Architecture

```
main.ts
 ├─ Shell (sidebar, online state, modal/toast hosts)
 ├─ FocusManager (geometric, scope stack)
 ├─ Router (stack, replace, section override)
 ├─ Services: settings, favorites, watched, resume, API
 └─ Screens
     ├─ CatalogScreen (movies | series): filters, paging, caching -> Detail
     ├─ DetailScreen: metadata, sources, seasons/episodes -> Player
     ├─ SearchScreen: on-screen keyboard -> results -> Detail
     ├─ FavoritesScreen: saved titles -> Detail
     ├─ SettingsScreen: live settings, data actions
     └─ PlayerScreen
         └─ PlayerController
             ├─ AvPlayAdapter (TV)
             └─ Html5Adapter (desktop)
             └─ subtitle-sidecar (adaptive first, sequential fallback)
                 ├─ adaptive-subtitles → mkv-index → subtitle-range → mkv-subtitles → ass-to-srt
                 └─ subtitle-cache (localStorage, 5 URLs, covered ranges + validators)
```

Design decisions:

- **Vanilla TypeScript** keeps the bundle small and avoids framework runtime cost on a 2021 TV.
- **Screens stay mounted** under the stack; hiding rather than destroying preserves scroll and
  focus, which makes BACK exact.
- **One focus manager for the shell and screen** lets the sidebar and content share arrow
  navigation without special cases.
- **Lazy next-episode closures** prevent walking a long series eagerly.
- **The ASS/SSA fallback stays inside the widget**: no dependency, no WASM, no backend. It reads the
  same URL AVPlay plays, converts with the same code the unit tests exercise, and feeds the existing
  cue overlay, so SRT behaviour is untouched.
- **Preview-only proxy** is activated by a flag injected by `serve.mjs`; the TV path is untouched.

---

## 7. Platform compatibility and limitations

- **Subtitle rendering is app-side on this firmware.** The TV reports an embedded text track
  (`fourCC: text/plain`) and delivers every cue through `onsubtitlechange`, but its own renderer
  paints nothing for these files (`extra_info` carries `subtitle_type: "-1"`). The app therefore
  draws the cue text in its overlay, which is why the appearance settings now really apply. Bitmap
  tracks (PGS/VobSub) carry no text and are left to the TV renderer.
- **`setSilentSubtitle(true)` is the off switch.** Setting it while subtitles are on also stops the
  cue callbacks, so the adapter only ever sets it when the user turns subtitles off.
- **Speed** is limited to AVPlay's 1×/2×/4×/8×.
- **Subtitle sidecars** in the catalogue return `401`; only embedded tracks are available.
- **ASS/SSA tracks are re-read by the app.** AVPlay does not expose them, so for those episodes the
  app downloads the container once (progress is shown, first cues arrive within seconds, the result
  is cached). Timing follows the quality being played. Full details and costs in
  `.ai/TV_COMPATIBILITY.md`.
- **CORS**: the API sends no CORS headers. TV access relies on `<access origin="*">`; browser
  preview uses the local proxy. This is an architectural constraint, not a workaround for mock
  data.
- **HTTP media**: streams are direct HTTP on CDN hosts. If a host is blocked or a codec is
  rejected, the player reports it and offers another quality/source.
- **Language**: UI is English, matching the Android app's `strings.xml`; Persian appears in
  catalogue data.
- **Signing**: the artifact uses a local author certificate and the SDK's public distributor
  certificate. It is suitable for sideloading, not for Samsung Store submission.

---

## 8. Security and data handling

- No accounts, analytics or remote logging. All user state stays in the widget's `localStorage`.
- API data is rendered through `textContent`; URLs are restricted to HTTP(S) and unsafe
  `javascript:` sources are discarded by the parser.
- The API key is embedded in the client, exactly as in the Android app; it is not a user secret.
- The certificate password is supplied interactively or through an environment variable and is
  stored by the Tizen CLI under `C:\tizen-studio-data`.
- `config.xml` declares only the privileges the app uses: internet, TV input device, AVPlay.

---

## 9. How to reproduce

```powershell
cd D:\MyApps\CCloud-Tizen
npm install
npm run verify
npm run test:integration

npm run check:env
npm run package              # artifacts\CCloud.wgt

npm run serve                # desktop UI against the live API
# TV:
powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Connect
npm run deploy
```

Exact prerequisites and TV Developer Mode steps are in `INSTALL.md`.

---

## 10. Recommended next steps

1. Put the TV and PC on the same network, install `artifacts/CCloud.wgt` (1.1.5) and run the seek
   checklist in §3.2; then complete the wider hardware matrix (install, launch, AVPlay startup,
   quality/audio/subtitle switching, speed, retry, next episode, remote keys, BACK).
2. Measure startup and memory on the device; tighten image concurrency if the TV struggles.
3. Replace the development certificate with Samsung's distributor certificate for store
   distribution, and bump `version` in `config.xml` for each release.
4. If Samsung's store rejects HTTP media, negotiate HTTPS URLs with the content provider.
