import { createAthlete, grantConsent, saveAttempt } from "./actions";
import type { DB } from "./types";

const FULL = { capture: true, storage: true, analysis: true, sharing: false };

/** A small class so the report, consent gate, and queue are visible immediately. */
export function loadSample(db: DB, actor: string): DB {
  if (db.athletes.some((athlete) => athlete.id === "ath_ananya")) return db;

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
    mediaId: "med_ananya_1",
    value: 24,
    confidence: 88,
    validity: "valid",
    method: "ai",
    invalidReason: null,
    feedback: "Knees stayed extended and the reach was held.",
    durationMs: 6000,
    modelVersion: "prototype-rules-0",
  });
  next = saveAttempt(next, {
    ...sit,
    assessmentId: "asm_ananya_sit",
    id: "att_ananya_2",
    mediaId: "med_ananya_2",
    value: 31,
    confidence: 64,
    validity: "invalid",
    method: "ai",
    invalidReason: "Knees bent",
    feedback: "Assessor marked this attempt invalid.",
    durationMs: 5000,
    modelVersion: "prototype-rules-0",
  });
  next = saveAttempt(next, {
    ...sit,
    assessmentId: "asm_ananya_sit",
    id: "att_ananya_3",
    mediaId: "med_ananya_3",
    value: 29,
    confidence: 91,
    validity: "valid",
    method: "ai",
    invalidReason: null,
    feedback: "Knees stayed extended and the reach was held.",
    durationMs: 7000,
    modelVersion: "prototype-rules-0",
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
    confidence: 84,
    validity: "valid",
    method: "ai",
    invalidReason: null,
    feedback: "Two-foot take-off and landing, with the feet starting behind the line.",
    durationMs: 4000,
    modelVersion: "prototype-rules-0",
    mediaId: "med_kavya_1",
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
    confidence: 90,
    validity: "valid",
    method: "ai",
    invalidReason: null,
    feedback: "Two-foot take-off and landing, with the feet starting behind the line.",
    durationMs: 4500,
    modelVersion: "prototype-rules-0",
    mediaId: "med_kavya_2",
  });

  return next;
}
