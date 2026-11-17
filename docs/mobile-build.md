# AthleteVision mobile builds (Capacitor 8)

The static Next.js export in `out/` is bundled into the Android and iOS shells. There is no remote
`server.url`: the WebView loads the bundled files from `https://localhost` on Android. The
MediaPipe WASM runtime and both pose models ship in `public/mediapipe/`:

| File | Size |
|---|---|
| `vision_wasm_internal.wasm` | 14.6 MB |
| `pose_landmarker_lite.task` | 5.8 MB |
| `pose_landmarker_full.task` | 9.4 MB |

The app works in airplane mode.

## Prerequisites

- Node 20 or later.
- JDK 21. Capacitor 8's Android library compiles with `--release 21`. On Windows, Android
  Studio's bundled JBR works: `C:\Program Files\Android\Android Studio\jbr`.
- Android SDK platform 36. Point `android/local.properties` at it, for example
  `sdk.dir=C:\\Users\\<you>\\AppData\\Local\\Android\\Sdk`.
- For iOS: Xcode 15 or later on macOS.

## Web export

```bash
npm ci               # postinstall copies the MediaPipe WASM into public/mediapipe
npm run check
npm run build:web    # writes out/
```

## Sync and build Android

```bash
npx cap sync android
cd android
./gradlew assembleDebug      # app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease    # app/build/outputs/apk/release/app-release.apk
```

On Windows PowerShell, set the JDK before running Gradle:

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
cd android
.\gradlew.bat assembleRelease
```

The first build downloads Gradle 8.14.3 (about 225 MB), which services.gradle.org serves from
GitHub. It also installs Android SDK Platform 36 and Build-Tools 35 if they are missing. If the
wrapper times out after 10 s on a slow link, download `gradle-8.14.3-all.zip` yourself and check it
against the `.sha256` file published next to it. Put it in the folder the failed run created under
`~/.gradle/wrapper/dists/gradle-8.14.3-all/`, then run Gradle again.

On Windows, `cap sync` rewrites `android/app/capacitor.build.gradle` and
`android/capacitor.settings.gradle` with CRLF line endings only. `git checkout --` on both restores
them.

### Release signing

`android/app/build.gradle` signs the release build when `android/keystore/keystore.properties`
exists. Create that file by copying `keystore.properties.example`. The file itself is gitignored.

> **Flag:** the release keystore `android/keystore/athletevision-release.jks` **is committed** to
> the repository, deliberately (`.gitignore` un-ignores it). Its passwords are the ones in the
> example file. That is acceptable for hackathon rebuilds, but anyone with the repository can sign
> as this app. Generate a new key and keep it out of git before any Play Store listing.

Without `keystore.properties`, Gradle produces `app-release-unsigned.apk`.

## What the Android shell adds

- **`StationPlugin.java`.** The app's own Capacitor plugin, registered in `MainActivity` before
  `super.onCreate`. It has two methods:
  - `print({ name })` opens the system print sheet through `WebView.createPrintDocumentAdapter`
    at A4. "Save as PDF" in that sheet gives a vector PDF of the report card, laid out by the
    print CSS, with Tamil shaped correctly.
  - `keepAwake({ on })` sets `FLAG_KEEP_SCREEN_ON` during captures and the timed run, because
    older WebViews have no Wake Lock API.
- **`StationChromeClient.java`.** Installed by `MainActivity`, it hands the WebView's camera,
  microphone and location prompts to Capacitor one at a time. Capacitor keeps a single listener for
  them, so overlapping prompts used to close the app on the first camera open ("Either grant() or
  deny() has been already called").
- **Permissions in `AndroidManifest.xml`:**
  - `CAMERA`
  - `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`, for the spoken announcement on saved clips
  - `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`, for the attempt geo-tag and the GPS run
  - `VIBRATE`

  Every hardware feature is `required="false"`. Capacitor's WebChromeClient asks for the runtime
  permission the first time the page uses the camera, microphone or location.

## iOS

### One-command setup (Mac + friend laptop)

From the project root, after Xcode and Node 20+ are installed:

```bash
npm run setup:ios
```

That installs npm deps, builds `out/`, runs `cap sync ios`, resolves Swift packages, and opens
Xcode. Then in Xcode: pick your Team under Signing & Capabilities, select the iPhone, press ▶.

### Manual steps

1. `npx cap sync ios`, then open `ios/App/App.xcodeproj`.
2. Under Signing & Capabilities, choose your team. The bundle id is `com.athletevision.app`.
3. Product → Archive → Distribute (TestFlight or Ad Hoc).

`SceneDelegate.swift` also holds two classes:

- `MainViewController`, a `CAPBridgeViewController` that registers the plugin. `Main.storyboard`
  points at it too.
- `StationPlugin`, which uses `UIPrintInteractionController` with the web view's print formatter
  and `isIdleTimerDisabled`.

`Info.plist` has usage strings for the camera, the microphone and location when in use.

**Not yet compiled.** These iOS changes have not been built, because the work was done on
Windows. Build once on a Mac before relying on them.

## Emulator smoke test (8 November 2026)

The debug APK was run on an Android 17 (API 37) emulator, WebView 156, software rendering. The page
was driven over WebView DevTools.

| Check | Result |
|---|---|
| App starts, Capacitor native, `Station` plugin present | Pass |
| MP4 recording supported (`video/mp4;codecs=avc1.42E01E,mp4a.40.2`) | Pass |
| Permission prompts: location, camera and microphone requested at the same instant | Pass after the fix: one dialog at a time, no crash. Before it, the app closed. |
| Pose model loads from the bundle; telemetry call blocked by the CSP | Pass. Lite on CPU, about 600–860 ms a frame on this emulator, which has no GPU. |
| Sit-ups capture: setup card, "turn the phone sideways" in portrait, readiness chips, slow-phone warning | Pass |
| Recorded attempt: spoken-announcement prompt, 3-2-1, stop, review | Pass. The clip is a 1280×720 MP4 that plays in review. |
| No athlete in view | Pass: "Recapture required: the athlete was out of view" |
| "Analyse a video" with a 720p MP4 | Pass: analysed and labelled "From a video" |
| Screen kept on during capture (`KEEP_SCREEN_ON` on the window) | Pass |
| Location fix in the WebView | Pass: ±5 m from emulator GPS |
| Report card → Print or save PDF | Pass: Android print sheet, A4, two light pages |
| Tamil on the athlete page | Pass: Tamil script shaped correctly |
| Reload or deep link on a non-home screen | Pass after the fix: session, report card, bare `/athletes`; an unknown address goes home without looping |
| Status bar icons readable in dark and sunlight themes | Pass after the fix |

Not covered by the emulator: counting real sit-ups or jumps (its camera shows a virtual room with
nobody in it), GPU-delegate speed on a real phone, and writing an actual PDF file through "Save as
PDF". Do these with the checklist below.

## Smoke checklist on a phone

1. Fresh install. Sign in as coach, load the samples or add an athlete, then grant consent.
2. Open a camera test. Allow the camera and microphone, and check the live preview and the
   overlay line up.
3. Open Settings → About and confirm “Ready for airplane mode”. Turn on airplane mode, kill and
   reopen the app, and run two tests plus a report card. The model must load from the bundle.
   After reconnecting, open Queue → Simulate sync (marks results synced; no upload).
4. Sit-ups: run a 45 s attempt. The counter and the flash, beep and buzz fire for each counted
   sit-up, and fouls show a reason.
5. Save the attempt. In the report, play the saved clip (MP4 on most Android phones).
6. Use "Analyse a video" on a recorded MP4 and check the result matches.
7. Open the report card, tap "Print or save PDF", and save a PDF. Then switch to Tamil and save
   it again.
8. Turn on sunlight mode (sun icon) and check the screens outdoors.
9. 800 m GPS: allow location. The distance should count up and stop at 800 m.

## Scripts

| Script | Purpose |
|---|---|
| `npm run check` | Domain, analyzer and Tamil-coverage checks |
| `npm run build:web` | Next static export to `out/` |
| `npm run mobile:sync` | Export, then `cap sync` |
| `npm run mobile:android` | Sync and open Android Studio |
| `npm run mobile:ios` | Sync and open Xcode |
| `npm run setup:ios` | Full Mac iOS prep: npm install, web build, sync, SPM resolve, open Xcode |
