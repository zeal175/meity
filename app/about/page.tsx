"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Screen } from "@/components/Screen";
import { BUILD_INFO } from "@/lib/buildInfo";
import { useI18n } from "@/lib/i18n";

const MODEL_ASSETS = [
  "/mediapipe/pose_landmarker_lite.task",
  "/mediapipe/pose_landmarker_full.task",
  "/mediapipe/vision_wasm_internal.wasm",
];

type ModelsState = "checking" | "ready" | "missing";

export default function AboutPage() {
  const { t } = useI18n();
  const [online, setOnline] = useState(true);
  const [models, setModels] = useState<ModelsState>("checking");

  const checkModels = useCallback(async () => {
    setModels("checking");
    try {
      const results = await Promise.all(
        MODEL_ASSETS.map(async (url) => {
          const res = await fetch(url, { method: "HEAD", cache: "force-cache" });
          return res.ok;
        }),
      );
      setModels(results.every(Boolean) ? "ready" : "missing");
    } catch {
      setModels("missing");
    }
  }, []);

  useEffect(() => {
    document.title = `${t("About")} · ${t("AthleteVision")}`;
  }, [t]);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    void checkModels();
  }, [checkModels]);

  return (
    <Screen>
      <p className="kicker">
        <Link href="/privacy">{t("Settings")}</Link>
        {" · "}
        {t("About")}
      </p>
      <div className="page-head">
        <div>
          <h1>{t(BUILD_INFO.appName)}</h1>
          <p className="lede">
            {t("App version {v}", { v: BUILD_INFO.version })} · {t("Built {d}", { d: BUILD_INFO.buildDate })}
          </p>
        </div>
      </div>

      <section className="block">
        <p className="section-label">{t("Team")}</p>
        <p>{t(BUILD_INFO.teamName)}</p>
        <div className="list-sheet" style={{ marginTop: 16 }}>
          <p className="list-row has-rule">
            <span className="list-copy">
              <strong>{t("Version")}</strong>
              <span className="meta">{BUILD_INFO.version}</span>
            </span>
          </p>
          <p className="list-row">
            <span className="list-copy">
              <strong>{t("Build date")}</strong>
              <span className="meta">{BUILD_INFO.buildDate}</span>
            </span>
          </p>
        </div>
      </section>

      <section className="block">
        <p className="section-label">{t("Offline readiness")}</p>
        <p className="note">
          {t(
            "For the offline demo: turn on airplane mode, reopen the app, run two tests, and open the report card. Pose models load from this phone, not the network.",
          )}
        </p>
        <div className="list-sheet" style={{ marginTop: 16 }}>
          <p className="list-row has-rule">
            <span className="list-copy">
              <strong>{t("On this phone")}</strong>
              <span className="meta">{online ? t("Online") : t("Offline")}</span>
            </span>
          </p>
          <p className="list-row">
            <span className="list-copy">
              <strong>{t("Pose models on device")}</strong>
              <span className="meta">
                {models === "checking"
                  ? "…"
                  : models === "ready"
                    ? t("Ready for airplane mode")
                    : t("Models missing from the app bundle")}
              </span>
            </span>
          </p>
        </div>
        <div className="actions" style={{ marginTop: 16 }}>
          <button className="btn btn-ghost" type="button" onClick={() => void checkModels()}>
            {t("Check again")}
          </button>
        </div>
      </section>
    </Screen>
  );
}
