# Installing CCloud on a Samsung TV

This guide covers a complete path from a clean Windows machine to a running app on a Samsung
Tizen 6.0 TV. The delivered project already contains a built and signed widget; you can skip to
[step 7](#7-prepare-the-tv) if you only want to install it.

---

## 1. Prerequisites

- **Node.js 18+** (tested with 20.20.2) and npm.
- **Samsung Tizen Studio** with the CLI tools (tested with Tizen CLI 2.5.25 / sdb 4.2.36).
  Install the *Web CLI* and *TV extensions*; the default install path is `C:\tizen-studio`.
- A Samsung TV on the **same LAN** as the PC, with **Developer Mode** available.
- The TV and PC must be able to reach `server-hi-speed-iran.info` and the media CDN hosts.

Verify the toolchain:

```powershell
npm run check:env
```

The script reports Node, npm, project dependencies, Tizen CLI, sdb, the author certificate, the
security profile and connected TVs. It exits non-zero only for blocking problems.

If Tizen Studio is installed elsewhere:

```powershell
setx TIZEN_STUDIO "D:\Samsung\tizen-studio"
```

---

## 2. Install project dependencies

```powershell
cd D:\MyApps\CCloud-Tizen
npm install
```

---

## 3. Create an author certificate

A Tizen author certificate signs the widget. Create one once:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" certificate `
  -a CCloudTV `
  -f ccloudtv-author `
  -p "<your-password>" `
  -c IR `
  -e dev@ccloud.tv `
  -n "CCloud TV" `
  -o CCloud `
  -s Tehran `
  -u TV
```

Tizen writes it to `C:\tizen-studio-data\keystore\author\ccloudtv-author.p12`.

> **This machine's development certificate**
> File: `C:\tizen-studio-data\keystore\author\ccloudtv-author.p12`
> Alias: `ccloudtv` · Password: `Ccloud2026x`
> This is a local sideloading certificate. Generate a new one and use Samsung's distributor
> certificate before any store submission; do not reuse this password in production.

If you use a different path or password, set:

```powershell
setx CCLOUD_AUTHOR_CERT "D:\certs\my-author.p12"
setx CCLOUD_AUTHOR_PASSWORD "my-password"
```

`package.ps1` prompts for the password once if the variable is not set.

---

## 4. Create the security profile

`scripts\package.ps1` does this automatically when the profile is missing. To do it manually:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" security-profiles add `
  -n ccloud-tv `
  -a "C:\tizen-studio-data\keystore\author\ccloudtv-author.p12" `
  -p "Ccloud2026x" `
  -f -A
```

The Tizen CLI automatically attaches the SDK's bundled distributor certificate
(`tizen-distributor-signer.p12`) and writes the matching `.pwd` files under the Tizen data
directory. Sideloaded TV apps are accepted with this default distributor; a Samsung Store build
needs Samsung's own distributor certificate instead.

Check it:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" security-profiles list
```

---

## 5. Build

```powershell
npm run build
```

Output is `dist/`:

```
dist/index.html
dist/app.js
dist/styles/app.css
dist/assets/fonts/*.ttf
dist/assets/img/logo.png
dist/icon.png
dist/config.xml
```

`npm run watch` rebuilds TypeScript and re-copies HTML/CSS/assets/config while you edit.

---

## 6. Package and sign

```powershell
npm run package
```

This runs the build (unless `-SkipBuild`), ensures the profile, signs with the author and
distributor certificates, and writes:

```
artifacts\CCloud.wgt      (~321 KB, signed)
```

The script verifies the archive contains `index.html`, `config.xml`, `author-signature.xml`
and at least one `signatureN.xml`.

Useful variants:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -SkipBuild
powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -Unsigned   # inspection only
```

---

## 7. Prepare the TV

1. Connect the TV and PC to the **same network** (avoid guest Wi-Fi and client isolation).
2. On the TV: **Apps** → focus the app grid → press **12345** → **Developer Mode** → **On**.
3. Enter **Host PC IP** = this PC's LAN IPv4 address (`ipconfig`).
4. Reboot the TV (hold **Power** until the Samsung logo reappears).
5. Confirm the PC can reach the TV: `Test-NetConnection <tv-ip> -Port 26101`.

Notes:

- Some 2021 models only show the 12345 dialog when the Apps screen has focus.
- The TV's IP may change; reserve it in your router or re-run discovery.
- Developer Mode may switch itself off after a firmware update or long power-off.

---

## 8. Find and connect the TV

```powershell
powershell -ExecutionPolicy Bypass -File scripts\discover-tv.ps1 -Connect
```

Discovery sends an SSDP search for Samsung devices, then connects sdb to port 26101. If discovery
is blocked, pass the address directly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\connect-tv.ps1 -Ip 192.168.1.50
```

Confirm:

```powershell
& "$env:TIZEN_STUDIO\tools\sdb.exe" devices
# 192.168.1.50:26101   device
```

---

## 9. Install and launch

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
powershell -ExecutionPolicy Bypass -File scripts\launch.ps1
```

Or all at once:

```powershell
npm run deploy
```

Manual equivalents:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" install -n "D:\MyApps\CCloud-Tizen\artifacts\CCloud.wgt"
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" run -p ccloudtv01.ccloud
```

Application identity:

| Field | Value |
| --- | --- |
| Package id | `ccloudtv01` |
| Application id | `ccloudtv01.ccloud` |
| Widget id | `http://ccloud.tv/app` |
| Version | `1.0.0` |
| Required Tizen | `6.0` |

The app appears in the TV's app list as **CCloud** once installed.

---

## 10. Update and uninstall

Install the new `.wgt` over the old one:

```powershell
npm run deploy
```

Tizen replaces the existing package and keeps app data (localStorage is per widget and usually
survives an update).

Uninstall:

```powershell
& "$env:TIZEN_STUDIO\tools\ide\bin\tizen.bat" uninstall -p ccloudtv01
```

---

## 11. Watch logs

```powershell
powershell -ExecutionPolicy Bypass -File scripts\logs.ps1
powershell -ExecutionPolicy Bypass -File scripts\logs.ps1 -Filter CCloud
powershell -ExecutionPolicy Bypass -File scripts\logs.ps1 -Clear
```

Press **Ctrl+C** to stop streaming. The app logs `[api]`, `[player]`, `[avplay]` and `[platform]`
prefixed lines.

---

## 12. Desktop preview

```powershell
npm run serve
```

Open `http://127.0.0.1:4173/`. The preview server injects a flag that routes API calls through
`/__api`, a proxy to the live service, because the service does not send CORS headers. The TV
build never uses the proxy.

The preview uses the HTML5 player. It is suitable for layout, focus, navigation, search,
favourites, settings and stream validation, but **not** for AVPlay behaviour.
