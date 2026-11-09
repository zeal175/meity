"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { BrandKicker, Screen } from "@/components/Screen";
import { PROTOCOLS, resolveVariant, scoringLabel } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { canAccessAthlete } from "@/lib/role";
import { canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import { capturePlan } from "@/lib/tests/plans";
import type { Protocol } from "@/lib/types";

export default function TestCatalogPage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
      <CatalogBody />
    </Suspense>
  );
}

function CatalogBody() {
  const t = useT();
  const search = useSearchParams();
  const athleteId = search.get("athleteId") ?? "";
  const router = useRouter();
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  const allowed = athlete && db ? canCapture(consentFor(db, athlete.id)) : false;

  useEffect(() => {
    document.title = `${t("Choose a test")} · ${t("AthleteVision")}`;
    if (db && athleteId && !canAccessAthlete(db, athleteId)) {
      router.replace("/athletes");
      return;
    }
    if (db && athlete && !allowed) {
      router.replace(`/athletes/detail?id=${encodeURIComponent(athlete.id)}`);
    }
  }, [db, athlete, athleteId, allowed, router, t]);

  const camera = PROTOCOLS.filter((item) => capturePlan(item.code));
  const other = PROTOCOLS.filter((item) => !capturePlan(item.code));

  return (
    <Screen>
      {athlete && allowed ? (
        <>
          <p className="kicker">{athlete.name}</p>
          <h1>{t("Choose a test")}</h1>
          <p className="lede">
            {t(
              "The SAI battery of ten tests. Camera tests run on the phone with no internet: counts, distances and times come from the video, with a quality score and a saved clip. Weight is read from the scale; the 800 m uses the app timer or GPS.",
            )}
          </p>
          <section className="block">
            <h2>{t("Camera")}</h2>
            <Catalog athleteId={athlete.id} protocols={camera} />
          </section>
          <section className="block">
            <h2>{t("Scale and timer")}</h2>
            <Catalog athleteId={athlete.id} protocols={other} />
          </section>
        </>
      ) : null}
    </Screen>
  );
}

function badge(protocol: Protocol): string {
  if (protocol.code === "sit-ups") return "Counted live";
  if (protocol.code === "sprint-30" || protocol.code === "shuttle") return "Timed from video";
  if (protocol.code === "endurance") return "Timer or GPS";
  if (protocol.code === "weight") return "Scale";
  return "Measured from video";
}

function Catalog({ athleteId, protocols }: { athleteId: string; protocols: Protocol[] }) {
  const t = useT();
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  if (!athlete) return null;

  return (
    <div className="stack" style={{ marginTop: 8 }}>
      {protocols.map((protocol) => {
        const variant = resolveVariant(protocol.code, athlete.dob, athlete.sex);
        return (
          <Link
            key={protocol.code}
            href={`/assess/session?athleteId=${encodeURIComponent(athlete.id)}&testCode=${encodeURIComponent(protocol.code)}`}
            className="test-row"
          >
            <div>
              <strong>{t(protocol.name)}</strong>
              <p className="meta">
                {t(protocol.measures)} · {t(scoringLabel(protocol))}
              </p>
            </div>
            <div className="test-side">
              <span className={protocol.capture === "manual" ? "pill" : "pill pill-good"}>{t(badge(protocol))}</span>
              <span className="meta">{t(variant.label)}</span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
