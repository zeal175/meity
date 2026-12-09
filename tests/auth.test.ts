import { beforeEach, describe, expect, it } from "vitest";
import {
  approvalCodeFor,
  approvalMatches,
  findDemoAccount,
  getDemoAccounts,
  isRequestCode,
  isValidAadhaar,
  isValidEmail,
  maskAadhaar,
  makeAccount,
  newRequestCode,
  normalizeEmail,
  passwordMatches,
} from "@/lib/auth";

describe("auth helpers", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_DEMO_COACH_EMAIL = "coach@athletevision.demo";
    process.env.NEXT_PUBLIC_DEMO_COACH_PASSWORD = "Coach@123";
    process.env.NEXT_PUBLIC_DEMO_ATHLETE_EMAIL = "athlete@athletevision.demo";
    process.env.NEXT_PUBLIC_DEMO_ATHLETE_PASSWORD = "Athlete@123";
  });

  it("normalizes and validates emails", () => {
    expect(normalizeEmail("  Coach@AthleteVision.DEMO ")).toBe("coach@athletevision.demo");
    expect(isValidEmail("coach@athletevision.demo")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
  });

  it("validates and masks aadhaar-shaped ids", () => {
    expect(isValidAadhaar("000000000001")).toBe(true);
    expect(isValidAadhaar("123")).toBe(false);
    expect(maskAadhaar("000000000001")).toBe("XXXX-XXXX-0001");
  });

  it("loads demo accounts from environment", () => {
    const demos = getDemoAccounts();
    expect(demos).toHaveLength(2);
    expect(findDemoAccount("coach@athletevision.demo", "Coach@123")?.role).toBe("coach");
    expect(findDemoAccount("coach@athletevision.demo", "wrong")).toBeNull();
  });

  it("hashes passwords for registered accounts", () => {
    const account = makeAccount({
      role: "coach",
      name: "Test Coach",
      organisation: "Academy",
      email: "coach@example.com",
      password: "SecretPass1",
    });
    expect(passwordMatches(account, "SecretPass1")).toBe(true);
    expect(passwordMatches(account, "other")).toBe(false);
    expect(account.passwordHash).not.toContain("SecretPass1");
  });

  it("creates matching coach approval codes", () => {
    const request = newRequestCode();
    expect(isRequestCode(request)).toBe(true);
    const approval = approvalCodeFor(request);
    expect(approvalMatches(request, approval)).toBe(true);
    expect(approvalMatches(request, "000 000")).toBe(false);
  });
});
