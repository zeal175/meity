"use client";

/**
 * Attempt evidence stays on the phone: video clips and annotated stills go into IndexedDB,
 * keyed by the media id that the attempt row points at. Nothing here talks to a network.
 */

const DB_NAME = "athletevision-media";
const STORE = "clips";

export interface StoredClip {
  id: string;
  blob: Blob;
  type: string;
  createdAt: string;
  bytes: number;
  kind?: "clip" | "still";
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser has no IndexedDB."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Video storage could not be opened."));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const request = run(t.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Video storage failed."));
    });
  } finally {
    db.close();
  }
}

export async function putClip(id: string, blob: Blob, kind: "clip" | "still" = "clip"): Promise<void> {
  const clip: StoredClip = { id, blob, type: blob.type, createdAt: new Date().toISOString(), bytes: blob.size, kind };
  await tx("readwrite", (store) => store.put(clip));
}

/** Object URL for a stored clip or still, or null when it is gone. Revoke it when done. */
export async function clipUrl(localRef: string): Promise<string | null> {
  const id = localRef.startsWith(CLIP_PREFIX) ? localRef.slice(CLIP_PREFIX.length) : localRef.startsWith(STILL_PREFIX) ? localRef.slice(STILL_PREFIX.length) : null;
  if (!id) return null;
  const clip = await getClip(id).catch(() => null);
  return clip ? URL.createObjectURL(clip.blob) : null;
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/.exec(dataUrl);
  if (!match) return null;
  const [, type, base64, data] = match;
  if (!base64) return new Blob([decodeURIComponent(data)], { type });
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function getClip(id: string): Promise<StoredClip | null> {
  const clip = await tx<StoredClip | undefined>("readonly", (store) => store.get(id) as IDBRequest<StoredClip | undefined>);
  return clip ?? null;
}

export async function deleteClip(id: string): Promise<void> {
  await tx("readwrite", (store) => store.delete(id));
}

export async function listClips(): Promise<Array<Omit<StoredClip, "blob">>> {
  const all = await tx<StoredClip[]>("readonly", (store) => store.getAll() as IDBRequest<StoredClip[]>);
  return all.map(({ blob: _blob, ...rest }) => rest);
}

/** Deletes the stored files behind these local refs; refs that are not stored here are skipped. */
export async function deleteRefs(refs: string[]): Promise<void> {
  for (const ref of refs) {
    const id = ref.startsWith(CLIP_PREFIX) ? ref.slice(CLIP_PREFIX.length) : ref.startsWith(STILL_PREFIX) ? ref.slice(STILL_PREFIX.length) : null;
    if (id) await deleteClip(id);
  }
}

export async function clearClips(): Promise<void> {
  await tx("readwrite", (store) => store.clear());
}

export const CLIP_PREFIX = "idb:clip/";
export const STILL_PREFIX = "idb:still/";

/** Best container this phone can record: MP4 (H.264) first, WebM as a fallback. */
export function pickRecorderType(withAudio: boolean): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = withAudio
    ? ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    : ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // keep looking
    }
  }
  return null;
}

export interface ClipRecorder {
  type: string;
  stop(): Promise<Blob | null>;
}

/** Records the camera stream at about 720p / 6 Mbit/s. Returns null where recording is unsupported. */
export function startClip(stream: MediaStream): ClipRecorder | null {
  const withAudio = stream.getAudioTracks().length > 0;
  const type = pickRecorderType(withAudio);
  if (!type) return null;
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 64_000 });
  } catch {
    return null;
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.start(1000);
  return {
    type,
    stop: () =>
      new Promise((resolve) => {
        const base = type.split(";")[0];
        if (recorder.state === "inactive") {
          resolve(chunks.length ? new Blob(chunks, { type: base }) : null);
          return;
        }
        recorder.onstop = () => resolve(chunks.length ? new Blob(chunks, { type: base }) : null);
        try {
          recorder.stop();
        } catch {
          resolve(null);
        }
      }),
  };
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate) return null;
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
