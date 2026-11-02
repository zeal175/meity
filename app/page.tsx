"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Icons";
import { Loading, Phone } from "@/components/Screen";
import { signIn } from "@/lib/actions";
import { useStore } from "@/lib/store";
import type { Role } from "@/lib/types";

export default function SignInPage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [role, setRole] = useState<Role>("coach");
  const [error, setError] = useState("");

  useEffect(() => {
    if (db?.session) router.replace("/athletes");
  }, [db, router]);

  if (!db || db.session) return <Loading />;

  function continueSession(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !organisation.trim()) {
      setError("Add your name and the school or academy.");
      return;
    }
    commit((current) =>
      signIn(current, {
        name: name.trim(),
        organisation: organisation.trim(),
        role,
        signedInAt: new Date().toISOString(),
      }),
    );
  }

  return (
    <Phone
      footer={
        <div className="dock">
          <button className="btn btn-primary" type="submit" form="sign-in">
            Continue
          </button>
        </div>
      }
    >
      <main className="screen">
        <div className="brand" style={{ marginBottom: 28 }}>
          <Logo />
          AthleteVision
        </div>
        <p className="kicker">SAI physical fitness tests</p>
        <h1>A fitness station on one phone.</h1>
        <p className="lede">
          Guide the test, record the attempt, and keep the result on this device. Video is not
          uploaded.
        </p>
        <form id="sign-in" onSubmit={continueSession}>
          <div className="role-grid">
            <button
              type="button"
              className={role === "coach" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("coach")}
              aria-pressed={role === "coach"}
            >
              <Logo size={22} />
              <strong>Coach or PE teacher</strong>
              <span>Assess a class, accept a result, or enter one by hand.</span>
            </button>
            <button
              type="button"
              className={role === "athlete" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("athlete")}
              aria-pressed={role === "athlete"}
            >
              <Logo size={22} />
              <strong>Athlete</strong>
              <span>Record your own tests and read the history on this device.</span>
            </button>
          </div>
          <label className="field">
            <span className="field-label">Your name</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">School or academy</span>
            <input
              className="input"
              value={organisation}
              onChange={(event) => setOrganisation(event.target.value)}
            />
          </label>
          <p className="field-hint" style={{ marginTop: 16 }}>
            This build keeps a local session. Google sign-in arrives with the account layer.
          </p>
          {error ? <p className="error">{error}</p> : null}
        </form>
      </main>
    </Phone>
  );
}
