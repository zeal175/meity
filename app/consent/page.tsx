"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TextField } from "@/components/Field";
import { Screen } from "@/components/Screen";
import { approvalCodeFor, cleanCode, formatRequestCode, isRequestCode } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { isCoach } from "@/lib/role";
import { useStore } from "@/lib/store";
import type { DB } from "@/lib/types";

const APPROVED = "approve-code";

/**
 * Coach: approve an athlete's request from their own phone. The athlete reads out the request
 * code; this screen gives the approval code to type back on the athlete's phone. Each approval
 * is kept in the log on this phone with the athlete's name, if one was given.
 */
export default function ConsentApprovalPage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const t = useT();
  const [code, setCode] = useState("");
  const [athleteName, setAthleteName] = useState("");
  const [touched, setTouched] = useState(false);
  const [approval, setApproval] = useState<{ request: string; code: string; name: string } | null>(null);

  useEffect(() => {
    document.title = `${t("Approve consent")} · ${t("AthleteVision")}`;
    if (db?.session && !isCoach(db.session)) router.replace("/athletes");
  }, [db, router, t]);

  if (!db?.session || !isCoach(db.session)) return <Screen>{null}</Screen>;

  const clean = cleanCode(code);
  const problem = !clean ? t("Enter the request code.") : !isRequestCode(clean) ? t("This is not a valid request code. Check each letter.") : "";
  const recent = db.audit
    .filter((item) => item.action === APPROVED)
    .slice(-5)
    .reverse()
    .map((item) => {
      const [request, ...rest] = item.entityId.split("|");
      return { id: item.id, request, name: rest.join("|"), at: item.at };
    });

  return (
    <Screen>
      <div className="profile-page">
        <p className="kicker">{t("{name} · Coach", { name: db.session.name })}</p>
        <h1 className="page-title">{t("Approve consent")}</h1>
        <p className="note">{t("Athletes on this phone appear on the home screen. For another phone, type the athlete's request code.")}</p>
        <form
          className="profile-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setTouched(true);
            if (problem) return;
            const request = formatRequestCode(clean);
            const name = athleteName.trim();
            const at = new Date().toISOString();
            commit((current: DB) => ({
              ...current,
              audit: [
                ...current.audit,
                { id: crypto.randomUUID(), actor: current.session?.name || "Coach", action: APPROVED, entity: "consent", entityId: `${request}|${name}`, at },
              ],
            }));
            setApproval({ request, code: approvalCodeFor(request), name });
          }}
        >
          <TextField label={t("Request code")} required error={touched ? problem || undefined : undefined}>
            <input
              className="input input-code"
              autoCapitalize="characters"
              autoComplete="off"
              placeholder="ABC-DEFG"
              maxLength={8}
              value={code}
              onChange={(event) => {
                setCode(formatRequestCode(event.target.value));
                setApproval(null);
              }}
              onBlur={() => setTouched(true)}
            />
          </TextField>
          <TextField label={t("Athlete name")}>
            <input className="input" value={athleteName} onChange={(event) => setAthleteName(event.target.value)} />
          </TextField>
          <div className="actions">
            <button className="btn btn-primary" type="submit">
              {t("Approve")}
            </button>
          </div>
        </form>

        {approval ? (
          <section className="consent-card is-done" aria-live="polite">
            <h2>{approval.name ? t("Approved {name}", { name: approval.name }) : t("Approved")}</h2>
            <p className="note">{t("Tell the athlete to type this approval code:")}</p>
            <p className="consent-code">{approval.code}</p>
            <p className="meta">
              {t("Request code")} {approval.request}
            </p>
          </section>
        ) : null}

        {recent.length ? (
          <section className="block">
            <h2 className="section-title">{t("Approved on this phone")}</h2>
            <ul className="plain-list">
              {recent.map((row) => (
                <li key={row.id}>
                  <strong>{row.name || t("Athlete")}</strong>
                  <span className="meta">
                    {row.request} · {approvalCodeFor(row.request)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Screen>
  );
}
