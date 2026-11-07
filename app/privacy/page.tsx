"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Screen } from "@/components/Screen";
import { signOut } from "@/lib/actions";
import { formatWhen } from "@/lib/domain";
import { useStore } from "@/lib/store";

export default function PrivacyPage() {
  const { db, reset, commit } = useStore();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    document.title = "Privacy · AthleteVision";
  }, []);

  return (
    <Screen>
      {db ? (
        <>
          <p className="kicker">Privacy proof</p>
          <h1>Video stays here.</h1>
          <p className="lede">
            This build has no upload call. Filmed attempts keep the clip in on-device storage (IndexedDB inside the
            app). The cloud path on every media row stays empty.
          </p>

          <div className="facts block">
            <p>
              <span>Media rows</span>
              {db.media.length}
            </p>
            <p>
              <span>Rows with a cloud path</span>
              {db.media.filter((item) => item.cloudPath).length}
            </p>
            <p>
              <span>Rows uploaded</span>
              {db.media.filter((item) => item.uploadedAt).length}
            </p>
            <p>
              <span>Results waiting</span>
              {db.assessments.length}
            </p>
          </div>

          <section className="block">
            <h2>What consent covers</h2>
            <ul className="quiet-list">
              <li>Capture, storage, and analysis must be on before a test can start.</li>
              <li>Sharing is separate. It does not upload anything in this build.</li>
              <li>Under 18, a guardian name has to be on the profile before consent.</li>
              <li>Revoke blocks the next capture. Records already stored remain until you clear the device.</li>
            </ul>
          </section>

          <section className="block">
            <h2>Recent activity</h2>
            {db.audit.length === 0 ? (
              <p className="note" style={{ marginTop: 12 }}>
                Nothing recorded yet.
              </p>
            ) : (
              <div className="stack" style={{ marginTop: 8 }}>
                {[...db.audit]
                  .slice(-8)
                  .reverse()
                  .map((item) => (
                    <p key={item.id} className="person">
                      <span>
                        {item.actor} · {item.action} · {item.entity}
                        <span className="meta" style={{ display: "block" }}>
                          {formatWhen(item.at)}
                        </span>
                      </span>
                    </p>
                  ))}
              </div>
            )}
          </section>

          <section className="block no-print">
            <h2>This session</h2>
            <p className="note" style={{ marginTop: 12 }}>
              {db.session?.name} · {db.session?.role === "coach" ? "Coach" : "Athlete"} · {db.session?.organisation}
            </p>
            <div className="actions" style={{ marginTop: 16 }}>
              <button className="btn btn-ghost btn-block" type="button" onClick={() => commit(signOut)}>
                Sign out
              </button>
            </div>
          </section>

          <section className="block no-print">
            <h2>Clear this device</h2>
            <p className="note" style={{ marginTop: 12 }}>
              Removes the session, profiles, consent, results, and locally stored assessment videos from this phone.
            </p>
            <div className="actions" style={{ marginTop: 16 }}>
              {confirming ? (
                <>
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      reset();
                      router.replace("/");
                    }}
                  >
                    Confirm clear
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="btn btn-ghost" type="button" onClick={() => setConfirming(true)}>
                  Clear this device
                </button>
              )}
            </div>
          </section>
        </>
      ) : null}
    </Screen>
  );
}
