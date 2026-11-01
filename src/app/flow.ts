import { activeConsent, consentAllowsAssessment } from "../domain/protocol";
import type { TestId } from "../domain/types";
import type { AppData } from "../storage/model";
import type { Route } from "./route";

export function routeForRun(
  data: AppData,
  args: {
    testId: TestId;
    athleteId: string;
    partnerId?: string;
    queueIds?: string[];
    queueIndex?: number;
  },
): Route {
  const ids = [args.athleteId, args.partnerId].filter((id): id is string => Boolean(id));
  const blocked = ids.find((id) => !consentAllowsAssessment(activeConsent(data.consents, id)));
  if (blocked) {
    return {
      name: "consent",
      subjectId: blocked,
      testId: args.testId,
      athleteId: args.athleteId,
      partnerId: args.partnerId,
      queueIds: args.queueIds,
      queueIndex: args.queueIndex,
    };
  }
  return { name: "run", ...args };
}
