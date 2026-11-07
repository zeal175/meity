"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Screen } from "@/components/Screen";
import { PROTOCOLS, resolveVariant, scoringLabel } from "@/lib/domain";
import { canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";

export default function TestCatalogPage() {
  const params = useParams<{ athleteId: string }>();
  const router = useRouter();
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === params.athleteId);
  const allowed = athlete && db ? canCapture(consentFor(db, athlete.id)) : false;

  useEffect(() => {
    document.title = "Choose a test · AthleteVision";
    if (db && athlete && !allowed) router.replace(`/athletes/${athlete.id}`);
  }, [db, athlete, allowed, router]);

  return (
    <Screen>
      {athlete && allowed ? (
        <>
          <p className="kicker">{athlete.name}</p>
          <h1>Choose a test</h1>
          <p className="lede">
            Height offers an experimental calibrated camera estimate or manual entry. Sit-ups use an
            experimental pose-based count that is not validated for official scoring. Other available tests
            use assessor-entered measurements. The 4 × 10 m shuttle is unavailable until its AI checks are
            implemented.
          </p>
          <section className="block">
            <h2>Available tests</h2>
            <p className="note" style={{ marginTop: 8 }}>
              Height estimates are unvalidated and require camera calibration. Sit-ups use an experimental
              pose counter; enter all other values from an assessor or instrument.
            </p>
            <Catalog
              codes={PROTOCOLS.filter(
                (item) => item.code !== "shuttle",
              ).map((item) => item.code)}
            />
          </section>
          <section className="block">
            <h2>Unavailable</h2>
            <p className="note" style={{ marginTop: 8 }}>
              4 × 10 m shuttle requires AI line-touch verification. There is no manual scoring fallback.
            </p>
          </section>
        </>
      ) : null}
    </Screen>
  );
}

function Catalog({ codes }: { codes: string[] }) {
  const params = useParams<{ athleteId: string }>();
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === params.athleteId);
  if (!athlete) return null;

  return (
    <div className="stack" style={{ marginTop: 8 }}>
      {PROTOCOLS.filter((item) => codes.includes(item.code)).map((protocol) => {
        const variant = resolveVariant(protocol.code, athlete.dob, athlete.sex);
        return (
          <Link
            key={protocol.code}
            href={`/assess/${athlete.id}/${protocol.code}`}
            className="test-row"
          >
            <div>
              <strong>{protocol.name}</strong>
              <p className="meta">
                {protocol.measures} · {scoringLabel(protocol)}
              </p>
            </div>
            <div className="test-side">
              <span className="pill">
                {protocol.code === "height"
                  ? "Experimental AI · Manual"
                  : protocol.code === "weight"
                    ? "Instrument"
                    : protocol.code === "sit-ups"
                      ? "Experimental AI"
                      : "Manual entry"}
              </span>
              <span className="meta">{variant.label}</span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
