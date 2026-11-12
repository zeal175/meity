/**
 * Marks that stay in place: the rotation maths, the picture search, and the guard, on made-up
 * pictures and made-up sensor readings. How well the real sensors and the real lens behave is
 * measured on a phone (see docs/capture-anchors.md).
 */
import {
  ANCHOR,
  AnchorTracker,
  cutPatch,
  isFindable,
  lensFor,
  localWarp,
  mapPoint,
  matchPatch,
  MoveGuard,
  OrientationTrack,
  pickScenePoints,
  quatAngleDeg,
  quatFromDeviceOrientation,
  savedVerdict,
  textureScore,
  type CameraPose,
  type GreyFrame,
  type Quat,
} from "../lib/vision/anchor";
import { calibrationAt, calibrationShift, dropPoints, emptyCalibration, lineKey, markKey } from "../lib/tests/calibration";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}
function near(a: number, b: number, tolerance: number, message: string) {
  assert(Math.abs(a - b) <= tolerance, `${message}: got ${a}, expected ${b} ±${tolerance}`);
}

const W = 640;
const H = 480;
const FOCAL = 0.72;
const lens = lensFor(W, H, FOCAL);
const flat = quatFromDeviceOrientation(0, 0, 0);
const at = (q: Quat, angle = 0): CameraPose => ({ q, angle });

// ---------- made-up pictures ----------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Smooth random detail at two sizes: something like a real scene, defined between pixels too. */
function scene(seed: number): (x: number, y: number) => number {
  const random = rng(seed);
  const size = 256;
  const table = Float32Array.from({ length: size * size }, () => random());
  const lattice = (x: number, y: number) => table[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = ease(x - xi);
    const fy = ease(y - yi);
    const a = lattice(xi, yi);
    const b = lattice(xi + 1, yi);
    const c = lattice(xi, yi + 1);
    const d = lattice(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  return (x, y) => 128 + 130 * (noise(x / 7, y / 7) - 0.5) + 90 * (noise(x / 19 + 40, y / 19 + 90) - 0.5);
}

function frameOf(paint: (x: number, y: number) => number, w = W, h = H, scale = 1): GreyFrame {
  const data = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = paint(x, y);
  return { width: w, height: h, data, scale };
}

const base = scene(7);
const original = frameOf(base);
const shifted = (dx: number, dy: number) => frameOf((x, y) => base(x - dx, y - dy));

// ---------- rotations ----------

near(quatAngleDeg(flat, quatFromDeviceOrientation(30, 0, 0)), 30, 1e-6, "A 30° turn about the vertical");
near(quatAngleDeg(flat, quatFromDeviceOrientation(0, 12, 0)), 12, 1e-6, "A 12° tilt");
near(quatAngleDeg(quatFromDeviceOrientation(10, 20, 30), quatFromDeviceOrientation(10, 20, 30)), 0, 1e-6, "No turn");
near(quatAngleDeg(flat, quatFromDeviceOrientation(0, 0, 0.05)), 0.05, 1e-4, "Very small angles are still accurate");

// Every screen angle: a point maps there and back.
for (const angle of [0, 90, 180, 270]) {
  const from = at(quatFromDeviceOrientation(15, 80, -5), angle);
  const to = at(quatFromDeviceOrientation(22, 73, 4), angle);
  for (const p of [{ x: 100, y: 80 }, { x: 320, y: 240 }, { x: 590, y: 400 }]) {
    const there = mapPoint(p, lens, from, to);
    assert(there, `angle ${angle}: point should stay in front of the camera`);
    const back = mapPoint(there!, lens, to, from);
    near(back!.x, p.x, 1e-6, `angle ${angle}: round trip x`);
    near(back!.y, p.y, 1e-6, `angle ${angle}: round trip y`);
  }
}

// Which way things move. Turning the rear camera to the phone's left (+γ) moves the scene to the right.
{
  const gamma = 5;
  const expected = lens.f * Math.tan((gamma * Math.PI) / 180);
  const centre = { x: lens.cx, y: lens.cy };
  const turned = quatFromDeviceOrientation(0, 0, gamma);
  const p0 = mapPoint(centre, lens, at(flat, 0), at(turned, 0))!;
  near(p0.x - lens.cx, expected, 1e-6, "Portrait: turning left moves the scene right");
  near(p0.y - lens.cy, 0, 1e-6, "Portrait: turning left does not move it up or down");
  // Phone on its side, top to the left: the same turn about the phone's long axis tips the camera down.
  const p90 = mapPoint(centre, lens, at(flat, 90), at(turned, 90))!;
  near(p90.y - lens.cy, -expected, 1e-6, "Landscape 90: the same turn moves the scene up");
  near(p90.x - lens.cx, 0, 1e-6, "Landscape 90: and not sideways");
  const p270 = mapPoint(centre, lens, at(flat, 270), at(turned, 270))!;
  near(p270.y - lens.cy, expected, 1e-6, "Landscape 270: the opposite way");
  const p180 = mapPoint(centre, lens, at(flat, 180), at(turned, 180))!;
  near(p180.x - lens.cx, -expected, 1e-6, "Upside down: the opposite way");
  // Tilting the top of the phone away (+β) tips the camera up, so the scene moves down the picture.
  const tilted = mapPoint(centre, lens, at(flat, 0), at(quatFromDeviceOrientation(0, gamma, 0), 0))!;
  near(tilted.y - lens.cy, expected, 1e-6, "Tilting the top back moves the scene down");
}

// A turn about the camera's own axis turns the crop too.
{
  const turned = quatFromDeviceOrientation(10, 0, 0);
  const w = localWarp({ x: lens.cx, y: lens.cy }, lens, at(flat), at(turned));
  near(Math.atan2(w[2], w[0]) * (180 / Math.PI), 10, 0.2, "A roll shows in the local warp");
}

// ---------- orientation over time ----------

{
  const track = new OrientationTrack();
  for (let t = 0; t <= 1000; t += 20) track.push(t, quatFromDeviceOrientation(0, t / 100, 0));
  near(quatAngleDeg(flat, track.at(510)!), 5.1, 0.001, "Orientation is read between two samples");
  near(quatAngleDeg(flat, track.at(9000)!), 10, 0.001, "A silent sensor means the phone has not turned since");
  assert(new OrientationTrack().at(0) === null, "No readings yet, no orientation");
  near(track.restless(1000, 400), 4, 0.01, "Restless measures the turn over the window");
  near(track.restless(5000, 400), 0, 1e-9, "After the readings stop, the phone is at rest");
  const still = new OrientationTrack();
  for (let t = 0; t <= 1000; t += 20) still.push(t, flat);
  assert(still.restless(1000, 400) < 1e-6, "A still phone is not restless");
  assert(new OrientationTrack().restless(0, 400) === Infinity, "No samples: not known to be still");
  // A slow turn as the browser reports it: a reading every 0.2°, 200 ms apart (1°/s). The two
  // readings in the last 400 ms are only 0.2° apart, which alone passes for a steady phone; the
  // reading in effect when the window began shows the real turn.
  const slow = new OrientationTrack();
  for (let t = 0; t <= 800; t += 200) slow.push(t, quatFromDeviceOrientation(0, t / 1000, 0));
  near(slow.restless(950, 400), 0.4, 0.001, "A slow turn with sparse readings is measured from the reading in effect when the window began");
  assert(slow.restless(950, 400) > ANCHOR.steadyDeg, "A slow turn with sparse readings is not taken for a steady phone");
  near(slow.restless(1300, 400), 0, 1e-9, "Once a whole window passes without a reading, the phone is at rest");
}

// On its side the phone's gamma passes ±90, and the browser switches to the other set of angles for
// nearly the same orientation (two readings Chromium sent 66 ms apart during a 0.1° per step tilt).
{
  const before = quatFromDeviceOrientation(118.9, 0, -89.8);
  const after = quatFromDeviceOrientation(298.7, -180, 90);
  assert(quatAngleDeg(before, after) < 0.3, `The wrap is a small turn, got ${quatAngleDeg(before, after)}°`);
  const track = new OrientationTrack();
  track.push(0, before);
  track.push(66, after);
  assert(quatAngleDeg(before, track.at(33)!) < 0.3, "Between the two readings is between them");
  assert(track.restless(66, 400) < 0.3, "The wrap does not look like a jolt");
  const p = mapPoint({ x: 80, y: 420 }, lens, at(before, 90), at(after, 90))!;
  assert(Math.hypot(p.x - 80, p.y - 420) < 5, `A mark moves only as far as the small turn takes it, got ${p.x}, ${p.y}`);
}

// ---------- finding a crop ----------

{
  const p = { x: 200, y: 180 };
  const cut = cutPatch(original, p.x, p.y)!;
  assert(textureScore(cut.patch) >= ANCHOR.minTexture, `A detailed spot should have texture, got ${textureScore(cut.patch)}`);
  assert(isFindable(original, cut, p.x, p.y), "A detailed spot can be found again");

  const m = matchPatch(original, cut.patch, p.x + 5, p.y - 4, ANCHOR.wideRadius)!;
  near(m.x, p.x, 0.05, "Search finds the crop in x");
  near(m.y, p.y, 0.05, "Search finds the crop in y");
  assert(m.score > 0.99 && m.margin >= ANCHOR.minMargin, "It matches itself clearly");

  const sliding = shifted(7.4, -3.6);
  const moved = matchPatch(sliding, cut.patch, p.x, p.y, ANCHOR.relockRadius)!;
  near(moved.x, p.x + 7.4, 0.3, "A sub-pixel shift in x is measured");
  near(moved.y, p.y - 3.6, 0.3, "A sub-pixel shift in y is measured");
}

// What cannot be found again.
{
  const blank = frameOf(() => 128);
  const c1 = cutPatch(blank, 200, 200)!;
  assert(!isFindable(blank, c1, 200, 200), "A blank wall cannot be found again");

  // A straight line of tape: strong edge, but it looks the same all along.
  const line = frameOf((x) => (Math.abs(x - 300) < 6 ? 230 : 60));
  const c2 = cutPatch(line, 300, 240)!;
  assert(textureScore(c2.patch) < ANCHOR.minTexture, `A line has no corners, got ${textureScore(c2.patch)}`);
  assert(!isFindable(line, c2, 300, 240), "A plain tape line cannot be found again");

  // Regular tick marks: corners, but every one is the same.
  const ticks = frameOf((x, y) => (y > 220 && y < 262 && Math.round(x) % 24 < 3 ? 40 : 210));
  const c3 = cutPatch(ticks, 300, 240)!;
  assert(!isFindable(ticks, c3, 300, 240), "Identical tick marks cannot be told apart");
}

// A cut too close to the frame's edge.
assert(cutPatch(original, 5, 5) === null, "No crop is cut off the frame");

// ---------- tracker: following and re-locking ----------

const marks: Array<[string, { x: number; y: number }]> = [
  [markKey("low"), { x: 180, y: 340 }],
  [markKey("high"), { x: 210, y: 120 }],
  [lineKey("start", "a"), { x: 470, y: 150 }],
  [lineKey("start", "b"), { x: 500, y: 360 }],
];

function tracker(frame: GreyFrame, pose: CameraPose | null) {
  const t = new AnchorTracker({ width: W, height: H, focalPerLongSide: FOCAL });
  for (const [key, p] of marks) t.add(key, "mark", p, pose, frame);
  return t;
}

// The sensors alone move the marks.
{
  const before = at(quatFromDeviceOrientation(0, 80, 0));
  const after = at(quatFromDeviceOrientation(4, 77, 2));
  const t = tracker(original, before);
  for (const [key, p] of marks) {
    const seen = t.where(key, after)!;
    const expected = mapPoint(p, lens, before, after)!;
    near(seen.x, expected.x, 1e-9, `${key} follows the sensors in x`);
    near(seen.y, expected.y, 1e-9, `${key} follows the sensors in y`);
  }
}

// The phone slid with no turn: the sensors see nothing, the picture corrects it.
{
  const pose = at(flat);
  const t = tracker(original, pose);
  const r = t.relock(shifted(6.3, 4.2), pose);
  assert(r.tested === 4 && r.matched === 4 && r.lost.length === 0, `All marks found after a slide, got ${JSON.stringify(r)}`);
  for (const [key, p] of marks) {
    near(t.current(key)!.x, p.x + 6.3, 0.35, `${key} re-locks in x`);
    near(t.current(key)!.y, p.y + 4.2, 0.35, `${key} re-locks in y`);
  }
}

// The phone jumped further than the search reaches: nothing is found, and after a few looks the marks are lost.
{
  const pose = at(flat);
  const t = tracker(original, pose);
  const far = shifted(70, 45);
  assert(t.relock(far, pose).lost.length === 0, "One look proves nothing");
  t.relock(far, pose);
  assert(t.relock(far, pose).lost.length === 4, "Three looks with nothing found lose every mark");
}

// No sensors at all: a wider search still finds them.
{
  const t = tracker(original, null);
  const r = t.relock(shifted(-20, 13), null);
  assert(r.matched === 4, `Found without sensors, got ${r.matched}`);
  near(t.current(markKey("low"))!.x, marks[0][1].x - 20, 0.35, "Found without sensors, x");
}

// The lens value is off by 10%, and the picture moves by a real rotation.
{
  const before = at(flat);
  const after = at(quatFromDeviceOrientation(0, 0, 3));
  const realLens = lensFor(W, H, FOCAL * 1.1);
  // A real turn of the true lens: each point of the picture moves to where the true lens sends it.
  const turned = frameOf((x, y) => {
    const q = mapPoint({ x, y }, realLens, after, before);
    return q ? base(q.x, q.y) : 128;
  });
  const t = tracker(original, before);
  const predicted = t.where(markKey("low"), after)!;
  const truth = mapPoint(marks[0][1], realLens, before, after)!;
  assert(Math.abs(predicted.x - truth.x) > 2, "The wrong lens leaves the sensors some pixels out");
  const r = t.relock(turned, after);
  assert(r.matched === 4, `Found after a turn with the wrong lens, got ${r.matched}`);
  const found = t.current(markKey("low"))!;
  near(found.x, truth.x, 0.5, "The picture removes the lens error in x");
  near(found.y, truth.y, 0.5, "The picture removes the lens error in y");
}

// One mark hidden by the athlete, phone not moved: it stays, unconfirmed, and is not "lost".
function covered(dx: number, dy: number, cover: { x: number; y: number }) {
  return frameOf((x, y) => (Math.abs(x - cover.x) < 34 && Math.abs(y - cover.y) < 34 ? 90 : base(x - dx, y - dy)));
}
{
  const pose = at(flat);
  const t = tracker(original, pose);
  const hidden = marks[0];
  for (let i = 0; i < 5; i++) {
    const r = t.relock(covered(0, 0, hidden[1]), pose);
    assert(r.lost.length === 0, "A covered mark is not lost while the phone has not moved");
    assert(r.matched === 3, "The others are still found");
  }
  near(t.current(hidden[0])!.x, hidden[1].x, 0.5, "A covered mark stays where it was");
}

// The phone slid and a mark is covered: it moves with the others, and after a few looks is called lost.
{
  const pose = at(flat);
  const t = tracker(original, pose);
  const hidden = marks[0];
  const scenePicture = covered(14, 9, { x: hidden[1].x + 14, y: hidden[1].y + 9 });
  const first = t.relock(scenePicture, pose);
  assert(first.lost.length === 0, "One miss is not lost");
  near(t.current(hidden[0])!.x, hidden[1].x + 14, 0.6, "A covered mark moves with the marks that were found");
  t.relock(scenePicture, pose);
  const third = t.relock(scenePicture, pose);
  assert(third.lost.length === 1 && third.lost[0] === hidden[0], `Lost after three misses, got ${JSON.stringify(third)}`);
}

// A plain mark is followed but never searched for, and never lost.
{
  const plainPicture = frameOf((x, y) => (Math.abs(x - 320) < 45 && Math.abs(y - 240) < 45 ? 128 : base(x, y)));
  const pose = at(flat);
  const t = tracker(plainPicture, pose);
  t.add(markKey("plain"), "mark", { x: 320, y: 240 }, pose, plainPicture);
  const moved = frameOf((x, y) => (Math.abs(x - 330) < 45 && Math.abs(y - 240) < 45 ? 128 : base(x - 10, y)));
  const r = t.relock(moved, pose);
  assert(r.tested === 4, "A plain spot is not searched for");
  assert(r.lost.length === 0, "A plain mark is not reported lost");
  near(t.current(markKey("plain"))!.x, 330, 0.6, "A plain mark moves with the marks that were found");
}

// The phone tips a mark to the frame's edge, where its crop does not fit: it follows the sensors and
// is not called lost, however long it stays there. Back in view, it is found again. (A 30 m line's
// near end sits low in the picture, and a small tilt did this.)
{
  const before = at(flat);
  const after = at(quatFromDeviceOrientation(0, 2, 0));
  const tipped = frameOf((x, y) => {
    const q = mapPoint({ x, y }, lens, after, before);
    return q ? base(q.x, q.y) : 128;
  });
  const t = tracker(original, before);
  const edge = { x: 320, y: 445 };
  t.add(markKey("edge"), "mark", edge, before, original);
  const truth = mapPoint(edge, lens, before, after)!;
  assert(truth.y + (ANCHOR.patchSize - 1) / 2 + 1 >= H, `The crop must be pushed off the frame for this check, got y ${truth.y}`);
  for (let i = 0; i < 5; i++) {
    const r = t.relock(tipped, after);
    assert(r.lost.length === 0, `A mark at the edge is not lost, got ${JSON.stringify(r)}`);
    assert(r.tested === 4 && r.matched === 4, `The others are found, and the edge mark is not counted, got ${JSON.stringify(r)}`);
  }
  near(t.current(markKey("edge"))!.y, truth.y, 0.5, "It follows the sensors to the edge");
  const back = t.relock(original, before);
  assert(back.tested === 5 && back.matched === 5, `Back in view it is found again, got ${JSON.stringify(back)}`);
  near(t.current(markKey("edge"))!.y, edge.y, 0.35, "And it is back where it was tapped");
}

// Background points: found where there is detail, and kept away from the athlete.
{
  const avoid = [{ x0: 200, y0: 100, x1: 440, y1: 460 }];
  const points = pickScenePoints(original, avoid);
  assert(points.length >= 3, `Scene points found, got ${points.length}`);
  const half = (ANCHOR.patchSize - 1) / 2;
  for (const p of points) {
    assert(p.x + half < 200 || p.x - half > 440 || p.y + half < 100 || p.y - half > 460, `Scene point ${p.x},${p.y} is clear of the athlete`);
  }
  const blank = frameOf(() => 128);
  assert(pickScenePoints(blank, []).length === 0, "A blank picture has no scene points");
}

// ---------- saved marks ----------

{
  const pose = at(flat);
  const t = tracker(original, pose);
  t.addScene(original, pose, []);
  assert(t.sceneCount >= 3, `Background points added, got ${t.sceneCount}`);
  const stored = JSON.parse(JSON.stringify(t.export()));
  assert(JSON.stringify(stored).length < 40_000, "Saved marks are small enough to keep");

  const same = new AnchorTracker({ width: W, height: H, focalPerLongSide: FOCAL });
  same.import(stored);
  assert(savedVerdict(same.relock(shifted(2, -1), null)) === "ok", "A phone in the same place keeps its saved marks");
  near(same.current(markKey("high"))!.y, marks[1][1].y - 1, 0.4, "And the marks are nudged to the picture");

  const other = new AnchorTracker({ width: W, height: H, focalPerLongSide: FOCAL });
  other.import(stored);
  assert(savedVerdict(other.relock(frameOf(scene(99)), null)) === "changed", "A different picture does not keep them");

  const none = new AnchorTracker({ width: W, height: H, focalPerLongSide: FOCAL });
  none.add(markKey("edge"), "mark", { x: 2, y: 2 }, null, original);
  assert(savedVerdict(none.relock(original, null)) === "unknown", "Nothing to compare: the coach decides");

  assert(savedVerdict({ tested: 2, matched: 1, lost: [] }) === "unknown", "One of two found: the athlete may be in the way");
  assert(savedVerdict({ tested: 2, matched: 2, lost: [] }) === "ok", "Both found");
  assert(savedVerdict({ tested: 2, matched: 0, lost: [] }) === "changed", "Neither found");
}

// ---------- guard ----------

{
  const guard = new MoveGuard();
  guard.arm(flat);
  const turned = quatFromDeviceOrientation(0, 1, 0);
  assert(!guard.sensor(0, flat), "A still phone does not stop the attempt");
  assert(!guard.sensor(0, turned), "A turn does not stop it at once");
  assert(!guard.sensor(100, turned), "Nor 100 ms later");
  assert(!guard.sensor(200, flat), "A knock that comes straight back does not stop it");
  assert(!guard.sensor(300, turned), "The hold starts again");
  assert(guard.sensor(300 + ANCHOR.guardHoldMs, turned), "A turn that stays does");

  guard.arm(flat);
  assert(!guard.picture("moved", null), "One look at shifted marks is not enough");
  assert(guard.picture("moved", null), "Two in a row stop the attempt");

  // Slow sensor drift while the picture says nothing moved.
  guard.arm(flat);
  let ok = true;
  for (let t = 0; t < 30_000; t += 100) {
    const drifted = quatFromDeviceOrientation(0, t / 10_000, 0);
    if (guard.sensor(t, drifted)) ok = false;
    if (t % 500 === 0 && guard.picture("still", drifted)) ok = false;
  }
  assert(ok, "Sensor drift with a still picture does not stop the attempt");

  guard.arm(null);
  assert(!guard.sensor(0, turned) && !guard.sensor(1000, turned), "No sensor reference, no sensor stop");
}

// The picture check during an attempt.
{
  const pose = at(flat);
  const t = tracker(original, pose);
  t.addScene(original, pose, []);
  t.arm(pose);
  assert(t.stillCheck(original) === "still", "An unmoved picture is still");
  assert(t.stillCheck(shifted(0.4, 0.2)) === "still", "Half a pixel of jitter is still");
  assert(t.stillCheck(shifted(5, -3)) === "moved", "A few pixels of shift is a moved phone");
  // The athlete walks over one mark.
  assert(t.stillCheck(covered(0, 0, marks[1][1])) === "still", "One covered mark does not change it");
  // Everything gone (a large move): only a run of such looks counts.
  const elsewhere = frameOf(scene(55));
  assert(t.stillCheck(elsewhere) === "unknown", "One look at a different picture proves nothing yet");
  t.stillCheck(elsewhere);
  assert(t.stillCheck(elsewhere) === "moved", "A run of them does");
}

// ---------- calibration helpers ----------

{
  const cal = {
    ...emptyCalibration(W, H),
    marks: { low: { x: 10, y: 20, value: 100 } },
    lines: { start: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } },
  };
  const moved = calibrationAt(cal, (key) => (key === markKey("low") ? { x: 13, y: 24 } : key === lineKey("start", "b") ? { x: 3, y: 5 } : null));
  assert(moved.marks.low.value === 100 && moved.marks.low.x === 13, "A moved mark keeps its reading");
  assert(moved.lines.start.a.x === 1 && moved.lines.start.b.y === 5, "Line ends move separately");
  near(calibrationShift(cal, moved), 5, 1e-9, "The largest change is measured");
  near(calibrationShift(cal, cal), 0, 1e-9, "No change");
  const dropped = dropPoints(cal, [markKey("low"), lineKey("start", "a")]);
  assert(!dropped.marks.low && !dropped.lines.start, "A lost point takes its mark or its whole line with it");
  assert(cal.marks.low && cal.lines.start, "The original is left alone");
}

console.log("anchor checks passed");
