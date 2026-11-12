# Technical documentation

## Shape of the app

AthleteVision is a Next.js 15 static export (`output: "export"`, `trailingSlash: true`) that
Capacitor 8 wraps as an Android and iOS app (`webDir: "out"`). Everything runs in the WebView,
and there is no server. Routes take query parameters so the export stays static:

- `/athletes/detail/?id=`
- `/athletes/card/?id=`
- `/assess/?athleteId=`
- `/assess/session/?athleteId=&testCode=`
- `/report/?id=`

| Folder | Contents |
|---|---|
| `app/` | Screens: sign-in, athletes, athlete page with the battery grid, report card, test catalogue, test session, per-test report, queue, privacy |
| `components/capture/` | `CaptureScreen` (camera or uploaded video, calibration taps, live overlay, countdown, review) for all seven filmed tests, `markKeeper.ts` (marks that follow the phone, and the phone-moved guard), `EnduranceTimer` (lap timer; GPS is off for the 800 m), placement diagrams |
| `components/` | App shell (`Screen`, language and sunlight switches), `Evidence` (key frame and clip), `VideoStorage`, press feedback |
| `lib/vision/` | MediaPipe loader, frame clock, person tracking and smoothing, geometry, motion sensing, audio cues, tilt and orientation sensors, mark anchors (`anchor.ts`), spoken prompts (`speech.ts`) |
| `lib/tests/` | One analyzer per camera test, capture plans, calibration, shared ground and wall scales |
| `lib/` | Protocols (`domain.ts`), records (`actions.ts`, `select.ts`), storage (`store.tsx`, `db-store.ts`, `media.ts`), BMI, report-card standing (`norms.ts`), i18n, native bridge |
| `scripts/` | `check.ts` (domain), `check-analyzers.ts` with `sim/` (analyzers on synthetic sequences), `check-anchor.ts` (marks that follow the phone, on synthetic pictures), `check-i18n.ts` (Hindi and Tamil coverage), `sync-mediapipe.mjs` (copies the WASM runtime into `public/mediapipe`) |
| `android/`, `ios/` | Capacitor shells with the app's `Station` plugin |

## Vision pipeline

1. **Model loading (`lib/vision/runtime.ts`).** This is the only place MediaPipe Tasks Vision
   1.2.2 is loaded. The WASM runtime and both models come from `/mediapipe` inside the bundle.
   Pose Landmarker Lite (5.8 MB) runs in VIDEO mode for live tracking. Pose Landmarker Full
   (9.4 MB) runs in IMAGE mode with the person mask, on the few frames that decide a result:
   height, the reach hold, the jump landing. The GPU delegate is tried first and the CPU is the
   fallback. Low-end phones start on the CPU. The first inference runs during setup, so shader
   compilation is not timed as part of an attempt.
2. **Frames (`lib/vision/frames.ts`).** `requestVideoFrameCallback` stamps each frame with its
   capture time (camera) or media time (file). The camera and uploaded videos go through the
   same path. Uploaded files play at a rate the phone can keep up with. The camera opens with
   the facing direction only. Height then asks for a sharper mode (`raiseResolution`, 1280 px
   long side) and keeps it only if the picture is still turned the same way. Chrome on Android
   reports a portrait size but matches the request against the camera's landscape modes, then
   crops to fit. Asked for 960×1280, a Galaxy A17 gave a 1280×960 band from the middle of the
   upright picture, 56% of its height, so the size is also asked for the other way round.
3. **Tracking (`lib/vision/pipeline.ts`, `filters.ts`).** The athlete is chosen once and followed.
   A partner holding the feet, or a second runner, is reported separately and never counted.
   Keypoints are smoothed with a One Euro filter scaled to body size. Timing events use the raw,
   unsmoothed points, because smoothing flattens a jump's apex by several centimetres.
4. **Geometry (`lib/vision/geometry.ts`, `lib/tests/geom.ts`).** All angles and distances are in
   video pixels, so the aspect ratio cannot bend them.
   - Wall tests read against tapped wall marks: two marks give a linear scale, three correct
     for camera pitch.
   - Ground tests use a 1-D perspective scale along the tape, with zero where the tapped line
     crosses it.
   - A point beside the tape, such as a heel or a ball off the line, is carried onto it through
     the vanishing point of lines across the tape.
5. **Motion (`lib/vision/motion.ts`).** Frame differencing on a small grey copy of the frame
   handles things too small or fast for pose: the sprinter at 20 m and the medicine ball. It is
   also much cheaper, so the sprint can run at 60 fps.
6. **Analyzers (`lib/tests/*.ts`).** Each is pure TypeScript with the contract
   `start → push(frame) → view() / drainEvents() → finish()`. Live views carry a caption,
   readiness checks, cues and events. `finish()` returns value, validity, reasons, quality,
   events and metrics, which are stored on the attempt as `details`. The analyzers never touch
   the DOM. They draw through a small `Painter` interface, so the offline checks run them
   unchanged.

**Speed on budget Android phones.** On a Galaxy A17 5G (SM-A176W: Mali-G68 with two cores,
4 GB, WebView 138), the Lite model took 140–230 ms a frame in the WebView, where iPhones reach
20–30 fps. The causes, measured on that phone:

- MediaPipe's GPU path copies each camera frame into WebGL and waits for the result with a
  blocking `readPixels`. The same small GPU draws the live camera preview, and that alone kept it
  98–100% busy; with the preview hidden, GPU load fell below 20%.
- The CPU path is WebAssembly without threads, so it uses one core.
- The two-person tests (sit-ups, 4×10 m) run the person detector on every frame while only one
  person is in view, which added 60–95% to the model's cost (GPU 53 → 84 ms, CPU 94 → 183 ms,
  timed without the camera).

What the app does about it:

- `lib/vision/speed.ts` times both delegates on live frames once per phone and keeps the faster.
- On the native Android path, `lib/vision/nativeDelegate.ts` does the same for the plugin's CPU and
  GPU, between attempts. The GPU is used only after its landmarks match the CPU's on the phone's
  own frames, with enough free memory, and only when clearly faster; a tie stays on the CPU.
  The answer is kept per system build and app version (`docs/native-pose.md`, "The delegate").
- On the setup and marking screens the model runs at most once per two of its own frame times
  (`IDLE_PACE` in `CaptureScreen`), so the page keeps time for the sensors, the marks and taps.
  While the phone's delegates are still being timed and somebody is in view (the only frames the
  timing counts), only the cap of ten runs a second applies, so a slow phone runs the model back
  to back, as in an attempt, and the delegate kept is the faster one under attempt load.
- The page-wide film grain and the backdrop blurs are off while the camera screen is open: both
  were redrawn on every camera frame.
- Key frames for the evidence still are copied only during an attempt.
- On Android every filmed test now runs on the native path by default
  ([docs/native-pose.md](./docs/native-pose.md)): CameraX and the same MediaPipe release in a
  Capacitor plugin, on several CPU cores, off the page's thread. It ran the model 2.7–3.7× faster
  on the same phone (sit-ups). If it fails on a phone, the capture screen moves to the WebView
  path by itself. iPhones, the web and uploaded videos stay on the WebView path. On an older OPPO
  CPH1823 all eight filmed tests opened natively, and the seven with marks reached Start.
  Whole attempts of the other seven tests, and a live athlete, are still to be checked natively.

`TEST_BATTERY_STATUS.md` gives each test's method and its synthetic check results.

## Capture and evidence

`CaptureScreen` shows a contain-fit video with a canvas overlay in the same pixel space.

- **Calibration.** Taps are mapped from screen to video pixels, with a zoom loupe. A rotated
  phone throws away taps made in the other orientation.
- **Marks that follow the phone (`lib/vision/anchor.ts`, `components/capture/markKeeper.ts`).**
  Live camera, rear lens, tests with marks. The details and the phone measurements still to do
  are in [docs/capture-anchors.md](./docs/capture-anchors.md).
  - Each tap stores the phone's orientation, a 41 × 41 grey crop around the point and a texture
    score. They are saved with the calibration as `anchors`.
  - `watchOrientation` in `lib/vision/sensors.ts` keeps recent `deviceorientation` readings,
    matched to frame time. While the phone turns, each mark is moved by the rotation alone
    (`K R K⁻¹`, lens from `HEIGHT.focalPerLongSide`, axes by screen orientation).
  - When the phone settles, each textured mark is searched for near its predicted spot by
    normalized cross-correlation, and moved only on a clear, unique match. The search always
    uses the original crop, so errors do not build up. The calibration changes only when the
    phone is settled and a mark has moved by more than half a video pixel, so the analyzer is
    not rebuilt during a turn.
  - A start waits up to 2 s for the phone to be steady after the last tap: under 0.2° of turn
    over 400 ms, the limit the "Phone steady" chip uses.
  - **Guard.** During an attempt, a turn of more than 0.4° for 250 ms, or the textured marks
    and scene points shifting together by 2 px or more (on the 640 px working picture) in two
    looks 500 ms apart, calls `cancelRun`. Nothing is saved.
  - Saved marks are reused on a later visit only if the crops are found where they were.
- **Readiness chips.** Before the start, chips check that the body is in view, the camera is
  side-on, the phone is level (accelerometer) and the light is good enough. "Phone steady" or
  "Phone moving" shows where the phone has a gyroscope. Heat and low-battery chips come from
  `Station.deviceHealth`.
- **Start.** Timed tests start on a 3-2-1-GO countdown. The beeps are scheduled on the WebAudio
  clock and converted to the frame clock, which pins GO to within a few milliseconds. Other
  tests wait for the athlete to move. The 30 m (`cue: "ready-go"`) says Ready and Go once the
  analyzer reports the runner set (`readyForGo`), and its clock still starts at first movement.
- **Spoken prompts (`lib/vision/speech.ts`).** The Android WebView has no `speechSynthesis`, so
  the app speaks through `Station.speak`, which uses Android's `TextToSpeech` with installed
  voices only. On the web, `speechSynthesis` is used with an on-device voice where one exists.
  On iPhone and iPad the web voice is off: `speechSynthesis` takes the audio session and pauses
  camera capture (both tracks go muted and the preview freezes). With no voice, `say` returns
  false and only the tones sound.
- **iOS microphone.** Opening the microphone while the camera runs also pauses capture on iOS, so
  there the clip's mic opens together with the camera. If that leaves the preview blank, the
  camera is reopened without it and the clip has no sound. The preview is resumed whenever iOS
  paused it and the camera track is live again.
- **Repeat attempts.** After Save, with attempts left, the session page reopens `CaptureScreen`
  with `resume`, so it goes straight to the ready screen with the marks kept. `progress` shows
  the attempt number and the best so far.
- **Keys.** While the ready screen is open, a volume, camera or enter key (also a Bluetooth
  selfie remote) starts the attempt, with an 800 ms debounce. Keys do nothing during an attempt.
- **Saved clip.** `MediaRecorder` records the attempt at about 6 Mbit/s, choosing MP4/H.264
  first and WebM where MP4 is not supported. It includes sound for the coach's spoken
  announcement of the athlete's name, the test and the date.
- **Key frame.** The decisive frame is kept as an annotated still.
- **Where evidence is stored.** Clips and stills are stored in the IndexedDB database
  `athletevision-media`. The attempt's `media` rows point to them (`idb:clip/…`, `idb:still/…`)
  with `cloudPath: null`.

## Storage

- **The record.** It lives in IndexedDB (`athletevision` / `kv` / `db`): profiles, consent,
  assessments, attempts, media rows and the audit log. It moved there from localStorage, which
  stops at about 5 MB, a size a school's session timelines can reach. An older localStorage
  record is moved over once and then removed.
- **Writes.** They are queued, so at most one write runs at a time and only the newest state is
  written.
- **Read failures.** An unreadable record is never overwritten. The app shows an error and
  offers to start over.
- **Eviction.** The app asks the browser for persistent storage, so the record is not evicted
  under storage pressure.
- **Videos.** They can be deleted from the Privacy screen while the results are kept.
- **Best attempt.** It is chosen at read time (`pickBest`): the highest value, or the fastest for
  timed tests, among valid attempts only.

## Report card and standing (`lib/norms.ts`)

- **Current result.** For each athlete and test, this is the best valid attempt of the latest
  session that has one.
- **Percentile.** The handbook has no norm tables, so the comparison group is athletes of the
  same sex and age (in whole years on the test day) recorded on this phone.
  - The percentile is mid-rank: the share with a lower result, or a slower one for timed tests,
    with ties counted as half.
  - With fewer than 10 in the group, it widens to ±1 year. If it is still under 10, no
    percentile is shown.
  - Demonstration data is never compared.
- **Bands.** High potential from 85, Promising from 50, Emerging below 50.
- **Mid-parental height.** Tanner's formula: the parents' mean height plus 6.5 cm for boys, or
  minus 6.5 cm for girls, ±8.5 cm. The handbook asks for an approved method and calls any such
  estimate indicative only. The card labels it that way, and says when parent heights were
  self-reported.
- **BMI.**
  - Athletes aged 5–19 (61–228 completed months) are classed by WHO 2007 BMI-for-age z-score
    with the LMS method. Severe thinness is below −3 SD, thinness below −2, overweight above +1
    and obesity above +2. Beyond ±3 SD the score uses WHO's linear rule.
  - `lib/who-bmi.ts` holds the monthly L, M and S values copied unchanged from WHO's z-score
    expanded tables (bmi-boys / bmi-girls-z-who-2007-exp.xlsx, downloaded from who.int on
    8 November 2026; the files' SHA-256 is in the header). `scripts/check.ts` checks the z-score
    against the SD lines WHO publishes in the same tables (−3, −2, +1, +2, +3 and +4 SD at four
    ages for each sex), to within 0.01.
  - Athletes aged 19 and over use the Indian cut-offs of 23 and 25 kg/m².
  - Under 5 is outside this reference, so the card points to the WHO growth standards.
- **Print and PDF.** The card and reports print through the native `Station.print`. Android uses
  `WebView.createPrintDocumentAdapter` with `PrintManager` at A4, and iOS uses
  `UIPrintInteractionController`. The output is a vector PDF laid out by the print CSS, with
  Tamil shaped by the WebView. In a browser, the app calls `window.print()`. The print CSS
  switches to a light palette whatever the screen theme.

## Languages and display

- **Translation.** English text is the key. `lib/i18n/ta.ts` holds about 750 Tamil strings, and
  `translate()` looks a string up in three ways:
  - a direct match;
  - a template match for run-time strings such as "Landed 4.94 m", where captured values are
    translated too;
  - otherwise, sentence by sentence.
- **Parameters.** Calls with parameters (`t("{n} yrs", { n })`) must have a whole-key entry.
- **Coverage check.** `scripts/check-i18n.ts` walks the source with the TypeScript compiler and
  fails the build check if any UI string lacks Tamil.
- **Font and dates.** Poppins loads its Tamil script subset, and dates use `hi-IN` or `en-IN`.
- **Sunlight mode.** It sets `data-theme="sun"` (black on white, dark green accent, no glow or
  translucency). The setting is kept in `localStorage` and applied before the first paint.

## Native shell

- **The `Station` plugin.** This is the app's own Capacitor plugin.
  - Android: `android/app/src/main/java/com/athletevision/app/StationPlugin.java`, registered in
    `MainActivity`.
  - iOS: in `ios/App/App/SceneDelegate.swift`, registered by `MainViewController`.
  - Methods: `print({ name })` and `keepAwake({ on })`. The second uses `FLAG_KEEP_SCREEN_ON` on
    Android and `isIdleTimerDisabled` on iOS, because older WebViews have no Wake Lock API.
  - Android only:
    - `prepareVoice({ lang })` and `speak({ text })`: `TextToSpeech`, using a voice for the
      language only if it is installed and needs no network. The manifest's `<queries>` lists
      the `TTS_SERVICE` intent, which Android 11 and later need before an app can see the
      speech engine.
    - `captureKeys({ on })`: while on, `MainActivity.dispatchKeyEvent` passes volume, camera and
      enter keys to the page as a `captureKey` event instead of changing the volume.
    - `deviceHealth()`: battery level and charging state, and the thermal status from
      `PowerManager` on Android 10 and later.
    - `followPhone({ on })`: while on, the activity asks for `SCREEN_ORIENTATION_SENSOR`, so the
      screen turns with the phone even when the phone's rotation lock is on; off, it goes back
      to what the activity asked for before. `holdScreenFollowsPhone()` in `lib/native.ts` turns
      it on while a filmed test is open (the camera, its review and back) and off 0.6 s after
      the last hold ends, so the camera handing over to the review does not turn the screen back
      and forth. Without it, a sideways test on a locked phone kept asking for the phone to be
      turned. Where the app cannot turn the screen (iPhones, browsers, older builds), the capture
      screen compares the phone's tilt with the screen and, after 1.5 s of a phone held the
      test's way, says that the rotation lock is on.
- **The `NativePose` plugin (Android).** The camera and the pose models for the camera tests:
  `android/app/src/nativePose/`, built in when `nativePose=true` (the default here), registered by
  `MainActivity` when present. JS side: `lib/vision/nativePose.ts`. Its manifest overlay and
  network security config keep MediaPipe's usage logging from leaving the phone. Design, choices
  and measurements: [docs/native-pose.md](./docs/native-pose.md).
- **Android permissions.** `CAMERA`, `RECORD_AUDIO` with `MODIFY_AUDIO_SETTINGS` (spoken
  announcement), fine and coarse location (geo-tag and GPS run), and `VIBRATE`. Each hardware
  feature is optional. The WebView asks for the runtime permissions when the page first uses the
  camera, microphone or location.
- **One permission prompt at a time.** Capacitor's `BridgeWebChromeClient` keeps a single
  listener for these prompts, and Android shows one permission dialog at a time. Opening the camera
  also asked for the location tag, so the two prompts overlapped and the app closed with "Either
  grant() or deny() has been already called" on its first camera open. Two fixes:
  - `StationChromeClient.java`, installed by `MainActivity`, hands Capacitor one prompt at a time
    and ignores a repeated answer.
  - The capture screen asks for the location tag only after the camera or video has opened.
- **Reloads and deep links.** Capacitor's html5 mode serves the root `index.html` for every address
  without a file extension. `app/page.tsx` notices when it is shown at another address and loads that
  screen through the client router (`router.refresh()`), or goes home if the export has no such
  screen.
- **System bars.** `capacitor.config.ts` starts the status and gesture bars with light icons
  (`SystemBars.style: "DARK"`), because the app opens in its dark theme whatever the phone's
  setting. The sun switch changes them to dark icons (`syncSystemBars` in `lib/native.ts`).
- **iOS usage strings.** Camera, microphone and location when in use.

## Privacy and network

- **No network.** Nothing in the app makes a network call. A production content security policy
  (`connect-src 'self' blob: data:`) enforces this.
- **MediaPipe telemetry.** MediaPipe Tasks 1.2 posts usage logs to
  `https://odml.pa.googleapis.com/v1/log` every minute, and has no option to turn that off. The
  policy blocks it, and the model keeps working.
- **Consent.** Capture needs consent for capture, storage and analysis. Under-18s need a guardian
  on file. Revoking consent blocks new capture.
- **Audit and location.** Every change is written to the on-device audit log. The geo-tag is one
  coarse fix per capture, rounded to about 1 m.

## Checks

`npm run check` runs four checks:

1. **Domain checks.** Ages and handbook variants, protocol attempts and precision, parsing, BMI,
   consent, storage shape, report-card standing and bands, device classes, and translations.
2. **Analyzer checks.** Synthetic scenarios across all camera tests, with tolerances listed in
   `TEST_BATTERY_STATUS.md`.
3. **Mark checks (`check-anchor.ts`).** Rotation mapping in all four screen orientations,
   re-finding marks on synthetic pictures, rejecting plain or repeating tape, occlusion, saved
   marks, the guard, and the calibration helpers.
4. **Hindi and Tamil coverage.**

`npm run build:web` type-checks and exports the app. Field accuracy is not covered by these
checks. It needs consented recordings measured by hand in parallel.
