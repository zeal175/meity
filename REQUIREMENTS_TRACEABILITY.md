# Requirements traceability

## Sources

The protocols come from the KHOJ Talent Hunt Technical Handbook (October 2026). The benchmarks
come from the challenge concept note, "Digitization and AI Integration of SAI Battery Fitness
Assessment" (v2.0, 07.04.2026).

Where the two disagree, the handbook is followed:

- Sit-ups are 45 s for every age.
- The endurance run is 800 m for every age.
- The medicine ball is 2 kg for male athletes and 1 kg for female athletes.
- Weight is recorded to the nearest kilogram.

## Status labels

- **Implemented:** in the code and covered by `npm run check` or the build.
- **Synthetic only:** the logic passes simulated sequences, but has no real-athlete validation yet.
- **Not in this build:** needs systems outside this repository.

| Requirement | Where | Status |
|---|---|---|
| All 10 tests digitised, in handbook order | `lib/domain.ts` `PROTOCOLS`, `lib/tests/`, `components/capture/`. The seven filmed tests share `CaptureScreen`, and the 800 m uses the lap timer. | Implemented |
| Fully offline on basic Android phones | Local MediaPipe assets (`lib/vision/runtime.ts`, `scripts/sync-mediapipe.mjs`). Lite model live, Full only for still reads. CPU delegate on low-end phones. On Android the `NativePose` plugin runs the same `.task` files from the APK (`lib/vision/nativePose.ts`, `android/app/src/nativePose/`), with the WebView as fallback. | Implemented. Airplane-mode run on a phone pending (see `docs/mobile-build.md`). |
| Height within ±1 cm | `lib/tests/height.ts`: wall marks, person mask, median of about 20 frames, parallax correction | Synthetic only (±0.6 cm) |
| Jumps within ±2 cm | `lib/tests/vjump.ts`, `lib/tests/bjump.ts` | Synthetic only. Vertical jump ±1.5 cm at 60 fps and ±2 cm at 30 fps. Broad jump ±2 cm from the mask. |
| Sit-up accuracy ≥ 95% | `lib/tests/situps.ts`, with the handbook's three fouls and partner rejection, counted at the elbow–knee touch | Synthetic only (exact in every scenario) |
| Shuttle touch detection ≥ 95% | `lib/tests/shuttle.ts`: hand-touch rule per turn, 4 splits, invalid on a missed touch | Synthetic only (3 of 3 touches, missed touch caught) |
| Run timing within ±1 s | `lib/tests/sprint.ts` (±0.03 s synthetic), with the handbook's Ready and Go and a retake when the camera moves. `EnduranceTimer.tsx` lap timer for the 800 m, as the handbook's stopwatch (its GPS mode is hidden on this test). | Synthetic only for the 30 m. The lap timer is the coach's own timing. |
| Marks stay in place when the phone turns, and an attempt stops if the phone moves | `lib/vision/anchor.ts` (rotation mapping, picture search, guard), `components/capture/markKeeper.ts`, `watchOrientation` in `lib/vision/sensors.ts` | Synthetic only (`scripts/check-anchor.ts`). Drift and guard limits to be measured on a phone. |
| Hand entry on every test, labelled Manual | `app/assess/session/page.tsx`; vertical jump takes both reaches (`parseReachPair` in `lib/domain.ts`) | Implemented |
| Spoken start commands | `lib/vision/speech.ts`; `prepareVoice` and `speak` in `StationPlugin.java` (Android text-to-speech, installed voices only) | Implemented. A Hindi voice depends on the phone. |
| Start from a volume key or Bluetooth remote | `dispatchKeyEvent` in `MainActivity.java`, `captureKeys` in `StationPlugin.java`, `watchCaptureKeys` in `lib/native.ts` | Implemented, untested with a real remote |
| Heat and battery warnings | `deviceHealth` in `StationPlugin.java` | Implemented. Heat needs Android 10 or later. |
| Best of N chosen automatically | `pickBest` in `lib/domain.ts`, `resultIndex` in `lib/norms.ts` | Implemented |
| 500+ sessions on the device | IndexedDB record (`lib/db-store.ts`, `lib/store.tsx`), clips in a separate IndexedDB store | Implemented |
| Tamil and English | `lib/i18n/` with about 750 strings, run-time templates, coverage check `scripts/check-i18n.ts` | Implemented |
| Offline PDF report card with percentiles | `app/athletes/card/`, `lib/norms.ts`, native print (`StationPlugin`) | Implemented. Percentiles are local because the handbook has no norms. |
| BMI category | `lib/bmi.ts`: Indian adult cut-offs, WHO 2007 BMI-for-age by LMS; WHO table in `lib/who-bmi.ts` | Implemented for ages 5–19 and adults; checked against WHO's published SD lines. |
| Parental height, measured or self-reported | Athlete profile fields; mid-parental height on the card, labelled indicative | Implemented |
| Uploaded video analysis | `CaptureScreen` file source, with the same analyzers and calibration | Implemented |
| 720p MP4 evidence per attempt | `lib/media.ts` `startClip` (MP4/H.264 first, WebM fallback), spoken announcement, key frame stills | Implemented. MP4 depends on the phone's WebView. |
| Geo-tag and timestamp per attempt | `lib/geo.ts`, attempt `geo`, shown on the reports and card | Implemented |
| Consent, guardian for minors, audit trail | `lib/actions.ts`, athlete page consent panel, Privacy screen | Implemented |
| No data leaves the phone | No upload code. CSP `connect-src 'self'` also blocks MediaPipe's built-in telemetry. On the native path the plugin's manifest overlay and network security config block it (`android/app/src/nativePose/`). | Implemented. On an OPPO CPH1823 (12 Nov) the app opened no network socket in a full session of native camera tests. |
| Android APK | `android/` with the `Station` plugin and permissions | Implemented |
| iOS build | `ios/` with the plugin in `SceneDelegate.swift` | Written, not compiled (no Mac) |
| APAAR, Aadhaar or NSRS login, backend sync, district dashboards | None | Not in this build |
| Accuracy validation on real athletes | None yet | Not in this build. Needs consented recordings with hand-measured ground truth. |
