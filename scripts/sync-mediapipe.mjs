// Copies the MediaPipe WASM runtime that matches the installed @mediapipe/tasks-vision
// into public/mediapipe so the app loads it from the APK, with no network.
// Runs on postinstall, predev and prebuild. The .task model files are kept as they are.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "node_modules", "@mediapipe", "tasks-vision");
const source = join(pkgDir, "wasm");
const target = join(root, "public", "mediapipe");
const wanted = ["vision_wasm_internal.js", "vision_wasm_internal.wasm"];
const models = ["pose_landmarker_lite.task", "pose_landmarker_full.task"];

if (!existsSync(source)) {
  console.warn("[sync-mediapipe] @mediapipe/tasks-vision is not installed yet; skipping.");
  process.exit(0);
}

const version = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
mkdirSync(target, { recursive: true });

let copied = 0;
for (const name of wanted) {
  const from = join(source, name);
  const to = join(target, name);
  if (!existsSync(from)) {
    console.error(`[sync-mediapipe] ${name} is missing from @mediapipe/tasks-vision ${version}.`);
    process.exit(1);
  }
  const same = existsSync(to) && statSync(to).size === statSync(from).size && readFileSync(to).equals(readFileSync(from));
  if (!same) {
    copyFileSync(from, to);
    copied += 1;
  }
}

// Older runtimes shipped a no-SIMD build and an ES-module build. The app never loads them,
// and they add about 13 MB to the APK.
let removed = 0;
for (const name of readdirSync(target)) {
  if (/^vision_wasm_.*\.(js|wasm)$/.test(name) && !wanted.includes(name)) {
    unlinkSync(join(target, name));
    removed += 1;
  }
}

const missingModels = models.filter((name) => !existsSync(join(target, name)));
if (missingModels.length) {
  console.warn(
    `[sync-mediapipe] Missing ${missingModels.join(", ")} in public/mediapipe. Download them from ` +
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/ (float16/latest).",
  );
}

console.log(
  `[sync-mediapipe] tasks-vision ${version}: ${copied ? `copied ${copied} file(s)` : "runtime up to date"}` +
    (removed ? `, removed ${removed} unused file(s)` : "") +
    ".",
);
