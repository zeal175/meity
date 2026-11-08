"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { attachStream, layoutVideoCover, openCamera, stopStream } from "./frames";

export type CameraFacing = "environment" | "user";
export type CameraStatus = "off" | "opening" | "live" | "blocked";

/**
 * Shared live-camera behaviour for every test screen (CaptureScreen, Recorder, CameraView):
 *  - open with facing only (phone native resolution)
 *  - cover the stage with explicit px layout (no letterbox)
 *  - never transform the <video> (mirror a wrapper instead)
 *  - remount <video> on every flip (WebView keeps letterbox on a transformed element)
 */
export function useLiveCameraPreview(options: {
  enabled: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Stage / shell size used for cover layout. */
  getBox: () => { w: number; h: number };
  /** When false, flip is ignored (e.g. while recording). */
  canFlip?: boolean;
}) {
  const { enabled, videoRef, getBox, canFlip = true } = options;
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [cameraKey, setCameraKey] = useState(0);
  const [status, setStatus] = useState<CameraStatus>("off");
  const [switching, setSwitching] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const facingRef = useRef<CameraFacing>("environment");
  const bootedRef = useRef(false);
  const getBoxRef = useRef(getBox);
  getBoxRef.current = getBox;
  facingRef.current = facing;

  const layout = useCallback(() => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const box = getBoxRef.current();
    if (!box.w || !box.h) return;
    layoutVideoCover(video, box.w, box.h);
  }, [videoRef]);

  // Cold start — rear camera, native mode.
  useEffect(() => {
    if (!enabled) return;
    if (bootedRef.current) return;
    bootedRef.current = true;
    let cancelled = false;
    setStatus("opening");
    (async () => {
      try {
        const opened = await openCamera({ facing: "environment" });
        if (cancelled) {
          stopStream(opened.stream);
          return;
        }
        streamRef.current = opened.stream;
        facingRef.current = "environment";
        setFacing("environment");
        const video = videoRef.current;
        if (!video) {
          stopStream(opened.stream);
          streamRef.current = null;
          setStatus("blocked");
          return;
        }
        const box = getBoxRef.current();
        await attachStream(video, opened.stream, "cover", {
          boxW: box.w || undefined,
          boxH: box.h || undefined,
        });
        if (cancelled) return;
        layout();
        setStatus("live");
      } catch {
        if (!cancelled) setStatus("blocked");
      }
    })();
    return () => {
      cancelled = true;
      stopStream(streamRef.current);
      streamRef.current = null;
      bootedRef.current = false;
    };
  }, [enabled, videoRef, layout]);

  // After flip remounts <video>, attach the pending stream to the fresh element.
  useEffect(() => {
    if (!enabled || cameraKey === 0) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) {
      setSwitching(false);
      return;
    }
    let cancelled = false;
    setStatus("opening");
    (async () => {
      try {
        const box = getBoxRef.current();
        await attachStream(video, stream, "cover", {
          boxW: box.w || undefined,
          boxH: box.h || undefined,
        });
        if (cancelled) return;
        layout();
        setStatus("live");
      } catch {
        if (!cancelled) setStatus("blocked");
      } finally {
        if (!cancelled) setSwitching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cameraKey, enabled, videoRef, layout]);

  // Keep cover correct on rotate / resize.
  useEffect(() => {
    if (!enabled || status !== "live") return;
    const video = videoRef.current;
    if (!video) return;
    layout();
    const parent = video.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => layout());
    observer.observe(parent);
    return () => observer.disconnect();
  }, [enabled, status, cameraKey, videoRef, layout]);

  const flipCamera = useCallback(async () => {
    if (!enabled || !canFlip || switching || status === "opening") return;
    setSwitching(true);
    const next: CameraFacing = facingRef.current === "environment" ? "user" : "environment";
    try {
      const opened = await openCamera({ facing: next });
      const previous = streamRef.current;
      streamRef.current = opened.stream;
      stopStream(previous);
      facingRef.current = next;
      setFacing(next);
      setCameraKey((key) => key + 1);
    } catch {
      setStatus("blocked");
      setSwitching(false);
    }
  }, [enabled, canFlip, switching, status]);

  return {
    facing,
    facingRef,
    cameraKey,
    status,
    switching,
    flipCamera,
    layout,
    streamRef,
  };
}
