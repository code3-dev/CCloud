# Android TV remote and APK build

This branch is the Android TV test branch. It preserves the original master branch.

## Included
- A GitHub Actions workflow to build the universal debug APK.
- A manual build option under Actions.
- Android SDK 36 and Java 17 setup.

## APK
After a successful run, download the artifact named CCloud-AndroidTV-debug-apk from the workflow run. This is a debug APK for sideload testing, not a Play Store-signed release.
