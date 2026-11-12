# Marks that stay in place

The coach taps tape marks and lines once. If the phone then turns, the marks should stay on the
tape, not on the same spot of the screen. This page explains how the app does that, what it
cannot do, and what still has to be measured on a real phone.

The code is in `lib/vision/anchor.ts` (pure arithmetic, tested by `scripts/check-anchor.ts`) and
`components/capture/markKeeper.ts` (which connects it to the camera screen). Sensor readings
come from `watchOrientation` in `lib/vision/sensors.ts`.

## How it works

The sensors predict and the picture confirms. Gyro-aided trackers in the research literature
work the same way.

1. **At each tap**, the app stores the phone's orientation, a 41 × 41 grey crop around the point
   (on a 640 px working copy of the frame) and a texture score. A crop with too little texture
   (plain tape, a plain wall) or one that also matches a nearby spot (a line, repeating tick
   marks) is kept as "sensors only".
2. **While the phone turns**, each mark is moved by the rotation alone. A turn moves an image
   point by `K R K⁻¹` whatever its distance from the phone. `K` comes from the lens estimate
   `HEIGHT.focalPerLongSide`, and `R` from the change in orientation since the tap, with the
   axes swapped to match the screen orientation. Only the rear camera is followed. The estimate
   assumes the whole picture: until 12 Nov, height on Android got a 1280×960 band cut from the
   middle of the upright picture, which made the real focal length a third longer than `K` said
   (see `raiseResolution` in `lib/vision/frames.ts`).
3. **When the phone settles** (under 0.3° of change for 400 ms), each textured mark is searched
   for within 18 px of its predicted spot by normalized cross-correlation. A match must score at
   least 0.8 and beat the best match elsewhere by 0.1. The search always uses the crop from the
   tap, so small errors do not add up over many moves.
4. **Two agreeing looks** are needed before the marks are rewritten, and only when a mark moved
   by more than half a video pixel. The analyzer is rebuilt only then.
5. **A lost mark** (missed three times after the phone clearly moved) is dropped, and the coach
   is asked to tap it again.
6. **Background points.** Up to six detailed spots away from the athlete are also kept, so the
   guard can tell whether the phone moved even when the marks are plain or hidden.

### Guard during an attempt

Start waits up to 2 s for the phone to be steady: under 0.2° of turn over 400 ms, the limit the
"Phone steady" chip uses. A slow turn therefore does not carry into the attempt. The turn is
measured from the reading in effect 400 ms earlier, not only from the readings inside those
400 ms: the browser sends a reading only when an angle changes by 0.1° or more, and a busy page
gets them late, so a slow turn can leave just one or two readings in the window.

Once the attempt starts the marks are fixed. The attempt stops, and nothing is saved, if either:

- the sensors show a turn of more than 0.4° from where the attempt began, held for 250 ms, or
- the textured marks and background points shift together by 2 px or more (working picture) in
  two looks 500 ms apart.

When the picture shows the phone still, the sensor reference is reset there, so slow sensor
drift does not stop an attempt by itself.

For scale: a 1° turn at 3 m moves the view about 5 cm, and 0.4° about 2 cm. 2 px on the working
picture is about 1 cm at 3 m with a typical phone lens.

### Saved marks

Marks are saved with the calibration, crops included. On a later visit they are used only if
the crops are found again where they were. Marks saved before this feature have no crops, so the
coach chooses Keep marks or Mark again.

## What it cannot do

- **Sliding the phone sideways or forward.** Sensors give turns, not position. Position from the
  accelerometer needs two integrations, and its error grows with the square of time. A small
  slide is found by the picture search, and a larger one loses the marks.
- **Plain marks.** A mark on plain tape or a plain wall follows the sensors only, and the lens
  estimate may be off by about 10%. After a 5° turn that is about 4 px of 640, or about 2.6 cm
  at 3 m. Coaches should put the marks on something with detail, like the tape's printed
  numbers or a strip of coloured tape with a cross on it.
- **Phones without a gyroscope.** Marks do not follow turns. The picture search and the picture
  half of the guard still work.
- **Uploaded videos and the front camera.** Not followed.

## Tuning

All limits are in `ANCHOR` at the top of `lib/vision/anchor.ts`. Every value except the patch
size was set on synthetic pictures. The guard limit and the texture threshold are the ones most
likely to need changing after phone tests.

| Name | Value | Meaning |
|---|---|---|
| `guardDeg`, `guardHoldMs` | 0.4°, 250 ms | Turn that stops an attempt |
| `movedPx` | 2 px | Picture shift that counts as moved (two looks in a row stop an attempt) |
| `minTexture` | 18 | Least corner strength for a mark to be found again by picture |
| `minScore`, `minMargin` | 0.8, 0.1 | A match must be this good, and this much better than the next best |
| `relockRadius` | 18 px | Search radius around the sensors' prediction |
| `settleDeg`, `settleMs` | 0.3°, 400 ms | When the phone counts as settled, for the picture search |
| `steadyDeg` | 0.2° (over 400 ms) | The "Phone steady" chip, and how still the phone must be for Start |
| `settleWaitMs` | 2 s | How long Start waits for the phone to be steady |

## To measure on a phone

Use the side-by-side test build (`com.athletevision.app.nativetest`) and a wall with two tape
marks about 1 m apart, the phone 2–3 m away on a stand.

1. **Turn error.** Tap both marks. Tilt the phone by about 5°, 10° and 20°, and before it settles
   note how far each drawn mark sits from the tape. After it settles, check that textured marks
   are back on the tape.
2. **Drift.** Leave the phone still for 60 s on the ready screen and watch the marks and the
   "Phone steady" chip.
3. **Sensor rate.** Log how many orientation readings arrive per second while turning. Chromium
   sends a reading only when an angle changes by 0.1° or more.
4. **Sideways shift.** Slide the stand 2 cm and 10 cm. The first should re-lock, and the second
   should ask for the marks again.
5. **Guard.** Start an attempt and nudge the stand. Then start one and tap the table next to it.
   The first should stop the attempt and the second should not.
6. **Texture.** Log `textureScore` for real tape marks in daylight and in shade, against
   `minTexture`.
7. **Volume key and remote.** On the ready screen, press a volume key, then a Bluetooth selfie
   remote if one is available. Both should start once, and do nothing during the attempt.
8. **Voice.** Switch the app to Hindi with the network off and check whether Ready and Go are
   spoken or only the tones sound.
9. **Warnings.** Check the heat chip after a long session in the sun, and the battery chip under
   20%.

A budget phone without a gyroscope should also be tried, to confirm the screen works with the
picture alone.
