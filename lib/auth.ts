import type { Account, Role } from "./types";

/**
 * Logins and coach approval codes, all on the phone (there is no server in this build).
 *
 * Accounts: an account is registered on this phone with a salted SHA-256 hash of its password,
 * and signing in checks the email and password against those accounts. Demo accounts for
 * evaluators are loaded from NEXT_PUBLIC_DEMO_* environment variables (see `.env.example`) so
 * credentials are never hardcoded in source. They appear on the sign-in screen when configured
 * and are registered on the phone the first time someone signs in with them.
 *
 * Coach approval between two phones: the athlete's phone shows a request code; the coach types
 * it on their phone, which shows an approval code; the athlete types that back in. The approval
 * code is a keyed hash of the request code, so it only fits that one request. The key ships with
 * the app, so this is an offline check against mistakes and casual misuse, not a security
 * boundary; a sync service would replace it.
 */

export interface DemoAccount {
  email: string;
  password: string;
  role: Role;
  name: string;
  organisation: string;
  aadhaarId: string;
}

function readEnv(name: string): string {
  if (typeof process === "undefined" || !process.env) return "";
  return String(process.env[name] ?? "").trim();
}

/** Demo accounts available when NEXT_PUBLIC_DEMO_* credentials are set at build/dev time. */
export function getDemoAccounts(): DemoAccount[] {
  const accounts: DemoAccount[] = [];
  const coachPassword = readEnv("NEXT_PUBLIC_DEMO_COACH_PASSWORD");
  const athletePassword = readEnv("NEXT_PUBLIC_DEMO_ATHLETE_PASSWORD");
  if (coachPassword) {
    accounts.push({
      email: readEnv("NEXT_PUBLIC_DEMO_COACH_EMAIL") || "coach@athletevision.demo",
      password: coachPassword,
      role: "coach",
      name: "Demo Coach",
      organisation: "Demo Academy",
      aadhaarId: "000000000001",
    });
  }
  if (athletePassword) {
    accounts.push({
      email: readEnv("NEXT_PUBLIC_DEMO_ATHLETE_EMAIL") || "athlete@athletevision.demo",
      password: athletePassword,
      role: "athlete",
      name: "Demo Athlete",
      organisation: "Demo Academy",
      aadhaarId: "000000000002",
    });
  }
  return accounts;
}

/** Snapshot of demo accounts for the current process env (empty when unset). */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = getDemoAccounts();

export const MIN_PASSWORD = 6;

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
  return getDemoAccounts().find((item) => item.email === key && item.password === password) ?? null;
}

export function findAccount(accounts: Account[], email: string): Account | null {
  const key = normalizeEmail(email);
  return accounts.find((item) => item.email === key) ?? null;
}

function randomHex(bytes: number): string {
  const out = new Uint8Array(bytes);
  crypto.getRandomValues(out);
  return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashPassword(password: string, salt: string): string {
  return sha256Hex(`${salt}:${password}`);
}

export function passwordMatches(account: Account, password: string): boolean {
  return hashPassword(password, account.salt) === account.passwordHash;
}

export function makeAccount(input: {
  role: Role;
  name: string;
  organisation: string;
  email: string;
  password: string;
  aadhaarId?: string | null;
}): Account {
  const salt = randomHex(16);
  return {
    id: crypto.randomUUID(),
    role: input.role,
    name: input.name.trim(),
    organisation: input.organisation.trim(),
    email: normalizeEmail(input.email),
    salt,
    passwordHash: hashPassword(input.password, salt),
    aadhaarId: input.aadhaarId ? normalizeAadhaar(input.aadhaarId) : null,
    athleteId: null,
    createdAt: new Date().toISOString(),
  };
}

// ---------- coach approval codes ----------

/** No 0/O or 1/I, so a code read aloud or off a screen is not mistyped. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CONSENT_KEY = "athletevision.consent.v1";

function checkChar(body: string): string {
  const h = sha256Hex(`${CONSENT_KEY}:check:${body}`);
  return CODE_ALPHABET[parseInt(h.slice(0, 2), 16) % CODE_ALPHABET.length];
}

/** The letters of a code without spaces or dashes, upper case. */
export function cleanCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** A new request code: six random characters and a check character, shown as "ABC-DEFG". */
export function newRequestCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return formatRequestCode(body + checkChar(body));
}

export function formatRequestCode(value: string): string {
  const c = cleanCode(value);
  return c.length > 3 ? `${c.slice(0, 3)}-${c.slice(3)}` : c;
}

/** A request code with a matching check character (catches a mistyped code on the coach's phone). */
export function isRequestCode(value: string): boolean {
  const c = cleanCode(value);
  if (c.length !== 7 || [...c].some((ch) => !CODE_ALPHABET.includes(ch))) return false;
  return checkChar(c.slice(0, 6)) === c[6];
}

/** The six-digit approval for one request code, shown as "123 456". */
export function approvalCodeFor(requestCode: string): string {
  const h = sha256Hex(`${CONSENT_KEY}:approve:${cleanCode(requestCode)}`);
  const n = parseInt(h.slice(0, 8), 16) % 1_000_000;
  const digits = String(n).padStart(6, "0");
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

export function approvalMatches(requestCode: string, typed: string): boolean {
  const want = approvalCodeFor(requestCode).replace(/\D/g, "");
  return typed.replace(/\D/g, "") === want;
}

// ---------- SHA-256 ----------
// A small synchronous SHA-256, so sign-in also works where crypto.subtle is missing (a phone
// opening the dev server over plain http on the local network).

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const data = new TextEncoder().encode(text);
  const bitLen = data.length * 8;
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}
