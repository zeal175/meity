/** On-device video blobs for assessment attempts (IndexedDB, never uploaded). */

const DB_NAME = "athletevision.media.v1";
const STORE = "videos";

export function localVideoRef(mediaId: string): string {
  return `idb://${DB_NAME}/${mediaId}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This device cannot store local video."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error ?? new Error("Could not open local video storage."));
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
  });
}

export async function putLocalVideo(mediaId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save local video."));
    tx.objectStore(STORE).put(
      {
        blob,
        mimeType: blob.type || "video/mp4",
        bytes: blob.size,
        savedAt: new Date().toISOString(),
      },
      mediaId,
    );
  });
  db.close();
}

export async function getLocalVideo(mediaId: string): Promise<Blob | null> {
  const db = await openDb();
  const row = await new Promise<{ blob: Blob } | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(mediaId);
    request.onsuccess = () => resolve(request.result as { blob: Blob } | undefined);
    request.onerror = () => reject(request.error ?? new Error("Could not read local video."));
  });
  db.close();
  return row?.blob ?? null;
}

export async function clearLocalVideos(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Could not clear local videos."));
    request.onblocked = () => resolve();
  });
}

export function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}
