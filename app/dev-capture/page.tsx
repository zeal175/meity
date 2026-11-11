"use client";

// TEMPORARY smoke-test page for the native pose path (docs/native-pose.md). Not linked from the
// app. Delete it (and .next/types/app/dev-capture) before committing or building a release.

import { useEffect, useState } from "react";
import { CaptureScreen, type CaptureResult } from "@/components/capture/CaptureScreen";
import { capturePlan } from "@/lib/tests/plans";
import { nativeDetectImage, nativePoseBuilt } from "@/lib/vision/nativePose";
import { getPoseEngine, releasePoseEngine } from "@/lib/vision/runtime";

const CONTEXT = { athlete: { heightCm: null, sex: "male" as const, dob: "2012-01-01" }, windowMs: 45_000, ballKg: null };

async function loadImage(data: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = data;
  await image.decode();
  return image;
}

/** The same picture through the WASM Lite model (CPU, IMAGE mode) and the native one. */
async function parity(data: string) {
  const image = await loadImage(data);
  const engine = await getPoseEngine({ model: "lite", mode: "IMAGE", numPoses: 1, delegate: "CPU", strict: true, slot: "parity" });
  const wasm = engine.detect(image, image.naturalWidth, image.naturalHeight);
  releasePoseEngine(engine);
  const native = await nativeDetectImage(data, "lite", 1);
  return {
    width: image.naturalWidth,
    height: image.naturalHeight,
    wasm: { ms: wasm.inferenceMs, poses: wasm.poses },
    native: { ms: native.inferMs, width: native.width, height: native.height, poses: native.poses },
  };
}

export default function DevCapturePage() {
  const plan = capturePlan("sit-ups");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState("");

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__dev = { open: () => setOpen(true), parity, native: nativePoseBuilt() };
  }, []);

  if (!plan) return <p>No sit-ups plan.</p>;
  return (
    <main style={{ padding: 24 }}>
      <p>Native pose smoke test (sit-ups)</p>
      <button id="dev-open" type="button" onClick={() => setOpen(true)}>
        Open camera
      </button>
      <pre id="dev-result" style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>
        {result}
      </pre>
      {open ? (
        <CaptureScreen
          plan={plan}
          title="Sit-ups (dev)"
          context={CONTEXT}
          recordClip
          announcement="Dev test, sit-ups, attempt 1."
          onClose={() => setOpen(false)}
          onResult={(r: CaptureResult) => {
            setResult(
              JSON.stringify({
                outcome: r.outcome,
                keyFrame: r.keyFrame ? r.keyFrame.length : 0,
                clip: r.clip ? { size: r.clip.size, type: r.clip.type } : null,
              }),
            );
            setOpen(false);
          }}
        />
      ) : null}
    </main>
  );
}
