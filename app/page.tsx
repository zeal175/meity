"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TextField } from "@/components/Field";
import { Logo } from "@/components/Icons";
import { Loading, Phone, ThemeSwitch } from "@/components/Screen";
import { registerAccount, signInAccount } from "@/lib/actions";
import {
  MIN_PASSWORD,
  findAccount,
  findDemoAccount,
  getDemoAccounts,
  isValidAadhaar,
  isValidEmail,
  makeAccount,
  normalizeAadhaar,
  passwordMatches,
} from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { DB, Role } from "@/lib/types";

type Mode = "signin" | "register";
type Field = "role" | "name" | "organisation" | "email" | "password" | "aadhaar";

export default function SignInPage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const t = useT();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [aadhaarId, setAadhaarId] = useState("");
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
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
  const accounts = db.accounts;

  // Field problems, shown once the field was left or the form was sent.
  const problems: Partial<Record<Field, string>> = {};
  if (mode === "register" && !role) problems.role = t("Choose Coach or Athlete.");
  if (mode === "register" && !name.trim()) problems.name = t("Enter your full name.");
  if (mode === "register" && !organisation.trim()) problems.organisation = t("Enter your school or academy.");
  if (!email.trim()) problems.email = t("Enter your email.");
  else if (!isValidEmail(email)) problems.email = t("Enter a valid email address.");
  if (!password) problems.password = t("Enter your password.");
  else if (mode === "register" && password.length < MIN_PASSWORD)
    problems.password = t("Password must be at least 6 characters.");
  if (mode === "register" && aadhaarId && !isValidAadhaar(aadhaarId)) problems.aadhaar = t("Aadhaar ID has 12 digits.");
  const shown = (field: Field) => (submitted || touched[field] ? problems[field] : undefined);
  const leave = (field: Field) => () => setTouched((current) => ({ ...current, [field]: true }));

  function switchMode(next: Mode) {
    setMode(next);
    setTouched({});
    setSubmitted(false);
    setError("");
  }

  function signIn(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setError("");
    if (problems.email || problems.password) return;
    const account = findAccount(accounts, email);
    if (account) {
      if (!passwordMatches(account, password)) {
        setError(t("Wrong password for this account."));
        return;
      }
      commit((current) => signInAccount(current, account));
      return;
    }
    // The demo accounts are registered on this phone the first time they are used.
    const demo = findDemoAccount(email, password);
    if (demo) {
      const made = makeAccount(demo);
      commit((current) => signInAccount(registerAccount(current, made), made));
      return;
    }
    if (getDemoAccounts().some((item) => item.email === email.trim().toLowerCase())) {
      setError(t("Wrong password for this account."));
      return;
    }
    setError(t("No account with this email on this phone. Create an account first."));
  }

  function register(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setError("");
    if (Object.keys(problems).length || !role) return;
    if (findAccount(accounts, email) || getDemoAccounts().some((item) => item.email === email.trim().toLowerCase())) {
      setError(t("An account with this email is already on this phone. Sign in instead."));
      return;
    }
    const made = makeAccount({ role, name, organisation, email, password, aadhaarId: aadhaarId || null });
    commit((current: DB) => signInAccount(registerAccount(current, made), made));
  }

  const formId = mode === "signin" ? "sign-in" : "register";

  return (
    <Phone
      footer={
        <div className="dock">
          <button className="btn btn-primary" type="submit" form={formId}>
            {mode === "signin" ? t("Sign in") : t("Create account")}
          </button>
        </div>
      }
    >
      <main className="screen signin">
        <div className="signin-top">
          <div className="brand">
            <Logo />
            {t("AthleteVision")}
          </div>
          <div className="appbar-end">
            <ThemeSwitch />
          </div>
        </div>
        <h1 className="signin-title">{mode === "signin" ? t("Sign in") : t("Create account")}</h1>
        <div className="segment signin-mode" role="tablist" aria-label={t("Sign in or create an account")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signin"}
            className={mode === "signin" ? "is-on" : ""}
            onClick={() => switchMode("signin")}
          >
            {t("Sign in")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={mode === "register" ? "is-on" : ""}
            onClick={() => switchMode("register")}
          >
            {t("Create account")}
          </button>
        </div>

        {mode === "signin" ? (
          <form id="sign-in" onSubmit={signIn} noValidate>
            <TextField label={t("Email")} required error={shown("email")}>
              <input
                className="input"
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onBlur={leave("email")}
              />
            </TextField>
            <TextField label={t("Password")} required error={shown("password")}>
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onBlur={leave("password")}
              />
            </TextField>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {getDemoAccounts().length > 0 ? (
              <details className="demo-ref">
                <summary>{t("Demo accounts for reviewers")}</summary>
                <p>
                  {getDemoAccounts().map((account) => (
                    <span key={account.email}>
                      {t(account.role === "coach" ? "Coach" : "Athlete")}: {account.email} · {account.password}
                      <br />
                    </span>
                  ))}
                </p>
              </details>
            ) : null}
          </form>
        ) : (
          <form id="register" onSubmit={register} noValidate>
            <div className="field">
              <span className="field-label">
                {t("I am a")}{" "}
                <b className="req" aria-hidden="true">
                  *
                </b>
              </span>
              <div className="segment role-pick" role="radiogroup" aria-label={t("I am a")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={role === "coach"}
                  className={role === "coach" ? "is-on" : ""}
                  onClick={() => setRole("coach")}
                >
                  {t("Coach")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={role === "athlete"}
                  className={role === "athlete" ? "is-on" : ""}
                  onClick={() => setRole("athlete")}
                >
                  {t("Athlete")}
                </button>
              </div>
              {shown("role") ? <span className="field-error">{shown("role")}</span> : null}
            </div>
            <TextField label={t("Full name")} required error={shown("name")}>
              <input
                className="input"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onBlur={leave("name")}
              />
            </TextField>
            <TextField label={t("School or academy")} required error={shown("organisation")}>
              <input
                className="input"
                autoComplete="organization"
                value={organisation}
                onChange={(event) => setOrganisation(event.target.value)}
                onBlur={leave("organisation")}
              />
            </TextField>
            <TextField label={t("Email")} required error={shown("email")}>
              <input
                className="input"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onBlur={leave("email")}
              />
            </TextField>
            <TextField label={t("Password")} required error={shown("password")}>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onBlur={leave("password")}
              />
            </TextField>
            <TextField label={t("Aadhaar ID")} error={shown("aadhaar")}>
              <input
                className="input"
                inputMode="numeric"
                autoComplete="off"
                maxLength={14}
                placeholder="XXXX XXXX XXXX"
                value={aadhaarId}
                onChange={(event) => setAadhaarId(normalizeAadhaar(event.target.value))}
                onBlur={leave("aadhaar")}
              />
            </TextField>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <p className="form-legend">
              <b className="req">*</b> {t("Required")}
            </p>
          </form>
        )}
      </main>
    </Phone>
  );
}
