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
| All 10 tests digitised, in handbook order | `lib/domain.ts` `PROTOCOLS`, `lib/tests/`, `components/capture/` | Implemented |
| Fully offline on basic Android phones | Local MediaPipe assets (`lib/vision/runtime.ts`, `scripts/sync-mediapipe.mjs`). Lite model live, Full only for still reads. CPU delegate on low-end phones. | Implemented. Airplane-mode run on a phone pending (see `docs/mobile-build.md`). |
| Height within ±1 cm | `lib/tests/height.ts`: wall marks, person mask, median of about 20 frames, parallax correction | Synthetic only (±0.6 cm) |
| Jumps within ±2 cm | `lib/tests/vjump.ts`, `lib/tests/bjump.ts` | Synthetic only. Vertical jump ±1.5 cm at 60 fps and ±2 cm at 30 fps. Broad jump ±2 cm from the mask. |
| Sit-up accuracy ≥ 95% | `lib/tests/situps.ts`, with the handbook's three fouls and partner rejection | Synthetic only (exact in 10 scenarios) |
| Shuttle touch detection ≥ 95% | `lib/tests/shuttle.ts`: hand-touch rule per turn, 4 splits, invalid on a missed touch | Synthetic only (3 of 3 touches, missed touch caught) |
| Run timing within ±1 s | `lib/tests/sprint.ts` (±0.03 s synthetic). `EnduranceTimer.tsx` GPS with accuracy and speed filters, plus the lap timer. | Synthetic only, GPS untested in the field |
| Best of N chosen automatically | `pickBest` in `lib/domain.ts`, `resultIndex` in `lib/norms.ts` | Implemented |
| 500+ sessions on the device | IndexedDB record (`lib/db-store.ts`, `lib/store.tsx`), clips in a separate IndexedDB store | Implemented |
| Hindi and English | `lib/i18n/` with about 750 strings, run-time templates, coverage check `scripts/check-i18n.ts` | Implemented |
| Offline PDF report card with percentiles | `app/athletes/card/`, `lib/norms.ts`, native print (`StationPlugin`) | Implemented. Percentiles are local because the handbook has no norms. |
| BMI category | `lib/bmi.ts`: Indian adult cut-offs, WHO 2007 BMI-for-age by LMS; WHO table in `lib/who-bmi.ts` | Implemented for ages 5–19 and adults; checked against WHO's published SD lines. |
| Parental height, measured or self-reported | Athlete profile fields; mid-parental height on the card, labelled indicative | Implemented |
| Uploaded video analysis | `CaptureScreen` file source, with the same analyzers and calibration | Implemented |
| 720p MP4 evidence per attempt | `lib/media.ts` `startClip` (MP4/H.264 first, WebM fallback), spoken announcement, key frame stills | Implemented. MP4 depends on the phone's WebView. |
| Geo-tag and timestamp per attempt | `lib/geo.ts`, attempt `geo`, shown on the reports and card | Implemented |
| Consent, guardian for minors, audit trail | `lib/actions.ts`, athlete page consent panel, Privacy screen | Implemented |
| No data leaves the phone | No upload code. CSP `connect-src 'self'` also blocks MediaPipe's built-in telemetry. | Implemented |
| Android APK | `android/` with the `Station` plugin and permissions | Implemented |
| iOS build | `ios/` with the plugin in `SceneDelegate.swift` | Written, not compiled (no Mac) |
| APAAR, Aadhaar or NSRS login, backend sync, district dashboards | None | Not in this build |
| Accuracy validation on real athletes | Behaviour checked on 12 public clips (see `TEST_BATTERY_STATUS.md`, Real-video checks): counts, fouls, tracking and refusals | Partly. No clip had hand-measured results, so accuracy in cm and seconds still needs consented recordings filmed to the handbook. |
