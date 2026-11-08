"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { IconChevron, IconClock, IconHelp, IconShield } from "@/components/Icons";
import { LanguageSwitch, Screen, ThemeSwitch } from "@/components/Screen";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { VideoStorage } from "@/components/VideoStorage";
import { signOut } from "@/lib/actions";
import { formatWhen } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { clearClips } from "@/lib/media";
import { useStore } from "@/lib/store";
import {
  applyPalette,
  migrateLegacyTheme,
  paletteLabel,
  readPalette,
  type PaletteId,
} from "@/lib/theme";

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
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [palette, setPalette] = useState<PaletteId>("charcoal");
  const { t, lang } = useI18n();

  useEffect(() => {
    document.title = `${t("Privacy")} · AthleteVision`;
  }, [t]);

  useEffect(() => {
    migrateLegacyTheme();
    setPalette(readPalette());
  }, []);

  return (
    <Screen>
      {db ? (
        <>
          <section className="hero hero-profile">
            <div className="hero-top">
              <div>
                <p className="hero-kicker">{t("Hi there,")}</p>
                <h1 className="hero-title">{db.session?.name ?? "AthleteVision"}</h1>
                <p className="hero-lede">
                  {db.session?.role === "coach" ? t("Coach") : t("Athlete")} · {db.session?.organisation}
                </p>
              </div>
              <div className="hero-tools hero-tools-stack">
                <span className="profile-bubble" aria-hidden="true">
                  {(db.session?.name ?? "A").slice(0, 1).toUpperCase()}
                </span>
                <div className="hero-tools">
                  <ThemeSwitch />
                  <LanguageSwitch />
                </div>
              </div>
            </div>

            <div className="quick-grid">
              <a className="quick-tile" href="#videos">
                <IconHelp />
                <strong>{t("Videos")}</strong>
              </a>
              <Link className="quick-tile" href="/queue">
                <IconClock />
                <strong>{t("Queue")}</strong>
              </Link>
              <button className="quick-tile" type="button" onClick={() => commit(signOut)}>
                <IconShield />
                <strong>{t("Sign out")}</strong>
              </button>
            </div>
          </section>

          <div className="hub-body">
            <section className="block" id="appearance">
              <h2>{t("Color palette")}</h2>
              <p className="note" style={{ marginTop: 8 }}>
                {t("Charcoal keeps the orange accent. Aura uses the lime–lavender brand look. On phone installs, the home-screen icon follows this choice. Dark and light stay on the sun/moon control.")}
              </p>
              <div className="segment" role="group" aria-label={t("Color palette")} style={{ marginTop: 14 }}>
                {(["charcoal", "aura"] as PaletteId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={palette === id ? "is-on" : undefined}
                    onClick={() => {
                      applyPalette(id);
                      setPalette(id);
                    }}
                  >
                    {t(paletteLabel(id))}
                  </button>
                ))}
              </div>
            </section>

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

            <div className="menu-sheet">
              <a className="menu-row has-rule" href="#consent">
                <span className="menu-icon">
                  <IconShield />
                </span>
                <span className="menu-copy">
                  <strong>{t("What consent covers")}</strong>
                  <span className="meta">{t("Capture, storage, and analysis rules")}</span>
                </span>
                <span className="list-chevron">
                  <IconChevron />
                </span>
              </a>
              <a className="menu-row has-rule" href="#videos">
                <span className="menu-icon">
                  <IconHelp />
                </span>
                <span className="menu-copy">
                  <strong>{t("Saved videos")}</strong>
                  <span className="meta">
                    {db.media.length === 1 ? t("1 saved video.") : t("{n} saved videos.", { n: db.media.length })}
                  </span>
                </span>
                {db.media.length > 0 ? <span className="menu-dot" aria-hidden="true" /> : null}
                <span className="list-chevron">
                  <IconChevron />
                </span>
              </a>
              <a className="menu-row has-rule" href="#activity">
                <span className="menu-icon">
                  <IconClock />
                </span>
                <span className="menu-copy">
                  <strong>{t("Recent activity")}</strong>
                  <span className="meta">{t("Audit trail on this device")}</span>
                </span>
                <span className="list-chevron">
                  <IconChevron />
                </span>
              </a>
              <button className="menu-row" type="button" onClick={() => setConfirming(true)}>
                <span className="menu-icon">
                  <IconShield />
                </span>
                <span className="menu-copy">
                  <strong>{t("Clear this device")}</strong>
                  <span className="meta">{t("Removes the session, profiles, consent, results and saved videos from this phone.")}</span>
                </span>
                <span className="list-chevron">
                  <IconChevron />
                </span>
              </button>
            </div>

            <section className="block" id="consent">
              <h2>{t("What consent covers")}</h2>
              <ul className="quiet-list">
                <li>{t("Capture, storage, and analysis must be on before a test can start.")}</li>
                <li>{t("Sharing is separate. It does not upload anything in this build.")}</li>
                <li>{t("Under 18, a guardian name has to be on the profile before consent.")}</li>
                <li>{t("Revoke blocks the next capture. Records already stored remain until you clear the device.")}</li>
              </ul>
            </section>

            <div id="videos">
              <VideoStorage />
            </div>

            <section className="block" id="activity">
              <h2>{t("Recent activity")}</h2>
              {db.audit.length === 0 ? (
                <p className="note" style={{ marginTop: 12 }}>
                  {t("Nothing recorded yet.")}
                </p>
              ) : (
                <div className="list-sheet" style={{ marginTop: 8 }}>
                  {[...db.audit]
                    .slice(-8)
                    .reverse()
                    .map((item, index, list) => (
                      <p key={item.id} className={index === list.length - 1 ? "list-row" : "list-row has-rule"}>
                        <span className="list-copy">
                          <strong>
                            {item.actor} · {t(AUDIT_ACTION[item.action] ?? item.action)}
                          </strong>
                          <span className="meta">
                            {t(AUDIT_ENTITY[item.entity] ?? item.entity)} · {formatWhen(item.at, localeOf(lang))}
                          </span>
                        </span>
                      </p>
                    ))}
                </div>
              )}
            </section>

            <Sheet open={confirming} onClose={() => setConfirming(false)} title={t("Clear this device")}>
              <p className="note">
                {t("Removes the session, profiles, consent, results and saved videos from this phone.")}
              </p>
              <div className="actions">
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => {
                    void clearClips().catch(() => undefined);
                    toast.show(t("Device cleared."), { successHaptic: true });
                    reset();
                    router.replace("/");
                  }}
                >
                  {t("Confirm clear")}
                </button>
                <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>
                  {t("Cancel")}
                </button>
              </div>
            </Sheet>
          </div>
        </>
      ) : null}
    </Screen>
  );
}
