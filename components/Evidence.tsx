"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { clipUrl } from "@/lib/media";
import type { Media } from "@/lib/types";

/**
 * An attempt's evidence from the phone's own storage: the annotated key frame and, on screen,
 * the saved clip. Object URLs are revoked when the view goes away. The clip is never printed.
 */
export function Evidence({ media, video = true, caption }: { media: Media[]; video?: boolean; caption?: string }) {
  const t = useT();
  const stillRef = media.find((item) => item.kind === "still")?.localRef ?? null;
  const clipRef = video ? (media.find((item) => (item.kind ?? "clip") === "clip")?.localRef ?? null) : null;
  const [stillSrc, setStillSrc] = useState<string | null>(null);
  const [clipSrc, setClipSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let live = true;
    const made: string[] = [];
    void (async () => {
      const [still, clip] = await Promise.all([
        stillRef ? clipUrl(stillRef).catch(() => null) : Promise.resolve(null),
        clipRef ? clipUrl(clipRef).catch(() => null) : Promise.resolve(null),
      ]);
      if (still) made.push(still);
      if (clip) made.push(clip);
      if (!live) {
        made.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      setStillSrc(still);
      setClipSrc(clip);
      setMissing(Boolean((stillRef && !still) || (clipRef && !clip)));
    })();
    return () => {
      live = false;
      made.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [stillRef, clipRef]);

  if (!stillRef && !clipRef) return null;
  return (
    <figure className="evidence">
      {stillSrc ? <img src={stillSrc} alt={caption ?? t("Key frame")} /> : null}
      {clipSrc ? <video className="no-print" src={clipSrc} controls playsInline preload="metadata" /> : null}
      {caption && stillSrc ? <figcaption>{caption}</figcaption> : null}
      {missing ? <p className="meta no-print">{t("Part of this evidence is no longer on this phone.")}</p> : null}
    </figure>
  );
}
