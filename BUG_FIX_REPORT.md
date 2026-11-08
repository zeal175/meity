# Measurement Repair Report

> **Historical.** This report describes the earlier manual-entry prototype (before November 2026).
> The current state is in [TEST_BATTERY_STATUS.md](./TEST_BATTERY_STATUS.md) and
> [TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md).

## Findings and repairs

| Finding | Repair |
|---|---|
| Most tests had no AI measurement algorithm, despite the broader app including camera and MediaPipe code. | Kept unsupported measurements manual, blocked the shuttle test, and ensured unsupported AI routes cannot produce scores. |
| The sit-up heuristic could save its count as valid even though it could not verify clasped fingers, actual elbow contact, or partner foot restraint. | Reconnected it as an explicitly experimental 45-second pose-count workflow with tracked-frame completion gating, no claimed confidence, stated limitations, and an assessor-counted manual fallback. It remains unvalidated for official scoring. |
| Height had no connected camera estimator or physical scale. The supplied estimator was absent from the app and its archived route was incompatible with the current workflow. | Added the estimator to the current camera capture/review/save flow, local calibration with a known-height reference, head/feet annotation, and retryable validation. Manual values retain their numeric precision. AI confidence remains unset; a clearly labelled frame-quality heuristic is shown instead. |
| Manual results were marked valid without an explicit assessor confirmation. | Require confirmation of the displayed protocol requirements before saving a valid manual attempt. Invalid attempts still require an explicit foul selection. |
| Old simulator-version records could be presented as AI attempts if their IDs were not among the seeded demo records. | Migrate all records with `prototype-rules-0` to labelled demo method during local data hydration; remove fake confidence. |
| Local storage parse/write errors could be hidden or cause a false success-shaped empty state. | Surface read/write/clear failures in a global alert, avoid overwriting data when hydration fails, and block writes while the store is unhealthy. |

## Measurement and protocol limits

`components/CameraView.tsx` and the Height estimator load MediaPipe Tasks Vision from the installed
package, while WASM and model assets are fetched from external URLs. Height now requires a
user-created pixel-scale calibration from a separately measured reference person. It does not
correct perspective or provide independently validated physical accuracy.

The revised SAI handbook, C01–C59 conflict-rulings workbook, proposal, and clarification email
were not found in the repository. The details currently in `lib/domain.ts` are not certified
against those documents. Height calibration is a pixel-scale reference and does not correct
perspective or prove physical accuracy. See [MEASUREMENT_DIAGNOSTIC_REPORT.md](./MEASUREMENT_DIAGNOSTIC_REPORT.md)
for per-test source tracing and remaining evidence gaps.

## Validation

- `npm run check` passed, including calibration validation, scale conversion, and AI-height
  persistence provenance.
- `npx tsc --noEmit` passed.
- `npm run build` passed in an isolated copy to avoid the root OneDrive `.next` reparse-point issue.
- The supplied `scripts/verify_height_logic.py` tests passed; they use synthetic inputs only.
- Local browser checks showed the updated Height catalog and camera workflow. The webcam opened and
  MediaPipe ran on CPU, but the live frame did not include all required head/shoulder/ankle
  landmarks, so calibration and a height estimate could not be completed. Manual entry remained
  available.
- `git diff --check` passed.

No successful reference calibration, height ground-truth comparison, or accuracy validation was
performed. ESLint is not configured in `package.json`.
