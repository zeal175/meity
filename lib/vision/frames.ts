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
  width: number;
  height: number;
  frameRate: number;
  audio?: boolean;
  facing?: "environment" | "user";
}

export interface OpenCamera {
  stream: MediaStream;
  width: number;
  height: number;
  frameRate: number;
  label: string;
}

/** Opens the back camera, stepping down the request if the phone refuses it. */
export async function openCamera(request: CameraRequest): Promise<OpenCamera> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot open the camera.");
  }
  const facing = request.facing ?? "environment";
  // Ask for the long side only; the phone picks the matching short side for its orientation.
  const tries: MediaStreamConstraints[] = [
    {
      audio: request.audio ?? false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: request.width },
        height: { ideal: request.height },
        frameRate: { ideal: request.frameRate, max: Math.max(request.frameRate, 30) },
      },
    },
    {
      audio: request.audio ?? false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
    },
    { audio: false, video: { facingMode: { ideal: facing } } },
    { audio: false, video: true },
  ];
  let lastError: unknown = null;
  for (const constraints of tries) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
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
      if (name === "NotAllowedError" || name === "SecurityError") break;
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

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}
