"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Screen } from "@/components/Screen";
import { PROTOCOLS, resolveVariant, scoringLabel } from "@/lib/domain";
import { recordMode } from "@/lib/measure";
import { canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { TestCode } from "@/lib/types";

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
            Eight tests open the camera full screen. Height offers an experimental calibrated camera estimate or
            manual entry; weight stays on the instrument. Sit-ups count a legal return to the mat in 45 seconds. Sit and
            reach is read from the floor tape. Timed tests use the recording clock to 0.01 s. Jump and throw tests are
            filmed, then the tape reading is entered.
          </p>
          <section className="block">
            <h2>Camera</h2>
            <Catalog codes={PROTOCOLS.filter((item) => recordMode(item.code) !== "none").map((item) => item.code)} />
          </section>
          <section className="block">
            <h2>Instruments</h2>
            <Catalog codes={PROTOCOLS.filter((item) => recordMode(item.code) === "none").map((item) => item.code)} />
          </section>
        </>
      ) : null}
    </Screen>
  );
}

function badge(code: TestCode): string {
  if (code === "height") return "AI + manual";
  const mode = recordMode(code);
  if (mode === "reps") return "Counted live";
  if (mode === "clock") return "Timed live";
  if (mode === "reach") return "Tape in frame";
  if (mode === "tape") return "Film, then tape";
  return "Instrument";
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
              <span className={recordMode(protocol.code) === "none" ? "pill" : "pill pill-good"}>
                {badge(protocol.code)}
              </span>
              <span className="meta">{variant.label}</span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
