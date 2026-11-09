"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AthleteProfileForm } from "@/components/AthleteProfileForm";
import { BrandKicker, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { updateAthlete } from "@/lib/actions";
import { isMinor } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { markNavDirection } from "@/lib/navMotion";
import { canAccessAthlete, isAthleteRole } from "@/lib/role";
import { useStore } from "@/lib/store";

export default function EditAthletePage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
      <EditBody />
    </Suspense>
  );
}

function EditBody() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db, commit } = useStore();
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState("");
  const athlete = db?.athletes.find((item) => item.id === id);
  const allowed = db && id ? canAccessAthlete(db, id) : false;
  const back = athlete
    ? `/athletes/detail?id=${encodeURIComponent(athlete.id)}`
    : "/athletes";

  useEffect(() => {
    document.title = athlete
      ? `${t("Edit profile")} · ${athlete.name} · ${t("AthleteVision")}`
      : `${t("Edit profile")} · ${t("AthleteVision")}`;
  }, [athlete, t]);

  useEffect(() => {
    if (!db || !id || allowed) return;
    if (isAthleteRole(db.session)) router.replace("/athletes");
  }, [allowed, db, id, router]);

  useEffect(() => {
    const main = document.querySelector(".screen");
    if (main instanceof HTMLElement) main.scrollTo({ top: 0, behavior: "auto" });
  }, [id]);

  if (!db) return null;

  return (
    <Screen>
      {!allowed ? (
        <p>{t("You can only open your own profile in athlete mode.")}</p>
      ) : !athlete ? (
        <p>{t("This athlete is not on this device.")}</p>
      ) : (
        <div className="profile-page">
          <p className="kicker">
            <Link href={back} onClick={() => markNavDirection("pop")}>
              {athlete.name}
            </Link>
            {" · "}
            {t("Edit profile")}
          </p>
          <div className="page-head">
            <div>
              <h1>{t("Edit profile")}</h1>
              <p className="lede">{t("Update the fields below, then save.")}</p>
            </div>
          </div>
          {error ? <p className="error">{error}</p> : null}
          <AthleteProfileForm
            key={`${athlete.id}-${athlete.updatedAt}`}
            initial={{
              name: athlete.name,
              dob: athlete.dob,
              sex: athlete.sex,
              organisation: athlete.organisation,
              guardianName: athlete.guardianName,
              motherHeightCm: athlete.motherHeightCm,
              fatherHeightCm: athlete.fatherHeightCm,
              motherHeightSource: athlete.motherHeightSource,
              fatherHeightSource: athlete.fatherHeightSource,
            }}
            onCancel={() => {
              markNavDirection("pop");
              router.push(back);
            }}
            onSave={(fields) => {
              if (!fields.name.trim() || !fields.dob || !fields.organisation.trim()) {
                setError(t("Name, date of birth, and organisation are required."));
                return;
              }
              if (isMinor(fields.dob) && !fields.guardianName.trim()) {
                setError(t("Guardian name is required for athletes under 18."));
                return;
              }
              setError("");
              commit((current) =>
                updateAthlete(current, {
                  id: athlete.id,
                  ...fields,
                  actor: current.session?.name || "Coach",
                }),
              );
              toast.show(t("Profile saved."), { successHaptic: true });
              markNavDirection("pop");
              router.push(back);
            }}
          />
        </div>
      )}
    </Screen>
  );
}
