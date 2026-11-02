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
            Four tests are measured in the app. The rest are entered by hand, using the same result record.
          </p>
          <section className="block">
            <h2>Measured in the app</h2>
            <Catalog codes={PROTOCOLS.filter((item) => item.capture === "ai").map((item) => item.code)} />
          </section>
          <section className="block">
            <h2>Entered by the assessor</h2>
            <p className="note" style={{ marginTop: 8 }}>
              Height and weight come from instruments. The other tests here wait on a later measurement pass.
            </p>
            <Catalog codes={PROTOCOLS.filter((item) => item.capture === "manual").map((item) => item.code)} />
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
              <span className={protocol.capture === "ai" ? "pill pill-good" : "pill"}>
                {protocol.capture === "ai" ? "On device" : protocol.phase === "mvp" ? "Instrument" : "Manual for now"}
              </span>
              <span className="meta">{variant.label}</span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
