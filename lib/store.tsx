"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { askPersistent, clearRecord, createWriter, readRecord, writeRecord } from "./db-store";
import { useT } from "./i18n";
import { markExistingSampleAttempts } from "./sample";
import { emptyDb, type Athlete, type DB } from "./types";

/** The record used to live in localStorage under this key; it is moved to IndexedDB once. */
const LEGACY_KEY = "athletevision.v1";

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

export function normalize(raw: unknown): DB {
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
    accounts: parsed.accounts ?? [],
    athletes: (parsed.athletes ?? []).map((athlete) => normalizeAthlete(athlete)),
    consents: parsed.consents ?? [],
    assessments: parsed.assessments ?? [],
    attempts: parsed.attempts ?? [],
    media: parsed.media ?? [],
    audit: parsed.audit ?? [],
  });
}

type Backend = "idb" | "local";

/** Loads the record: IndexedDB first, then a one-time move of the old localStorage record. */
async function load(): Promise<{ db: DB; backend: Backend }> {
  let stored: unknown;
  try {
    stored = await readRecord();
  } catch {
    // No IndexedDB here (some private modes): keep using localStorage.
    const raw = localStorage.getItem(LEGACY_KEY);
    return { db: raw ? normalize(JSON.parse(raw)) : emptyDb(), backend: "local" };
  }
  if (stored !== undefined) return { db: normalize(stored), backend: "idb" };
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (!legacy) return { db: emptyDb(), backend: "idb" };
  const db = normalize(JSON.parse(legacy));
  await writeRecord(db);
  // Only drop the old copy once the new one is written.
  localStorage.removeItem(LEGACY_KEY);
  return { db, backend: "idb" };
}

function message(prefix: string, error: unknown): string {
  return `${prefix} ${error instanceof Error ? error.message : String(error)}`;
}

interface Store {
  db: DB | null;
  commit: (reducer: (db: DB) => DB) => void;
  reset: () => void;
  /** Resolves when every change so far is on the device. */
  flush: () => Promise<void>;
}

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [db, setDb] = useState<DB | null>(null);
  const [storageError, setStorageError] = useState("");
  const dbRef = useRef<DB | null>(null);
  const backendRef = useRef<Backend>("idb");
  const blockedRef = useRef(false);
  const writerRef = useRef<ReturnType<typeof createWriter> | null>(null);

  if (!writerRef.current) {
    writerRef.current = createWriter(
      async (value) => {
        if (backendRef.current === "idb") await writeRecord(value);
        else localStorage.setItem(LEGACY_KEY, JSON.stringify(value));
      },
      (error) => setStorageError(message("Assessment changes could not be saved to this device.", error)),
    );
  }

  useEffect(() => {
    let live = true;
    askPersistent();
    load()
      .then(({ db: loaded, backend }) => {
        if (!live) return;
        backendRef.current = backend;
        dbRef.current = loaded;
        setDb(loaded);
      })
      .catch((error) => {
        if (!live) return;
        // Keep the unreadable record untouched: changes are not written over it.
        blockedRef.current = true;
        const empty = emptyDb();
        dbRef.current = empty;
        setDb(empty);
        setStorageError(message("Local assessment data could not be read. Existing data was not overwritten.", error));
      });
    return () => {
      live = false;
    };
  }, []);

  const commit = useCallback((reducer: (current: DB) => DB) => {
    if (blockedRef.current) return;
    const previous = dbRef.current;
    if (!previous) return;
    const next = reducer(previous);
    if (next === previous) return;
    dbRef.current = next;
    setDb(next);
    writerRef.current?.push(next);
  }, []);

  const flush = useCallback(() => writerRef.current?.flush() ?? Promise.resolve(), []);

  const reset = useCallback(() => {
    const empty = emptyDb();
    void (async () => {
      try {
        await writerRef.current?.flush();
        await clearRecord().catch(() => undefined);
        localStorage.removeItem(LEGACY_KEY);
        blockedRef.current = false;
        dbRef.current = empty;
        setDb(empty);
        setStorageError("");
      } catch (error) {
        setStorageError(message("Local assessment data could not be cleared.", error));
      }
    })();
  }, []);

  return (
    <StoreContext.Provider value={{ db, commit, reset, flush }}>
      {storageError ? (
        <div role="alert" style={{ margin: 12 }}>
          <p className="error">{t(storageError)}</p>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => {
              if (window.confirm(t("This permanently deletes the local AthleteVision data on this device."))) {
                reset();
              }
            }}
          >
            {t("Clear local data and start over")}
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
