"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Screen } from "@/components/Screen";
import { formatWhen, getProtocol } from "@/lib/domain";
import { useStore } from "@/lib/store";

export default function QueuePage() {
  const { db } = useStore();

  useEffect(() => {
    document.title = "Queue · AthleteVision";
  }, []);

  return (
    <Screen>
      {db ? (
        <>
          <p className="kicker">On this device</p>
          <h1>Sync queue</h1>
          <p className="lede">
            Every result below is stored in this browser. Cloud sync is not connected, so nothing here has been
            uploaded. Video references stay local.
          </p>
          {db.assessments.length === 0 ? (
            <p className="note" style={{ marginTop: 36 }}>
              The queue is empty.
            </p>
          ) : (
            <div className="stack" style={{ marginTop: 8 }}>
              {[...db.assessments]
                .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
                .map((assessment) => {
                  const athlete = db.athletes.find((item) => item.id === assessment.athleteId);
                  const protocol = getProtocol(assessment.testCode);
                  const count = db.attempts.filter((item) => item.assessmentId === assessment.id).length;
                  return (
                    <Link key={assessment.id} href={`/report?id=${encodeURIComponent(assessment.id)}`} className="person">
                      <div>
                        <strong>{athlete?.name ?? "Unknown"}</strong>
                        <p className="meta">
                          {protocol?.name} · {formatWhen(assessment.capturedAt)}
                        </p>
                      </div>
                      <div className="person-side">
                        <span className="pill">Not uploaded</span>
                        <span className="meta">
                          {count} {count === 1 ? "attempt" : "attempts"}
                        </span>
                      </div>
                    </Link>
                  );
                })}
            </div>
          )}
          <p className="note" style={{ marginTop: 28 }}>
            {db.media.length} video reference{db.media.length === 1 ? "" : "s"}.{" "}
            {db.media.filter((item) => item.cloudPath).length} uploaded.
          </p>
        </>
      ) : null}
    </Screen>
  );
}
