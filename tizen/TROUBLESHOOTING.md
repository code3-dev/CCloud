# Troubleshooting

Start with:

```powershell
npm run check:env
```

and, for runtime problems, stream the TV log:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\logs.ps1
```

---

## Build and test

### `npm run build` succeeds but the TV shows an old version

`dist/` was rebuilt but not repackaged. Run:

```powershell
npm run package
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

A `.wgt` is a snapshot; rebuilding `dist/` alone does not change an installed app.

### TypeScript errors after editing

```powershell
npm run typecheck
```

The project targets `ES2018` with `strict` and Chrome 76. Avoid syntax esbuild cannot lower for
that target (optional chaining and nullish coalescing are transpiled, but new runtime APIs are
not).

### Unit tests fail on a machine with no `window`

`tests/helpers.ts` installs a fake `localStorage`. Test files that import storage-dependent
modules must import `installBrowserStorage` **before** importing the module (the storage adapter
feature-detects at import time).

---

## TV discovery and connection

### `discover-tv.ps1` finds nothing

1. Confirm the TV and PC are on the same subnet and not on guest Wi-Fi / AP isolation.
2. Enable Developer Mode: **Apps → 12345 → Developer Mode → On → Host PC IP = this PC**.
3. Reboot the TV after changing Developer Mode.
4. Check the port:

```powershell
Test-NetConnection 192.168.1.50 -Port 26101
```

5. Skip discovery and connect directly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Ip 192.168.1.50
```

### `sdb connect` says connected but `sdb devices` is empty

The TV accepted the TCP connection but rejected the session. This almost always means the
**Host PC IP** in Developer Mode does not match this PC's current address. Correct it, reboot the
TV, then reconnect. Multiple PCs previously authorised can also confuse the TV; disconnect the
others.

### Connection drops after a while

Samsung TVs close idle developer sessions. Reconnect before installing or launching:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Ip 192.168.1.50
```

---

## Certificates and packaging

### `Invalid file or password: ...ccloudtv-author.p12`

The password passed to `security-profiles add` does not match the keystore. Common causes:

- PowerShell expanded `!` inside the password. Use single quotes: `-p 'Ccloud2026x'`.
- The certificate was regenerated with a different password.
- The path points at a stale file.

Verify the certificate independently:

```powershell
& "$env:TIZEN_STUDIO\jdk\bin\keytool.exe" -list `
  -keystore "C:\tizen-studio-data\keystore\author\ccloudtv-author.p12" `
  -storepass "Ccloud2026x"
```

`keystore password was incorrect` from keytool means the password is wrong, not the file.

### `Invalid file or password: ...public_signer.p12` / distributor errors

Do **not** add `public_signer.p12` manually. Let the Tizen CLI attach its default distributor:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" security-profiles add `
  -n ccloud-tv `
  -a "C:\tizen-studio-data\keystore\author\ccloudtv-author.p12" `
  -p "Ccloud2026x" -f -A
```

The CLI resolves the correct bundled distributor and password. Confirm with
`tizen security-profiles list`.

### `Profile 'ccloud-tv' does not exist`

Run `npm run package`; it creates the profile when missing. Or follow
[INSTALL.md step 4](INSTALL.md#4-create-the-security-profile).

### `tizen package` succeeds but no `.wgt` appears

Check the output path printed by the CLI. `scripts\package.ps1` passes
`-o artifacts -- dist` and then normalises the artifact to `artifacts\CCloud.wgt`. Running the
CLI by hand from a different working directory produces the file elsewhere.

### The archive is unsigned / TV rejects it

An unsigned `.wgt` (created with `-Unsigned`) is for inspection only. TVs require
`author-signature.xml` and `signature1.xml`. Re-run `npm run package` without `-Unsigned` and
verify the script prints:

```
Contents OK: 10 files, distributor signature: True
```

---

## Installation

### `No TV is connected`

`install.ps1` refuses to guess. Connect first:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Connect
```

or pass a serial/target explicitly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Serial 192.168.1.50:26101
```

### `Install failed` / certificate error

- The TV is not in Developer Mode.
- The widget was signed with a different author certificate than the TV trusts. Sideloading
  trusts the certificate used at install time, so keep `ccloudtv-author.p12`.
- The package version did not increase and the TV refuses a same-version reinstall; rebuild with
  a higher `version` in `config.xml` or uninstall first.

### App installs but does not appear in the app list

Samsung TV app lists refresh on reboot or after opening the Apps panel. Power-cycle the TV. If it
still does not appear, launch it directly:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" run -p ccloudtv01.ccloud
```

---

## Runtime

### Black screen or logo only

1. Watch the log for `[app] unhandled error`.
2. Confirm `dist/app.js` exists inside the installed widget (repackage if unsure).
3. Check the boot status text: if it stays on "Starting…", the bundle did not execute.
4. Ensure the JS bundle matches the `config.xml` content entry (`index.html` → `app.js`).

### Catalogue empty with a retry panel

The API is unreachable or returned an error. The panel shows the mapped message (network,
timeout, HTTP status, parse). Check:

- TV internet access and DNS.
- The service status from a PC:

```powershell
Invoke-WebRequest "https://server-hi-speed-iran.info/api/genre/all/4F5A9C3D9A86FA54EACEDDD635185"
```

- Whether the network blocks the API or CDN hosts.

The TV build requests the API directly, allowed by `<access origin="*">` in `config.xml`. Do not
add a proxy on the TV.

### Posters are blank

Images load lazily with a concurrency cap and one retry. Blank frames mean the image host refused
or timed out; the card keeps its gradient/initials placeholder. Open the detail screen to confirm
the app itself is working. Persistent failures usually indicate the poster CDN is blocked on the
TV's network.

### Focus does not move visually

Every interactive element must have `data-focusable` **and** a `tabindex`. The shared `h()`
factory sets `tabindex="-1"` for any `focusable: true` control, which is required for non-native
elements (`article`, `div`). If you add markup manually, include both attributes.

### BACK exits instead of going back

BACK pops the modal first, then the router stack. At the root screen it asks for exit
confirmation. If BACK exits early, the router stack was reset (section navigation uses `reset`
by design) or the screen consumed the key in `onBack`.

---

## Playback

### "Playback failed" on TV

The player shows the AVPlay message and auto-retries after 3 seconds. Common causes:

- The CDN host is blocked or the stream URL expired.
- The container/codec is not supported by the TV (e.g. a codec AVPlay rejects).
- The TV lost network mid-stream.

Use **Retry**, or **Choose quality** to switch to another source. The quality menu reopens the
same title at the current position.

### No audio or subtitle menu entries

AVPlay reports tracks via `getTotalTrackInfo`. The menus list only tracks present in the file.
Files with a single embedded track show a single entry. There are no external subtitle URLs in
this catalogue: subtitle sidecars return 401.

### Subtitles do not change colour/size

Embedded text subtitles are drawn by the app, so the subtitle appearance settings do apply. If a
cue never appears at all, the stream probably carries a bitmap track (PGS/VobSub) with no text for
the web layer; those stay with the TV renderer and cannot be restyled. If the stream reports no
text track at all, the player's subtitle menu says so instead of failing silently.

### Resume point is missing

Resume points are stored for positions above 15 seconds and are cleared within 10 seconds of the
end. A new quality/source gets its own key. Clearing watched history does not clear resume points;
reset the app data (Settings → reset, or reinstall) to remove them.

### Speed menu is limited

AVPlay supports 1×, 2×, 4× and 8×. Other rates are intentionally absent.

---

## Desktop preview

### API calls fail in the browser with a CORS error

The live API sends no `Access-Control-Allow-Origin`. Use `npm run serve`; it injects
`window.__CCLOUD_PREVIEW__` and proxies `/__api` to the live service. Opening `dist/` over
`file://` or a plain static server will hit CORS.

### `502 Preview proxy failed`

The preview server could not reach the API. Confirm the PC has internet access; the TV is
unaffected (it does not use the proxy).

### Video does not play in the preview

The preview uses the HTML5 player. Chromium may reject some containers/codecs the TV supports, and
vice versa. Preview playback proves the URL and the UI flow, not TV codec support.

---

## Storage

Settings, favourites, watched marks and resume points use `localStorage`, namespaced:

```
ccloud.settings.v1
ccloud.favorites.v1
ccloud.watched.v1
ccloud.resume.v1
ccloud.welcome.v1
```

If the TV blocks storage, the app shows a one-time warning and falls back to memory for the
session. Settings and favourites then do not survive a restart.

To force a clean state during development, uninstall and reinstall the widget, or clear the
values from the TV's app data.

---

## Escape hatches

```powershell
# Rebuild everything from scratch
powershell -ExecutionPolicy Bypass -File scripts\clean.ps1
npm install
npm run verify

# Recreate the signed widget
npm run package

# Reconnect and deploy
powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Ip <tv-ip>
npm run deploy
```
