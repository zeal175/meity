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
| Sit and reach (`reach-hold-4`) | Landscape side view, about 1 m up and 2 m away, two tape readings tapped | Fingertip from the person mask along the hand. Landmark extrapolation is the fallback. Score is the furthest 2 s hold: after a quarter-second running median the readings stay within 2 cm (10th–90th percentile) and drift less than 0.6 cm/s, and the test keeps passing for a further 0.3 s. The hold is timed, not counted in frames, so a slow phone or a slow full-model look still scores it. | Knees bent, no steady hold (a slow creep does not qualify). A reach that steadies for 1–2 s is shown with its value and marked invalid, "Furthest point not held for 2 seconds". Hands holding the feet, where the mask cannot tell the fingertips from the feet, lowers confidence and asks for palms flat on the tape. | ±0.8 cm from the mask, ±1.2 cm from landmarks; holds found with 8 px jitter at 30 fps, 5 px at 8 fps, and a 300 ms full-model look |
| Vertical jump (`vjump-wall-1`) | Portrait, level, 2.5–3.5 m back, two wall marks (default 150 and 250 cm) | Standing reach: arm straight, heels down, held 1 s. Jump reach: a parabola fit through the hand's readings at the top of the flight. Score is jump reach minus standing reach. | Step or shuffle before the jump, heels up for the standing reach (judged only on a foot seen side-on), one-foot take-off. Feet moved after the standing reach: the floor line is learned again. Flight-time height g·T²/8 is a cross-check. | ±1.5 cm at 60 fps, ±2 cm at 30 fps with noise |
| Broad jump (`bjump-side-1`) | Landscape side view 3–4 m away, take-off line plus two tape marks | Distance from the line to the rear edge of the heels, from the mask after landing. A perspective-correct ground scale carries points beside the tape onto it. | Toes over the line before take-off. A hand or seat down behind the heels is measured instead, as the handbook says. | ±2 cm from the mask, ±3 cm from landmarks, ±3 cm with a hand down |
| Medicine ball (`medball-track-1`) | Landscape side view, throw line plus two tape marks (default 3 and 6 m) | Release from the pose. The ball is tracked as a frame-difference blob of the expected size, with a gravity prediction. The first ground contact is read on the ground scale, and the landing frame is shown for the coach to confirm. | No ball seen asks for a retake | ±0.12 m at 30 and 60 fps |
| 30 m run (`sprint-motion-1`) | One phone on a stand, side-on, about 20 m back, landscape, 60 fps where available; start and finish lines tapped | Motion only, because the runner is too small for pose. The start waits for 1 s of stillness. First movement is traced back to where the motion began to rise. The finish is the chest crossing the finish line's plane in the runner's lane, interpolated between frames. | A fidget re-arms the start. A runner who is never still gets a retake. Leaving the frame is flagged. A moving camera (a hand-held phone) gets a retake that says so. | ±0.03 s at 60 fps, ±0.04 s at 30 fps |
| Shuttle 4 × 10 m (`shuttle-touch-1`) | Side-on, landscape, both lines in view (about 9 m back), both lines tapped | The clock starts from the app's GO. Each turn needs a hand touch: a low wrist at or past the line within 0.6 s of the turn. The finish is the chest over the start line on leg 4. Four leg splits are recorded. | A missed touch makes the run invalid and names the turn. A false start is flagged. | ±0.04 s, ±0.07 s at 20 fps; all 3 touches found |
| Sit-ups (`situp-side-3`) | Landscape side view at mat height, 2–3 m away | Near side locked for the whole attempt. Torso elevation against a floor axis learnt in the start position. A small athlete lying side-on that the full-frame detector misses is found in square crops and followed there. A 3-2-1 countdown, then 45 s. A flash, beep and buzz for each counted or refused sit-up. The timer line shows how many were not counted; the same foul twice in a row keeps its correction on screen ("Put the elbows flat on the mat before each sit-up") until a sit-up counts. The result screen lists the not-counted sit-ups by reason right under the count. | (a) fingers not clasped behind the neck, (b) pushing off with an elbow, (c) elbows not back on the mat, and not reaching the knees. The first sit-up is held to (c) too: the start position has the elbows on the mat. A foul drops that sit-up only. The partner holding the feet is ignored. Only sit-ups finished before the buzzer count. | Correct count, or a retake request, in all 19 scenarios: far arm hidden, 15 fps with noise, fast sit-ups, partial curls, each foul, elbows held up at every bottom from the start (0 of 20 counted), partner in frame or found first, athlete missed by the full-frame detector, head-to-feet swaps, buzzer cut-off, athlete out of frame |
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

## Real-video checks

No public recording follows the handbook with hand-measured results. These checks therefore show
how each analyzer behaves on real footage: counting, fouls, tracking and refusals. They do not show
accuracy in centimetres or seconds. The clips are public: eight from Pexels and four US Army
demonstration videos on Wikimedia Commons. Where a clip has no tape, the scale comes from an assumed
stature.

| Test | Clip | Result | Fixed after the check |
|---|---|---|---|
| Sit-ups | Side view, partner holding the feet, hands behind the head, 8 sit-ups | 0 counted, 8 refused as "Elbows did not reach the knees". Zoomed frames show a gap at every top (0.35–0.79 torso lengths), so the handbook rule refuses them. | The model found only the partner, not the small athlete lying side-on; a closer look at square crops now finds and follows them. When the athlete was missed for a frame, the tracker gave the partner's pose to the athlete; it no longer does. MediaPipe swapped head and feet for a frame at the bottom of some sit-ups; those frames are dropped. Two stray frames at the start counted a phantom sit-up; the lying position now has to last 60 ms. |
| Sit-ups | Partner sit-ups, arms held forward | 0 counted, fouls named (elbows short of the knees, fingers not clasped) | — |
| Sit-ups | Crunches at a three-quarter view | Retake: the athlete was never seen lying back | — |
| Sit and reach | Two clips, athletes holding their feet | Over-read (35.5 cm against about 25 cm by eye), because the mask cannot separate the fingers from the feet | Confidence drops to low, and the feedback asks for palms flat on the tape. Re-run with `reach-hold-4` at full rate, about 7 fps and about 3.5 fps: the hold was found every time (35.5–35.9 cm and 17.4–18.0 cm). One athlete's knee read 159–160°, on the 160° limit, so at 3.5 fps that clip came out "Knees bent". |
| Vertical jump | Army power jump, front view, an arm-raise hold spliced in before the jump | 35.3 cm by reach. The flight of 0.45 s gives about 27 cm. The gap matches the hips rising 10 cm between standing and take-off, which the wall reach counts and flight time does not. | Feet pointing at the camera read as heels up and blocked the standing reach; heels are now judged only on a foot seen side-on. Feet moved after the standing reach left a stale floor line, so a jump could never land; the floor is now learned again from still feet. |
| Height | Two people doing squats in front of a wall | Retake: never still long enough (2 readings). It stayed on the same person throughout. | — |
| Medicine ball | Army standing power throw, close side view | Release found. The ball left the top of the picture, so it asked for a retake rather than giving a distance. | Clearer message: keep the whole flight in the picture |
| 30 m run | Hand-held camera following a sprinter | Retake, but the message blamed the runner | A moving camera is now detected and named. A median of 24% of the picture changed per frame, against 1–2% on steady clips, even with people close to the camera. |
| Shuttle | Army sprint-drag-carry | Not usable: 25 m lanes, a panning camera, several athletes | Simulation only |
| Broad jump | No suitable clip found | — | Simulation only |

## What the checks do and do not show

`npm run check` runs the analyzers on synthetic landmark and pixel sequences. The sequences
include noise, low frame rates, partners and hidden limbs, with known ground truth. The results
above come from those runs.

They show that the geometry, timing and foul logic do what the handbook asks. The real-video
checks above show the analyzers counting, refusing and tracking sensibly on real footage. Neither
shows field accuracy on real athletes, phones, lighting or clothing. That needs consented
recordings, filmed to the handbook and measured by hand in parallel. `scripts/sim/battery.ts`
holds the simulators.
