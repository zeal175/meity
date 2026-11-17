#!/usr/bin/env bash
# AthleteVision — one-command iOS setup for a Mac + iPhone.
# Friend steps after this finishes: pick Team in Xcode, then press ▶ Run.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

RED=$'\033[0;31m'
GREEN=$'\033[0;32m'
YELLOW=$'\033[1;33m'
BOLD=$'\033[1m'
RESET=$'\033[0m'

step()  { printf '\n%s==> %s%s\n' "$BOLD" "$*" "$RESET"; }
ok()    { printf '%s✓ %s%s\n' "$GREEN" "$*" "$RESET"; }
warn()  { printf '%s! %s%s\n' "$YELLOW" "$*" "$RESET"; }
fail()  { printf '%s✗ %s%s\n' "$RED" "$*" "$RESET"; exit 1; }

step "Checking this is a Mac with the right tools"

[[ "$(uname -s)" == "Darwin" ]] || fail "This script only works on a Mac."

if ! command -v node >/dev/null 2>&1; then
  fail "Node.js is missing. Install it from https://nodejs.org (LTS), then run this again."
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if (( NODE_MAJOR < 20 )); then
  fail "Need Node 20+. You have $(node -v). Update from https://nodejs.org then run this again."
fi
ok "Node $(node -v)"

if ! command -v npm >/dev/null 2>&1; then
  fail "npm is missing (it normally comes with Node). Reinstall Node from https://nodejs.org."
fi
ok "npm $(npm -v)"

if ! command -v xcodebuild >/dev/null 2>&1; then
  fail "Xcode is missing. Install Xcode from the Mac App Store, open it once, then run this again."
fi

if ! xcode-select -p >/dev/null 2>&1; then
  fail "Xcode Command Line Tools are not selected. Run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
fi

# Accept license if needed (non-interactive when already accepted).
if ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
  warn "Xcode first-launch setup may be incomplete. Opening Xcode once helps if the next steps fail."
fi

XCODE_VER="$(xcodebuild -version 2>/dev/null | head -1 || echo 'Xcode')"
ok "$XCODE_VER"

if [[ ! -d /Applications/Xcode.app ]]; then
  warn "Xcode.app not found in /Applications — continuing with whatever xcodebuild points at."
fi

step "Installing JavaScript dependencies (npm)"
if [[ -f package-lock.json ]]; then
  npm ci
else
  npm install
fi
ok "Dependencies installed (MediaPipe files synced via postinstall)"

step "Building the web app into out/"
npm run build:web
[[ -d out ]] || fail "Build finished but out/ is missing. Something went wrong with next build."
ok "Static export ready in out/"

step "Syncing the web build into the iOS project (Capacitor)"
npx cap sync ios
ok "iOS project updated"

PROJECT="$ROOT/ios/App/App.xcodeproj"
[[ -d "$PROJECT" ]] || fail "Missing $PROJECT — the ios folder may be incomplete."

step "Resolving Swift Package Manager dependencies for Xcode"
# This is the step that often fails silently for first-time Xcode users.
if xcodebuild -resolvePackageDependencies -project "$PROJECT" -scheme App; then
  ok "Swift packages resolved"
else
  warn "Package resolve had a problem. Xcode will retry when you open the project — wait for it to finish before pressing Run."
fi

step "Opening the project in Xcode"
npx cap open ios
ok "Xcode should be opening ios/App/App.xcodeproj"

cat <<EOF

${GREEN}${BOLD}────────────────────────────────────────────${RESET}
${GREEN}${BOLD}  Setup done. Only two clicks left in Xcode.${RESET}
${GREEN}${BOLD}────────────────────────────────────────────${RESET}

  1. In the left sidebar, select the ${BOLD}App${RESET} target.
     Top bar → ${BOLD}Signing & Capabilities${RESET}
     → check ${BOLD}Automatically manage signing${RESET}
     → Team: pick ${BOLD}your${RESET} Apple ID / Personal Team
       (bundle id is already com.athletevision.app)

  2. Plug in the iPhone (or pick it in the device menu).
     Trust the computer on the phone if asked.
     Press the ${BOLD}▶ Play${RESET} button (top-left).

  First free-team install: on the iPhone go to
  Settings → General → VPN & Device Management
  → trust the developer profile, then press ▶ again.

  Free Apple teams expire after ~7 days. When that
  happens, open Xcode and press ▶ again to resign.

${YELLOW}If Xcode shows a red error:${RESET}
  • Wait until "Resolving Package Graph" finishes
  • Product → Clean Build Folder, then ▶ again
  • Or re-run:  ${BOLD}npm run setup:ios${RESET}

EOF
