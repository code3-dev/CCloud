# Android TV remote and APK build

This branch contains Android TV navigation and player remote-control improvements.

## Changes
- Search screen requests initial focus only on Android TV.
- Search results and country items expose visible D-pad focus.
- Search requests are cancelled when the query changes; stale results do not replace newer results.
- Player controls support configurable left/right seeking while the overlay is hidden.
- Player overlay has dedicated rewind, play/pause, and forward controls.
- Player overlay remains visible longer on TV and keeps focus on its controls.
- Existing track selection dialog provides audio-track and subtitle selection.

## Build APK
The GitHub Actions workflow named "Build Android TV APK" builds a universal debug APK on pushes and can also be started manually from the Actions tab.

Download the "CCloud-AndroidTV-debug-apk" artifact from a successful workflow run. Debug APKs are installable for testing; they are not Play Store release builds.
