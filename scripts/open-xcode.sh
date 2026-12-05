#!/bin/bash
# Opens the iOS project in Xcode with Tauri's command-line tool running beside it, for putting
# Kybernetics on your own iPhone (TESTING.md, part 3). Leave this Terminal window open while you
# use Xcode: Xcode's "Build Rust Code" step asks it how to build. Press Ctrl+C here when done.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh

[ -d node_modules ] || npm ci
npx tauri ios build --open
