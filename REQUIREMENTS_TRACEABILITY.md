# Requirements Traceability

## Source documents

The repository contains no proposal, revised Technical Handbook, C01-C59 ruling workbook, or
clarification email. Therefore, handbook-specific details and precedence rulings remain unverified.
This matrix traces the supplied development brief against inspected source code and executed tests.

| Requirement area | Evidence in current code | Status |
|---|---|---|
| Preserve Next.js/React/TypeScript project | Existing routes/components retained; root production build passes. | Implemented |
| Height AI/manual selection | Height UI offers AI Measurement and Manual Entry. AI captures a live frame, uses MediaPipe landmarks plus silhouette segmentation, requires a known-height reference calibration, annotates the vertex/baseline, and saves through `saveAttempt`; manual input preserves numeric precision. | AI workflow connected; physical accuracy unvalidated |
| Sit-up scoring | Assessment can process actual MediaPipe landmarks through a test-specific heuristic for one 45-second trial, or use assessor-entered manual fallback. The AI heuristic cannot verify every protocol requirement and has no real-video validation. | Experimental AI connected; not validated for official scoring |
| Manual attempt validity | Review requires assessor confirmation of displayed protocol requirements before saving a valid result. | Implemented in UI |
| No fabricated results in live assessments | Assessment route does not call `simulateAttempt`; unsupported AI tests produce no score; shuttle is blocked. | Implemented |
| Label simulated demonstration data | Demo method and sample-only labels replace fake AI/confidence labels; old `prototype-rules-0` attempts are relabelled on hydration. | Implemented |
| Ten test battery | Nine workflows accept manual measurements (sit-ups as fallback), sit-ups also have experimental AI, and shuttle is unavailable. No test has validated AI measurement. | Partially implemented |
| Exact official age-group rules, attempts, equipment, and scoring | Official source files are absent; several supplied-brief details conflict with current configuration. | Blocked on source documents |
| On-device video privacy | Camera preview is processed in-browser; no video recording/upload is implemented by this capture flow. | Partially implemented |
| Offline MediaPipe/WASM/model inference | Height and pose assessment load WASM/model assets from external URLs; manual entry does not depend on them. | Not implemented |
| Video capture, per-attempt authenticity declaration, file-count rules | The current assessment flow does not record video. | Not implemented |
| Android/iOS deliverables and native wrapper | No native wrapper/device test configuration was found. | Not implemented |
| Backend, authentication, synchronization, audit/retention controls | Local browser storage exists; no production backend or secure account layer was found. | Not implemented |
| OpenAPI, architecture, and run documentation | This documentation describes the verified prototype; no API implementation or OpenAPI contract exists. | Partially implemented |
| Privacy/consent | Local consent records and capture gating exist; guardian workflow and legal compliance were not verified. | Partially implemented |
| Local result storage error handling | Store surfaces localStorage read/write/clear failures and blocks writes after failed hydration. | Implemented; no browser storage-failure integration test |
| Accuracy validation on at least 50 Indian subjects | No footage or subject data available; no accuracy results generated. | Not implemented |

## Required follow-up evidence

Provide the official handbook, conflict workbook, clarification email, and any approved proposal
to resolve protocol differences before changing test-specific rules. Real-world validation requires
consented representative footage, documented ground truth, and a defined evaluation protocol.

See [MEASUREMENT_DIAGNOSTIC_REPORT.md](./MEASUREMENT_DIAGNOSTIC_REPORT.md) for per-test source
tracing, algorithms, root causes, corrections, and validation gaps.
