"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/Icons";
import { LanguageSwitch, Loading, Phone, ThemeSwitch } from "@/components/Screen";
import { signIn } from "@/lib/actions";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { Role } from "@/lib/types";

export default function SignInPage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const t = useT();
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [role, setRole] = useState<Role>("coach");
  const [error, setError] = useState("");
  const pathname = usePathname();
  const [elsewhere, setElsewhere] = useState(false);
  const rerouted = useRef(false);

  useEffect(() => {
    // The native shell (Capacitor's html5 mode) serves this page's HTML for every address without a
    // file extension, so a reload or deep link on another screen lands here with that screen's address.
    // Load the screen that belongs to the address, or come home if the export has no such screen.
    const here = window.location.pathname;
    if (here !== "/") {
      setElsewhere(true);
      if (rerouted.current) return;
      rerouted.current = true;
      const dir = here.endsWith("/") ? here : `${here}/`;
      fetch(`${dir}index.txt`, { cache: "no-store" })
        .then((res) => {
          if (!res.ok) throw new Error(res.statusText);
          // The router has filed this page's content under the address, so a same-address replace is a
          // no-op; refresh fetches the screen's own content instead.
          if (dir === here) router.refresh();
          else router.replace(`${dir}${window.location.search}${window.location.hash}`);
        })
        .catch(() => router.replace("/"));
      return;
    }
    setElsewhere(false);
    if (db?.session) router.replace("/athletes");
  }, [db, router, pathname]);

  if (!db || db.session || elsewhere) return <Loading />;

  function continueSession(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !organisation.trim()) {
      setError(t("Add your name and the school or academy."));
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
            {t("Continue")}
          </button>
        </div>
      }
    >
      <main className="screen">
        <div className="signin-top">
          <div className="brand">
            <Logo />
            AthleteVision
          </div>
          <div className="appbar-end">
            <ThemeSwitch />
            <LanguageSwitch />
          </div>
        </div>
        <p className="kicker">{t("SAI physical fitness tests")}</p>
        <h1>{t("A fitness station on one phone.")}</h1>
        <p className="lede">{t("Guide the test, record the attempt, and keep the result on this device. Video is not uploaded.")}</p>
        <form id="sign-in" onSubmit={continueSession}>
          <div className="role-grid">
            <button
              type="button"
              className={role === "coach" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("coach")}
              aria-pressed={role === "coach"}
            >
              <Logo size={22} />
              <strong>{t("Coach or PE teacher")}</strong>
              <span>{t("Assess a class, accept a result, or enter one by hand.")}</span>
            </button>
            <button
              type="button"
              className={role === "athlete" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("athlete")}
              aria-pressed={role === "athlete"}
            >
              <Logo size={22} />
              <strong>{t("Athlete")}</strong>
              <span>{t("Record your own tests and read the history on this device.")}</span>
            </button>
          </div>
          <label className="field">
            <span className="field-label">{t("Your name")}</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t("School or academy")}</span>
            <input
              className="input"
              value={organisation}
              onChange={(event) => setOrganisation(event.target.value)}
            />
          </label>
          <p className="field-hint" style={{ marginTop: 16 }}>
            {t("This build keeps a local session. Google sign-in arrives with the account layer.")}
          </p>
          {error ? <p className="error">{error}</p> : null}
        </form>
      </main>
    </Phone>
  );
}
