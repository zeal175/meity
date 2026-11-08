"use client";

// TEMPORARY gallery for reviewing the setup drawings. Delete before building the app.
import { useEffect, useState } from "react";
import { SetupDiagram } from "@/components/capture/Diagrams";

const KINDS = ["height", "vjump", "situp", "reach", "bjump", "throw", "sprint", "shuttle"] as const;

export default function DiagramGallery() {
  const [big, setBig] = useState(760);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("w")) setBig(Number(q.get("w")));
  }, []);
  return (
    <div style={{ height: "100dvh", overflow: "auto", padding: 12, background: "#444" }}>
      <div style={{ display: "grid", gap: 12 }}>
        {KINDS.map((k) => (
          <div key={k} id={`g-${k}`} style={{ display: "grid", gap: 8 }}>
            <div className="capture-card" style={{ position: "static", transform: "none", width: big, maxWidth: "none", maxHeight: "none", padding: "10px 12px" }}>
              <SetupDiagram kind={k} />
            </div>
            <div className="capture-brief" style={{ width: big }}>
              <SetupDiagram kind={k} />
            </div>
          </div>
        ))}
      </div>
      <style>{`.setup-diagram { max-height: none !important; }`}</style>
    </div>
  );
}
