"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n";

export default function NotFound() {
  const t = useT();
  return (
    <div className="stage">
      <div className="device">
        <main className="screen">
          <p className="kicker">{t("AthleteVision")}</p>
          <h1>{t("This page is not in the app.")}</h1>
          <div className="actions" style={{ marginTop: 28 }}>
            <Link className="btn btn-primary btn-block" href="/">
              {t("Back to the start")}
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
