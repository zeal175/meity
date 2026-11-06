"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { emptyDb, type Athlete, type DB } from "./types";

const KEY = "athletevision.v1";

function normalizeAthlete(raw: Partial<Athlete>): Athlete {
  return {
    id: raw.id ?? "",
    externalId: raw.externalId ?? "",
    name: raw.name ?? "",
    dob: raw.dob ?? "",
    sex: raw.sex === "male" ? "male" : "female",
    organisation: raw.organisation ?? "",
    guardianName: raw.guardianName ?? "",
    motherHeightCm: raw.motherHeightCm ?? null,
    fatherHeightCm: raw.fatherHeightCm ?? null,
    motherHeightSource: raw.motherHeightSource ?? null,
    fatherHeightSource: raw.fatherHeightSource ?? null,
    createdAt: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
  };
}

function normalize(raw: unknown): DB {
  const base = emptyDb();
  if (!raw || typeof raw !== "object") return base;
  const parsed = raw as Partial<DB>;
  if (parsed.version !== 1) return base;
  return {
    ...base,
    ...parsed,
    session: parsed.session ?? null,
    athletes: (parsed.athletes ?? []).map((athlete) => normalizeAthlete(athlete)),
    consents: parsed.consents ?? [],
    assessments: parsed.assessments ?? [],
    attempts: parsed.attempts ?? [],
    media: parsed.media ?? [],
    audit: parsed.audit ?? [],
  };
}

interface Store {
  db: DB | null;
  commit: (reducer: (db: DB) => DB) => void;
  reset: () => void;
}

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      setDb(raw ? normalize(JSON.parse(raw)) : emptyDb());
    } catch {
      setDb(emptyDb());
    }
  }, []);

  const commit = useCallback((reducer: (current: DB) => DB) => {
    setDb((previous) => {
      if (!previous) return previous;
      const next = reducer(previous);
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    localStorage.removeItem(KEY);
    setDb(emptyDb());
  }, []);

  return <StoreContext.Provider value={{ db, commit, reset }}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const value = useContext(StoreContext);
  if (!value) throw new Error("Store is missing from the tree.");
  return value;
}
