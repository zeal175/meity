"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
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

function backTarget(path: string, assessments: Assessment[]): string | null {
  if (path === "/athletes" || path === "/queue" || path === "/privacy") return null;
  if (path === "/athletes/new") return "/athletes";
  const athlete = /^\/athletes\/([^/]+)$/.exec(path);
  if (athlete) return "/athletes";
  const catalog = /^\/assess\/([^/]+)$/.exec(path);
  if (catalog) return `/athletes/${catalog[1]}`;
  const test = /^\/assess\/([^/]+)\/[^/]+$/.exec(path);
  if (test) return `/assess/${test[1]}`;
  const report = /^\/report\/([^/]+)$/.exec(path);
  if (report) {
    const found = assessments.find((item) => item.id === report[1]);
    return found ? `/athletes/${found.athleteId}` : "/athletes";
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
  const back = backTarget(path, assessments);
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
