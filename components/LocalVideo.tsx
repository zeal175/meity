"use client";

import { useT } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { getLocalVideo } from "@/lib/mediaStore";

export function LocalVideoButton({ mediaId }: { mediaId: string }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  async function open() {
    if (url) {
      setUrl(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const blob = await getLocalVideo(mediaId);
      if (!blob) {
        setError(t("No local clip found for this attempt."));
        return;
      }
      setUrl(URL.createObjectURL(blob));
    } catch (playError) {
      setError(playError instanceof Error ? playError.message : "Could not open the local clip.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ marginTop: 10 }}>
      <button className="btn btn-ghost" type="button" disabled={loading} onClick={() => void open()}>
        {loading ? "Loading…" : url ? "Hide local video" : "Play local video"}
      </button>
      {error ? <p className="error" style={{ marginTop: 8 }}>{error}</p> : null}
      {url ? (
        <video
          src={url}
          controls
          playsInline
          style={{ display: "block", width: "100%", maxWidth: 480, marginTop: 12, borderRadius: 12, background: "#000" }}
        />
      ) : null}
    </div>
  );
}
