import { getProtocol, methodLabel, pickBest, formatMeasurement } from "./domain";
import type { Assessment, Consent, DB, TestCode } from "./types";

export function consentFor(db: DB, athleteId: string): Consent | undefined {
  return db.consents.find((item) => item.athleteId === athleteId);
}

export function canCapture(consent: Consent | undefined): boolean {
  if (!consent?.grantedAt || consent.revokedAt) return false;
  return consent.scopes.capture && consent.scopes.storage && consent.scopes.analysis;
}

export function attemptsFor(db: DB, assessmentId: string) {
  return db.attempts
    .filter((item) => item.assessmentId === assessmentId)
    .sort((a, b) => a.index - b.index);
}

export function resumableAssessment(
  db: DB,
  athleteId: string,
  testCode: TestCode,
  now = Date.now(),
): Assessment | null {
  const protocol = getProtocol(testCode);
  if (!protocol) return null;
  const cutoff = now - 2 * 60 * 60 * 1000;
  const candidates = db.assessments
    .filter(
      (item) =>
        item.athleteId === athleteId &&
        item.testCode === testCode &&
        Date.parse(item.capturedAt) >= cutoff,
    )
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  for (const assessment of candidates) {
    const count = db.attempts.filter((item) => item.assessmentId === assessment.id).length;
    if (count < protocol.attempts) return assessment;
  }
  return null;
}

export function athleteSummary(db: DB, athleteId: string, t: (text: string) => string = (text) => text): string | null {
  const list = db.assessments.filter((item) => item.athleteId === athleteId);
  if (!list.length) return null;
  const latest = [...list].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0];
  const protocol = getProtocol(latest.testCode);
  if (!protocol) return null;
  const best = pickBest(attemptsFor(db, latest.id), protocol.higherIsBetter);
  if (!best || best.value == null) return `${t(protocol.name)} · ${t("no valid score")}`;
  const demo = best.method === "demo" ? `${t(methodLabel(best.method))} · ` : "";
  return `${demo}${t(protocol.name)} · ${formatMeasurement(best.value, protocol)} ${t(protocol.unit)}`;
}
