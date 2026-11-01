export type Sex = "female" | "male";
export type AgeBand = "U12" | "12+";
export type Validity = "valid" | "invalid";
export type Method = "Manual" | "Timer" | "Counter";
export type ScoreDirection = "max" | "min";

export type TestId =
  | "height"
  | "weight"
  | "sit-and-reach"
  | "vertical-jump"
  | "broad-jump"
  | "medicine-ball"
  | "sprint-30"
  | "shuttle"
  | "sit-ups"
  | "endurance";

export type CaptureKind =
  | "reading"
  | "reach"
  | "timer"
  | "counter";

export interface Reason {
  id: string;
  label: string;
  grantsRetry?: boolean;
}

export interface TestProtocol {
  id: TestId;
  number: number;
  name: string;
  measures: string;
  unit: string;
  precision: number;
  direction: ScoreDirection;
  capture: CaptureKind;
  objective: string;
  equipment: string[];
  procedure: string[];
  scoring: string;
  reasons: Reason[];
  baseAttempts: number;
  /** A fault or interruption unlocks one extra trial. Medicine ball. */
  extraAttemptOnFault: boolean;
  /** Tester may allow one retrial when the first chance was unfair. Sit-ups. */
  extraAttemptOnUnfair: boolean;
  twoAthletes: boolean;
}

export interface Athlete {
  id: string;
  externalId: string;
  name: string;
  dob: string;
  sex: Sex;
  organisation: string;
  guardianName: string;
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
  grantedAt: string;
  revokedAt: string | null;
}

export interface Assessment {
  id: string;
  athleteId: string;
  testId: TestId;
  assessorName: string;
  variant: string | null;
  capturedAt: string;
  syncStatus: "on-device";
}

export interface Attempt {
  id: string;
  assessmentId: string;
  trial: number;
  value: number | null;
  validity: Validity;
  reasons: string[];
  faultGrant: boolean;
  method: Method;
  detail: string;
}

export interface ScoredTrial {
  value: number | null;
  validity: Validity;
  reasons: string[];
  faultGrant: boolean;
}
