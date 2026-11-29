# TV_COMPATIBILITY — Samsung UA50AU8000UXTW (AU8000, 2021)

## Device facts

| Item | Value |
|---|---|
| Model | UA50AU8000UXTW (2021 AU8000, 50") |
| Platform | Tizen TV; 2021 models ship Tizen 6.0 (verify on-device with `sdb shell 0 version`) |
| Web engine | Chromium 76-based Web Runtime (Tizen 6.0) |
| Display | 3840×2160 panel; web app viewport 1920×1080 CSS px |
| Firmware in scope | T-NKLAUABC-2310.0, region ED_IRAN |

Firmware version does not change the Web Runtime generation; the app therefore targets
`required_version="6.0"` and `chrome76` output. Unknown APIs are feature-detected, never assumed.

## API availability checks performed in code

| API | Guard | Fallback |
|---|---|---|
| `webapis.avplay` | `typeof webapis !== 'undefined' && webapis.avplay` | HTML5 `<video>` adapter (desktop dev only) |
| `tizen.tvinputdevice.registerKey` | try/catch + `getSupportedKeys()` | Arrow/Enter/Back still arrive as DOM key events |
| `tizen.application.getCurrentApplication().exit` | try/catch | `window.close()` / in-app message |
| `localStorage` | try/catch | in-memory store, warning banner |
| `IntersectionObserver` | feature test | load all images immediately |
| `fetch` | feature test | `XMLHttpRequest` |
| `caches` | not used (file:// is not a secure context) | browser HTTP cache |
| `matchMedia('(prefers-color-scheme)')` | feature test | dark theme |

## Playback formats on AVPlay (Tizen 6.0 TV)

| Container / codec | Support | App behaviour |
|---|---|---|
| MP4 (H.264 + AAC) | Yes, progressive HTTP | Play; used for trailers |
| MKV (H.264/HEVC + AAC/AC3) | Yes on 2021 TVs, progressive HTTP | Play; main movie/episode files are MKV |
| MKV soft subtitles (SRT in container) | Cue text yes, TV picture no | Track auto-selected in `PLAYING`; cues are drawn by the app overlay (see below) |
| MKV soft subtitles (ASS/SSA in container) | Not exposed by AVPlay | App reads the container, converts ASS→SRT and draws the cues (see "Embedded ASS/SSA subtitles") |
| MPEG-TS / HLS / DASH | Not used by this API | Adapter would accept the URL; no code path depends on it |
| 10-bit HEVC | Model-dependent | If AVPlay returns `PLAYER_ERROR_NOT_SUPPORTED_FORMAT`, the error overlay explains it and offers another quality |

The API serves direct `http://` URLs. Tizen does **not** require HTTPS for media; mixed-content
rules apply to page subresources, but AVPlay opens the URL natively outside the page's CSP, so HTTP
playback works. (Verified URLs: `content-type: video/x-matroska`, `Accept-Ranges: bytes`.)

## Subtitles — measured on the device

Captured from a UA50AU8000 (Tizen 6.0) playing `The.Meltdown.2026.1080p.WEBRip…SoftSub.mkv`:

```
avplay.getState()  -> READY      at prepareAsync success
getTotalTrackInfo()[2] -> { index: 2, type: "TEXT",
                            extra_info: '{"track_num":"0","track_lang":"",
                                          "subtitle_type":"-1","fourCC":"text/plain"}' }

setSelectTrack('TEXT', 2) in READY   -> InvalidStateError: PLAYER_ERROR_INVALID_STATE
setSelectTrack('TEXT', 2) in PLAYING -> ok
onsubtitlechange("2000", "بروزترین فیلم و سریال …", "0", {})   // cue text, NUL-terminated
```

Three facts follow from this and drive the implementation:

1. `setSelectTrack` (and the audio equivalent) is only accepted while the player is
   `PLAYING`/`PAUSED`. A list refreshed right after `prepareAsync` (`READY`) selects nothing, which
   is why the subtitle track was never really on. The adapter refreshes tracks *after* `play()`.
2. The TV does not paint this stream's text track at all: the track is reported with
   `subtitle_type: "-1"` and nothing appears even when it is selected successfully. It does,
   however, deliver every cue to `onsubtitlechange` with correct timing and UTF-8 text.
   → the app draws the cues in its overlay, so the appearance settings (size, colour, background,
   outline) now really apply.
3. `setSilentSubtitle(true)` is the platform's only "off" switch, but setting it also stops the cue
   callbacks. It is therefore only used when the user disables subtitles.

Cue parsing: `onsubtitlechange(duration, text, data3, data4)` — the text is argument 2. Reading the
*last string* argument returns the numeric track type ("0"), which is exactly the bare "0" that
used to show on screen. `src/player/subtitle-text.ts` extracts the text, converts `<br>`/`\r` to
line breaks, strips NUL terminators, ASS override blocks (`{\an8}`), inline tags and HTML entities.
Unit tests use payloads captured from the device.

Bitmap subtitle tracks (PGS/VobSub) carry no text for the web layer and are left to the TV renderer.
Subtitle sidecars are not available from the API (`.srt/.vtt/.ass` probes return 401).

## Embedded ASS/SSA subtitles (1.1.3), adaptive scanning (1.1.4) and seeking (1.1.5)

Measured on the same TV with the series catalogue that motivated this work (`Demon Slayer`,
season 3): some episodes only carry `S_TEXT/ASS` text tracks. For those files:

```
getTotalTrackInfo()  -> VIDEO, AUDIO only          // the ASS tracks are invisible
setSelectTrack('TEXT', 2 or 3) -> PLAYER_ERROR_INVALID_PARAMETER
onsubtitlechange               -> never fires
```

`S_TEXT/UTF8` tracks in the same catalogue do work (S03E09 is the control), which isolates the
defect to the ASS/SSA codec, not to the app's subtitle plumbing.

AVPlay cannot list these tracks and the API has no subtitle sidecars, so the app reads the
container itself:

1. `PlayerController` notices an MKV stream where AVPlay reported no `TEXT` track and subtitles
   are on.
2. `src/player/mkv-index.ts` reads `SeekHead` → `Info`/`Tracks`/`Cues` with small validated HTTP
   Range requests and maps each cue time to the byte offset of its cluster. `Cues` is at the end of
   both sample files (29,628 / 53,988 bytes; 1,115 / 2,168 cue points).
3. `src/player/adaptive-subtitles.ts` anchors at a cluster at/before the playhead (never more than
   30 s behind it), then reads forward only until the playhead + three-minute lookahead is covered.
   One request is in flight at a time; a 256 KB range is followed by a leaky-bucket wait so the
   sustained rate is 128 KB/s while playing and 512 KB/s while paused. AVPlay keeps priority: a small
   startup/seek burst is spent first, and the scanner pauses entirely while the player reports
   buffering.
4. `src/player/mkv-subtitles.ts` walks only the clusters that were read, picks the Persian
   (`per`/`fa`/`fas`) text track or the first one, and collects `SimpleBlock`/`Block` packets (all
   three lace modes, `BlockDuration` honoured).
5. `src/player/ass-to-srt.ts` converts each packet's ASS/SSA line to SRT text; the cue the player
   draws is the converter's output, never the raw ASS payload.
6. Cues are handed to the player in small batches, so the first lines appear within about two
   seconds. `src/player/subtitle-cache.ts` v2 stores the cues, the covered time ranges and the CDN
   ETag/Last-Modified/size, so a rewatch starts instantly and only uncovered ranges are fetched.
   Entries written by 1.1.3 (cues only) are treated as complete full-file scans.

If the CDN answers a Range request with `200`, omits `Content-Range`, or the file has no usable
`Cues`, `subtitle-sidecar.ts` falls back to the 1.1.3 sequential scan, now rate-limited so it cannot
starve AVPlay.

### Seeking (1.1.5)

Seeking was the remaining hole. The scanner only reads while it has a positive byte budget, and the
budget is zero while AVPlay reports `buffering`. Every seek emits `onbufferingstart`; this firmware
can skip the matching `onbufferingcomplete`, which left the scanner idle and the picture playing
without subtitles. Separately, cues parsed after the seek waited in an internal batch that was only
flushed when another cue arrived, so even a correct read never reached the overlay. Both are fixed
in the scanner itself: a playhead that keeps advancing counts as playback progress (`playing`) even
while the reported state says `buffering`, and each scan round flushes its parsed cues when it ends.
The controller also applies a seek issued while the scan handle is being created, pushes
`setPlayback` from its ticker and from AVPlay state changes, and redraws the cue on seek so a stale
line cannot linger.

This is verified by automated tests (fake AVPlay, real controller and scanner, synthetic MKV):
initial, forward, backward, repeated rapid seeks, a seek during scanner startup, a firmware that
never sends `onbufferingcomplete`, a sparse subtitle index and a seek that lands while a read is in
flight. The unmodified bundle was also driven in a desktop browser on the TV player path
(`npm run serve` with `?harness=1`, `scripts/harness/preview-avplay.js`) against the real 480p file,
which reproduced the seek cases with the real cues. **It was not exercised on the TV**: on
29 November 2026 the TV was not reachable from the test PC's network (no SSDP response, the last
known `192.168.1.102` timed out, no host with port 8001/26101 open), so the on-device behaviour of
1.1.5 remains to be confirmed.

Two further limits found with the real file, both fixed in 1.1.5: a subtitle track's `Cues` mark only
the clusters where that track has a block, so a seek must not anchor on a cue point minutes behind
the playhead (the anchor is now bounded to 30 s); and a seek that interrupts a Range request must
discard the round that captured the old window, otherwise the scanner re-reads the region the user
just left. Subtitle packets that carry `BlockDuration` are emitted immediately, because waiting for
the next dialogue added about 13 s after a seek in this file.

Cross-origin reads work because the widget page is not an HTTP origin: the API client already
relies on this (the API itself sends no `Access-Control-Allow-Origin`, and its data loads on the
TV). The video host behaves the same way. `fetch` of the MKV from a normal browser page fails the
CORS preflight, which is why this is a TV-only path and the desktop preview keeps using the HTML5
track list. Node's `fetch` (used by the benchmark) is not subject to CORS, so the Range path was
measured end-to-end against the real CDN there.

Measured on 26 November 2026 with the production modules against the two real URLs:

| Episode | File | First cue | Initial window | Full session | Seek to 5:00 | Cache restart |
|---|---|---|---|---|---|---|
| S03E10 (141510) | 142.02 MB | 1.33 s | 349 KB / 4 requests | 2.34 MB / 12 requests (1.65 %) | byte 45,976,066 in 1 ms | 1 request |
| S03E11 (142139) | 290.95 MB | 1.94 s | 885 KB / 6 requests | 2.86 MB / 14 requests (0.98 %) | byte 42,411,324 in 0 ms | 1 request, 50 ms |

Both files sent `Accept-Ranges: bytes`, `206`, exact `Content-Range`, ETag and Last-Modified. The
session figures include the metadata/index reads, the first cue, a seek to five minutes, a rewind to
zero and the cache write. The 1.1.3 baseline was the complete file (132 s for S03E10, roughly
4–5 minutes for S03E11).

Honest costs and limits:

| Limit | Detail |
|---|---|
| Range required | If the host refuses Range or `Content-Range`, the app keeps the sequential fallback. Both sample hosts allow it; another CDN may not. |
| Network | A start + seek + rewind session used 0.98–1.65 % of the two sample files. The exact figure depends on how far the user jumps and how long the session runs. |
| On-TV measurement | The physical TV has no shell, `dlog` or `appcmd`, and ECP only reports the application state. Range timings were measured with the same modules on the PC; the 1.1.4 package was installed and launched on the TV, but its on-screen timing was not independently logged. |
| Progress | Indexed scans have no honest full-file percentage, so the badge shows an indeterminate sweep plus the real kilobytes read. The sequential fallback keeps its real percentage. The subtitle menu shows bytes and request count. |
| Failure | If the server refuses the scan, the menu shows the reason, keeps any cues already read, and offers Retry or another quality. |
| Matching | The scan follows the selected source, so timing always matches the quality being played. |
| Bitmap tracks | PGS/VobSub still have no text for the web layer; nothing can be converted. |

## Remote control

| Key | DOM keyCode | Handling |
|---|---|---|
| Up/Down/Left/Right | 38/40/37/39 | Focus navigation (player: seek/controls) |
| Enter/OK | 13 | Activate focused element |
| Back | 10009 | Modal → screen → router → exit dialog |
| Play/Pause | 415 / 19 / 10252 | Player toggle |
| Stop | 413 | Stop + show replay/exit |
| FF / Rewind | 417 / 412 | Seek by configured step |
| Channel Up/Down | 427 / 428 | Not hijacked (volume/channel remain TV-owned) |
| Colour keys | 403–406 | Player shortcuts (quality/audio/subtitle/info) |
| Info | 457 | Player info overlay |

`tizen.tvinputdevice.registerKey()` is called for media/colour/info keys; failures are ignored and
DOM key events still work. No pointer device is required anywhere.

## CSS engine boundaries (Chromium 76)

`src/styles/app.css` was audited for properties newer than the Tizen 6.0 engine. Findings:

- **No** `clamp()`, `min()`, `max()`, `inset`, `aspect-ratio`, `:focus-visible`, `:has()`,
  `color-mix()`, `backdrop-filter`, logical properties (`margin-inline`, `padding-block`),
  container queries, subgrid, or dynamic viewport units.
- All 8 spacing declarations use `grid-gap` on `display: grid` containers (natively supported).
  Flexbox `gap` is unsupported in Chromium 76 and is therefore not used anywhere.
- `::-webkit-scrollbar` styling is the only vendor-prefixed selector; supported by the engine.

The JS bundle is built with an esbuild `chrome76` target and contains zero `?.` / `??` operators,
verified on each production build.

## Performance envelope

- Single JS bundle (<200 KB minified) and one CSS file; no framework runtime.
- Poster grid renders 30 cards/page; images lazy-load via `IntersectionObserver` with a 4-request
  concurrency cap.
- No per-frame DOM work except the player progress line (updated on a 500 ms ticker and CSS width).
- Hidden screens are kept in the DOM (cheap) rather than re-fetched; catalogue pages are cached.
- Timers and listeners are disposed with the screen; the AVPlay session is closed on exit/hide.

## Packaging constraints

- Widget profile `tv-samsung`, `required_version="6.0"`, `viewmodes="maximized"`.
- Privileges: `internet`, `tv.inputdevice`, `avplay` (no unrelated privileges).
- `<access origin="*" subdomains="true"/>` so the file-origin WRT can call the API host and CDNs.
- Signed `.wgt`; TV must be in Developer Mode with the PC host IP registered.
