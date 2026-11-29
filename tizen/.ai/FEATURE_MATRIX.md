# FEATURE_MATRIX

Legend: **Done** = implemented and covered by code/tests; **TV-limited** = implemented with a
documented platform limitation; **Not applicable** = Android-only by nature.

| # | Original feature (source evidence) | Tizen implementation | Status |
|---|---|---|---|
| 1 | Movies catalogue, 30/page (`MovieRepository`) | `CatalogScreen` movies, API paging | Done |
| 2 | Series catalogue, 30/page (`SeriesRepository`) | `CatalogScreen` series | Done |
| 3 | Sort by newest / year / IMDb (`FilterType`) | Sort pills: Newest / Year / IMDb | Done |
| 4 | Genre filter, 50 genres (`GenreRepository`) | Genre chip rail loaded live | Done |
| 5 | Country filter + country posters (`CountryScreen`, `CountryPostersRepository`) | Country picker modal + country catalogue | Done |
| 6 | Posters, backdrop, ratings, genres, description, year, duration | Hero + cards + detail screen | Done |
| 7 | Infinite scroll + pagination | Auto-load when focus nears last row + retry | Done |
| 8 | Pull-to-refresh | Header Refresh button (TV-friendly) | Done |
| 9 | Loading shimmer | Skeleton grids and rows | Done |
| 10 | Error + retry | Error state with focusable Retry, also in detail/player | Done |
| 11 | Search across movies & series (`SearchRepository`) | Live search, 400 ms debounce, both types | Done |
| 12 | Live search / clear / empty state | On-screen TV keyboard + physical keyboard, Clear, empty state | Done |
| 13 | Search API errors | Error panel + Retry | Done |
| 14 | Movie detail screen | `DetailScreen` movie mode | Done |
| 15 | Series detail, seasons, episodes | `DetailScreen` series mode, season chips, episode rows | Done |
| 16 | Episode watched marks (`watched_episodes.json`) | Watched badge + persisted marks + clear action | Done |
| 17 | Quality / source selection (`sources[]`) | Source pills; each is a separate stream, real switch | Done |
| 18 | Playback via ExoPlayer | AVPlay adapter (`webapis.avplay`) + HTML5 fallback for desktop dev | Done |
| 19 | Play / pause / seek / progress / duration | Player controls; AVPlay + focusable UI | Done |
| 20 | Rewind / forward 10 s (`seekTimeSeconds`) | Seek buttons and Left/Right keys; configurable 10/15/30 s | Done |
| 21 | Speed 0.25×–3.5× | AVPlay supports only −16…16 integer steps; UI exposes 1×/2×/4×/8× | TV-limited |
| 22 | Audio track selection (`TrackSelectionDialog`) | AVPlay `getTotalTrackInfo` + `setSelectTrack('AUDIO')` | Done |
| 23 | Subtitle track selection | AVPlay `getTotalTrackInfo` + `setSelectTrack('TEXT')`, Off = `setSilentSubtitle(true)` | Done |
| 24 | Subtitle styling (colour/size/border) | AVPlay renders embedded MKV subs itself; no styling API. Settings apply to the app's own cue overlay when the platform emits `onsubtitlechange` text, and a live preview is provided | TV-limited |
| 25 | Buffering indicator | AVPlay buffering callbacks + spinner | Done |
| 26 | Playback error + retry | Error overlay + Retry (reopens at position) | Done |
| 27 | Player state / cleanup | Single adapter instance, stop/close on exit, close on app hide | Done |
| 28 | Favourites add/remove/clear (`StorageUtils`) | Persisted favourite snapshots, toggle, remove, clear all | Done |
| 29 | Favourites screen with type + rating | Favourites list, poster, type/IMDb badge, remove | Done |
| 30 | Favourites persist across restarts | `localStorage` (Tizen Web persistent storage) | Done |
| 31 | Theme mode Light/Dark/System | `data-theme` + `prefers-color-scheme` | Done |
| 32 | Primary colour (8 options) | CSS variable `--primary` + swatches | Done |
| 33 | Secondary colour | CSS variable `--accent` (focus/gradient) | Done |
| 34 | Subtitle background / text colour / border / size | Stored, applied to custom cue overlay and preview | TV-limited |
| 35 | Seek time setting | 10/15/30 s applied to keys and buttons | Done |
| 36 | Reset to defaults | Confirmation dialog + full reset | Done |
| 37 | Font setting (default/Vazirmatn) | Bundled Vazirmatn used for Persian text; toggle in Settings | Done |
| 38 | Welcome/splash screen | Splash with logo and network status | Done |
| 39 | About screen | About panel with version, API status, documented limitations | Done |
| 40 | Check for updates (GitHub) | Not transferable (Android self-update); version shown instead | Not applicable |
| 41 | Downloads (browser/ADM/VLC) | TV has no such external apps; direct stream URLs are listed on the detail screen | Not applicable |
| 42 | TV sidebar navigation (`SidebarNavigation`) | Persistent sidebar with Movies/Series/Search/Favourites/Settings | Done |
| 43 | D-pad navigation, back, focus restoration | Central `FocusManager`, geometric navigation, scope stack | Done |
| 44 | Media keys (play/pause/FF/rewind/stop) | Registered via `tizen.tvinputdevice`, handled by player | Done |
| 45 | Coloured remote keys / info | Extra keys are accepted and mapped to helpful actions (colour keys = shortcuts, INFO = player info) | Done |
| 46 | Retry on network failure | Timeouts, mirror hosts, retry UI, online/offline banner | Done |
| 47 | Tizen installable package | `config.xml`, icon, splash, signing + PowerShell workflow | Done |
| 48 | Favourite groups (`FavoriteGroup`) | Single favourites list only (matches original UI; groups never exposed) | Not applicable |

Every interactive element in the Tizen UI performs a real action. No mock rows, no fake buttons.
