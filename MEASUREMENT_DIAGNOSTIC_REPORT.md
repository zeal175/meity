# AthleteVision measurement diagnostic

> **Historical.** This report describes the earlier manual-entry prototype (before November 2026).
> The current state is in [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md) and
> [TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md).

## Scope and evidence

This report traces the current root-project routes and local measurement pipeline. Reviewed code
includes `app/assess/[athleteId]/[testCode]/page.tsx`, `app/assess/[athleteId]/page.tsx`,
`app/report/[assessmentId]/page.tsx`, `components/CameraView.tsx`, `lib/domain.ts`,
`lib/situps.ts`, `lib/actions.ts`, `lib/select.ts`, `lib/store.tsx`, `lib/sample.ts`,
`lib/simulate.ts`, and `scripts/check.ts`.

The revised SAI Technical Handbook, the C01–C59 conflict-rulings workbook, proposal, and
clarification email were not found in the repository. The test-specific instructions in
`lib/domain.ts` therefore cannot be certified against those sources.

## End-to-end pipeline

1. The coach chooses a local athlete and test. The assessment page checks consent and resolves a
   test variant from the athlete's date of birth and (for the medicine ball) sex.
2. Eight live tests use assessor entry. Sit-ups have an experimental MediaPipe pose workflow and
   manual fallback; that AI workflow is not validated for official scoring. Height captures a
   webcam frame and calculates an experimental calibrated pixel-scale estimate; its accuracy is
   unvalidated. The shuttle route is blocked before an assessment session opens.
3. Manual entries are parsed and range-checked in `lib/domain.ts`. The assessor must confirm that
   the attempt meets the displayed protocol requirements. Manual attempts carry `method: "manual"`
   and `confidence: null`.
4. `saveAttempt` stores the attempt, links it to an assessment and athlete, and timestamps both
   records. The browser store persists the database in `localStorage`; it is not synchronized to
   another browser or server.
5. The report uses stored attempts and `pickBest`: highest valid value for higher-is-better tests,
   lowest valid value for timed tests. Demo attempts are labelled separately.

The camera component can request a camera stream and run MediaPipe Pose. Its WASM and model are
downloaded from jsDelivr and Google-hosted storage, so this is not offline inference. The sit-up
route consumes landmarks for an experimental count; other test routes do not use landmarks to
calculate saved measurements. There is no physical scale, camera calibration, video archive, or
independent ground-truth comparison.

## Per-test diagnosis

| Test | Current implementation and algorithm | Root cause / missing work | Correction and validation | Relevant files |
|---|---|---|---|---|
| Height | Manual stadiometer entry remains available. AI captures a webcam frame, detects MediaPipe pose landmarks and a segmentation silhouette, derives the head vertex and fixed feet baseline, then scales pixel height from a known-height calibration. Results pass through the existing review and `saveAttempt` flow as method `ai`. | The scale calibration is valid only for a controlled, unchanged camera position, angle, distance, and framing. The algorithm does not correct perspective or establish stadiometer-level accuracy; its heuristic frame score is not a probability of correctness. | Added explicit calibration with a separately measured reference person, camera capture, annotated result, retryable validation errors, local calibration persistence, and saving with no fabricated confidence. Pure checks cover calibration validation and pixel-to-centimetre conversion. No physical accuracy validation is claimed. | `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/heightEstimation.ts`; `lib/domain.ts`; `lib/types.ts`; `components/CameraView.tsx`; `lib/actions.ts` |
| Weight | Coach enters the scale reading in kg; one attempt; numeric input is parsed by the generic manual parser. | No scale integration or image-based body-mass measurement exists. | Kept manual; no synthetic score is generated. Device accuracy and official protocol remain unverified. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| Sit and reach | Coach enters the tape reading in cm; three attempts; best valid value is selected. The protocol text says to record the marked reading directly. | No frame-to-tape calibration, knee-extension verification, hold timing, or reach detector exists. | Kept manual; result is labelled manual and the assessor must attest to the displayed rules. No camera measurement is claimed. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| Standing vertical jump | Coach enters a manually measured standing-reach-to-jump-reach difference in cm; three attempts; best valid value is selected. | No wall-mark detector, standing-reach capture, jump-height calculation, or calibrated camera measurement exists. | Kept manual; the app does not infer a jump from video. Physical measurement and official attempt rules require source documents and field validation. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| Standing broad jump | Coach enters the tape-measured distance from the take-off line to the nearer heel; three attempts; best valid value is selected. | Pose landmarks alone do not provide calibrated ground distance or prove take-off/landing and fouls. | Kept manual; no fake AI score is produced. Camera calibration and independent validation would be needed for future automation. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| Backward overhead medicine ball throw | Coach enters the tape-measured distance in metres; three attempts; best valid value is selected. Variant chooses the configured ball weight by age group and sex. | The throw and first landing may occur outside one camera view; there is no trajectory, landing-point, foul, or distance detector. | Kept manual. Ball-weight and scoring rules remain unverified against the missing handbook/rulings. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| 30 m standing sprint | Coach enters an externally timed value in seconds; two attempts; the faster valid time is selected. | The app does not detect first movement, torso crossing, the 30 m geometry, or runner leaving frame. Camera timestamps alone do not define reliable official timing. | Kept manual; entered time is not presented as camera-measured. Timing equipment and exact protocol require field/source validation. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |
| 4 × 10 m shuttle | The route explicitly reports unavailable before opening a session; no result can be entered or saved. | No line-touch recognition, four-leg state machine, timing, or permitted manual fallback is implemented. | Remains unavailable rather than generating a result. Verify protocol and implement/test the complete task-specific detector before enabling. | `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/domain.ts` |
| Sit-ups | The route processes actual MediaPipe landmarks and frame timestamps through `SitUpAssessmentProcessor` for one 45-second trial; it also offers assessor-entered manual fallback. | The test-specific heuristic uses 2D joint angles, normalized elbow-to-knee distance, hand-to-head proximity, visibility thresholds, and an estimated return-to-floor condition. It cannot prove clasped fingers, actual elbow contact, or partner foot restraint. Synthetic poses do not establish field accuracy. | The counter is connected to the existing review/save path, requires adequate tracked-frame coverage, reports no calibrated confidence, and states its limitations. Synthetic checks cover movement events, missing/low-visibility landmarks, and completion gating. Official scoring and real-video accuracy remain unverified. | `lib/situps.ts`; `lib/assessment-ai.ts`; `lib/domain.ts`; `components/CameraView.tsx`; `app/assess/[athleteId]/[testCode]/page.tsx`; `scripts/check.ts` |
| Endurance run | Coach enters an externally measured time in seconds for the configured distance; one attempt; lower time is better. | There is no in-app timing, course-distance detection, lap/finish validation, or video-to-time calculation. | Kept manual; no fabricated timer result. Distance/age rules and event timing need official-source confirmation and real-course validation. | `lib/domain.ts`; `app/assess/[athleteId]/[testCode]/page.tsx`; `lib/actions.ts` |

## Cross-cutting root causes

- **AI labels exceeded implementation:** the old assessment path could generate seeded values in
  `lib/simulate.ts` without measuring frames. The live path now rejects demo-method results, and
  legacy records with model version `prototype-rules-0` are relabelled as demo on load.
- **Landmarks are not physical measurements:** MediaPipe returns image-relative pose landmarks.
  Height now derives a pixel scale from a known-height reference but assumes unchanged camera
  geometry, distance, framing, and floor position; it has no perspective correction or physical
  accuracy validation.
- **No validated confidence:** current manual workflows store null confidence. The old sit-up
  heuristic did not compute a calibrated probability. The generic confidence threshold is not
  evidence of measurement accuracy.
- **Protocol evidence is incomplete:** attempt counts, age/sex variants, equipment, and scoring
  currently follow repository configuration and user-provided instructions, not the absent
  handbook and rulings.
- **Persistence is device-local:** records are in `localStorage`; a profile in another browser is
  not retrievable here. Load/save failures now surface an alert rather than silently presenting
  empty data or pretending a write succeeded.
- **Offline mode is not supported:** the pose model and WASM assets are fetched from external URLs.
  Manual entry itself does not require those assets.

## Changed in this repair

- Connected the supplied Height AI algorithm to calibrated webcam capture, annotated result review,
  explicit quality limitations, retryable errors, and existing persistence. Manual entry and its
  numeric precision remain available.
- Prevented unverified sit-up pose counts from entering real assessments; coach-entered count is
  now the only assessment path.
- Required assessor confirmation of manual attempt validity before saving a valid result.
- Reject fractional sit-up counts.
- Relabelled legacy simulator-version attempts as demo, including records that were not in the
  seeded sample-ID list.
- Surface local storage read/write/clear errors; prevent further writes when storage is unhealthy.
- Added pure checks for height range/precision, sit-up input, manual workflow configuration, and
  simulator migration.

## Validation and remaining work

- `npm run check` passed, including synthetic protocol/algorithm checks, height bounds, calibration
  validation and scale conversion, height value/provenance/timestamp storage, sit-up integer
  validation, and legacy simulator migration.
- `npm run build` passed, including TypeScript validation and static page generation.
- Local browser smoke checks rendered the height AI-unavailable/manual-entry path, rejected an
  out-of-range height, showed the assessor validity confirmation, and displayed the sit-up
  AI-unavailable/manual path.
- `git diff --check` passed.

No athlete footage, camera-device tests, official handbook, calibrated reference objects,
mobile/offline testing, or ground-truth scoring comparison were available. All physical
measurements and protocol compliance remain unverified in the field. No test should be described
as AI-measured or scientifically accurate on the basis of its UI or synthetic checks.
