"use client";

import { useEffect, useState } from "react";
import { removeMedia } from "@/lib/actions";
import { useT } from "@/lib/i18n";
import { deleteRefs, formatBytes, storageEstimate } from "@/lib/media";
import { useStore } from "@/lib/store";

/**
 * Saved attempt videos: how many, how much space, and a way to free it. Results and the
 * annotated key frames stay; only the video files go.
 */
export function VideoStorage() {
  const { db, commit } = useStore();
  const t = useT();
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const clips = db?.media.filter((item) => item.kind === "clip") ?? [];
  const bytes = clips.reduce((sum, item) => sum + (item.bytes ?? 0), 0);

  useEffect(() => {
    let live = true;
    void storageEstimate().then((value) => {
      if (live) setEstimate(value);
    });
    return () => {
      live = false;
    };
  }, [clips.length]);

  async function remove() {
    if (!db) return;
    setBusy(true);
    try {
      await deleteRefs(clips.map((item) => item.localRef));
      commit((current) => removeMedia(current, clips.map((item) => item.id), current.session?.name || "Coach"));
      setNote(t("Saved videos deleted. The results are kept."));
    } catch {
      setNote(t("Some videos could not be deleted. Try again."));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  if (!db) return null;
  return (
    <section className="block no-print">
      <h2>{t("Saved videos")}</h2>
      <div className="facts" style={{ marginTop: 12 }}>
        <p>
          <span>{t("Attempt videos")}</span>
          {clips.length} · {formatBytes(bytes)}
        </p>
        {estimate ? (
          <p>
            <span>{t("App storage used")}</span>
            {t("{used} of {free} available", { used: formatBytes(estimate.usage), free: formatBytes(estimate.quota) })}
          </p>
        ) : null}
      </div>
      <p className="note" style={{ marginTop: 12 }}>
        {t("Deleting the videos keeps every result and its key frame. Keep the videos you may need as evidence.")}
      </p>
      {note ? <p className="note">{note}</p> : null}
      <div className="actions" style={{ marginTop: 16 }}>
        {confirming ? (
          <>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void remove()}>
              {t("Delete {n} videos", { n: clips.length })}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>
              {t("Cancel")}
            </button>
          </>
        ) : (
          <button className="btn btn-ghost" type="button" disabled={!clips.length} onClick={() => setConfirming(true)}>
            {t("Delete saved videos")}
          </button>
        )}
      </div>
    </section>
  );
}
