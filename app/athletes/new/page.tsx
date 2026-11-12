"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AthleteProfileForm } from "@/components/AthleteProfileForm";
import { Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { createAthlete, linkAccountAthlete } from "@/lib/actions";
import { useT } from "@/lib/i18n";
import { markNavDirection } from "@/lib/navMotion";
import { isAthleteRole, linkSelfAthlete, selfAthleteId } from "@/lib/role";
import { useStore } from "@/lib/store";

export default function NewAthletePage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [createdId, setCreatedId] = useState<string | null>(null);
  const done = useRef(false);

  const athleteMode = isAthleteRole(db?.session);
  const session = db?.session;

  useEffect(() => {
    document.title = `${athleteMode ? session?.name || t("Profile") : t("New athlete")} · ${t("AthleteVision")}`;
  }, [athleteMode, session?.name, t]);

  useEffect(() => {
    if (!db || !athleteMode || createdId) return;
    const existing = selfAthleteId(db);
    if (existing) {
      markNavDirection("fade");
      router.replace(`/athletes/detail?id=${encodeURIComponent(existing)}`);
    }
  }, [athleteMode, createdId, db, router]);

  useEffect(() => {
    if (done.current || !createdId || !db?.athletes.some((athlete) => athlete.id === createdId)) return;
    done.current = true;
    toast.show(athleteMode ? t("Profile saved on this device.") : t("Athlete saved on this device."), { successHaptic: true });
    markNavDirection("push");
    router.replace(athleteMode ? "/athletes" : `/athletes/detail?id=${encodeURIComponent(createdId)}`);
  }, [athleteMode, createdId, db, router, t, toast]);

  if (!session) return <Screen>{null}</Screen>;

  return (
    <Screen>
      <div className="profile-page">
        <p className="kicker">{athleteMode ? t("Athlete profile") : t("{name} · Coach", { name: session.name })}</p>
        <h1 className="page-title">{athleteMode ? session.name : t("New athlete")}</h1>
        <AthleteProfileForm
          fromLogin={athleteMode}
          initial={{ name: athleteMode ? session.name : "", organisation: session.organisation }}
          onSave={(fields) => {
            if (athleteMode && selfAthleteId(db!)) return;
            const id = crypto.randomUUID();
            commit((current) => {
              let next = createAthlete(current, { id, ...fields, actor: current.session?.name || "Coach" });
              if (isAthleteRole(next.session)) next = linkAccountAthlete(linkSelfAthlete(next, id), id);
              return next;
            });
            setCreatedId(id);
          }}
        />
      </div>
    </Screen>
  );
}
