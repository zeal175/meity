# AthleteVision

AthleteVision runs the SAI fitness assessment battery on one phone, with no internet. It follows
the KHOJ Talent Hunt Technical Handbook (October 2026). It is a Next.js static export inside a
Capacitor 8 shell for Android and iOS.

Pose tracking uses MediaPipe Pose Landmarker. The Lite model runs live and the Full model reads
still frames. Both ship inside the app, so no test needs a network connection. On Android the
camera and both models run natively, through CameraX and MediaPipe's Android library, and the
capture screen falls back to the WebView if that fails
([docs/native-pose.md](./docs/native-pose.md)). iPhones and the web run them in the WebView.

## What it does

| # | Test | How the result is taken | Trials |
|---|---|---|---|
| 1 | Height | The camera reads the head top against two tape marks on the wall, using a median of about 20 frames. | 1 |
| 2 | Weight | The coach types the scale reading, to the nearest kilogram. BMI is worked out automatically. | 1 |
| 3 | Sit and reach | The camera tracks the fingertip along the tape and scores the furthest 2-second hold. | 3, best counts |
| 4 | Standing vertical jump | The camera measures jump reach minus standing reach against wall marks. Flight time is a cross-check. | 3, best counts |
| 5 | Standing broad jump | The camera measures from the take-off line to the nearest contact. It flags a foul at the line and a hand or seat landing behind the heels. | 3, best counts |
| 6 | Medicine ball throw | The camera follows the ball from release to its first ground contact. The ball is 2 kg for male athletes and 1 kg for female athletes. | 3, best counts |
| 7 | 30 m run | One phone on a stand, side-on. When the runner is still, the phone says Ready and Go. Timing runs from first movement to the chest crossing the finish line. | 2, fastest counts |
| 8 | 4 × 10 m shuttle | Timing runs from GO. The camera checks all 3 hand touches and records 4 leg splits for the athlete nearest the phone. A missed touch makes the run invalid. A second athlete in the same run is timed by stopwatch and typed in. | 1 |
| 9 | Sit-ups | Counted live over 45 s for every age, at the moment the elbows touch the knees. Each sit-up is judged against the handbook's three fouls. | 1 |
| 10 | 800 m run | A coach lap timer, standing in for the handbook's stopwatch, with a tap per lap. 800 m for every age. | 1 |

Every test also takes a typed result, labelled Manual, for when the camera cannot be used.

The app also does the following:

- **Marks that stay put.** Tape marks and lines are tapped once. When the phone turns or tilts,
  the motion sensors move the marks with the picture, and once the phone settles each mark is
  found again in the picture. If the phone moves during an attempt, the attempt stops and
  nothing is saved. See [docs/capture-anchors.md](./docs/capture-anchors.md).
- **Quick repeats.** After Save, the camera comes back with the marks kept, the attempt number
  and the best so far. "Next athlete" opens the same test for the next athlete who has not done
  it.
- **Spoken prompts.** Android's own text-to-speech says the handbook's commands (Ready, Go,
  Stop) in the app's language, with voices installed on the phone. The tones still give the
  timing, and are all that sounds where no voice is installed.
- **Volume key or remote.** On the ready screen, a volume key or a Bluetooth selfie remote
  starts the attempt.
- **Phone health.** The camera screen warns when the phone is hot or the battery is low.
- **Screen turns with the phone.** On Android, while a filmed test is open, the screen follows
  how the phone is held even with the rotation lock on, so the sideways tests can start. On an
  iPhone or in a browser, where the app cannot do that, it says when the rotation lock is in the
  way.
- **Saved video.** Each attempt is saved on the phone as an MP4, or WebM where the phone cannot
  record MP4. The clip starts with the coach saying the athlete's name, the test and the date.
  The decisive frame is kept as an annotated still.
- **Uploaded video.** A recorded MP4 or MOV can be analysed instead of the live camera. It goes
  through the same analyzers and calibration taps.
- **Languages and display.** The whole interface is in Tamil and English, and analyzer messages
  are translated too. A sunlight mode switches to black on white for outdoor use.
- **Report card.** For each test the card shows the current best result, a percentile and band
  (Emerging, Promising or High potential) against same-sex, same-age athletes on the phone, the
  method and quality, and the date and geo-tag. It also shows the BMI category and an indicative
  mid-parental height. It prints, or saves a PDF, through the phone's own print sheet.
- **Storage.** Results stay on the phone in IndexedDB, which has room for well over 500 sessions.
  Capture requires consent, and there is an audit log. Nothing is uploaded: this build has no
  network calls, and a content security policy blocks any outside connection.

## Run

```bash
cp .env.example .env.local   # demo reviewer accounts + optional error endpoint
npm ci
npm run dev          # http://localhost:3004
npm run lint         # ESLint
npm run test         # Vitest unit tests
npm run check        # domain, analyzer, mark-following and Hindi/Tamil-coverage checks
npm run build:web    # static export in out/
```

Android and iOS builds are covered in [docs/mobile-build.md](./docs/mobile-build.md).
Contributor workflow and conventional commits: [CONTRIBUTING.md](./CONTRIBUTING.md).

### Docker (web preview)

```bash
docker build -t athletevision .
docker run --rm -p 8080:80 athletevision
# open http://localhost:8080
```

On a Mac, one command prepares Xcode so you only press ▶:

```bash
npm run setup:ios
```

## Status and limits

- **Accuracy figures come from synthetic landmark sequences, not from athletes.** They are produced
  by `scripts/check-analyzers.ts`, and real-video validation is still to be done. See
  [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md) for each test's result and its limits.
- **Marks that follow the phone are checked on synthetic pictures only.** How far they drift on a
  real phone, and the right limit for the phone-moved guard, still have to be measured.
- **BMI category.** Ages 5–19 use the WHO 2007 BMI-for-age reference, bundled from WHO's own
  tables in `lib/who-bmi.ts`, so it works offline. Adults use the Indian cut-offs of 23 and 25.
- **Percentiles are local.** The handbook publishes no norm tables. A percentile appears once 10
  athletes of the same sex and age, or within a year either side, are tested on the phone.
- **Not in this build:** APAAR, Aadhaar or NSRS login, a backend, cloud sync and dashboards.
- **iOS.** The shell, including the native print and keep-awake plugin, has not been compiled
  here because there was no Mac. Android is the tested target.
- **Signing key.** Create a local release keystore and `android/keystore/keystore.properties`
  from the example file. Keystores are gitignored — never commit them. See
  [android/keystore/README.md](./android/keystore/README.md).
- **Demo accounts.** Credentials come from `NEXT_PUBLIC_DEMO_*` in `.env.local` (see `.env.example`).
  They are not hardcoded in source.

## Documentation

- [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md): each test's method, setup, fouls and check results.
- [CONTRIBUTING.md](./CONTRIBUTING.md): setup, CI quality gates, conventional commits.
- [CHANGELOG.md](./CHANGELOG.md): release history.
- [TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md): architecture.
- [TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md): architecture, vision pipeline, storage, privacy.
- [REQUIREMENTS_TRACEABILITY.md](./REQUIREMENTS_TRACEABILITY.md): challenge requirements mapped to code.
- [docs/mobile-build.md](./docs/mobile-build.md): Android APK and iOS builds.
- [BUG_FIX_REPORT.md](./BUG_FIX_REPORT.md) and [MEASUREMENT_DIAGNOSTIC_REPORT.md](./MEASUREMENT_DIAGNOSTIC_REPORT.md)
  are historical. They describe the earlier manual-entry prototype.
