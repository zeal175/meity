"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";
import { approveConsent, cancelConsentRequest, requestConsent, signOut } from "@/lib/actions";
import { approvalMatches, newRequestCode } from "@/lib/auth";
import { isMinor } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { Athlete } from "@/lib/types";

/**
 * The athlete's side of coach consent. Tests open only once a coach approves:
 *  1. "Request consent" makes a request code.
 *  2. The coach approves it, on this phone (signed in as the coach) or on their own phone,
 *     which gives a six-digit approval code.
 *  3. The athlete types that code here, or finds the request already approved on this phone.
 */
export function ConsentRequest({ athlete }: { athlete: Athlete }) {
  const { db, commit } = useStore();
  const t = useT();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  if (!db) return null;
  const consent = consentFor(db, athlete.id);
  if (canCapture(consent)) return null;
  const actor = db.session?.name || athlete.name;
  const pending = consent?.requestCode && !consent.grantedAt ? consent.requestCode : null;
  const minor = isMinor(athlete.dob);

  if (!pending) {
    return (
      <section className="consent-card" aria-labelledby="consent-title">
        <h2 id="consent-title">{t("Coach consent needed")}</h2>
        <p className="note">
          {consent?.revokedAt ? t("Consent was withdrawn. Ask your coach again to test.") : t("Tests open after your coach approves.")}
        </p>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => {
            commit((current) =>
              requestConsent(current, {
                athleteId: athlete.id,
                code: newRequestCode(),
                grantedBy: minor ? athlete.guardianName : athlete.name,
                actor,
              }),
            );
            toast.show(t("Request sent. Show the code to your coach."), { successHaptic: true });
          }}
        >
          {t("Request consent")}
        </button>
      </section>
    );
  }

  return (
    <section className="consent-card is-waiting" aria-labelledby="consent-title">
      <h2 id="consent-title">{t("Waiting for coach approval")}</h2>
      <p className="consent-code" aria-label={t("Request code")}>
        {pending}
      </p>
      <p className="note">{t("Show this code to your coach. Type the approval code they give you.")}</p>
      <form
        className="consent-confirm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!approvalMatches(pending, typed)) {
            setError(t("That approval code does not match this request."));
            return;
          }
          setError("");
          commit((current) => approveConsent(current, { athleteId: athlete.id, approvedBy: t("Coach (approval code)"), actor }));
          toast.show(t("Approved. You can start a test."), { successHaptic: true });
        }}
      >
        <input
          className={error ? "input has-error" : "input"}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000 000"
          maxLength={7}
          aria-label={t("Approval code")}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value.replace(/[^\d ]/g, ""));
            setError("");
          }}
        />
        <button className="btn btn-primary" type="submit" disabled={typed.replace(/\D/g, "").length !== 6}>
          {t("Confirm")}
        </button>
      </form>
      {error ? <p className="field-error">{error}</p> : null}
      <p className="consent-links">
        <button className="text-link" type="button" onClick={() => commit(signOut)}>
          {t("Log out and come back later")}
        </button>
        <button className="text-link is-quiet" type="button" onClick={() => commit((current) => cancelConsentRequest(current, athlete.id, actor))}>
          {t("Cancel request")}
        </button>
      </p>
    </section>
  );
}
