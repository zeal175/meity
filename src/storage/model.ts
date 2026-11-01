import type { Assessment, Athlete, Attempt, Consent } from "../domain/types";

export interface AppData {
  version: 1;
  personName: string;
  role: "coach" | "athlete" | null;
  selfAthleteId: string | null;
  athletes: Athlete[];
  consents: Consent[];
  assessments: Assessment[];
  attempts: Attempt[];
}
