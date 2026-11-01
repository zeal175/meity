import type { TestId } from "../domain/types";

export type Route =
  | { name: "role" }
  | { name: "home" }
  | { name: "athletes"; purpose: "manage" | "self" }
  | { name: "athlete-form"; athleteId?: string; purpose: "manage" | "self" }
  | { name: "tests" }
  | { name: "brief"; testId: TestId }
  | { name: "pick"; testId: TestId; mode: "one" | "queue" | "pair" }
  | {
      name: "consent";
      subjectId: string;
      testId?: TestId;
      athleteId?: string;
      partnerId?: string;
      queueIds?: string[];
      queueIndex?: number;
    }
  | {
      name: "run";
      testId: TestId;
      athleteId: string;
      partnerId?: string;
      queueIds?: string[];
      queueIndex?: number;
    }
  | {
      name: "review";
      assessmentIds: string[];
      testId: TestId;
      queueIds?: string[];
      queueIndex?: number;
    }
  | { name: "report"; athleteId: string }
  | { name: "privacy" };

export function routeKey(route: Route): string {
  return JSON.stringify(route);
}
