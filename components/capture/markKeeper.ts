"use client";

import { calibrationAt, calibrationShift, lineKey, type Calibration } from "@/lib/tests/calibration";
import { HEIGHT } from "@/lib/tests/height";
import { ANCHOR, AnchorTracker, MoveGuard, OrientationTrack, savedVerdict, type CameraPose, type GreyFrame, type StoredAnchor } from "@/lib/vision/anchor";
import { poseBox } from "@/lib/vision/filters";
import type { FrameTick } from "@/lib/vision/frames";
import { screenAngle, watchOrientation } from "@/lib/vision/sensors";
import type { Pose, Vec } from "@/lib/vision/types";

export type SavedMarks = "ok" | "changed" | "unknown";

/**
 * The picture for a look, in grey at work size: read from the <video> on the WebView path, or the
 * copy the native camera sent with this frame (null on frames that carry none).
 */
export type GreyGrab = () => GreyFrame | null;

export interface Follow {
  /** The marks moved and have come to rest: the calibration to use from now on. */
  commit?: Calibration;
  /** Points the phone moved away from that could not be found again. */
  lost?: string[];
  /** The answer on marks saved from an earlier attempt. */
  saved?: SavedMarks;
}

/** Autofocus and exposure settle before saved marks are compared with the picture. */
const CAMERA_SETTLE_MS = 700;
/** Looks at a picture that does not match before saved marks are given up. */
const SAVED_LOOKS = 4;
/** A scene with no detail is not searched again and again. */
const SCENE_RETRY_MS = 5000;

/**
 * Between the phone's sensors, the camera picture and the marks on the capture screen. The
 * arithmetic is in lib/vision/anchor.ts; this class decides when to look, and looks.
 */
export class MarkKeeper {
  private readonly track = new OrientationTrack();
  private readonly guard = new MoveGuard();
  private tracker: AnchorTracker | null = null;
  private sensors = false;
  private armed = false;
  private nextLook = 0;
  private nextGuardLook = 0;
  private nextScene = 0;
  /** Marks that moved on the last look: they are used once the next look agrees. */
  private candidate: Calibration | null = null;
  private saved: { anchors: Record<string, StoredAnchor>; width: number; height: number } | null = null;
  private checking = false;
  private checkLooks = 0;

  constructor(initial: Calibration | null) {
    if (initial?.width && (Object.keys(initial.marks).length || Object.keys(initial.lines).length)) {
      this.saved = { anchors: initial.anchors ?? {}, width: initial.width, height: initial.height };
    }
  }

  /** Starts listening to the sensors. Returns the stop function. */
  watch(): () => void {
    return watchOrientation(
      (t, q) => this.track.push(t, q),
      (usable) => {
        this.sensors = usable;
        if (!usable) this.track.clear();
      },
    );
  }

  private poseAt(t: number): CameraPose | null {
    if (!this.sensors) return null;
    const q = this.track.at(t);
    return q ? { q, angle: screenAngle() } : null;
  }

  /** Is the phone at rest? Null: this phone cannot tell. */
  steady(now: number): boolean | null {
    return this.sensors ? this.track.restless(now, ANCHOR.settleMs) <= ANCHOR.steadyDeg : null;
  }

  /** The phone has stopped turning, or has no way of knowing. */
  settled(now: number): boolean {
    return !this.sensors || this.track.restless(now, ANCHOR.settleMs) <= ANCHOR.settleDeg;
  }

  /** Call with each frame's size. Points belong to one size of frame. */
  size(width: number, height: number): void {
    if (this.tracker?.width === width && this.tracker.height === height) return;
    this.tracker = new AnchorTracker({ width, height, focalPerLongSide: HEIGHT.focalPerLongSide });
    this.candidate = null;
    this.armed = false;
    this.nextLook = performance.now() + CAMERA_SETTLE_MS;
    if (this.saved?.width === width && this.saved.height === height) {
      this.tracker.import(this.saved.anchors);
      this.checking = true;
      this.checkLooks = 0;
    }
    this.saved = null;
  }

  /**
   * A tap placed a point: remembers what the picture looks like there and how the phone is held
   * at `at`, the time of that picture. On the WebView path the picture is the <video> read outside
   * the frame callback, the one on screen now: on a slow phone it is newer than the last frame
   * the model finished, so it goes with the latest sensor reading. The native path sends the first
   * picture taken after the tap, with its capture time.
   */
  tap(key: string, point: Vec, frame: GreyFrame | null, at: number): void {
    this.tracker?.add(key, "mark", point, this.poseAt(at), frame);
    this.candidate = null;
  }

  forget(...keys: string[]): void {
    for (const key of keys) this.tracker?.remove(key);
    this.candidate = null;
  }

  clear(): void {
    this.tracker?.clear();
    this.candidate = null;
    this.checking = false;
  }

  /** Where a point is at this moment. */
  where(key: string, t: number): Vec | null {
    return this.tracker?.where(key, this.poseAt(t)) ?? null;
  }

  /** The marks as they are seen at this moment, for drawing. During an attempt they do not move. */
  live(cal: Calibration, t: number): Calibration {
    const tracker = this.tracker;
    if (!tracker?.count || this.armed) return cal;
    const pose = this.poseAt(t);
    return calibrationAt(cal, (key) => tracker.where(key, pose));
  }

  /**
   * True when a look at the picture is due now. The native camera sends a grey picture only when
   * asked, so the capture screen asks for one when this says so.
   */
  wantsPicture(now: number): boolean {
    const tracker = this.tracker;
    if (!tracker) return false;
    if (this.armed) return now >= this.nextGuardLook;
    if (now < this.nextLook || (!tracker.count && !this.checking)) return false;
    return this.settled(now);
  }

  /** On the setup screens: once the phone has stopped moving, checks the marks against the picture. */
  follow(grab: GreyGrab, tick: FrameTick, cal: Calibration, people: Pose[], addScene: boolean, now: number): Follow | null {
    const tracker = this.tracker;
    if (!tracker || this.armed || now < this.nextLook) return null;
    if (!tracker.count && !this.checking) return null;
    if (!this.settled(now)) return null;
    // No picture with this frame (the native path between asks): the look waits for one.
    const frame = grab();
    if (!frame) return null;
    this.nextLook = now + ANCHOR.relockEveryMs;
    if (this.checking) return this.checkSaved(tracker, frame, cal);
    const pose = this.poseAt(tick.t);
    const look = tracker.relock(frame, pose);
    if (look.lost.length) {
      for (const key of look.lost) {
        const [kind, id] = key.split(":");
        if (kind === "l") this.forget(lineKey(id, "a"), lineKey(id, "b"));
        else this.forget(key);
      }
      return { lost: look.lost };
    }
    if (addScene && tracker.sceneCount < 3 && now >= this.nextScene) {
      this.nextScene = now + SCENE_RETRY_MS;
      tracker.addScene(frame, pose, people.map((person) => poseBox(person, 0.3)));
    }
    const moved = this.movedMarks(tracker, cal, frame);
    if (!moved) {
      this.candidate = null;
      return null;
    }
    const agrees = this.candidate && calibrationShift(this.candidate, moved) <= commitLimit(frame);
    this.candidate = agrees ? null : moved;
    return agrees ? { commit: moved } : null;
  }

  private checkSaved(tracker: AnchorTracker, frame: GreyFrame, cal: Calibration): Follow | null {
    const verdict = savedVerdict(tracker.relock(frame, null, ANCHOR.wideRadius));
    if (verdict === "changed" && ++this.checkLooks < SAVED_LOOKS) return null;
    this.checking = false;
    if (verdict === "changed") {
      tracker.clear();
      return { saved: verdict };
    }
    if (verdict === "unknown") return { saved: verdict };
    return { saved: verdict, commit: calibrationAt(cal, (key) => tracker.current(key)) };
  }

  private movedMarks(tracker: AnchorTracker, cal: Calibration, frame: GreyFrame): Calibration | null {
    const now = calibrationAt(cal, (key) => tracker.current(key));
    return calibrationShift(cal, now) > commitLimit(frame) ? now : null;
  }

  /**
   * Just before an attempt: the marks exactly where the picture shows them, with the sensors at
   * `at`, the picture's time (see tap). Null: they have not moved.
   */
  refresh(frame: GreyFrame | null, at: number, cal: Calibration): Calibration | null {
    const tracker = this.tracker;
    if (!tracker?.count || this.checking) return null;
    if (!frame) return null;
    tracker.relock(frame, this.poseAt(at));
    this.candidate = null;
    return this.movedMarks(tracker, cal, frame);
  }

  /**
   * An attempt is starting: from here on the phone must not move. Call it with the time of the
   * picture the marks were last placed on (performance.now() after refresh). The last processed
   * frame can be from before the phone came to rest, and arming on it stopped attempts on a still phone.
   */
  arm(t: number): void {
    const pose = this.poseAt(t);
    this.tracker?.arm(pose);
    this.guard.arm(pose?.q ?? null);
    this.armed = true;
    this.nextGuardLook = 0;
  }

  disarm(): void {
    this.armed = false;
  }

  /**
   * During an attempt: true once the sensors or the picture show that the phone has moved. The
   * sensors are checked on every frame, the picture twice a second on frames that carry one.
   */
  moved(grab: GreyGrab, tick: FrameTick, now: number): boolean {
    if (!this.armed) return false;
    const q = this.sensors ? this.track.at(tick.t) : null;
    if (this.guard.sensor(tick.t, q)) return true;
    if (now < this.nextGuardLook || !this.tracker) return false;
    const frame = grab();
    if (!frame) return false;
    this.nextGuardLook = now + ANCHOR.guardEveryMs;
    return this.guard.picture(this.tracker.stillCheck(frame), q);
  }

  /** The marks with what it takes to find them again next time. */
  withAnchors(cal: Calibration): Calibration {
    return this.tracker?.count ? { ...cal, anchors: this.tracker.export() } : cal;
  }
}

/** Small changes in the marks are not worth building the analyzer again: they are matching noise. */
function commitLimit(frame: GreyFrame): number {
  return Math.max(ANCHOR.commitVideoPx, 0.4 / frame.scale);
}
