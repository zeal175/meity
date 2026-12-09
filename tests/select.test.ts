import { describe, expect, it } from "vitest";
import { canCapture, consentFor } from "@/lib/select";
import { emptyDb, type Consent } from "@/lib/types";

describe("select helpers", () => {
  it("requires consent scopes before capture", () => {
    const db = emptyDb();
    expect(canCapture(consentFor(db, "a1"))).toBe(false);

    const consent: Consent = {
      id: "c1",
      athleteId: "a1",
      grantedBy: "Parent",
      scopes: { capture: true, storage: true, analysis: true, sharing: false },
      grantedAt: new Date().toISOString(),
      revokedAt: null,
    };
    db.consents.push(consent);
    expect(consentFor(db, "a1")?.athleteId).toBe("a1");
    expect(canCapture(consent)).toBe(true);
  });
});
