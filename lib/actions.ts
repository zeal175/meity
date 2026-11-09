import { getProtocol, isMinor } from "./domain";
import type {
  Assessment,
  Athlete,
  Attempt,
  AttemptDetails,
  ConsentScopes,
  DB,
  Geo,
  HeightSource,
  Media,
  MediaKind,
  Method,
  Session,
  Sex,
  TestCode,
  Validity,
} from "./types";

/** Guardian is only kept for under-18 profiles. Adults always store an empty guardian name. */
function guardianForDob(dob: string, guardianName: string): string {
  return isMinor(dob) ? guardianName.trim() : "";
}

/**
 * Pure updates for the on-device record.
 * A later Supabase sync should write these same entities.
 * saveAttempt never sets media.cloudPath. Upload belongs in a sync adapter,
 * and only after consent.
 */

function uid(): string {
  return crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

function audit(actor: string, action: string, entity: string, entityId: string) {
  return { id: uid(), actor, action, entity, entityId, at: now() };
}

function nextExternalId(athletes: Athlete[]): string {
  const numbers = athletes.map((athlete) => {
    const match = /ATH-(\d+)/.exec(athlete.externalId);
    return match ? Number(match[1]) : 0;
  });
  const next = Math.max(0, ...numbers) + 1;
  return `ATH-${String(next).padStart(3, "0")}`;
}

export function signIn(db: DB, session: Session): DB {
  return {
    ...db,
    session,
    audit: [...db.audit, audit(session.name, "sign-in", "session", session.role)],
  };
}

export function signOut(db: DB): DB {
  if (!db.session) return { ...db, session: null };
  return {
    ...db,
    session: null,
    audit: [...db.audit, audit(db.session.name, "sign-out", "session", db.session.role)],
  };
}

export function createAthlete(
  db: DB,
  input: {
    id: string;
    name: string;
    dob: string;
    sex: Sex;
    organisation: string;
    guardianName: string;
    motherHeightCm?: number | null;
    fatherHeightCm?: number | null;
    motherHeightSource?: HeightSource | null;
    fatherHeightSource?: HeightSource | null;
    actor: string;
  },
): DB {
  const stamp = now();
  const athlete: Athlete = {
    id: input.id,
    externalId: nextExternalId(db.athletes),
    name: input.name.trim(),
    dob: input.dob,
    sex: input.sex,
    organisation: input.organisation.trim(),
    guardianName: guardianForDob(input.dob, input.guardianName),
    motherHeightCm: input.motherHeightCm ?? null,
    fatherHeightCm: input.fatherHeightCm ?? null,
    motherHeightSource: input.motherHeightSource ?? null,
    fatherHeightSource: input.fatherHeightSource ?? null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return {
    ...db,
    athletes: [...db.athletes, athlete],
    audit: [...db.audit, audit(input.actor, "create", "athlete", athlete.id)],
  };
}

export function updateAthlete(
  db: DB,
  input: {
    id: string;
    name: string;
    dob: string;
    sex: Sex;
    organisation: string;
    guardianName: string;
    motherHeightCm?: number | null;
    fatherHeightCm?: number | null;
    motherHeightSource?: HeightSource | null;
    fatherHeightSource?: HeightSource | null;
    actor: string;
  },
): DB {
  const current = db.athletes.find((athlete) => athlete.id === input.id);
  if (!current) return db;
  const next: Athlete = {
    ...current,
    name: input.name.trim(),
    dob: input.dob,
    sex: input.sex,
    organisation: input.organisation.trim(),
    guardianName: guardianForDob(input.dob, input.guardianName),
    motherHeightCm: input.motherHeightCm === undefined ? current.motherHeightCm : input.motherHeightCm,
    fatherHeightCm: input.fatherHeightCm === undefined ? current.fatherHeightCm : input.fatherHeightCm,
    motherHeightSource:
      input.motherHeightSource === undefined ? current.motherHeightSource : input.motherHeightSource,
    fatherHeightSource:
      input.fatherHeightSource === undefined ? current.fatherHeightSource : input.fatherHeightSource,
    updatedAt: now(),
  };
  return {
    ...db,
    athletes: db.athletes.map((athlete) => (athlete.id === input.id ? next : athlete)),
    audit: [...db.audit, audit(input.actor, "update", "athlete", input.id)],
  };
}

export function grantConsent(
  db: DB,
  input: {
    id: string;
    athleteId: string;
    grantedBy: string;
    scopes: ConsentScopes;
    actor: string;
  },
): DB {
  if (!input.scopes.capture || !input.scopes.storage || !input.scopes.analysis) return db;
  if (!input.grantedBy.trim()) return db;
  const existing = db.consents.find((item) => item.athleteId === input.athleteId);
  const row = {
    id: existing?.id ?? input.id,
    athleteId: input.athleteId,
    grantedBy: input.grantedBy.trim(),
    scopes: input.scopes,
    grantedAt: now(),
    revokedAt: null,
  };
  const consents = existing
    ? db.consents.map((item) => (item.athleteId === input.athleteId ? row : item))
    : [...db.consents, row];
  return {
    ...db,
    consents,
    audit: [...db.audit, audit(input.actor, "grant", "consent", row.id)],
  };
}

/** Drops media rows (after their files were deleted from the phone). Results stay. */
export function removeMedia(db: DB, ids: string[], actor: string): DB {
  if (!ids.length) return db;
  const gone = new Set(ids);
  return {
    ...db,
    media: db.media.filter((item) => !gone.has(item.id)),
    audit: [...db.audit, audit(actor, "delete", "media", `${ids.length}`)],
  };
}

export function revokeConsent(db: DB, athleteId: string, actor: string): DB {
  const existing = db.consents.find((item) => item.athleteId === athleteId);
  if (!existing) return db;
  const row = { ...existing, revokedAt: now() };
  return {
    ...db,
    consents: db.consents.map((item) => (item.athleteId === athleteId ? row : item)),
    audit: [...db.audit, audit(actor, "revoke", "consent", row.id)],
  };
}

export function saveAttempt(
  db: DB,
  input: {
    id: string;
    assessmentId: string | null;
    newAssessmentId: string;
    athleteId: string;
    assessorName: string;
    testCode: TestCode;
    variantLabel: string;
    deviceInfo: string;
    value: number | null;
    confidence: number | null;
    validity: Validity;
    method: Method;
    invalidReason: string | null;
    feedback: string | null;
    durationMs: number | null;
    modelVersion: string | null;
    details?: AttemptDetails | null;
    geo?: Geo | null;
    /** Files already written to on-device storage (clip, evidence still). */
    media?: Array<{ id: string; kind: MediaKind; localRef: string; mime: string; bytes: number }>;
  },
): DB {
  const protocol = getProtocol(input.testCode);
  if (!protocol) return db;

  let assessmentId = input.assessmentId;
  let assessments = db.assessments;
  const found = assessmentId ? assessments.find((item) => item.id === assessmentId) : undefined;
  if (!found) {
    assessmentId = input.newAssessmentId;
    const created: Assessment = {
      id: assessmentId,
      athleteId: input.athleteId,
      assessorName: input.assessorName,
      testCode: input.testCode,
      variantLabel: input.variantLabel,
      deviceInfo: input.deviceInfo,
      capturedAt: now(),
      syncStatus: "queued",
      conflict: false,
    };
    assessments = [...assessments, created];
  }

  const existing = db.attempts.filter((item) => item.assessmentId === assessmentId);
  if (existing.length >= protocol.attempts) return db;

  const attempt: Attempt = {
    id: input.id,
    assessmentId: assessmentId!,
    index: existing.length + 1,
    value: input.value,
    unit: protocol.unit,
    confidence: input.confidence,
    validity: input.validity,
    method: input.method,
    invalidReason: input.invalidReason,
    feedback: input.feedback,
    durationMs: input.durationMs,
    modelVersion: input.modelVersion,
    createdAt: now(),
    details: input.details ?? null,
    geo: input.geo ?? null,
  };

  const media: Media[] = [
    ...db.media,
    ...(input.media ?? []).map((item) => ({
      id: item.id,
      attemptId: attempt.id,
      localRef: item.localRef,
      cloudPath: null,
      uploadedAt: null,
      kind: item.kind,
      mime: item.mime,
      bytes: item.bytes,
    })),
  ];

  return {
    ...db,
    assessments,
    attempts: [...db.attempts, attempt],
    media,
    audit: [...db.audit, audit(input.assessorName, "record", "attempt", attempt.id)],
  };
}

/**
 * Demo-only handshake for the reconnect step in the submission video.
 * Marks queued assessments as synced on-device. Never sets media.cloudPath or uploadedAt,
 * so no video leaves the phone.
 */
export function simulateSyncHandshake(db: DB): { db: DB; synced: number } {
  const queued = db.assessments.filter((item) => item.syncStatus === "queued");
  if (!queued.length) return { db, synced: 0 };
  const actor = db.session?.name || "Coach";
  return {
    synced: queued.length,
    db: {
      ...db,
      assessments: db.assessments.map((item) =>
        item.syncStatus === "queued" ? { ...item, syncStatus: "synced" as const } : item,
      ),
      audit: [...db.audit, audit(actor, "sync", "queue", "local-handshake")],
    },
  };
}
