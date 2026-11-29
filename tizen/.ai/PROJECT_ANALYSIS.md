# PROJECT_ANALYSIS — CCloud (Android) → CCloud-Tizen

Source analyzed: `https://github.com/code3-dev/CCloud` @ default branch, cloned read-only to
`D:\MyApps\_ccloud-android` (never modified).

## 1. What the original application is

CCloud is a Kotlin / Jetpack Compose Android client for a Persian movie & series catalogue.
It is a thin client: all content comes from a single public JSON API. There is no user account,
no DRM, no server-side session. Playback is direct HTTP progressive files (`mp4`, `mkv`) played
with ExoPlayer (Media3). Favourites, settings and watched-episode state are local files.

## 2. Source layout (facts)

| Area | Files | Notes |
|---|---|---|
| Entry | `MainActivity.kt` | Compose single-activity app; TV detected with `DeviceUtils.isTv()`; TV uses sidebar, mobile uses bottom bar |
| Player | `VideoPlayerActivity.kt` | ExoPlayer + `PlayerView`; custom controls; track selection via `DefaultTrackSelector`; auto-retry after 3 s; 100 ms progress ticker; marks episode watched; supports 0.25×–3.5× speed |
| Screens | `screens/*` | Movies, Series, Search, Favorites, Settings, About, Country, SingleMovie, SingleSeries, Splash |
| Data | `data/repository/*` | `BaseRepository` + 7 repositories; OkHttp; org.json parsing |
| Models | `data/model/*` | `Movie`, `Series`, `Poster`, `Source`, `Genre`, `Country`, `Season`, `Episode`, `FavoriteItem`, `FavoriteGroup` |
| State | `ui/*ViewModel.kt` | page-by-page loading, loading/error flags, pagination |
| Theme | `ui/theme/*` | Material 3; `ThemeSettings(themeMode, primaryColor)`; 8 predefined primary colours |
| Storage | `utils/StorageUtils.kt` | JSON files: favourites, favourite groups, movie/series snapshot, subtitle settings, player settings, font settings, watched episodes, welcome flag |
| Downloads | `utils/DownloadUtils.kt`, `components/DownloadOptionsDialog.kt` | Opens external browser/ADM/VLC on Android; not transferable to TV |
| Device | `utils/DeviceUtils.kt` | TV detection (UI mode / Leanback / no touch) |

## 3. API contract (verified against the live service on 2026-11-18)

Base: `https://server-hi-speed-iran.info/api`
API key (hard-coded in the original): `4F5A9C3D9A86FA54EACEDDD635185`

| Purpose | Request | Verified response |
|---|---|---|
| Movies | `GET /movie/by/filtres/{genreId}/{sort}/{page}/{key}` | `200`, JSON array, **30 items/page**; `sort` ∈ `created`, `year`, `imdb`; `genreId=0` = all |
| Series | `GET /serie/by/filtres/{genreId}/{sort}/{page}/{key}` | `200`, array, 30/page, same sort/params |
| Seasons + episodes | `GET /season/by/serie/{seriesId}/{key}/` | `200`, array of `{id,title,episodes[]}`; each episode carries its own `sources[]` |
| Search | `GET /search/{urlEncodedQuery}/{key}/` | `200`, `{channels:[], posters:[]}`; query is a path segment |
| Genres | `GET /genre/all/{key}` | `200`, 50 items, sorted client-side by title |
| Countries | `GET /country/all/{key}/` | `200`, 85 items |
| Country catalogue | `GET /poster/by/filtres/0/{countryId}/{sort}/{page}/{key}` | used by `CountryScreen` |

Failover: `BaseRepository.executeRequest` retries every request against helper origins
`https://hostinnegar.com` and `https://windowsdiba.info` (origin replaced, path kept) only when the
primary request throws / is non-2xx. No headers, no auth, 30 s connect/read timeout.

### Item fields (movies)

`id, type, title, description, year, imdb, comment, rating, duration, downloadas, playas,
classification, image, cover, genres[], sources[], country[]`

- `duration` is often `"N/A"` → treated as null.
- `image` = 2:3 poster thumb, `cover` = landscape backdrop.
- `sources[] = {id, quality, type, url}`; `type` is the container extension (`mp4`/`mkv`).
- Qualities observed: `تیزر` (trailer, mp4), `480/720/1080 زیرنویس` (soft-sub MKV),
  `… دوبله پارسی` (Persian dub), `… بدون زیرنویس`, `… زیرنویس پرده ای`.
- Series list items have **no** `sources`; episodes do.
- Episode `sources` may contain `quality: null` (trailer only) — parser must survive `null`.
- `rating` is 0 for all sampled items; `imdb` is the meaningful score.
- All text content is Persian; titles are usually Latin.

### URLs

- Media: direct `http://` URLs on `peer.tci.cdn.*` (MKV, `video/x-matroska`) and
  `drive3.google.*` (MP4). `HEAD` returns `200`, `Accept-Ranges: bytes`, MP4 sends
  `Access-Control-Allow-Origin: *`; MKV host sends no CORS header.
- API/images: HTTPS, no CORS header. Tizen web apps are served from `file://`; the app declares
  `<access origin="*">` so the WRT allows the XHR (same approach as the original's unrestricted
  network use). Images are plain `<img>` loads (not canvas), so CORS is irrelevant for them.
- No subtitle sidecar URLs exist (`.srt/.vtt/.ass` probes return `401`). Subtitles are embedded in
  the MKV files; the API gives no cue data.

## 4. Behaviour not in the README

- Watched-episode tracking (`watched_episodes.json`) and the "clear watched episodes" setting.
- Favourite groups model (`FavoriteGroup`) exists in storage but the UI uses the single default list.
- Detail screens do **not** fetch by id: the tapped list item is serialised to a local
  `movie_<id>.json` / `series_<id>.json` snapshot first, then the detail screen reads that file.
- "Check for updates" queries GitHub releases from Settings (Android-specific; not portable).
- Download options launch external apps/browser (Android-specific; not portable to TV).
- Font setting (default vs Vazirmatn) exists and is applied to Compose text and player subtitles.
- Subtitle styling is applied to ExoPlayer's `PlayerView` (`CaptionStyleCompat` + fixed text size).
- Movie/series "loading" uses shimmer placeholders, retry buttons and infinite scroll.
- `SingleSeriesScreen` marks episodes watched and restores season selection.
- The player retries automatically 3 s after a playback error and resumes at the previous position.

## 5. What is genuinely transferable to Tizen

Everything that is API/UX logic: catalogue, filters, search, favourites, settings, watched state,
seasons/episodes, source (quality) selection, direct-URL playback via AVPlay, audio/subtitle track
selection, remote-control navigation, focus management, error/retry and loading states.

Not transferable: Android downloads (ADM/VLC/browser intents), GitHub self-update, Android
permission/UI plumbing, ExoPlayer-specific subtitle styling (AVPlay limitation, documented in
`TV_COMPATIBILITY.md`), bottom navigation for phones (TV uses the sidebar layout only).
