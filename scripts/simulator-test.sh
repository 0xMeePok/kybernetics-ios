#!/bin/bash
# Tests the iPhone Simulator app against the mock screens, with no tapping: the automatic smoke
# test of TESTING.md part 3, in one command, as the Android repo's emulator-test does on Windows.
# Needs a Mac with Xcode and an iOS Simulator; without a Mac, GitHub's Macs run it
# (.github/workflows/test-ios-simulator.yml, TESTING.md part 7).
#
#   scripts/simulator-test.sh [the Simulator app: a .zip from build-ios-sim.sh, or a .app]
#
# With no argument it takes the newest builds/Kybernetics-*-ios-simulator.zip. It:
#   1. starts three mock screens on this Mac, on 127.0.0.1 only: on Wi-Fi (8080), in set-up mode
#      (8081), and with the old 1.4.0 player (8082);
#   2. boots an iPhone Simulator (KYB_DEVICE="iPhone 16 Pro" picks one; default: the newest
#      iPhone on the newest iOS installed) and installs the app;
#   3. runs the autotest twice. The full run sends all seven kinds of screen, sets the
#      brightness, does the Wi-Fi set-up with a wrong and then the right password, and exports the
#      log: it must end with 0 problems. Then against the 1.4.0 player, where text, shots,
#      forehead and bottle must each be refused as "too old" and the rest must arrive.
#
# Bonjour isn't part of it (the mocks run with --no-mdns); TESTING.md part 3 checks that by hand.
# Results go to test-results/<time>-simulator/: the autotest lines, the app's log, a screenshot
# after each run, the mocks' logs, every send whole (media/, for scripts\usb-test.cmd on Windows)
# and summary.txt. Exit code 0 when both runs came out right.
set -euo pipefail
cd "$(dirname "$0")/.."

BUNDLE=io.github.kybernetics
KINDS="callout upload gif text shots forehead bottle"
SEND='["callout","upload","gif","text","shots","forehead","bottle"]'
RUN_TIMEOUT=${KYB_RUN_TIMEOUT:-300}

APP_IN=${1:-$(ls -t builds/Kybernetics-*-ios-simulator.zip 2>/dev/null | head -1 || true)}
[ -n "$APP_IN" ] || { echo "No Simulator app in builds/: run scripts/build-ios-sim.sh first, or give its path." >&2; exit 1; }
RESULTS="$PWD/test-results/$(date +%Y%m%d-%H%M%S)-simulator"
mkdir -p "$RESULTS"
SUMMARY="$RESULTS/summary.txt"
note() { echo "$*" | tee -a "$SUMMARY"; }
step() { printf '\n== %s\n' "$*"; }

pids=()
cleanup() {
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT

note "Kybernetics Simulator test, $(date '+%Y-%m-%d %H:%M')"

# 1. The app --------------------------------------------------------------------------------------
if [[ "$APP_IN" == *.zip ]]; then
  ditto -x -k "$APP_IN" "$RESULTS/app"
  APP=$(find "$RESULTS/app" -maxdepth 1 -name '*.app' | head -1)
else
  APP=$APP_IN
fi
[ -d "$APP" ] || { echo "No .app in $APP_IN" >&2; exit 1; }
VERSION=$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Info.plist")
note "App: $APP_IN ($BUNDLE $VERSION)"

# 2. The mock screens -----------------------------------------------------------------------------
step 'Starting the mock screens'
start_mock() {
  local name=$1 port=$2
  shift 2
  python3 -u tools/mock-screen/mock_screen.py --port "$port" --bind 127.0.0.1 --advertise-ip 127.0.0.1 --no-mdns "$@" \
    > "$RESULTS/mock-$name.log" 2>&1 &
  pids+=($!)
}
start_mock wifi 8080 --save-media "$RESULTS/media"
start_mock setup 8081 --mode hotspot --code 5e7a90
start_mock old-player 8082 --player 1.4.0 --code c0ffee
for port in 8080 8081 8082; do
  for _ in $(seq 75); do nc -z 127.0.0.1 "$port" 2>/dev/null && break; sleep 0.2; done
  nc -z 127.0.0.1 "$port" 2>/dev/null || { cat "$RESULTS"/mock-*.log; echo "The mock on port $port didn't start." >&2; exit 1; }
  echo "127.0.0.1:$port is up"
done

# 3. The Simulator --------------------------------------------------------------------------------
step 'The Simulator'
PICK=$(xcrun simctl list devices available -j | KYB_DEVICE="${KYB_DEVICE:-}" python3 -c '
import json, os, re, sys
want = os.environ.get("KYB_DEVICE", "")
best = None
for runtime, devices in json.load(sys.stdin)["devices"].items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not m:
        continue
    version = (int(m.group(1)), int(m.group(2)))
    for device in devices:
        if not device["name"].startswith("iPhone") or (want and device["name"] != want):
            continue
        key = (version, device["name"])
        if best is None or key > best[0]:
            best = (key, device["udid"], device["name"])
if best is None:
    sys.exit("No iPhone Simulator" + (" called " + want if want else "") + ". Add one in Xcode: Window -> Devices and Simulators.")
print(best[1] + " " + best[2] + " (iOS %d.%d)" % best[0][0])
')
UDID=${PICK%% *}
DEVICE=${PICK#* }
note "Simulator: $DEVICE"
xcrun simctl boot "$UDID" 2>/dev/null || true   # already booted is fine
xcrun simctl bootstatus "$UDID" -b > /dev/null
xcrun simctl install "$UDID" "$APP"
echo "Installed $BUNDLE $VERSION on $DEVICE"

# 4. The autotest runs ----------------------------------------------------------------------------
PASSED=1
run() {
  local name=$1 plan=$2 too_old=$3 checks_setup=$4
  step "Autotest, $name run"
  echo "$plan"
  xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null || true
  local data lines="$RESULTS/autotest-$name.txt"
  data=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data)
  # A fresh app log file for this run (tauri-plugin-log writes it in Library/Logs).
  find "$data/Library/Logs" -name 'kybernetics*.log' -delete 2>/dev/null || true
  # The same lines also go to the unified log, under the app's subsystem.
  xcrun simctl spawn "$UDID" log stream --level info --style compact \
    --predicate "subsystem == \"$BUNDLE\"" > "$RESULTS/oslog-$name.txt" 2>&1 &
  local stream=$!
  pids+=($stream)
  sleep 2
  xcrun simctl launch --terminate-running-process --stdout="$RESULTS/stdout-$name.txt" --stderr="$RESULTS/stderr-$name.txt" \
    "$UDID" "$BUNDLE" --autotest "$plan" > /dev/null

  local deadline=$((SECONDS + RUN_TIMEOUT))
  while :; do
    sleep 3
    cat "$RESULTS/oslog-$name.txt" "$RESULTS/stdout-$name.txt" "$RESULTS/stderr-$name.txt" \
      $(find "$data/Library/Logs" -name 'kybernetics*.log' 2>/dev/null) 2>/dev/null |
      grep -o 'autotest: .*' | awk '!seen[$0]++' > "$lines" || true
    grep -q '^autotest: finished with' "$lines" && break
    [ "$SECONDS" -lt "$deadline" ] || break
  done
  kill "$stream" 2>/dev/null || true
  find "$data/Library/Logs" -name 'kybernetics*.log' -exec cp {} "$RESULTS/app-log-$name.txt" \; 2>/dev/null || true
  sed 's/^autotest: /  /' "$lines"
  xcrun simctl io "$UDID" screenshot "$RESULTS/screen-$name.png" > /dev/null 2>&1 || true

  local problems why=() line what want
  problems=$(sed -n 's/^autotest: finished with \([0-9][0-9]*\) problem.*/\1/p' "$lines" | tail -1)
  if [ -z "$problems" ]; then
    why+=("it didn't finish in $RUN_TIMEOUT seconds")
  else
    for what in $KINDS; do
      line=$(grep -m1 "^autotest: $what:" "$lines" || true)
      if [[ " $too_old " == *" $what "* ]]; then
        [[ "$line" == *"not sent:"*"too old"* ]] || why+=("$what should be refused as too old: ${line:-no result}")
      else
        [[ "$line" == *"reports the same CRC"* ]] || why+=("$what: ${line:-no result}")
      fi
    done
    want=$(($(echo "$too_old" | wc -w)))
    [ "$problems" = "$want" ] || why+=("$problems problems, expected $want")
    if [ "$checks_setup" = 1 ]; then
      for pattern in 'set-up mode: .* is in set-up mode' 'a wrong password: failed' 'the right password: joined'; do
        grep -q "$pattern" "$lines" || why+=("set-up: no line matching '$pattern'")
      done
    fi
  fi
  if [ ${#why[@]} -gt 0 ]; then
    PASSED=0
    local joined
    joined=$(printf '%s; ' "${why[@]}")
    note "$name run: FAILED: ${joined%; }"
  elif [ -n "$too_old" ]; then
    note "$name run: passed ($problems problems, all 'too old' for the 1.4.0 player, as they should be)"
  else
    note "$name run: passed (0 problems)"
  fi
}

run full "{\"screen\":\"127.0.0.1:8080\",\"send\":$SEND,\"brightness\":60,\"setup\":\"127.0.0.1:8081\",\"exportLogs\":true}" '' 1
run old-player "{\"screen\":\"127.0.0.1:8082\",\"send\":$SEND}" 'text shots forehead bottle' 0

echo
echo "Results: $RESULTS"
if [ "$PASSED" = 1 ]; then
  echo 'Both runs came out as they should.'
  exit 0
fi
echo 'Something went wrong; see above and the files in the results folder.' >&2
exit 1
