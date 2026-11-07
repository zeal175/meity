export type Role = "coach" | "athlete";
export type Sex = "female" | "male";
export type AgeGroup = "U-12" | "12+";
export type SyncStatus = "queued" | "synced";
export type Validity = "valid" | "invalid" | "recapture";
export type Method = "ai" | "manual" | "demo";
export type CaptureMode = "ai" | "manual";
export type Phase = "mvp" | "later";
export type HeightSource = "measured" | "reported";

export type TestCode =
  | "height"
  | "weight"
  | "sit-reach"
  | "vertical-jump"
  | "broad-jump"
  | "medicine-ball"
  | "sprint-30"
  | "shuttle"
  | "sit-ups"
  | "endurance";

export interface Session {
  name: string;
  role: Role;
  organisation: string;
  signedInAt: string;
}

export interface Athlete {
  id: string;
  externalId: string;
  name: string;
  dob: string;
  sex: Sex;
  organisation: string;
  guardianName: string;
  motherHeightCm: number | null;
  fatherHeightCm: number | null;
  motherHeightSource: HeightSource | null;
  fatherHeightSource: HeightSource | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsentScopes {
  capture: boolean;
  storage: boolean;
  analysis: boolean;
  sharing: boolean;
}

export interface Consent {
  id: string;
  athleteId: string;
  grantedBy: string;
  scopes: ConsentScopes;
  grantedAt: string | null;
  revokedAt: string | null;
}

export interface Assessment {
  id: string;
  athleteId: string;
  assessorName: string;
  testCode: TestCode;
  variantLabel: string;
  deviceInfo: string;
  capturedAt: string;
  syncStatus: SyncStatus;
  conflict: boolean;
}

export interface Attempt {
  id: string;
  assessmentId: string;
  index: number;
  value: number | null;
  unit: string;
  confidence: number | null;
  validity: Validity;
  method: Method;
  invalidReason: string | null;
  feedback: string | null;
  durationMs: number | null;
  modelVersion: string | null;
  createdAt: string;
}

/** Cloud path stays null unless a later sync adapter uploads with consent. */
export interface Media {
  id: string;
  attemptId: string;
  localRef: string;
  cloudPath: string | null;
  uploadedAt: string | null;
}

export interface Audit {
  id: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  at: string;
}

export interface DB {
  version: 1;
  session: Session | null;
  athletes: Athlete[];
  consents: Consent[];
  assessments: Assessment[];
  attempts: Attempt[];
  media: Media[];
  audit: Audit[];
}

export interface Draft {
  value: number | null;
  confidence: number | null;
  validity: Validity;
  method: Method;
  invalidReason: string | null;
  feedback: string | null;
  modelVersion: string | null;
  durationMs: number | null;
}

export interface HeightCalibration {
  referenceHeightCm: number;
  referencePixelHeight: number;
  referenceImageWidth: number;
  referenceImageHeight: number;
  feetLineFrac: number;
  calibratedAt: string;
}

export interface Protocol {
  code: TestCode;
  name: string;
  measures: string;
  unit: string;
  precision: number;
  min: number;
  attempts: number;
  higherIsBetter: boolean;
  phase: Phase;
  capture: CaptureMode;
  objective: string;
  equipment: string[];
  procedure: string[];
  valid: string[];
  invalid: string[];
  framing: string;
}

export const emptyDb = (): DB => ({
  version: 1,
  session: null,
  athletes: [],
  consents: [],
  assessments: [],
  attempts: [],
  media: [],
  audit: [],
});
