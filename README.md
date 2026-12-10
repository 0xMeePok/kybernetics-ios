# Kybernetics for iPhone

The [Kybernetics](https://kybernetics.vercel.app) website as an iPhone app, in the same design
(the paper grid, DM Sans and Instrument Serif, the index / show / play / link dock, light and dark
mode). It sends pictures, signs and games to your screen, puts screens on one network, updates
their player and shows their logs. **Everything is over Wi-Fi: there is no USB at all.**

Version **0.3.0** follows the website and the player at **1.29.0**: every screen has its own
Wi-Fi, and the app talks to it there, or at its address on a network you share with it.

- **Builds:** `builds/Kybernetics-<version>-ios-simulator.zip`, for the iPhone Simulator on an
  Apple silicon Mac, and `Kybernetics-<version>-ios-unsigned.ipa`, for a real iPhone once a
  sideloading tool has signed it. Building needs Xcode: on a Mac (TESTING.md, part 1), or on
  GitHub's Macs with the **Build iOS** workflow (TESTING.md, part 6).
- **On your own iPhone, with a free Apple ID:** from a Mac with Xcode (TESTING.md, part 4), or
  from Windows with Sideloadly and the workflow's `.ipa` (TESTING.md, part 6). Either way the
  app lasts 7 days, then you install it again.
- iOS 15 or newer. Bundle identifier `io.github.kybernetics`.

## How the app reaches a screen

A screen running player **1.24.0 or newer** opens its own Wi-Fi, `ESPER-XXXXXX`, at
`192.168.4.1`. Its 12-digit password is on the card in the box, and the screen shows a QR code
your phone's camera joins it with. Two ways to connect:

- **Its own Wi-Fi.** Join `ESPER-XXXXXX` in **Settings → Wi-Fi** (or with the QR code), come back
  and tap **Connect**. iOS says the network has no internet: stay on it.
- **By address, on a network you share.** Once a screen has joined your home Wi-Fi or your
  phone's hotspot (link → Boards, "Put a screen on the network"), open **On another network?
  Connect by address** and type the address it shows or says, like `192.168.0.42`. Players from
  **1.27.0** also tell the app where the other screens on that network are (`GET /screens`), and
  **Find your screens** reconnects to the ones it found before.

The app reads the screen's `/info` first. A player older than 1.24.0 has no Wi-Fi of its own, and
the app says to update it once on the Kybernetics website with a USB cable. From then on it
updates from the app.

## What it does

- **index:** the home page with the keychain, the slides and the cards.
- **show → Pictures:** your uploads (kept on the phone), crop and turn, compression with
  MozJPEG (jSquash) for pictures and gifuct-js + gifenc for GIFs.
- **show → Screens:** the digital clock (when the screen asks for the time, the app answers over
  Wi-Fi) and the callout (your name, a short description and a QR code).
- **show → Text:** sign designs, drawn by the screen itself.
- **play → Shots, Forehead, Bottle:** the shot counter, the guessing game and Spin the Bottle.
- **link → Boards:** put a screen on your network over its own Wi-Fi (`POST /network`), find the
  screens there, and choose what each one shows.
- **link → Proximity:** the proximity screen, on the screens you reach.
- **link → Update:** a short guide that sends the newest player over Wi-Fi (`POST /update`,
  signed). The players come with the app, in `public/firmware/esper-1.9/<board>/` (ESP32-C3
  Super Mini, 30-pin and 38-pin DevKits), so it works with no internet. The screen checks the
  signature before it switches, and keeps what it shows.
- **link → Logs** (only in the app): your screen's own log, live over Wi-Fi (`GET /log`), and
  the **App log** (every request with its status, size and time). Copy, Export (to **Files → On
  My iPhone → Kybernetics**) and Share.
- **Brightness** on every page that sends, and **What the screen reported** after each send:
  the screen's log, checked against the CRC of what was sent.

### iOS specifics

- **Local Network.** iOS asks once whether Kybernetics may "find and connect to devices on your
  local network". Allow it: every request to the screen needs it. If you said no, turn it on in
  **Settings → Privacy & Security → Local Network**.
- **Native HTTP:** requests go through the app's Rust code (`screen_request` in
  `src-tauri/src/http.rs`), so there are no https-to-http or CORS blocks, and the app can talk
  to any address on your network.
- **Joining a screen's Wi-Fi** is done in Settings: joining it from inside the app needs Apple's
  Hotspot Configuration capability, which a free Apple ID can't use. The app's Swift plugin
  ([`src-tauri/plugins/kybernetics/ios/Sources/KyberneticsPlugin.swift`](src-tauri/plugins/kybernetics/ios/Sources/KyberneticsPlugin.swift))
  opens Settings, and does the clipboard and the share sheet.
- **Not used any more:** the Bonjour browser in the Swift plugin, the Rust discovery
  (`discovery.rs`) and the `--autotest` launch argument. Since 1.24 a screen is found by its own
  Wi-Fi or its address, not by Bonjour. They're still in the code, and nothing calls them.

## Status

0.3.0, 10 December 2026:

- **Tests:** `npm test` runs 302 (79 more skip without the firmware's sources). With them, all
  381 pass, including the checks that the app and the player's C code agree:
  `KYBERNETICS_FIRMWARE=~/Desktop/Repos/esper-magician/firmware npm test` (needs `cc`).
- **In the iPhone Simulator, against a real ESP32-C3 Super Mini on 1.29.0** on home Wi-Fi:
  connect by address, its live log, sending a text design (the screen's CRC matched), Boards and
  **Find your screens** after a restart, and **Update over Wi-Fi** (the screen took 1.29.0 again
  and kept its design).
- **Not checked yet:** joining a screen's own Wi-Fi from a real iPhone (the Simulator shares the
  Mac's Wi-Fi, so it can't), the app on a real iPhone, and an automatic Simulator test (the old
  one tested the removed flows).

## Where this code came from

The website, [`0xMeePok/esper-magician`](https://github.com/0xMeePok/esper-magician), at
commit **`d1f58e7`** (9 Dec 2026, player 1.29.0). Its `src/` was taken whole, then:

- **Requests go through native HTTP** (`src/native/http.ts`) instead of the browser's `fetch`;
  `src/flash/screenWifi.ts` keeps the website's API.
- **USB is gone:** Web Serial, the flasher, Improv, the board picker, the USB update and the
  live USB controls, with their tests. Pages show only the Wi-Fi way.
- **Added:** link → Logs, **Connect by address**, and app wording ("this app", "on this device")
  where the website says "this browser" or "this site".
- **Firmware tests** that build the player's C code look for it at `KYBERNETICS_FIRMWARE`
  (`src/testFirmware.ts`) and skip without it.
- **The players** in `public/firmware/esper-1.9/` are the website's 1.29.0 builds, signatures
  included.

On top of that, here: the Swift plugin (`src-tauri/plugins/kybernetics/`), the Xcode project
(`src-tauri/gen/apple/`; edit `project.yml`, then run `xcodegen` in that folder) and
`src-tauri/Info.ios.plist` (the Local Network key, which Tauri's command-line builds merge in).
[Kybernetics for Android](https://github.com/0xMeePok/esper-magician-android) has the same Rust
side, but its `src/` is a separate copy: a change here doesn't reach it.

## Build it yourself

You need:

- **Xcode** from the App Store, with the **iOS** platform (Simulator) added.
- **Node.js 22** or newer (the scripts use Homebrew's if yours is older).
- Rust through **rustup** (<https://rustup.rs>). `rust-toolchain.toml` pins Rust 1.100.0 and
  the iOS targets; the scripts put `~/.cargo/bin` ahead of Homebrew's Rust.
- **CocoaPods** and **xcodegen** (`brew install cocoapods xcodegen`; Tauri uses both).

Then, for the Simulator:

```bash
scripts/build-ios-sim.sh
```

It installs the packages (`npm ci`), runs the tests, builds the app for the iPhone Simulator (no
signing needed) and zips it into `builds/` with its `.sha256`. `KYB_SKIP_SETUP=1` skips the
install and the tests, for a quick rebuild. For your own iPhone, `scripts/open-xcode.sh` opens
the project in Xcode with Tauri's tool running beside it (TESTING.md, part 4).

`scripts/build-ios-unsigned.sh` builds the iPhone app without signing it
(`tauri ios build --target aarch64 --no-sign`) into
`builds/Kybernetics-<version>-ios-unsigned.ipa`, for Sideloadly or AltStore to sign with your
Apple ID. The **Build iOS** workflow runs it on GitHub's Macs (TESTING.md, part 6).

## The mock screen

[`tools/mock-screen/mock_screen.py`](tools/mock-screen/mock_screen.py) stands in for a screen
running player 1.29.0 (Python 3, nothing else; `npm run mock`). It answers `/info`, `/log`,
`/serial`, `/media`, `/update`, `/network` and `/screens` the way the player does, checks every
send's CRC, and shows the last picture at `http://127.0.0.1/mock`. The Simulator shares your
Mac's network, so in the app you connect to it by address, `127.0.0.1`.

- `--shared` answers as a screen on a shared network (HomeWiFi) instead of to a phone on its
  own Wi-Fi, so it leaves its password out of `/info`, as a real screen does.
- `--peer IP=ESPER-NAME` adds another screen it hears there, for `GET /screens`.
- `--player 1.23.0` makes it a player from before its own Wi-Fi, which the app turns down.
- `--port`, `--code`, `--board`, `--screen`, `--kbps` (slow sends), `--save-media` (keep every
  send); `--help` lists them all.
- `curl "http://127.0.0.1/mock/fail?next=crc"` (or `size`, `drop`, `busy`) makes the next send
  fail that way, once.

## Project layout

```
src/                         the page (React 19 + TypeScript), from the website
src-tauri/                   the Rust side (Tauri 2): http.rs, files.rs (discovery.rs unused)
  plugins/kybernetics/       the Swift plugin: clipboard, share sheet, Settings (Bonjour unused)
  gen/apple/                 the Xcode project (project.yml → kybernetics.xcodeproj)
  Info.ios.plist             the Local Network key
public/firmware/esper-1.9/   the players the Update page sends, one folder per board
tools/mock-screen/           the mock screen
scripts/                     build-ios-sim.sh, build-ios-unsigned.sh, open-xcode.sh, env.sh
.github/workflows/           build-ios.yml: the builds on GitHub's Macs, started by hand
builds/                      the Simulator build and its SHA-256
```

## Licence

MIT, like the website. See [LICENSE](LICENSE).
