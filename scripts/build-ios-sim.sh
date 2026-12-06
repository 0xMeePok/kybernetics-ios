#!/bin/bash
# Builds Kybernetics for the iPhone Simulator on an Apple silicon Mac, and zips the app into builds/
# with its SHA-256. Needs Xcode and its iOS Simulator (TESTING.md, part 1).
# Run from the repo root: scripts/build-ios-sim.sh
# KYB_SKIP_SETUP=1 skips npm ci and the tests (the workflow runs them once for both builds).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh

if [ "${KYB_SKIP_SETUP:-}" != 1 ]; then
  npm ci
  npm test
fi
# The Simulator needs no signing, so no Apple ID is involved here.
npx tauri ios build --target aarch64-sim --no-sign --ci

VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
APP=$(find src-tauri/gen/apple/build -maxdepth 3 -name '*.app' -path '*sim*' | head -1)
[ -n "$APP" ] || { echo "No .app under src-tauri/gen/apple/build: see the output above." >&2; exit 1; }
OUT="builds/Kybernetics-${VERSION}-ios-simulator.zip"
mkdir -p builds
rm -f "$OUT"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUT"
(cd builds && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo
echo "Simulator app: $OUT (from $APP)"
cat "$OUT.sha256"
