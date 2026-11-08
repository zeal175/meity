# Test battery status

Protocols follow the KHOJ Talent Hunt Technical Handbook (October 2026). Where it disagrees with
the challenge concept note, the handbook wins:

- Sit-ups are 45 s for every age.
- The endurance run is 800 m for every age.
- The medicine ball is 2 kg for male athletes and 1 kg for female athletes, at every age.
- Weight is recorded to the nearest kilogram.

Tests run in handbook order. Each analyzer is a pure TypeScript module in `lib/tests/`. The live
camera and uploaded videos feed it the same frames.

## The setup coaches tap once

The coach taps each line's two ends and each tape mark once on the first frame. A loupe magnifies
the area under the finger. The phone's tilt sensor checks that the phone is level where that
matters (height, vertical jump).

## Per test

| Test | Camera and setup | What is automatic | Fouls and checks | Synthetic check result |
|---|---|---|---|---|
| Height (`height-wall-2`) | Portrait, level, 2–3 m from the wall, two tape marks at known heights (three also correct pitch) | Head top from the Full model's person mask, snapped to the strongest edge. Median of about 20 still frames. Parallax correction for the head standing out from the wall. | Phone not level, athlete not still, spread of readings (quality label) | ±0.6 cm |
| Weight | None (scale) | BMI from the latest height | Plausibility range 10–250 kg | n/a |
| Sit and reach (`reach-hold-3`) | Landscape side view, about 1 m up and 2 m away, two tape readings tapped | Fingertip from the person mask along the hand. Landmark extrapolation is the fallback. Score is the furthest 2 s hold within 1.5 cm. | Knees bent, no steady hold (a slow creep does not qualify) | ±0.8 cm from the mask, ±1.2 cm from landmarks |
| Vertical jump (`vjump-wall-1`) | Portrait, level, 2.5–3.5 m back, two wall marks (default 150 and 250 cm) | Standing reach: arm straight, heels down, held 1 s. Jump reach: a parabola fit through the hand's readings at the top of the flight. Score is jump reach minus standing reach. | Step or shuffle before the jump, heels up for the standing reach, one-foot take-off. Flight-time height g·T²/8 is a cross-check. | ±1.5 cm at 60 fps, ±2 cm at 30 fps with noise |
| Broad jump (`bjump-side-1`) | Landscape side view 3–4 m away, take-off line plus two tape marks | Distance from the line to the rear edge of the heels, from the mask after landing. A perspective-correct ground scale carries points beside the tape onto it. | Toes over the line before take-off. A hand or seat down behind the heels is measured instead, as the handbook says. | ±2 cm from the mask, ±3 cm from landmarks, ±3 cm with a hand down |
| Medicine ball (`medball-track-1`) | Landscape side view, throw line plus two tape marks (default 3 and 6 m) | Release from the pose. The ball is tracked as a frame-difference blob of the expected size, with a gravity prediction. The first ground contact is read on the ground scale, and the landing frame is shown for the coach to confirm. | No ball seen asks for a retake | ±0.12 m at 30 and 60 fps |
| 30 m run (`sprint-motion-1`) | One phone on a stand, side-on, about 20 m back, landscape, 60 fps where available; start and finish lines tapped | Motion only, because the runner is too small for pose. The start waits for 1 s of stillness. First movement is traced back to where the motion began to rise. The finish is the chest crossing the finish line's plane in the runner's lane, interpolated between frames. | A fidget re-arms the start. A runner who is never still gets a retake. Leaving the frame is flagged. | ±0.03 s at 60 fps, ±0.04 s at 30 fps |
| Shuttle 4 × 10 m (`shuttle-touch-1`) | Side-on, landscape, both lines in view (about 9 m back), both lines tapped | The clock starts from the app's GO. Each turn needs a hand touch: a low wrist at or past the line within 0.6 s of the turn. The finish is the chest over the start line on leg 4. Four leg splits are recorded. | A missed touch makes the run invalid and names the turn. A false start is flagged. | ±0.04 s, ±0.07 s at 20 fps; all 3 touches found |
| Sit-ups (`situp-side-2`) | Landscape side view at mat height, 2–3 m away | Near side locked for the whole attempt. Torso elevation against a floor axis learnt in the start position. A 3-2-1 countdown, then 45 s. A flash, beep and buzz for each counted or refused sit-up. | (a) fingers not clasped behind the neck, (b) pushing off with an elbow, (c) elbows not back on the mat, and not reaching the knees. A foul drops that sit-up only. The partner holding the feet is ignored. Only sit-ups finished before the buzzer count. | Exact count in all 10 scenarios: far arm hidden, 15 fps with noise, fast sit-ups, partial curls, each foul, partner in frame, buzzer cut-off, athlete out of frame |
| 800 m run | Coach timer, or the athlete carries the phone | A 3-2-1 countdown starts the clock. Then either the coach taps each lap, or GPS adds up the distance and stops at 800 m, interpolated between fixes. The screen stays on. | GPS fixes worse than 25 m, position jumps faster than 10 m/s, and standing-still jitter are ignored | n/a |

## Results and fallbacks

- **Best attempt.** It is picked automatically: the highest value for distances and counts, the
  fastest for times. Invalid attempts stay on the record and never count.
- **Low confidence.** A result below confidence 60, or of low quality, asks for a retake or a
  coach review.
- **Typed fallback.** Coaches can type a result where the camera cannot be used. The record is
  labelled "Manual" with no quality score.
- **Where typing is not offered.** Sit and reach and the shuttle have no typed entry, because the
  app's own tape reading and touch checks are the evidence.
- **Demonstration data.** The sample athletes' data is labelled "Demo sample". It is never ranked
  and never counted as a measurement.

## What the checks do and do not show

`npm run check` runs the analyzers on synthetic landmark and pixel sequences. The sequences
include noise, low frame rates, partners and hidden limbs, with known ground truth. The results
above come from those runs.

They show that the geometry, timing and foul logic do what the handbook asks. They do not show
field accuracy on real athletes, phones, lighting or clothing. That needs consented recordings
measured by hand in parallel. `scripts/sim/battery.ts` holds the simulators.
