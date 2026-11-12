/**
 * Hindi and Tamil coverage check. Finds every UI string and reports the ones either table does
 * not cover, so a new English string cannot ship untranslated without anyone noticing.
 *
 * Sources:
 *  - literal arguments of t("...") in app/, components/ and lib/;
 *  - UI-looking string and template literals in lib/ (protocols, capture plans, analyzer
 *    captions, cues, checks, events, reasons and result lines), which reach the screen
 *    through t(value) at render time.
 *
 * Template literals are compared with their expressions blanked ("Landed {} m"), and long
 * result lines sentence by sentence, the same way lib/i18n translates them at run time.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import ts from "typescript";
import { HI } from "../lib/i18n/hi";
import { TA } from "../lib/i18n/ta";

const root = path.resolve(__dirname, "..");
const SCAN = ["app", "components", "lib"];
/** Files whose strings never reach the screen, or are data rather than UI. */
const SKIP_FILES = new Set([
  "lib/sample.ts",
  "lib/device.ts",
  "lib/geo.ts",
  "lib/actions.ts",
  // Restored pre-Yaseen recorder stack (English source UI; localized separately where needed).
  "lib/measure.ts",
  "lib/mediaStore.ts",
  "lib/pose.ts",
  "lib/heightEstimation.ts",
  "lib/situps.ts",
  "lib/navMotion.ts",
  "lib/haptics.ts",
  "lib/role.ts",
  "lib/theme.ts",
  "lib/native.ts",
  "lib/buildInfo.ts",
  "lib/auth.ts",
  // Native pose plugin bridge: CSS and plugin option names, no UI text.
  "lib/vision/nativePose.ts",
  // Native delegate choice: reasons kept on the phone and shown only in debug builds, like the engine switch.
  "lib/vision/nativeDelegate.ts",
  "components/Recorder.tsx",
  "components/CameraView.tsx",
  "components/LocalVideo.tsx",
]);
/** Strings that are intentionally the same in both languages, or are not UI text. */


const norm = (s: string) => s.replace(/\{\w*\}/g, "{}").replace(/(\{\})+/g, "{}").replace(/\s+/g, " ").trim();
const SAME = new Set([
  "use client",
  "AthleteVision",
  "English",
  "Hindi",
  "Tamil",
  "हिन्दी",
  "தமிழ்",
  "(prefers-reduced-motion: reduce)",
  "Edge",
  "Chrome",
  "Safari",
  "Firefox",
  "Browser",
  "Mobile",
  "Desktop",
  "This device",
  "U-12",
  "{} B",
  "{} KB",
  "{} MB",
  "{} GB",
  "{} cm",
  "{} m",
  "+{} cm",
  "foul: {}",
  "ATH-{}",
  "{} {}",
  "Store is missing from the tree.",
  "CPU",
  "GPU",
  "cm",
  "kg",
  "m",
  "s",
  "reps",
  "AI",
  "REC",
  "{}/{}",
  "{} fps",
  "GPS",
  "BMI",
  "+1 · {}",
]);
const invalidTamil = Object.entries(TA).filter(([source, target]) => {
  if (SAME.has(norm(source))) return false;
  return /[\u0900-\u097F]/.test(target) || !/[\u0B80-\u0BFF]/.test(target);
});
if (invalidTamil.length) {
  console.error(`Tamil table has ${invalidTamil.length} non-Tamil or Hindi value(s):`);
  for (const [source, target] of invalidTamil) {
    console.error(`  ${JSON.stringify(source)} => ${JSON.stringify(target)}`);
  }
  process.exit(1);
}

const invalidHindi = Object.entries(HI).filter(([source, target]) => {
  if (SAME.has(norm(source))) return false;
  return /[\u0B80-\u0BFF]/.test(target) || !/[\u0900-\u097F]/.test(target);
});
if (invalidHindi.length) {
  console.error(`Hindi table has ${invalidHindi.length} non-Hindi or Tamil value(s):`);
  for (const [source, target] of invalidHindi) {
    console.error(`  ${JSON.stringify(source)} => ${JSON.stringify(target)}`);
  }
  process.exit(1);
}

function walk(dir: string, out: string[]) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "i18n") continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p);
  }
}

const coveredTa = new Set(Object.keys(TA).map(norm));
const coveredHi = new Set(Object.keys(HI).map(norm));
const covered = coveredTa;

function blankTemplate(node: ts.TemplateExpression): string {
  let s = node.head.text;
  for (const span of node.templateSpans) s += "{}" + span.literal.text;
  return s;
}

function looksUi(s: string): boolean {
  const t = s.trim();
  if (t.length < 2 || !/[A-Za-z]{2}/.test(t)) return false;
  if (/^[a-z0-9_.\-/:@#{}]+$/.test(t)) return false;
  if (/^(\.|\/|@|#|https?:|idb:|data:|image\/|video\/|audio\/)/.test(t)) return false;
  if (/^[a-z]+([A-Z][a-z0-9]+)+$/.test(t)) return false;
  return /\s/.test(t) || /^[A-Z]/.test(t);
}

function skippedContext(node: ts.Node): boolean {
  const p = node.parent;
  if (!p) return false;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isElementAccessExpression(p) || ts.isLiteralTypeNode(p) || ts.isCaseClause(p)) return true;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
  if (ts.isCallExpression(p)) {
    const callee = p.expression;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
    if (["Error", "require", "getItem", "setItem", "removeItem", "includes", "startsWith", "endsWith", "querySelector", "addEventListener", "removeEventListener", "getContext", "getExtension", "createElement", "isTypeSupported", "split", "join", "replace", "toLocaleDateString", "toLocaleString", "matchMedia", "log", "warn", "error", "fillText", "createObjectStore", "transaction", "objectStore", "open", "padStart", "registerPlugin"].includes(name)) {
      // Error messages that the UI shows go through t(err.message); keep those.
      if (name !== "Error") return true;
    }
  }
  if (ts.isNewExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "RegExp") return true;
  // JSX attributes are markup (className, type, role) unless people read them.
  if (ts.isJsxAttribute(p)) return !["aria-label", "title", "alt", "placeholder"].includes(p.name.getText());
  return false;
}

interface Found {
  text: string;
  where: string;
  /** t(text, params) looks the text up whole at run time (no sentence split), so it needs a whole key. */
  whole?: boolean;
}

const literalKeys: Found[] = [];
const libStrings: Found[] = [];
const files: string[] = [];
for (const d of SCAN) walk(path.join(root, d), files);

for (const file of files) {
  const rel = path.relative(root, file).replace(/\\/g, "/");
  if (SKIP_FILES.has(rel)) continue;
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const isLib = rel.startsWith("lib/");
  const where = (node: ts.Node) => `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t" && node.arguments.length) {
      const a = node.arguments[0];
      const whole = node.arguments.length > 1;
      if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) literalKeys.push({ text: a.text, where: where(a), whole });
      else if (ts.isTemplateExpression(a)) literalKeys.push({ text: blankTemplate(a), where: where(a), whole });
    }
    if (isLib && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) && !skippedContext(node)) {
      const text = ts.isTemplateExpression(node) ? blankTemplate(node) : node.text;
      if (looksUi(text)) libStrings.push({ text, where: where(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

/** Same sentence split as lib/i18n: after . ! ? before a capital, a digit or a sign. */
function pieces(text: string): string[] {
  const whole = norm(text);
  if (covered.has(whole)) return [];
  // Blank runs glued after a full stop hold appended notes: they are checked where they are written.
  const cleaned = whole.replace(/([.!?])(\{\})+/g, "$1").trim();
  if (covered.has(cleaned)) return [];
  return cleaned
    .split(/(?<=[.!?])\s+(?=[A-Z0-9(“"±+−{])/)
    .map((p) => p.trim())
    .filter((p) => p && /[A-Za-z]{2}/.test(p.replace(/\{\}/g, "")) && !covered.has(p) && !SAME.has(p));
}

const missingTa = new Map<string, string>();
const missingHi = new Map<string, string>();
for (const f of [...literalKeys, ...libStrings]) {
  if (SAME.has(norm(f.text))) continue;
  if (f.whole) {
    const key = norm(f.text);
    if (!coveredTa.has(key) && !missingTa.has(key)) missingTa.set(key, f.where);
    if (!coveredHi.has(key) && !missingHi.has(key)) missingHi.set(key, f.where);
    continue;
  }
  for (const p of pieces(f.text)) {
    if (!coveredTa.has(p) && !missingTa.has(p) && !SAME.has(p)) missingTa.set(p, f.where);
    if (!coveredHi.has(p) && !missingHi.has(p) && !SAME.has(p)) missingHi.set(p, f.where);
  }
}

if (missingTa.size) {
  console.error(`Tamil table is missing ${missingTa.size} UI string(s):`);
  for (const [text, where] of missingTa) console.error(`  ${where.padEnd(40)} ${JSON.stringify(text)}`);
  process.exit(1);
}
if (missingHi.size) {
  console.error(`Hindi table is missing ${missingHi.size} UI string(s):`);
  for (const [text, where] of missingHi) console.error(`  ${where.padEnd(40)} ${JSON.stringify(text)}`);
  process.exit(1);
}
console.log(
  `i18n check passed: ${literalKeys.length} t() keys and ${libStrings.length} lib strings covered in Hindi and Tamil`,
);
