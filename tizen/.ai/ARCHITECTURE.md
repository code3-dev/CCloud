# ARCHITECTURE — CCloud-Tizen

## Stack decision

| Option | Verdict |
|---|---|
| React/Vue | Rejected: extra runtime and rendering cost on a 2021 TV; no need for a virtual DOM |
| TypeScript + small module layer | **Chosen**: compile-time safety, zero runtime framework, esbuild outputs one ES2018 bundle |
| Samsung AVPlay | **Chosen** for TV playback (`webapis.avplay`), mirrored by an HTML5 adapter for desktop development |
| CSS grid/flex + CSS variables | **Chosen**: hardware-accelerated, cheap theming, no CSS framework |
| localStorage | **Chosen**: persistent per-app storage on Tizen, synchronous, survives restarts |
| IndexedDB / filesystem | Not needed: favourites are a few KB; images use the browser HTTP cache |

Target runtime: Tizen 6.0 Web Runtime (Chromium 76). Bundle target is `chrome76` so optional
chaining, nullish coalescing and modern syntax are down-levelled. CSS avoids flex `gap`,
`:is()`, `aspect-ratio` and other post-76 features.

## Layers

```
Presentation   screens/*, ui/*, FocusManager, RemoteControl
Application    router, app shell, store, favourites/watched/settings services
Data           api client, parsers, caching, image loader, storage adapter
Platform       Tizen key registration, app exit, lifecycle hooks
Player         PlayerScreen → PlayerController → AvPlayAdapter | Html5Adapter
```

## Runtime composition

`main.ts`
1. `Platform.init()` — detect Tizen, register media/colour keys, read device info.
2. `SettingsService.load()` — apply theme/colours before first paint.
3. `App` — builds the shell (sidebar + screen host + modal host), installs the single
   `keydown` listener, `online/offline`, `visibilitychange`.
4. `Router` mounts `CatalogScreen` (movies).

## Navigation & focus

- `Router` keeps a **stack of mounted screens**. Pushing hides the previous DOM (kept alive for
  instant back + scroll/focus restoration); popping destroys the top and re-shows the previous.
- `FocusManager` owns a stack of focus scopes (screen → modal). Only the top scope is navigable.
- Directional navigation is geometric: visible `[data-focusable]` nodes inside the active scope are
  scored by primary-axis distance + 3× perpendicular distance, with row/column overlap bonus.
  This handles grids, chip rails, sidebar, detail actions and player controls with one algorithm.
- Real DOM focus is used, so `:focus` styling is reliable and screen readers/TV see a focused
  element. `Enter` is centralised and calls `element.click()`.
- Each scope remembers its last focused element; `pop()` restores it, which is what makes
  "back from detail returns to the same card" work.
- `Back` (Tizen key 10009) resolution order: open modal → screen-local handler → router pop →
  exit confirmation at the root.

## Data flow

`CCloudApi` → defensive parsers (`parseMovie`, …) → screen state → DOM.
- Request de-duplication by URL; catalogue pages cached per filter key for the session.
- Each screen owns an `AbortController`; destroying a screen aborts in-flight work.
- Search is debounced 400 ms and requires ≥2 characters.
- The API client mirrors the original failover: primary origin, then two helper origins.

## Player

`PlayerScreen` builds the overlay and owns a `PlayerController`.

`PlayerController`
- one active session at a time (`open` closes the previous session),
- progress ticker (500 ms), buffering/error state, resume positions,
- track list (audio/text) and source/quality switching (close → open at same position → prepare),
- auto-retry (max 2, 3 s apart) then a manual Retry overlay,
- pause on app hide, full teardown on screen destroy,
- subtitle sidecar: owns the scan handle, forwards `seek`/`setPlayback`, keeps a seek issued while
  the handle is still being created, reconciles a stale AVPlay `buffering` flag from playhead
  movement, and redraws the cue on every seek. Indexed scan first (indexed `Cues` → anchor →
  forward reads), sequential fallback when Range or the index is unusable; cache v2 stores cues +
  covered ranges + CDN validators. A scan round is bound to the generation it started in, so a seek
  during a Range request drops that round and the next one anchors from the new playhead; the anchor
  is limited to 30 s of backtrack so a sparse subtitle index cannot send the scan backwards, and a
  packet that carries `BlockDuration` is converted and emitted immediately.

`AvPlayAdapter`
- `setListener` before `open`, `setDisplayRect` to the window size, `prepareAsync` → `play`,
- maps AVPlay states/errors, `getTotalTrackInfo` parsing (`extra_info` is JSON),
- `setSilentSubtitle`, `setSelectTrack`, `setSpeed`, `jumpForward/Backward`,
- `stop()` + `close()` in `destroy()`, never two open sessions.

`Html5Adapter` implements the same interface with a `<video>` element for desktop/emulator
verification. It is not used on the TV.

## Persistence keys

| Key | Content |
|---|---|
| `ccloud.settings.v1` | theme, primary/accent, subtitle style, seek seconds, autoplay, font |
| `ccloud.favorites.v1` | ordered media snapshots (id, type, metadata, sources) |
| `ccloud.watched.v1` | `{seriesId, seasonId, episodeId, at}` list |
| `ccloud.resume.v1` | player positions per `type:id:sourceId` |
| `ccloud.welcome.v1` | splash seen flag |

Writes are guarded (quota/exception) and logged without user data. Corrupt JSON falls back to
defaults instead of crashing.

## Project layout

```
config.xml                 Tizen widget manifest
src/index.html             CSP + shell host
src/main.ts                bootstrap
src/core/*                 dom, router, focus, keys, store, settings, storage, platform
src/data/*                 models, parsers, api client, ccloud api, favourites, watched, images
src/player/*               adapters, controller, subtitle overlay, player screen
src/ui/*                   shell, shared components, screens
src/styles/app.css         design system
tests/*.test.ts            node:test suites for pure logic
scripts/*.ps1              environment/build/deploy workflow
```

## Error model

`ApiError` kinds (`network`, `timeout`, `http`, `parse`, `aborted`) drive distinct UI messages.
HTTP callers never see raw exceptions; user-facing text is short and actionable, technical detail
goes to `console` only (no tokens, no URLs with credentials).
