# AthleteVision mobile builds (Capacitor)

Static Next.js export (`out/`) is wrapped by Capacitor for Android and iOS. There is no remote `server.url`; the WebView loads bundled assets. MediaPipe WASM and pose models ship under `public/mediapipe/` for offline pose.

## Prerequisites

- Node 20+
- JDK 21+ (Capacitor Android library compiles with `--release 21`; JDK 17 is not enough for `assembleRelease`)
- Android SDK (API 36) with `ANDROID_HOME` / `sdk.dir`
- Xcode 15+ on macOS for iOS Archive / TestFlight
- CocoaPods if your Xcode project uses Pods (Capacitor SPM may not need them)

## Web export

```bash
npm install
npm run check
npm run build:web   # writes out/
```

Routes use query params so export works:

| Path | Query |
|---|---|
| `/athletes/detail/` | `?id=` |
| `/assess/` | `?athleteId=` |
| `/assess/session/` | `?athleteId=&testCode=` |
| `/report/` | `?id=` |

## Capacitor sync

```bash
npm run mobile:sync   # build:web + npx cap sync
# or
npx cap sync
```

Config: `capacitor.config.ts` — `webDir: "out"`, `androidScheme` / `iosScheme: "https"`, no live reload URL.

## Android release APK

1. Copy `android/keystore/keystore.properties.example` to `android/keystore/keystore.properties`.
2. Create or place a JKS at the `storeFile` path (hackathon demo key: generate with `keytool` as in the example passwords).
3. Point `android/local.properties` at your SDK:

   ```
   sdk.dir=/path/to/Android/sdk
   ```

4. Build:

   ```bash
   export JAVA_HOME=…   # JDK 21+
   export ANDROID_HOME=…
   cd android && ./gradlew assembleRelease
   ```

5. Artifact: `android/app/build/outputs/apk/release/app-release.apk`

Camera permission is declared in `AndroidManifest.xml` (`CAMERA`, hardware `required=false`). `getUserMedia` still runs in the WebView; no Capacitor Camera plugin.

### Demo keystore note

`keystore.properties` and `*.jks` are gitignored. For a shared hackathon build, generate a local keystore once and keep passwords out of the remote. Rotate before any store listing.

## iOS Archive / TestFlight

1. Sync web assets: `npx cap sync ios`
2. Open the project: `npx cap open ios` (or open `ios/App/App.xcodeproj`)
3. In Xcode → **Signing & Capabilities**, select your Team and ensure bundle id `com.athletevision.app` is unique to your account if needed.
4. Select a physical device or **Any iOS Device (arm64)**.
5. **Product → Archive**, then **Distribute App** → App Store Connect / TestFlight or Ad Hoc.
6. Confirm `NSCameraUsageDescription` is present in `ios/App/App/Info.plist` (camera prompt for assessments).

## Smoke checklist

1. Fresh install → role/session → create athlete → grant consent
2. Open assessment session → allow camera → see live preview
3. Airplane mode → pose still loads from bundled `/mediapipe/`
4. Save attempt → open report via `/report/?id=`

## Scripts

| Script | Purpose |
|---|---|
| `npm run build:web` | Next static export |
| `npm run mobile:sync` | Export + `cap sync` |
| `npm run mobile:android` | Sync and open Android Studio |
| `npm run mobile:ios` | Sync and open Xcode |
