# Technical Documentation

## Application structure

- `app/` contains the Next.js App Router screens: sign-in, athlete profiles, assessments, consent,
  queue, and reports.
- `components/CameraView.tsx` provides camera preview, MediaPipe pose inference, skeleton overlay,
  and status callbacks for capture-capable routes.
- `lib/domain.ts` defines test metadata, variants, parsing, and scoring helpers.
- `lib/situps.ts` contains the experimental sit-up pose counter; `lib/assessment-ai.ts` wraps it
  with structured movement, repetition, detection-loss, and completion events.
- `lib/actions.ts`, `lib/select.ts`, and `lib/store.tsx` manage local records, scoring, consent
  checks, and browser persistence.
- `lib/sample.ts` and `lib/simulate.ts` are demonstration-only; sample results use the `demo`
  method and are not saved as real athlete measurements.

## Local setup

Requirements: Node.js and npm compatible with the lockfile.

```powershell
npm ci
npm run dev
```

Open `http://localhost:3000`. For production validation, run:

```powershell
npm run check
npm run build
```

There is no configured ESLint, API server, database, or deployment pipeline in the current project.

## Assessment processing

Nine tests accept manual input, with sit-ups also offering experimental AI counting; the shuttle
route is unavailable. The manual workflow parses the
entered value, asks the assessor to confirm the displayed validity requirements, and stores the
attempt with `method: "manual"` and no confidence score. Reports select the best valid attempt
according to the test's configured direction.

Sit-ups have a separate MediaPipe workflow. `CameraView` passes detected landmarks and frame
timestamps to `SitUpAssessmentProcessor`; a 45-second timer gates completion, and the result is
reviewed and saved through the existing `saveAttempt` path. Coverage must meet a configured minimum.
This is an experimental 2D heuristic, not a validated SAI scorer: it estimates a return-to-floor
position and elbow/knee proximity but cannot establish physical contact, clasped fingers, or partner
foot restraint. No confidence score is claimed; assessor-counted manual entry remains available.

Height offers AI Measurement and Manual Entry. AI estimation runs MediaPipe PoseLandmarker on the
captured camera canvas, segments the athlete, measures silhouette vertex-to-baseline pixels, and
converts them using a separately measured reference person's pixel height. Calibration and results
assume the same fixed camera, angle, distance, resolution/aspect ratio, and athlete floor position.
There is no perspective correction or independent accuracy validation. The displayed frame-quality
score is a heuristic, not confidence in centimetre accuracy. Manual height uses a broad 30–300 cm
sanity range and retains the entered numeric value; this range is not an official SAI rule.

The camera component and Height estimator import MediaPipe Tasks Vision from the installed package.
WASM is loaded from jsDelivr and the pose model from Google-hosted storage, so AI inference requires
network access and is not offline-capable.
The assessment path does not record video. For sit-ups, camera landmarks are used for an experimental
count only; camera runtime, real athlete footage, and field accuracy remain unverified.

## Storage and privacy boundary

The current store serializes athlete profiles, consent, assessments, attempts, and audit records
to browser `localStorage` under `athletevision.v1`. The assessment links to the athlete and stores
method, validity, confidence, attempt timestamp, and measurement value. There is no server
synchronization service; a profile in another browser/device is unavailable. Local storage
read/write/clear failures are shown in the UI, and failed hydration blocks writes to avoid
overwriting unreadable data.

Camera preview and MediaPipe inference ran in a local browser session using external model/WASM
assets. No offline test, successful reference calibration, or height ground-truth comparison was
performed. Do not treat this prototype as a production identity, consent, security, or retention
system.

## Known limitations

- Official protocol materials are absent; age groups, attempts, equipment, and scoring rules are
  not certified.
- No fitness test has a field-validated AI measurement. Height estimation is experimental and
  unvalidated; sit-up counting is experimental and unvalidated; shuttle scoring is disabled.
- No mobile/offline or physical accuracy validation was performed. The live camera test reached
  inference but could not calibrate because all required body landmarks were not visible.
- No native wrapper, video recording, backend, OpenAPI spec, or 50-subject accuracy evaluation
  exists.

See [MEASUREMENT_DIAGNOSTIC_REPORT.md](./MEASUREMENT_DIAGNOSTIC_REPORT.md) for the per-test audit.
