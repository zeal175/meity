# Test Battery Status

Statuses describe the current implementation only. A workflow or input field does not mean that
the app performed or validated the physical test.

| Test | Current status | Measurement source and limitation |
|---|---|---|
| Height | Manual available; experimental calibrated AI estimate | AI processes a captured webcam frame with MediaPipe landmarks and a silhouette mask, calibrated using a separately measured reference person and fixed camera setup. It requires the same camera distance/angle/framing and has no perspective correction or physical accuracy validation. The frame-quality heuristic is not confidence in measurement accuracy. Manual stadiometer entry remains available and retains numeric precision. |
| Weight | Manual | Coach enters the scale reading in kg. No scale integration exists. |
| Sit and reach | Manual | Coach enters the tape reading directly. The app does not verify knee position, hold time, or reach from pose. |
| Standing vertical jump | Manual | Coach enters the difference between standing reach and jump reach. The app does not measure either reach. |
| Standing broad jump | Manual | Coach enters the tape-measured line-to-nearer-heel distance. No camera distance measurement exists. |
| Backward overhead medicine ball throw | Manual | Coach enters the tape-measured throw distance. No trajectory, landing, fault, or distance detector exists. |
| 30 m standing sprint | Manual | Coach enters an externally measured time. The app does not detect first movement or finish crossing. |
| 4 × 10 m shuttle | Unavailable | No line-touch detector or timer exists; no score is saved and manual fallback is disabled. |
| Sit-ups | Experimental AI count; manual fallback | The live workflow processes MediaPipe pose landmarks with a test-specific heuristic during a 45-second attempt. It detects a down/up/contact/return cycle using 2D joint angles, visibility, hand-to-head proximity, and normalized elbow-to-knee distance. It cannot verify clasped fingers, actual elbow contact, or partner foot restraint, and has no real-video validation. AI confidence is null; manual assessor entry remains available. Do not treat AI counts as official scores. |
| Endurance run | Manual | Coach enters an externally measured finish time for the configured distance. There is no in-app timer or distance tracking. |

Manual assessments are labelled `Manual`, have no confidence score, and require the assessor to
confirm the displayed protocol requirements before saving. Sit-up counts must be integer values.
Experimental AI sit-up results are labelled `AI`, carry no confidence score, and include limitations
in the result review; passing synthetic checks does not establish accuracy.
Manual height values retain the entered numeric precision; the 30–300 cm input range is a sanity
check, not an official SAI rule. AI height estimates are rounded to 0.1 cm for display but must not
be interpreted as 0.1 cm accuracy.

## Verification completed

- `npm run check` — synthetic checks cover the sit-up counter and assessment events, low-visibility
  landmarks, missing detection, completion gating, height range and precision, calibration validation
  and pixel-scale conversion, persistence, variants, attempt limits, and demo migration.
- The supplied `scripts/verify_height_logic.py` tests passed; they test synthetic logic only.
- A local webcam session opened and MediaPipe PoseLandmarker ran on CPU. The captured frame was
  rejected because the head, shoulders, and both ankles were not all visible; calibration did not
  complete and no height estimate was produced.
- No calibrated reference capture, successful height result, mobile/airplane-mode test, real athlete
  video, or official scoring comparison was available.
- The test script is a small pure-function check, not an integration or accuracy suite.
- Demo-class values and `simulateAttempt` are synthetic demo data only, not athlete measurements.
