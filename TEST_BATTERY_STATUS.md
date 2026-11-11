# Test battery status

Protocols follow the KHOJ Talent Hunt Technical Handbook (October 2026). Where it disagrees with
the challenge concept note, the handbook wins:

- Sit-ups are 45 s for every age.
- The endurance run is 800 m for every age.
- The medicine ball is 2 kg for male athletes and 1 kg for female athletes, at every age.
- Weight is recorded to the nearest kilogram.

Tests run in handbook order. Each analyzer is a pure TypeScript module in `lib/tests/`. The live
camera and uploaded videos feed it the same frames. All seven filmed tests use the same camera
screen (`components/capture/CaptureScreen.tsx`). The 800 m uses the lap timer.

## The setup coaches tap once

The coach taps each line's two ends and each tape mark once. A loupe magnifies the area under the
finger. The phone's tilt sensor checks that the phone is level where that matters (height,
vertical jump).

- **Marks follow the phone.** When the phone turns or tilts in place, the marks are moved with
  the picture, predicted from the motion sensors. When the phone settles, each mark with enough
  detail around it is found again in the picture and put back exactly. A mark on plain tape or a
  plain wall follows the sensors only. A mark that cannot be found asks to be tapped again.
- **Sliding the phone is not followed.** Sensors cannot tell how far a phone has slid. A small
  shift is found by the picture search, and a larger one asks for the marks again.
- **The phone must not move during an attempt.** A turn of more than 0.4° held for a quarter of
  a second, or the marks shifting together in the picture twice in a row, stops the attempt with
  "The phone moved during the attempt" and nothing is saved. A 1° tilt at 3 m would shift a
  reading by about 5 cm.
- **Marks are kept between attempts.** After Save, with attempts left, the camera opens again
  at the ready screen with the same marks. Saved marks are reused on a later visit only if the
  picture still matches. Marks saved before this check show Keep marks or Mark again.
- **Phones without a gyroscope.** Marks do not follow turns, but the picture search and the
  picture half of the guard still work. The "Phone steady" chip shows only where the sensors
  exist.

How it works, and what is still to be measured on a phone, is in
[docs/capture-anchors.md](./docs/capture-anchors.md).

## Start commands

The handbook's commands are given by the phone, as tones, and spoken where the phone has a voice
for the app's language (see [Ease of use](#ease-of-use)). Tones are always the timing signal.

- **30 m:** the runner stands still behind the line, then the phone says "Ready" and "Go". The
  clock still starts at the runner's first movement.
- **Shuttle and sit-ups:** a 3-2-1 countdown, then GO. Sit-ups end on the stop tone and "Stop"
  at 45 s.
- **800 m:** a 3-2-1 countdown starts the coach's lap timer, which stands in for the handbook's
  stopwatch.

## Per test

| Test | Camera and setup | What is automatic | Fouls and checks | Synthetic check result |
|---|---|---|---|---|
| Height (`height-wall-3`) | Portrait, level, 2–3 m from the wall, two tape marks at known heights (three also correct pitch) | Head top from the Full model's person mask, snapped to the strongest edge. Median of about 20 still frames. Parallax correction for the head standing out from the wall. | Phone not level, athlete not still, spread of readings (quality label) | ±0.6 cm |
| Weight | None (scale) | BMI from the latest height | Plausibility range 10–250 kg | n/a |
| Sit and reach (`reach-hold-4`) | Landscape side view, about 1 m up and 2 m away, two tape readings tapped and typed. The marks stay for all three attempts. | Fingertip from the person mask along the hand, because the pose model stops at the knuckle. Extrapolation from the palm is the fallback. Score is the furthest 2 s hold: readings within 2 cm, drifting under 0.6 cm/s. | Knees bent, no steady hold (a slow creep does not qualify). A reach held 1–2 s is shown with its value, marked not counting. | ±0.8 cm from the mask, ±1.2 cm from landmarks |
| Vertical jump (`vjump-wall-1`) | Portrait, level, 2.5–3.5 m back, two wall marks (default 150 and 250 cm) | Standing reach: arm straight, heels down, held 1 s. Jump reach: a parabola fit through the hand's readings at the top of the flight. Score is jump reach minus standing reach. | Step or shuffle before the jump, heels up for the standing reach (judged only on a foot seen side-on), one-foot take-off. Flight-time height g·T²/8 is a cross-check. | ±1.5 cm at 60 fps, ±2 cm at 30 fps with noise |
| Broad jump (`bjump-side-1`) | Landscape side view 3–4 m away, take-off line plus two tape marks | Distance from the line to the rear edge of the heels, from the mask after landing. A perspective-correct ground scale carries points beside the tape onto it. | Toes over the line before take-off. A hand or seat down behind the heels is measured instead, as the handbook says. | ±2 cm from the mask, ±3 cm from landmarks, ±3 cm with a hand down |
| Medicine ball (`medball-track-1`) | Landscape side view, throw line plus two tape marks (default 3 and 6 m) | Release from the pose. The ball is tracked as a frame-difference blob of the expected size, with a gravity prediction. The first ground contact is read on the ground scale, and the landing frame is shown for the coach to confirm. | No ball seen asks for a retake. The expected ball size follows the athlete's ball (2 kg or 1 kg). | ±0.12 m at 30 and 60 fps |
| 30 m run (`sprint-motion-1`) | One phone on a stand, side-on, about 20 m back, landscape, 60 fps where available; start and finish lines tapped | Motion only, because the runner is too small for pose. The start waits for 1 s of stillness, then the phone says Ready and Go. First movement is traced back to where the motion began to rise. The finish is the chest crossing the finish line's plane in the runner's lane, interpolated between frames. | A fidget re-arms the start. A runner who is never still gets a retake. Leaving the frame is flagged. A camera that moves before or during the run gets a retake. | ±0.03 s at 60 fps, ±0.04 s at 30 fps |
| Shuttle 4 × 10 m (`shuttle-touch-1`) | Side-on, landscape, both lines in view (about 9 m back), both lines tapped | The clock starts from the app's GO. Each turn needs a hand touch: a low wrist at or past the line within 0.6 s of the turn. The finish is the chest over the start line on leg 4. Four leg splits are recorded. When two athletes run together, the camera times the one nearest the phone, and the other's stopwatch time is typed under their own name. | A missed touch makes the run invalid and names the turn. A false start is flagged. | ±0.04 s, ±0.07 s at 20 fps; all 3 touches found |
| Sit-ups (`situp-side-3`) | Landscape side view at mat height, 2–3 m away | Near side locked for the whole attempt. Torso elevation against a floor axis learnt in the start position. A 3-2-1 countdown, then 45 s. A sit-up is counted when the elbows touch the knees, so one touched before the buzzer counts. A flash, beep and buzz for each counted or refused sit-up. | (a) fingers not clasped behind the neck, (b) pushing off with an elbow, (c) elbows not back on the mat before the next sit-up, and not reaching the knees. The first sit-up is judged from the start position too. A foul drops that sit-up only. The same foul twice in a row keeps its correction on screen. A hidden elbow is not held against the athlete. The partner holding the feet is ignored. Bent knees over 100° are noted. | Exact count in all 16 scenarios: far arm hidden, 15 fps with noise, fast sit-ups, partial curls, each foul, the first sit-up's start position, repeated-foul corrections, partner in frame or found first, head and feet swapped by the model, buzzer cut-off, athlete out of frame |
| 800 m run | Coach lap timer, as the handbook's stopwatch. The GPS mode is hidden on this test. | A 3-2-1 countdown starts the clock. The coach taps each lap, and the last lap stops the clock. The screen stays on. | A run with laps missing is saved as "Did not finish". The last lap can be undone. | n/a |

## Results and fallbacks

- **Best attempt.** It is picked automatically: the highest value for distances and counts, the
  fastest for times. Invalid attempts stay on the record and never count.
- **Low confidence.** A result below confidence 60, or of low quality, asks for a retake or a
  coach review.
- **Typed fallback on every test.** Coaches can type a result where the camera cannot be used,
  or after setting a measured attempt aside. The record is always labelled "Manual" with no
  quality score. The vertical jump takes the standing reach and the jump reach, saves the
  difference and keeps both readings.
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

## Ease of use

- **Quick repeats.** The camera screen shows the attempt number and the best so far. Close goes
  back to the test page. When the test is done for an athlete, "Next athlete" lists the athletes
  with consent and no result yet for this test, and opens the same test for them.
- **Spoken prompts and vibration.** On Android the phone speaks through its own text-to-speech
  engine, in the app's language, using only voices installed on the phone. With no such voice
  (Hindi is often missing offline), the tones carry on alone. On sit-ups the phone also buzzes
  for the start, each counted sit-up and each foul. Tests with tapped marks do not buzz during
  an attempt, so the buzz cannot nudge the phone off its marks.
- **Volume key or Bluetooth remote.** On the ready screen, a volume key, a camera key or a selfie
  remote starts the attempt. Keys are ignored during an attempt.
- **Outdoors.** Camera controls are at least 48 px, text over the picture has stronger contrast,
  and the light theme's grey text is darker. A chip warns when the phone is hot (Android 10 and
  later) or the battery is under 20%.

## What the checks do and do not show

`npm run check` runs the analyzers on synthetic landmark and pixel sequences. The sequences
include noise, low frame rates, partners and hidden limbs, with known ground truth. The results
above come from those runs.

They show that the geometry, timing and foul logic do what the handbook asks. The real-video
checks above show the analyzers counting, refusing and tracking sensibly on real footage. Neither
shows field accuracy on real athletes, phones, lighting or clothing. That needs consented
recordings, filmed to the handbook and measured by hand in parallel. `scripts/sim/battery.ts`
holds the simulators.

`scripts/check-anchor.ts` checks the marks that follow the phone on synthetic pictures: turns in
all four screen orientations, re-finding marks after a turn, rejecting plain or repeating tape,
a person in the way, saved marks and the guard. How far the marks drift on a real phone, the
sensor rate and the right guard limit still have to be measured on one.
