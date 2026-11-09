"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/Icons";
import { LanguageSwitch, Loading, Phone, ThemeSwitch } from "@/components/Screen";
import { signIn } from "@/lib/actions";
import {
  DEMO_ACCOUNTS,
  findDemoAccount,
  isValidAadhaar,
  isValidEmail,
  normalizeAadhaar,
  normalizeEmail,
} from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { Role } from "@/lib/types";

export default function SignInPage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const t = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [aadhaarId, setAadhaarId] = useState("");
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

  function applyDemo(account: (typeof DEMO_ACCOUNTS)[number]) {
    setEmail(account.email);
    setPassword(account.password);
    setAadhaarId(account.aadhaarId);
    setName(account.name);
    setOrganisation(account.organisation);
    setRole(account.role);
    setError("");
  }

  function continueSession(event: React.FormEvent) {
    event.preventDefault();
    const cleanEmail = normalizeEmail(email);
    const cleanAadhaar = normalizeAadhaar(aadhaarId);
    if (!isValidEmail(cleanEmail)) {
      setError(t("Enter a valid email address."));
      return;
    }
    if (password.length < 6) {
      setError(t("Password must be at least 6 characters."));
      return;
    }
    if (!isValidAadhaar(cleanAadhaar)) {
      setError(t("Enter a 12-digit Aadhaar ID (demo only)."));
      return;
    }
    const demo = findDemoAccount(cleanEmail, password);
    const nextName = (demo?.name ?? name).trim();
    const nextOrg = (demo?.organisation ?? organisation).trim();
    const nextRole = demo?.role ?? role;
    if (!nextName || !nextOrg) {
      setError(t("Add your name and the school or academy."));
      return;
    }
    // Demo emails must use the matching password; other emails are accepted as a local dummy login.
    if (!demo && DEMO_ACCOUNTS.some((item) => item.email === cleanEmail)) {
      setError(t("Wrong password for this demo account."));
      return;
    }
    commit((current) =>
      signIn(current, {
        name: nextName,
        organisation: nextOrg,
        role: nextRole,
        email: cleanEmail,
        aadhaarId: cleanAadhaar,
        signedInAt: new Date().toISOString(),
      }),
    );
  }

  return (
    <Phone
      footer={
        <div className="dock">
          <button className="btn btn-primary" type="submit" form="sign-in">
            {t("Sign in")}
          </button>
        </div>
      }
    >
      <main className="screen">
        <div className="signin-top">
          <div className="brand">
            <Logo />
            {t("AthleteVision")}
          </div>
          <div className="appbar-end">
            <ThemeSwitch />
            <LanguageSwitch />
          </div>
        </div>
        <p className="kicker">{t("SAI physical fitness tests")}</p>
        <h1>{t("A fitness station on one phone.")}</h1>
        <p className="lede">
          {t("Guide the test, record the attempt, and keep the result on this device. Video is not uploaded.")}
        </p>
        <form id="sign-in" onSubmit={continueSession}>
          <div className="role-grid">
            <button
              type="button"
              className={role === "coach" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("coach")}
              aria-pressed={role === "coach"}
            >
              <strong>{t("Coach or PE teacher")}</strong>
              <span>{t("Assess a class, accept a result, or enter one by hand.")}</span>
            </button>
            <button
              type="button"
              className={role === "athlete" ? "role-card is-selected" : "role-card"}
              onClick={() => setRole("athlete")}
              aria-pressed={role === "athlete"}
            >
              <strong>{t("Athlete")}</strong>
              <span>{t("Record your own tests and read the history on this device.")}</span>
            </button>
          </div>

          <label className="field">
            <span className="field-label">{t("Email")}</span>
            <input
              className="input"
              type="email"
              autoFocus
              autoComplete="username"
              inputMode="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">{t("Password")}</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">{t("Aadhaar ID (demo)")}</span>
            <input
              className="input"
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
              placeholder="XXXX XXXX XXXX"
              value={aadhaarId}
              onChange={(event) => setAadhaarId(normalizeAadhaar(event.target.value))}
            />
          </label>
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
            {t("Local login only. Aadhaar is a dummy field — no e-KYC and nothing is uploaded.")}
          </p>
          <div className="actions" style={{ marginTop: 12, flexWrap: "wrap" }}>
            <button className="btn btn-ghost" type="button" onClick={() => applyDemo(DEMO_ACCOUNTS[0])}>
              {t("Fill coach demo")}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => applyDemo(DEMO_ACCOUNTS[1])}>
              {t("Fill athlete demo")}
            </button>
          </div>
          <p className="note" style={{ marginTop: 12 }}>
            {t("Demo coach")}: coach@athletevision.demo / Coach@123
            <br />
            {t("Demo athlete")}: athlete@athletevision.demo / Athlete@123
          </p>
          {error ? <p className="error">{error}</p> : null}
        </form>
      </main>
    </Phone>
  );
}
