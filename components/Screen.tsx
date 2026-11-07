"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import type { Assessment, Session } from "@/lib/types";
import { useStore } from "@/lib/store";
import { IconAthletes, IconBack, IconQueue, IconShield, Logo } from "./Icons";

export function Phone({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="stage">
      <div className="device">
        {children}
        {footer}
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <Phone>
      <main className="screen">
        <p className="kicker">AthleteVision</p>
      </main>
    </Phone>
  );
}

function normalizePath(path: string): string {
  return path.replace(/\/$/, "") || "/";
}

function backTarget(
  path: string,
  search: URLSearchParams,
  assessments: Assessment[],
): string | null {
  const base = normalizePath(path);
  if (base === "/athletes" || base === "/queue" || base === "/privacy") return null;
  if (base === "/athletes/new") return "/athletes";
  if (base === "/athletes/detail") return "/athletes";
  if (base === "/assess") {
    const athleteId = search.get("athleteId");
    return athleteId ? `/athletes/detail?id=${encodeURIComponent(athleteId)}` : "/athletes";
  }
  if (base === "/assess/session") {
    const athleteId = search.get("athleteId");
    return athleteId ? `/assess?athleteId=${encodeURIComponent(athleteId)}` : "/athletes";
  }
  if (base === "/report") {
    const reportId = search.get("id");
    const found = reportId ? assessments.find((item) => item.id === reportId) : undefined;
    return found ? `/athletes/detail?id=${encodeURIComponent(found.athleteId)}` : "/athletes";
  }
  return "/athletes";
}

function Shell({
  session,
  queued,
  assessments,
  children,
}: {
  session: Session;
  queued: number;
  assessments: Assessment[];
  children: React.ReactNode;
}) {
  const path = usePathname();
  const search = useSearchParams();
  const back = backTarget(path, search, assessments);
  const athletesOn = path.startsWith("/athletes") || path.startsWith("/assess") || path.startsWith("/report");
  const homeLabel = session.role === "coach" ? "Athletes" : "Profile";

  return (
    <Phone
      footer={
        back ? null : (
          <nav className="tabbar" aria-label="Primary">
            <Link href="/athletes" className={athletesOn ? "tab is-on" : "tab"}>
              <IconAthletes />
              {homeLabel}
            </Link>
            <Link href="/queue" className={path.startsWith("/queue") ? "tab is-on" : "tab"}>
              <IconQueue />
              Queue
              {queued > 0 ? <span className="tab-count">{queued}</span> : null}
            </Link>
            <Link href="/privacy" className={path.startsWith("/privacy") ? "tab is-on" : "tab"}>
              <IconShield />
              Privacy
            </Link>
          </nav>
        )
      }
    >
      <header className="appbar">
        {back ? (
          <Link href={back} className="icon-btn" aria-label="Back">
            <IconBack />
          </Link>
        ) : (
          <Link href="/athletes" className="brand">
            <Logo size={22} />
            AthleteVision
          </Link>
        )}
        <span className="appbar-meta">{session.role === "coach" ? "Coach" : "Athlete"}</span>
      </header>
      <main className="screen">{children}</main>
    </Phone>
  );
}

export function Screen({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <ScreenBody>{children}</ScreenBody>
    </Suspense>
  );
}

function ScreenBody({ children }: { children: React.ReactNode }) {
  const { db } = useStore();
  const router = useRouter();

  useEffect(() => {
    if (db && !db.session) router.replace("/");
  }, [db, router]);

  if (!db?.session) return <Loading />;
  return (
    <Shell session={db.session} queued={db.assessments.length} assessments={db.assessments}>
      {children}
    </Shell>
  );
}
