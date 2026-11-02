"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { emptyDb, type DB } from "./types";

const KEY = "athletevision.v1";

function normalize(raw: unknown): DB {
  const base = emptyDb();
  if (!raw || typeof raw !== "object") return base;
  const parsed = raw as Partial<DB>;
  if (parsed.version !== 1) return base;
  return {
    ...base,
    ...parsed,
    session: parsed.session ?? null,
    athletes: parsed.athletes ?? [],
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
