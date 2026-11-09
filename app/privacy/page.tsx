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
import { maskAadhaar } from "@/lib/auth";
import { BUILD_INFO } from "@/lib/buildInfo";
import { formatWhen } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { clearClips } from "@/lib/media";
import { isCoach, scopedAssessments, scopedMedia } from "@/lib/role";
import { useStore } from "@/lib/store";
import {
  applyPalette,
  migrateLegacyTheme,
  paletteLabel,
  readAppearance,
  readPalette,
  type AppearanceId,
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
  sync: "Sync",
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
  const [appearance, setAppearance] = useState<AppearanceId>("dark");
  const { t, lang } = useI18n();
  const coach = isCoach(db?.session);
  const media = db ? scopedMedia(db) : [];
  const assessments = db ? scopedAssessments(db) : [];
  const uploaded = media.filter((item) => item.uploadedAt).length;

  useEffect(() => {
    document.title = `${t("Settings")} · ${t("AthleteVision")}`;
  }, [t]);

  useEffect(() => {
    migrateLegacyTheme();
    setPalette(readPalette());
    setAppearance(readAppearance());
  }, []);

  useEffect(() => {
    const sync = () => setAppearance(readAppearance());
    window.addEventListener("athletevision:palette", sync);
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance", "data-palette"],
    });
    return () => {
      window.removeEventListener("athletevision:palette", sync);
      obs.disconnect();
    };
  }, []);

  return (
    <Screen>
      {db ? (
        <>
          <section className="hero hero-settings">
            <div className="settings-profile">
              <span className="profile-bubble profile-bubble-lg" aria-hidden="true">
                {(db.session?.name ?? "A").slice(0, 1).toUpperCase()}
              </span>
              <div className="settings-profile-copy">
                <p className="hero-kicker">{t("Profile")}</p>
                <h1 className="hero-title settings-name">{db.session?.name ?? t("AthleteVision")}</h1>
                <p className="settings-role">
                  {coach ? t("Coach") : t("Athlete")}
                  {db.session?.organisation ? ` · ${db.session.organisation}` : ""}
                </p>
                {db.session?.email ? <p className="meta">{db.session.email}</p> : null}
                {db.session?.aadhaarId ? (
                  <p className="meta">
                    {t("Aadhaar (demo)")}: {maskAadhaar(db.session.aadhaarId)}
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <div className="hub-body settings-body">
            <section className="settings-group" id="appearance" aria-labelledby="settings-appearance">
              <h2 id="settings-appearance" className="settings-label">
                {t("Appearance")}
              </h2>
              <div className="menu-sheet settings-panel">
                <div className="settings-block">
                  <p className="settings-row-title">{t("Color palette")}</p>
                  <div className="segment segment-palette" role="group" aria-label={t("Color palette")} style={{ marginTop: 10 }}>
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
                        <span className={`swatch swatch-${id}`} aria-hidden="true" />
                        {t(paletteLabel(id))}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="settings-inline has-rule">
                  <div className="menu-copy">
                    <strong>{t("Dark or light")}</strong>
                  </div>
                  <ThemeSwitch />
                </div>
                <div className="settings-inline">
                  <div className="menu-copy">
                    <strong>{t("Language")}</strong>
                    <span className="meta">
                      {lang === "hi" ? "हिन्दी" : lang === "ta" ? "தமிழ்" : "English"}
                    </span>
                  </div>
                  <LanguageSwitch />
                </div>
              </div>
            </section>

            <section className="settings-group" aria-labelledby="settings-account">
              <h2 id="settings-account" className="settings-label">
                {t("Account & about")}
              </h2>
              <div className="menu-sheet">
                <Link className="menu-row has-rule" href="/queue">
                  <span className="menu-icon">
                    <IconClock />
                  </span>
                  <span className="menu-copy">
                    <strong>{coach ? t("Queue") : t("My activity")}</strong>
                    <span className="meta">
                      {assessments.length === 1
                        ? t("1 result on this device")
                        : t("{n} results on this device", { n: assessments.length })}
                    </span>
                  </span>
                  <span className="list-chevron">
                    <IconChevron />
                  </span>
                </Link>
                <details className="fold has-rule" id="activity">
                  <summary className="menu-row">
                    <span className="menu-icon">
                      <IconClock />
                    </span>
                    <span className="menu-copy">
                      <strong>{t("Recent activity")}</strong>
                    </span>
                    <span className="list-chevron fold-chevron">
                      <IconChevron />
                    </span>
                  </summary>
                  {db.audit.length === 0 ? (
                    <p className="note fold-body">{t("Nothing recorded yet.")}</p>
                  ) : (
                    <div className="fold-body">
                      {[...db.audit]
                        .slice(-6)
                        .reverse()
                        .map((item) => (
                          <p key={item.id} className="fold-line">
                            <strong>
                              {item.actor} · {t(AUDIT_ACTION[item.action] ?? item.action)}
                            </strong>
                            <span className="meta">
                              {t(AUDIT_ENTITY[item.entity] ?? item.entity)} · {formatWhen(item.at, localeOf(lang))}
                            </span>
                          </p>
                        ))}
                    </div>
                  )}
                </details>
                <Link className="menu-row has-rule" href="/about">
                  <span className="menu-icon">
                    <IconHelp />
                  </span>
                  <span className="menu-copy">
                    <strong>{t("About")}</strong>
                    <span className="meta">v{BUILD_INFO.version}</span>
                  </span>
                  <span className="list-chevron">
                    <IconChevron />
                  </span>
                </Link>
                <a
                  className="menu-row has-rule"
                  href={`mailto:${BUILD_INFO.feedbackEmail}?subject=${encodeURIComponent("AthleteVision feedback")}`}
                >
                  <span className="menu-icon">
                    <IconHelp />
                  </span>
                  <span className="menu-copy">
                    <strong>{t("Reach out / feedback")}</strong>
                  </span>
                  <span className="list-chevron">
                    <IconChevron />
                  </span>
                </a>
                <button className="menu-row" type="button" onClick={() => commit(signOut)}>
                  <span className="menu-icon">
                    <IconShield />
                  </span>
                  <span className="menu-copy">
                    <strong>{t("Sign out")}</strong>
                  </span>
                  <span className="list-chevron">
                    <IconChevron />
                  </span>
                </button>
              </div>
            </section>

            <section className="settings-group" id="videos" aria-labelledby="settings-data">
              <h2 id="settings-data" className="settings-label">
                {t("On this device")}
              </h2>
              <div className="menu-sheet">
                <div className="settings-stat has-rule">
                  <span>{t("Results on this device")}</span>
                  <strong>{assessments.length}</strong>
                </div>
                <div className="settings-stat">
                  <span>{t("Files uploaded")}</span>
                  <strong>
                    {uploaded}/{media.length}
                  </strong>
                </div>
              </div>
              <VideoStorage />
            </section>

            <section className="settings-group" id="consent" aria-labelledby="settings-privacy">
              <h2 id="settings-privacy" className="settings-label">
                {t("Privacy")}
              </h2>
              <details className="menu-sheet fold">
                <summary className="menu-row">
                  <span className="menu-icon">
                    <IconShield />
                  </span>
                  <span className="menu-copy">
                    <strong>{t("What consent covers")}</strong>
                  </span>
                  <span className="list-chevron fold-chevron">
                    <IconChevron />
                  </span>
                </summary>
                <ul className="quiet-list settings-list fold-body">
                  <li>{t("Capture, storage, and analysis must be on before a test can start.")}</li>
                  <li>{t("Sharing is separate. It does not upload anything in this build.")}</li>
                  <li>{t("Under 18, a guardian name has to be on the profile before consent.")}</li>
                  <li>{t("Revoke blocks the next capture. Records already stored remain until you clear the device.")}</li>
                </ul>
              </details>
            </section>

            <section className="settings-group" aria-labelledby="settings-danger">
              <div className="menu-sheet">
                <button className="menu-row is-danger" type="button" onClick={() => setConfirming(true)}>
                  <span className="menu-icon">
                    <IconHelp />
                  </span>
                  <span className="menu-copy">
                    <strong>{t("Clear this device")}</strong>
                  </span>
                  <span className="list-chevron">
                    <IconChevron />
                  </span>
                </button>
              </div>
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
