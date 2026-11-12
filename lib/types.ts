export type Role = "coach" | "athlete";
export type Sex = "female" | "male";
export type AgeGroup = "U-12" | "12+";
export type SyncStatus = "queued" | "synced";
export type Validity = "valid" | "invalid" | "recapture";
/** ai: measured from video. timer: timed by the app's clock (stopwatch or GPS). manual: typed in. */
export type Method = "ai" | "timer" | "manual" | "demo";
export type CaptureMode = "ai" | "timer" | "manual";
export type Quality = "high" | "medium" | "low";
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
  /** Local login email. Not verified against a server in this build. */
  email?: string | null;
  /** Dummy Aadhaar ID for the demo login form. Not e-KYC; never uploaded. */
  aadhaarId?: string | null;
  /** Athlete mode only: the single self profile on this device. */
  selfAthleteId?: string | null;
  /** The account on this phone that signed in. */
  accountId?: string | null;
}

/**
 * A login registered on this phone. The password is kept only as a salted SHA-256 hash and is
 * checked on the phone; there is no server in this build.
 */
export interface Account {
  id: string;
  role: Role;
  name: string;
  organisation: string;
  email: string;
  salt: string;
  passwordHash: string;
  aadhaarId: string | null;
  /** Athlete accounts: their own profile, once made. */
  athleteId: string | null;
  createdAt: string;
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
  /** Athlete accounts ask a coach: the code shown to the coach, while the request waits. */
  requestCode?: string | null;
  requestedAt?: string | null;
  /** Who approved it: the coach's name on this phone, or "Coach (code)" from another phone. */
  approvedBy?: string | null;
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
  /** What the analyzer saw: reps, fouls, splits, quality. Absent on older records. */
  details?: AttemptDetails | null;
  /** Where the attempt was recorded, when location was allowed. */
  geo?: Geo | null;
}

export interface AttemptEvent {
  /** Milliseconds from the start of the attempt. */
  t: number;
  kind: string;
  label: string;
  ok: boolean;
  value?: number | null;
}

export interface AttemptDetails {
  source: "camera" | "file" | "manual" | "timer" | "gps";
  quality: Quality | null;
  events: AttemptEvent[];
  metrics: Record<string, number | string | boolean | null>;
}

export interface Geo {
  lat: number;
  lon: number;
  /** Metres. */
  accuracy: number;
  at: string;
}

export type MediaKind = "clip" | "still";

/** Files live in IndexedDB on the phone. Cloud path stays null unless a later sync adapter uploads with consent. */
export interface Media {
  id: string;
  attemptId: string;
  localRef: string;
  cloudPath: string | null;
  uploadedAt: string | null;
  kind?: MediaKind;
  mime?: string;
  bytes?: number;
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
  /** Logins registered on this phone. */
  accounts: Account[];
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
  details?: AttemptDetails | null;
}

/** Stored silhouette scale for the camera height estimate (local only). */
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
  accounts: [],
  athletes: [],
  consents: [],
  assessments: [],
  attempts: [],
  media: [],
  audit: [],
});
