"use client";

/**
 * The on-device record lives in IndexedDB, not localStorage: localStorage stops at about 5 MB,
 * which a school's 500+ sessions with their event timelines can reach. The whole record is
 * one value under one key, written after each change; writes are queued so only the newest
 * state is written when changes come quickly.
 */
const DB_NAME = "athletevision";
const STORE = "kv";
const KEY = "db";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser has no IndexedDB."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the database: let it, and reopen next time.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Local storage could not be opened."));
  });
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = body(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error ?? request.error ?? new Error("Local storage failed."));
        tx.onabort = () => reject(tx.error ?? new Error("Local storage failed."));
      }),
  );
}

export async function readRecord(): Promise<unknown | undefined> {
  return run<unknown>("readonly", (store) => store.get(KEY));
}

export async function writeRecord(value: unknown): Promise<void> {
  await run("readwrite", (store) => store.put(value, KEY));
}

export async function clearRecord(): Promise<void> {
  await run("readwrite", (store) => store.delete(KEY));
}

/** Asks the browser not to evict the record under storage pressure. Best effort. */
export function askPersistent(): void {
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    // Not supported.
  }
}

/** Serialised writer: at most one write in flight, and only the newest pending state is written. */
export function createWriter(write: (value: unknown) => Promise<void>, onError: (error: unknown) => void) {
  let busy = false;
  let next: { value: unknown } | null = null;
  let idle: Array<() => void> = [];

  async function pump() {
    busy = true;
    while (next) {
      const { value } = next;
      next = null;
      try {
        await write(value);
      } catch (error) {
        onError(error);
      }
    }
    busy = false;
    const waiting = idle;
    idle = [];
    waiting.forEach((resolve) => resolve());
  }

  return {
    push(value: unknown) {
      next = { value };
      if (!busy) void pump();
    },
    /** Resolves once everything pushed so far is written (or failed). */
    flush(): Promise<void> {
      if (!busy && !next) return Promise.resolve();
      return new Promise<void>((resolve) => idle.push(resolve));
    },
  };
}
