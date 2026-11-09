import type { Assessment, Athlete, DB, Media, Session } from "./types";

/** Coach = multi-athlete station. Athlete = self-serve record on this phone. */
export function isCoach(session: Session | null | undefined): boolean {
  return session?.role !== "athlete";
}

export function isAthleteRole(session: Session | null | undefined): boolean {
  return session?.role === "athlete";
}

/**
 * Linked self profile for athlete mode.
 * Prefers session.selfAthleteId; falls back to a unique name + organisation match
 * so older sessions without the field still recover.
 */
export function selfAthleteId(db: DB): string | null {
  const session = db.session;
  if (!session || session.role !== "athlete") return null;
  if (session.selfAthleteId && db.athletes.some((item) => item.id === session.selfAthleteId)) {
    return session.selfAthleteId;
  }
  const matches = db.athletes.filter(
    (item) => item.name === session.name && item.organisation === session.organisation,
  );
  return matches.length === 1 ? matches[0].id : null;
}

export function selfAthlete(db: DB): Athlete | null {
  const id = selfAthleteId(db);
  return id ? db.athletes.find((item) => item.id === id) ?? null : null;
}

export function linkSelfAthlete(db: DB, athleteId: string): DB {
  if (!db.session || db.session.role !== "athlete") return db;
  if (!db.athletes.some((item) => item.id === athleteId)) return db;
  return {
    ...db,
    session: { ...db.session, selfAthleteId: athleteId },
  };
}

export function canAccessAthlete(db: DB, athleteId: string): boolean {
  if (isCoach(db.session)) return true;
  return selfAthleteId(db) === athleteId;
}

export function scopedAthletes(db: DB): Athlete[] {
  if (isCoach(db.session)) return db.athletes;
  const self = selfAthlete(db);
  return self ? [self] : [];
}

export function scopedAssessments(db: DB): Assessment[] {
  if (isCoach(db.session)) return db.assessments;
  const id = selfAthleteId(db);
  return id ? db.assessments.filter((item) => item.athleteId === id) : [];
}

/** Media for attempts that belong to scoped assessments. */
export function scopedMedia(db: DB): Media[] {
  if (isCoach(db.session)) return db.media;
  const assessmentIds = new Set(scopedAssessments(db).map((item) => item.id));
  const attemptIds = new Set(
    db.attempts.filter((item) => assessmentIds.has(item.assessmentId)).map((item) => item.id),
  );
  return db.media.filter((item) => attemptIds.has(item.attemptId));
}
