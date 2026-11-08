# AthleteVision

AthleteVision runs the SAI fitness assessment battery on one phone, with no internet. It follows
the KHOJ Talent Hunt Technical Handbook (October 2026). It is a Next.js static export inside a
Capacitor 8 shell for Android and iOS.

Pose tracking uses MediaPipe Pose Landmarker. The Lite model runs live and the Full model reads
still frames. Both ship inside the app, so no test needs a network connection.

## What it does

| # | Test | How the result is taken | Trials |
|---|---|---|---|
| 1 | Height | The camera reads the head top against two tape marks on the wall, using a median of about 20 frames. | 1 |
| 2 | Weight | The coach types the scale reading, to the nearest kilogram. BMI is worked out automatically. | 1 |
| 3 | Sit and reach | The camera tracks the fingertip along the tape and scores the furthest 2-second hold. | 3, best counts |
| 4 | Standing vertical jump | The camera measures jump reach minus standing reach against wall marks. Flight time is a cross-check. | 3, best counts |
| 5 | Standing broad jump | The camera measures from the take-off line to the nearest contact. It flags a foul at the line and a hand or seat landing behind the heels. | 3, best counts |
| 6 | Medicine ball throw | The camera follows the ball from release to its first ground contact. The ball is 2 kg for male athletes and 1 kg for female athletes. | 3, best counts |
| 7 | 30 m run | One phone on a stand, side-on. Timing runs from first movement to the chest crossing the finish line. | 2, fastest counts |
| 8 | 4 × 10 m shuttle | Timing runs from the start signal. The camera checks all 3 hand touches and records 4 leg splits. A missed touch makes the run invalid. | 1 |
| 9 | Sit-ups | Counted live over 45 s for every age. Each sit-up is judged against the handbook's three fouls. | 1 |
| 10 | 800 m run | A coach timer with a tap per lap, or GPS with the athlete carrying the phone. 800 m for every age. | 1 |

The app also does the following:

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
npm ci
npm run dev          # http://localhost:3000
npm run check        # domain, analyzer and Tamil-coverage checks
npm run build:web    # static export in out/
```

Android and iOS builds are covered in [docs/mobile-build.md](./docs/mobile-build.md).

## Status and limits

- **Accuracy figures come from synthetic landmark sequences, not from athletes.** They are produced
  by `scripts/check-analyzers.ts`. Public clips were also run through the analyzers to check
  counting, fouls, tracking and refusals on real footage. None had hand-measured results, so field
  accuracy is still to be shown. See [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md) for each
  test's result and its limits.
- **BMI category.** Ages 5–19 use the WHO 2007 BMI-for-age reference, bundled from WHO's own
  tables in `lib/who-bmi.ts`, so it works offline. Adults use the Indian cut-offs of 23 and 25.
- **Percentiles are local.** The handbook publishes no norm tables. A percentile appears once 10
  athletes of the same sex and age, or within a year either side, are tested on the phone.
- **Not in this build:** APAAR, Aadhaar or NSRS login, a backend, cloud sync and dashboards.
- **iOS.** The shell, including the native print and keep-awake plugin, has not been compiled
  here because there was no Mac. Android is the tested target.
- **Signing key.** The release keystore `android/keystore/athletevision-release.jks` is committed
  for hackathon rebuilds, with the example passwords. Replace it before any store release.

## Documentation

- [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md): each test's method, setup, fouls and check results.
- [TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md): architecture, vision pipeline, storage, privacy.
- [REQUIREMENTS_TRACEABILITY.md](./REQUIREMENTS_TRACEABILITY.md): challenge requirements mapped to code.
- [docs/mobile-build.md](./docs/mobile-build.md): Android APK and iOS builds.
- [BUG_FIX_REPORT.md](./BUG_FIX_REPORT.md) and [MEASUREMENT_DIAGNOSTIC_REPORT.md](./MEASUREMENT_DIAGNOSTIC_REPORT.md)
  are historical. They describe the earlier manual-entry prototype.
