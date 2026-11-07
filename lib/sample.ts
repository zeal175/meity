import { createAthlete, grantConsent, saveAttempt } from "./actions";
import type { DB } from "./types";

const FULL = { capture: true, storage: true, analysis: true, sharing: false };
const SAMPLE_ATTEMPT_IDS = new Set([
  "att_ananya_1",
  "att_ananya_2",
  "att_ananya_3",
  "att_kavya_1",
  "att_kavya_2",
]);

export function markExistingSampleAttempts(db: DB): DB {
  if (
    !db.attempts.some(
      (attempt) =>
        SAMPLE_ATTEMPT_IDS.has(attempt.id) ||
        attempt.modelVersion === "prototype-rules-0",
    )
  ) {
    return db;
  }
  return {
    ...db,
    attempts: db.attempts.map((attempt) =>
      SAMPLE_ATTEMPT_IDS.has(attempt.id) || attempt.modelVersion === "prototype-rules-0"
        ? {
            ...attempt,
            method: "demo",
            confidence: null,
            modelVersion: "demo-only",
            feedback: "Demonstration sample only. This is not a measured athlete result.",
          }
        : attempt,
    ),
  };
}

/** Adds clearly labelled demonstration records for previewing screens and reports. */
export function loadSample(db: DB, actor: string): DB {
  if (db.athletes.some((athlete) => athlete.id === "ath_ananya")) {
    return markExistingSampleAttempts(db);
  }

  let next = createAthlete(db, {
    id: "ath_ananya",
    name: "Ananya Iyer",
    dob: "2015-04-12",
    sex: "female",
    organisation: db.session?.organisation || "Government Higher Secondary School",
    guardianName: "Lakshmi Iyer",
    actor,
  });
  next = createAthlete(next, {
    id: "ath_rohan",
    name: "Rohan Mehta",
    dob: "2012-09-03",
    sex: "male",
    organisation: db.session?.organisation || "Government Higher Secondary School",
    guardianName: "Suresh Mehta",
    actor,
  });
  next = createAthlete(next, {
    id: "ath_kavya",
    name: "Kavya Nair",
    dob: "2008-01-20",
    sex: "female",
    organisation: db.session?.organisation || "Government Higher Secondary School",
    guardianName: "",
    actor,
  });

  next = grantConsent(next, {
    id: "con_ananya",
    athleteId: "ath_ananya",
    grantedBy: "Lakshmi Iyer",
    scopes: FULL,
    actor,
  });
  next = grantConsent(next, {
    id: "con_kavya",
    athleteId: "ath_kavya",
    grantedBy: "Kavya Nair",
    scopes: { ...FULL, sharing: true },
    actor,
  });

  const sit = {
    athleteId: "ath_ananya",
    assessorName: actor,
    testCode: "sit-reach" as const,
    variantLabel: "Under 12",
    deviceInfo: "Sample device",
    assessmentId: null as string | null,
    newAssessmentId: "asm_ananya_sit",
  };

  next = saveAttempt(next, {
    ...sit,
    id: "att_ananya_1",
    mediaId: null,
    value: 24,
    confidence: null,
    validity: "valid",
    method: "demo",
    invalidReason: null,
    feedback: "Demonstration sample only. This is not a measured athlete result.",
    durationMs: 6000,
    modelVersion: "demo-only",
  });
  next = saveAttempt(next, {
    ...sit,
    assessmentId: "asm_ananya_sit",
    id: "att_ananya_2",
    mediaId: null,
    value: 31,
    confidence: null,
    validity: "invalid",
    method: "demo",
    invalidReason: "Knees bent",
    feedback: "Demonstration sample only. This is not a measured athlete result.",
    durationMs: 5000,
    modelVersion: "demo-only",
  });
  next = saveAttempt(next, {
    ...sit,
    assessmentId: "asm_ananya_sit",
    id: "att_ananya_3",
    mediaId: null,
    value: 29,
    confidence: null,
    validity: "valid",
    method: "demo",
    invalidReason: null,
    feedback: "Demonstration sample only. This is not a measured athlete result.",
    durationMs: 7000,
    modelVersion: "demo-only",
  });

  next = saveAttempt(next, {
    id: "att_kavya_1",
    assessmentId: null,
    newAssessmentId: "asm_kavya_jump",
    athleteId: "ath_kavya",
    assessorName: actor,
    testCode: "broad-jump",
    variantLabel: "12 and over",
    deviceInfo: "Sample device",
    value: 178,
    confidence: null,
    validity: "valid",
    method: "demo",
    invalidReason: null,
    feedback: "Demonstration sample only. This is not a measured athlete result.",
    durationMs: 4000,
    modelVersion: "demo-only",
    mediaId: null,
  });
  next = saveAttempt(next, {
    id: "att_kavya_2",
    assessmentId: "asm_kavya_jump",
    newAssessmentId: "asm_kavya_jump",
    athleteId: "ath_kavya",
    assessorName: actor,
    testCode: "broad-jump",
    variantLabel: "12 and over",
    deviceInfo: "Sample device",
    value: 191,
    confidence: null,
    validity: "valid",
    method: "demo",
    invalidReason: null,
    feedback: "Demonstration sample only. This is not a measured athlete result.",
    durationMs: 4500,
    modelVersion: "demo-only",
    mediaId: null,
  });

  return next;
}
