"use client";

/**
 * Delivers each decoded video frame with an accurate timestamp. Uses
 * requestVideoFrameCallback when present (Chrome/Android WebView, Safari 15.4+), so the
 * time is the camera capture time (or the file's media time), not the moment we got to it.
 */

export interface FrameTick {
  /** Milliseconds. Camera: performance.now() clock at capture. File: media timeline. */
  t: number;
  /** Media time in seconds. */
  mediaTime: number;
  width: number;
  height: number;
  /** Frames presented since the last tick that we never saw (0 when keeping up). */
  dropped: number;
}

export type FrameClock = "capture" | "media";

interface VideoFrameMeta {
  mediaTime: number;
  presentedFrames: number;
  width: number;
  height: number;
  captureTime?: number;
  expectedDisplayTime?: number;
}

type RvfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export function supportsFrameCallback(video: HTMLVideoElement): boolean {
  return typeof (video as RvfcVideo).requestVideoFrameCallback === "function";
}

/** Starts calling onFrame for every new frame. Returns a stop function. */
export function startFrameLoop(
  video: HTMLVideoElement,
  onFrame: (tick: FrameTick) => void,
  clock: FrameClock = "capture",
): () => void {
  const v = video as RvfcVideo;
  let stopped = false;
  let lastPresented = -1;
  let lastMedia = -1;
  let mediaOffset: number | null = null;

  if (typeof v.requestVideoFrameCallback === "function") {
    let handle = 0;
    const cb = (now: number, meta: VideoFrameMeta) => {
      if (stopped) return;
      handle = v.requestVideoFrameCallback!(cb);
      if (meta.mediaTime === lastMedia && clock === "media") return;
      const dropped = lastPresented < 0 ? 0 : Math.max(0, meta.presentedFrames - lastPresented - 1);
      lastPresented = meta.presentedFrames;
      lastMedia = meta.mediaTime;
      let t: number;
      if (clock === "media") {
        t = meta.mediaTime * 1000;
      } else if (typeof meta.captureTime === "number" && meta.captureTime > 0) {
        t = meta.captureTime;
      } else {
        // Map the stream's media time onto the performance clock once, then keep its spacing.
        if (mediaOffset == null) mediaOffset = now - meta.mediaTime * 1000;
        t = meta.mediaTime * 1000 + mediaOffset;
      }
      onFrame({
        t,
        mediaTime: meta.mediaTime,
        width: meta.width || video.videoWidth,
        height: meta.height || video.videoHeight,
        dropped,
      });
    };
    handle = v.requestVideoFrameCallback(cb);
    return () => {
      stopped = true;
      v.cancelVideoFrameCallback?.(handle);
    };
  }

  // Fallback: animation frames, de-duplicated on currentTime for files.
  let raf = 0;
  const loop = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(loop);
    if (video.readyState < 2 || video.videoWidth === 0) return;
    const media = video.currentTime;
    if (clock === "media" && media === lastMedia) return;
    lastMedia = media;
    onFrame({
      t: clock === "media" ? media * 1000 : now,
      mediaTime: media,
      width: video.videoWidth,
      height: video.videoHeight,
      dropped: 0,
    });
  };
  raf = requestAnimationFrame(loop);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}

export interface CameraRequest {
  /** Soft hint only — never forced. Prefer leaving unset so the phone keeps its native mode. */
  width?: number;
  height?: number;
  frameRate?: number;
  audio?: boolean;
  facing?: "environment" | "user";
  /** Kept for callers; no longer used to force aspect (that produced broken modes like 960×443). */
  orientation?: "portrait" | "landscape";
}

export interface OpenCamera {
  stream: MediaStream;
  width: number;
  height: number;
  frameRate: number;
  label: string;
}

/**
 * Opens the phone camera on its native resolution.
 * Forced width/height/aspect used to negotiate broken modes (e.g. 960×443) that looked
 * zoomed and soft. Facing is enough; the preview covers whatever buffer the phone returns.
 * Video-only by default — mic + camera together has blacked out some WebViews.
 * Call {@link addMicTrack} later if the attempt clip needs sound.
 */
export async function openCamera(request: CameraRequest): Promise<OpenCamera> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot open the camera.");
  }
  const facing = request.facing ?? "environment";
  const audio = request.audio ?? false;
  // Native first. Soft high-res ideals only as later fallbacks — never aspectRatio / max caps.
  // Prefer ideal over exact — exact can lock some phones onto a low-res mode (e.g. 480×640).
  const tries: MediaStreamConstraints[] = [
    { audio, video: { facingMode: { ideal: facing } } },
    { audio: false, video: { facingMode: { ideal: facing } } },
    { audio: false, video: true },
  ];
  if (request.width && request.height) {
    tries.splice(1, 0, {
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: request.width },
        height: { ideal: request.height },
        ...(request.frameRate ? { frameRate: { ideal: request.frameRate } } : {}),
      },
    });
  }
  let lastError: unknown = null;
  for (const constraints of tries) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      await resetTrackZoom(stream);
      const settings = track?.getSettings?.() ?? {};
      return {
        stream,
        width: settings.width ?? 0,
        height: settings.height ?? 0,
        frameRate: settings.frameRate ?? 0,
        label: track?.label ?? "Camera",
      };
    } catch (error) {
      lastError = error;
      const name = (error as { name?: string })?.name;
      if ((name === "NotAllowedError" || name === "SecurityError") && !audio) break;
      if ((name === "NotAllowedError" || name === "SecurityError") && audio) continue;
    }
  }
  const name = (lastError as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    throw new Error("Camera permission is off. Allow the camera for AthleteVision, then try again.");
  }
  if (name === "NotFoundError") throw new Error("No camera was found on this device.");
  if (name === "NotReadableError") throw new Error("The camera is busy in another app. Close it and try again.");
  throw new Error("The camera could not be opened.");
}

/**
 * Asks an open camera for a sharper mode, for tests that read a still frame against a scale
 * (height). Opening with width/height constraints made some WebViews pick cropped modes like
 * 960×443, so the stream is opened plainly and only then asked for more. A new mode is kept only
 * if it is sharper, a normal 4:3 or 16:9 mode, and turned the same way as before; otherwise the
 * old size is asked for again. Returns the new size, or null if unchanged.
 *
 * Chrome on Android reports the turned size (480×640 in portrait) but matches a request against
 * the camera's own landscape modes, then crops the picture to fit. Asked for 960×1280 in portrait,
 * the SM-A176W gave 1280×960 cut from the middle of the upright picture: 56% of its height, so
 * the heels could drop out of view, and the lens model behind the camera distance was a third
 * off. Asked for 1280×960, it gave the whole upright picture at 960×1280. Asked for its old
 * 480×640, it gave another band, 640×480. So each size is asked for the way the phone reports
 * it first, then the other way round.
 */
export async function raiseResolution(stream: MediaStream, longSide: number): Promise<{ width: number; height: number } | null> {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.applyConstraints !== "function" || typeof track.getSettings !== "function") return null;
  const before = track.getSettings();
  const bw = before.width ?? 0;
  const bh = before.height ?? 0;
  if (!bw || !bh || Math.max(bw, bh) >= longSide * 0.95) return null;
  const k = longSide / Math.max(bw, bh);
  const ask = (w: number, h: number) =>
    Promise.race([
      track.applyConstraints({ width: { ideal: w }, height: { ideal: h } }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
  const now = () => {
    const s = track.getSettings();
    return { width: s.width ?? 0, height: s.height ?? 0 };
  };
  // A mode turned the other way is a band cut across the picture.
  const turnedAsBefore = (w: number, h: number) => w > 0 && h > 0 && (w > h) === (bw > bh);
  const sharper = (w: number, h: number) => {
    const ratio = Math.max(w, h) / Math.min(w, h);
    return turnedAsBefore(w, h) && ratio > 1.3 && ratio < 1.8 && Math.max(w, h) > Math.max(bw, bh);
  };
  for (const [w, h] of [
    [bw * k, bh * k],
    [bh * k, bw * k],
  ]) {
    try {
      await ask(Math.round(w), Math.round(h));
    } catch {
      break;
    }
    const got = now();
    if (sharper(got.width, got.height)) return got;
  }
  for (const [w, h] of [
    [bw, bh],
    [bh, bw],
  ]) {
    try {
      await ask(w, h);
    } catch {
      // Keep whatever mode the camera is in now.
      return null;
    }
    const got = now();
    if (turnedAsBefore(got.width, got.height)) break;
  }
  return null;
}

/**
 * Size the live <video> to cover a box with explicit pixel geometry.
 * Never apply scaleX/transform here — on WebKit/Android WebView, transforming the
 * <video> once permanently breaks sizing for that element (cold start fine; after
 * front flip, letterbox sticks for the whole session). Mirror via a wrapper instead.
 */
export function layoutVideoCover(video: HTMLVideoElement, boxW: number, boxH: number): void {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  if (!boxW || !boxH || !srcW || !srcH) return;
  const scale = Math.max(boxW / srcW, boxH / srcH);
  const w = Math.ceil(srcW * scale);
  const h = Math.ceil(srcH * scale);
  const left = Math.round((boxW - w) / 2);
  const top = Math.round((boxH - h) / 2);
  video.style.position = "absolute";
  video.style.inset = "auto";
  video.style.right = "auto";
  video.style.bottom = "auto";
  video.style.width = `${w}px`;
  video.style.height = `${h}px`;
  video.style.minWidth = "0";
  video.style.minHeight = "0";
  video.style.maxWidth = "none";
  video.style.maxHeight = "none";
  video.style.left = `${left}px`;
  video.style.top = `${top}px`;
  video.style.objectFit = "cover";
  // Clear any leftover mirror transform from older builds / flip paths.
  video.style.transform = "none";
  video.style.setProperty("-webkit-transform", "none");
  video.style.removeProperty("transform-origin");
}

/** @deprecated Use layoutVideoCover with the stage size once metadata is ready. */
export function applyLiveVideoFill(video: HTMLVideoElement): void {
  const parent = video.parentElement;
  const boxW = parent?.clientWidth ?? 0;
  const boxH = parent?.clientHeight ?? 0;
  layoutVideoCover(video, boxW, boxH);
}

/** Prefer the widest native FOV when the phone reports a zoom capability. */
export async function resetTrackZoom(stream: MediaStream): Promise<void> {
  const track = stream.getVideoTracks()[0];
  if (!track) return;
  try {
    const caps = track.getCapabilities?.() as (MediaTrackCapabilities & { zoom?: { min: number; max: number } }) | undefined;
    if (!caps?.zoom) return;
    await track.applyConstraints({ advanced: [{ zoom: caps.zoom.min } as MediaTrackConstraintSet] });
  } catch {
    // Capability present but not writable on this WebView — leave the stream as opened.
  }
}

/** Wait until this stream's frame size is known (must run after every srcObject swap). */
async function waitForVideoSize(video: HTMLVideoElement, previousW = 0, previousH = 0): Promise<void> {
  const started = performance.now();
  const ready = () => {
    if (video.videoWidth <= 0 || video.videoHeight <= 0) return false;
    // First open: any size. After a flip: prefer a new size, but accept same size after a short beat
    // (some phones report identical buffers for front and rear).
    if (previousW === 0 || previousH === 0) return true;
    if (video.videoWidth !== previousW || video.videoHeight !== previousH) return true;
    return performance.now() - started > 120;
  };

  if (ready()) return;

  await new Promise<void>((resolve, reject) => {
    const done = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error("The camera preview could not start."));
    };
    const onMeta = () => {
      if (ready()) done();
    };
    const tick = () => {
      if (ready() || performance.now() - started > 2500) {
        done();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    const cleanup = () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("resize", onMeta);
      video.removeEventListener("playing", onMeta);
      video.removeEventListener("error", fail);
      cancelAnimationFrame(raf);
    };
    let raf = 0;
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("resize", onMeta);
    video.addEventListener("playing", onMeta);
    video.addEventListener("error", fail, { once: true });
    raf = requestAnimationFrame(tick);
  });
}

/** Hooks a live stream onto a video element and waits until a frame is actually painting. */
export async function attachStream(
  video: HTMLVideoElement,
  stream: MediaStream,
  /** Live camera fills the stage; file review keeps the whole frame visible. */
  fit: "cover" | "contain" = "cover",
  options: { boxW?: number; boxH?: number } = {},
): Promise<void> {
  video.setAttribute("playsinline", "true");
  video.setAttribute("webkit-playsinline", "true");
  video.muted = true;
  video.playsInline = true;
  // Capture size before swap — front/rear often differ; skipping metadata wait reused the old ratio.
  const previousW = video.videoWidth;
  const previousH = video.videoHeight;
  if (fit === "contain") {
    video.style.inset = "0";
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.minWidth = "";
    video.style.minHeight = "";
    video.style.left = "";
    video.style.top = "";
    video.style.objectFit = "contain";
    video.style.transform = "none";
    video.style.setProperty("-webkit-transform", "none");
  } else {
    video.style.position = "absolute";
    video.style.inset = "0";
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.objectFit = "cover";
    video.style.transform = "none";
    video.style.setProperty("-webkit-transform", "none");
  }
  video.srcObject = stream;
  // Always wait — readyState stays ≥1 across flips, so the old "if < 1" guard skipped the new size.
  await waitForVideoSize(video, previousW, previousH);
  try {
    await video.play();
  } catch {
    // Autoplay policies: muted + playsInline usually works; a second try after a tick helps WebViews.
    await new Promise((r) => window.setTimeout(r, 50));
    await video.play();
  }
  if (!video.videoWidth) await waitForVideoSize(video, 0, 0);
  if (fit === "cover") {
    const parent = video.parentElement;
    const boxW = options.boxW ?? parent?.clientWidth ?? 0;
    const boxH = options.boxH ?? parent?.clientHeight ?? 0;
    layoutVideoCover(video, boxW, boxH);
  } else {
    video.style.objectFit = "contain";
  }
}

/** iPhone and iPad (iPadOS reports a Mac user agent with touch). */
export function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

/** True once the element presents a frame within `ms`; false if the preview stays blank. */
export function showsFrames(video: HTMLVideoElement, ms = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (ok: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.clearInterval(poll);
      resolve(ok);
    };
    const timer = window.setTimeout(() => settle(false), ms);
    const v = video as RvfcVideo;
    if (typeof v.requestVideoFrameCallback === "function") v.requestVideoFrameCallback(() => settle(true));
    const start = video.currentTime;
    const poll = window.setInterval(() => {
      if (video.videoWidth > 0 && video.currentTime > start) settle(true);
    }, 100);
  });
}

/** Adds a microphone track for clip recording. Leaves the preview alone if the mic is denied. */
export async function addMicTrack(stream: MediaStream): Promise<boolean> {
  if (stream.getAudioTracks().some((track) => track.readyState === "live")) return true;
  // iOS WebKit blanks the live camera preview when the microphone opens mid-stream. There the mic
  // is opened with the camera instead (CaptureScreen), or the clip stays video-only.
  if (isAppleMobile()) return false;
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    for (const track of mic.getAudioTracks()) stream.addTrack(track);
    return stream.getAudioTracks().length > 0;
  } catch {
    return false;
  }
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}
