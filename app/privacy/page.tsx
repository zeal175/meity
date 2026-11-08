"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Screen } from "@/components/Screen";
import { VideoStorage } from "@/components/VideoStorage";
import { signOut } from "@/lib/actions";
import { formatWhen } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { clearClips } from "@/lib/media";
import { useStore } from "@/lib/store";

const AUDIT_ACTION: Record<string, string> = {
  "sign-in": "Signed in",
  "sign-out": "Signed out",
  create: "Created",
  update: "Updated",
  grant: "Granted",
  revoke: "Revoked",
  record: "Recorded",
  delete: "Deleted",
};

const AUDIT_ENTITY: Record<string, string> = {
  session: "session",
  athlete: "athlete profile",
  consent: "consent",
  attempt: "attempt",
  media: "saved videos",
};

export default function PrivacyPage() {
  const { db, reset, commit } = useStore();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const { t, lang } = useI18n();

  useEffect(() => {
    document.title = `${t("Privacy")} · AthleteVision`;
  }, [t]);

  return (
    <Screen>
      {db ? (
        <>
          <p className="kicker">{t("Privacy proof")}</p>
          <h1>{t("Video stays here.")}</h1>
          <p className="lede">
            {t("Attempt videos are saved only on this phone. This build has no upload call: the cloud path on every saved file is empty.")}
          </p>

          <div className="facts block">
            <p>
              <span>{t("Saved files")}</span>
              {db.media.length}
            </p>
            <p>
              <span>{t("Files with a cloud path")}</span>
              {db.media.filter((item) => item.cloudPath).length}
            </p>
            <p>
              <span>{t("Files uploaded")}</span>
              {db.media.filter((item) => item.uploadedAt).length}
            </p>
            <p>
              <span>{t("Results on this device")}</span>
              {db.assessments.length}
            </p>
          </div>

          <section className="block">
            <h2>{t("What consent covers")}</h2>
            <ul className="quiet-list">
              <li>{t("Capture, storage, and analysis must be on before a test can start.")}</li>
              <li>{t("Sharing is separate. It does not upload anything in this build.")}</li>
              <li>{t("Under 18, a guardian name has to be on the profile before consent.")}</li>
              <li>{t("Revoke blocks the next capture. Records already stored remain until you clear the device.")}</li>
            </ul>
          </section>

          <VideoStorage />

          <section className="block">
            <h2>{t("Recent activity")}</h2>
            {db.audit.length === 0 ? (
              <p className="note" style={{ marginTop: 12 }}>
                {t("Nothing recorded yet.")}
              </p>
            ) : (
              <div className="stack" style={{ marginTop: 8 }}>
                {[...db.audit]
                  .slice(-8)
                  .reverse()
                  .map((item) => (
                    <p key={item.id} className="person">
                      <span>
                        {item.actor} · {t(AUDIT_ACTION[item.action] ?? item.action)} · {t(AUDIT_ENTITY[item.entity] ?? item.entity)}
                        <span className="meta" style={{ display: "block" }}>
                          {formatWhen(item.at, localeOf(lang))}
                        </span>
                      </span>
                    </p>
                  ))}
              </div>
            )}
          </section>

          <section className="block no-print">
            <h2>{t("This session")}</h2>
            <p className="note" style={{ marginTop: 12 }}>
              {db.session?.name} · {db.session?.role === "coach" ? t("Coach") : t("Athlete")} · {db.session?.organisation}
            </p>
            <div className="actions" style={{ marginTop: 16 }}>
              <button className="btn btn-ghost btn-block" type="button" onClick={() => commit(signOut)}>
                {t("Sign out")}
              </button>
            </div>
          </section>

          <section className="block no-print">
            <h2>{t("Clear this device")}</h2>
            <p className="note" style={{ marginTop: 12 }}>
              {t("Removes the session, profiles, consent, results and saved videos from this phone.")}
            </p>
            <div className="actions" style={{ marginTop: 16 }}>
              {confirming ? (
                <>
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      void clearClips().catch(() => undefined);
                      reset();
                      router.replace("/");
                    }}
                  >
                    {t("Confirm clear")}
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>
                    {t("Cancel")}
                  </button>
                </>
              ) : (
                <button className="btn btn-ghost" type="button" onClick={() => setConfirming(true)}>
                  {t("Clear this device")}
                </button>
              )}
            </div>
          </section>
        </>
      ) : null}
    </Screen>
  );
}
