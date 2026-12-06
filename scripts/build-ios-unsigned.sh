#!/bin/bash
# Builds Kybernetics for a real iPhone without signing it, and puts the .ipa into builds/ with its
# SHA-256. A sideloading tool (Sideloadly or AltStore, on Windows or a Mac) then signs it with your
# own Apple ID and installs it: TESTING.md, "On your iPhone from Windows". Needs Xcode, so it runs
# on a Mac or on GitHub's Macs (.github/workflows/build-ios.yml).
# Run from the repo root: scripts/build-ios-unsigned.sh
# KYB_SKIP_SETUP=1 skips npm ci and the tests (the workflow runs them once for both builds).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh

if [ "${KYB_SKIP_SETUP:-}" != 1 ]; then
  npm ci
  npm test
fi
# --no-sign: Xcode archives the app without a certificate, and Tauri zips it into an .ipa.
# No Apple ID or team is involved here; the sideloading tool signs it later.
npx tauri ios build --target aarch64 --no-sign --ci

VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
IPA=$(find src-tauri/gen/apple/build -maxdepth 3 -name '*.ipa' | head -1)
[ -n "$IPA" ] || { echo "No .ipa under src-tauri/gen/apple/build: see the output above." >&2; exit 1; }
OUT="builds/Kybernetics-${VERSION}-ios-unsigned.ipa"
mkdir -p builds
cp "$IPA" "$OUT"
(cd builds && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo
echo "Unsigned iPhone app: $OUT (from $IPA)"
cat "$OUT.sha256"
# What's inside, as a check: its Info.plist values, and that nothing signed it.
LISTING=$(unzip -l "$OUT")
APP_PLIST=$(mktemp -d)/Info.plist
unzip -p "$OUT" 'Payload/*.app/Info.plist' > "$APP_PLIST"
for key in CFBundleIdentifier CFBundleShortVersionString MinimumOSVersion NSLocalNetworkUsageDescription NSBonjourServices; do
  echo "  $key: $(/usr/libexec/PlistBuddy -c "Print :$key" "$APP_PLIST" 2>/dev/null | tr -s '\n ' ' ' || echo '(missing)')"
done
case "$LISTING" in
  *_CodeSignature/*) echo "  signature: present" ;;
  *) echo "  signature: none (as expected; the sideloading tool signs it)" ;;
esac
