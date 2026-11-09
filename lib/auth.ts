import type { Role } from "./types";

/**
 * Local demo accounts for evaluators (submission §2.4).
 * No server check — passwords are only compared on-device for this hackathon build.
 * Aadhaar values are dummy IDs, not real e-KYC.
 */
export const DEMO_ACCOUNTS = [
  {
    email: "coach@athletevision.demo",
    password: "Coach@123",
    role: "coach" as Role,
    name: "Demo Coach",
    organisation: "Demo Academy",
    aadhaarId: "234567890123",
  },
  {
    email: "athlete@athletevision.demo",
    password: "Athlete@123",
    role: "athlete" as Role,
    name: "Demo Athlete",
    organisation: "Demo Academy",
    aadhaarId: "345678901234",
  },
] as const;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
}

/** Dummy Aadhaar: exactly 12 digits. Not Verhoeff-checked; not sent anywhere. */
export function normalizeAadhaar(value: string): string {
  return value.replace(/\D/g, "").slice(0, 12);
}

export function isValidAadhaar(value: string): boolean {
  return /^\d{12}$/.test(normalizeAadhaar(value));
}

export function maskAadhaar(value: string): string {
  const digits = normalizeAadhaar(value);
  if (digits.length !== 12) return value;
  return `XXXX-XXXX-${digits.slice(8)}`;
}

export function findDemoAccount(email: string, password: string) {
  const key = normalizeEmail(email);
  return DEMO_ACCOUNTS.find((item) => item.email === key && item.password === password) ?? null;
}
