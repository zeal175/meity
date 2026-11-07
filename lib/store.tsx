"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { clearLocalVideos } from "./mediaStore";
import { markExistingSampleAttempts } from "./sample";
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
  if (!raw || typeof raw !== "object") {
    throw new Error("Stored assessment data has an invalid format.");
  }
  const parsed = raw as Partial<DB>;
  if (parsed.version !== 1) {
    throw new Error("Stored assessment data uses an unsupported version.");
  }
  return markExistingSampleAttempts({
    ...base,
    ...parsed,
    session: parsed.session ?? null,
    athletes: (parsed.athletes ?? []).map((athlete) => normalizeAthlete(athlete)),
    consents: parsed.consents ?? [],
    assessments: parsed.assessments ?? [],
    attempts: parsed.attempts ?? [],
    media: parsed.media ?? [],
    audit: parsed.audit ?? [],
  });
}

interface Store {
  db: DB | null;
  commit: (reducer: (db: DB) => DB) => void;
  reset: () => void;
}

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [storageError, setStorageError] = useState("");
  const dbRef = useRef<DB | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      const loaded = raw ? normalize(JSON.parse(raw)) : emptyDb();
      dbRef.current = loaded;
      setDb(loaded);
    } catch (error) {
      const empty = emptyDb();
      dbRef.current = empty;
      setDb(empty);
      setStorageError(
        `Local assessment data could not be read. Existing data was not overwritten. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, []);

  const commit = useCallback((reducer: (current: DB) => DB) => {
    if (storageError) return;
    const previous = dbRef.current;
    if (!previous) return;
    const next = reducer(previous);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch (error) {
      setStorageError(
        `Assessment changes could not be saved to this device. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    dbRef.current = next;
    setDb(next);
  }, [storageError]);

  const reset = useCallback(() => {
    try {
      localStorage.removeItem(KEY);
      void clearLocalVideos();
      const empty = emptyDb();
      dbRef.current = empty;
      setDb(empty);
      setStorageError("");
    } catch (error) {
      setStorageError(
        `Local assessment data could not be cleared. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, []);

  return (
    <StoreContext.Provider value={{ db, commit, reset }}>
      {storageError ? (
        <div role="alert" style={{ margin: 12 }}>
          <p className="error">{storageError}</p>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => {
              if (window.confirm("This permanently deletes the local AthleteVision data on this device.")) {
                reset();
              }
            }}
          >
            Clear local data and start over
          </button>
        </div>
      ) : null}
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): Store {
  const value = useContext(StoreContext);
  if (!value) throw new Error("Store is missing from the tree.");
  return value;
}
