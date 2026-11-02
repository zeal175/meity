"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Screen } from "@/components/Screen";
import { createAthlete } from "@/lib/actions";
import { useStore } from "@/lib/store";
import type { Sex } from "@/lib/types";

export default function NewAthletePage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [sex, setSex] = useState<Sex>("female");
  const [organisation, setOrganisation] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [error, setError] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const prefilled = useRef(false);

  useEffect(() => {
    document.title = "New athlete · AthleteVision";
    if (db?.session && !prefilled.current) {
      prefilled.current = true;
      setOrganisation(db.session.organisation);
    }
  }, [db]);

  useEffect(() => {
    if (createdId && db?.athletes.some((athlete) => athlete.id === createdId)) {
      router.push(`/athletes/${createdId}`);
    }
  }, [createdId, db, router]);

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!db?.session) return;
    if (!name.trim() || !dob || !organisation.trim()) {
      setError("Name, date of birth, and organisation are required.");
      return;
    }
    if (dob > new Date().toISOString().slice(0, 10)) {
      setError("Date of birth cannot be in the future.");
      return;
    }
    const id = crypto.randomUUID();
    commit((current) =>
      createAthlete(current, {
        id,
        name,
        dob,
        sex,
        organisation,
        guardianName,
        actor: current.session?.name || "Coach",
      }),
    );
    setCreatedId(id);
  }

  return (
    <Screen>
      <p className="kicker">Profile</p>
      <h1>New athlete</h1>
      <p className="lede">Age group is taken from the date of birth. Under 18 needs a guardian before any test.</p>
      <form onSubmit={save} style={{ maxWidth: 520 }}>
        <label className="field">
          <span className="field-label">Full name</span>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Date of birth</span>
          <input className="input" type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">Sex</span>
          <div className="segment" role="group" aria-label="Sex">
            <button type="button" className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
              Female
            </button>
            <button type="button" className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
              Male
            </button>
          </div>
          <span className="field-hint">Used for the medicine ball weight. It does not change the other tests.</span>
        </div>
        <label className="field">
          <span className="field-label">School or academy</span>
          <input
            className="input"
            value={organisation}
            onChange={(event) => setOrganisation(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">Guardian name</span>
          <input
            className="input"
            value={guardianName}
            onChange={(event) => setGuardianName(event.target.value)}
          />
          <span className="field-hint">Required before testing if the athlete is under 18.</span>
        </label>
        {error ? <p className="error">{error}</p> : null}
        <div className="actions" style={{ marginTop: 28 }}>
          <button className="btn btn-primary" type="submit">
            Save profile
          </button>
        </div>
      </form>
    </Screen>
  );
}
