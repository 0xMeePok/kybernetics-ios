# Kybernetics for iPhone

The [Kybernetics](https://kybernetics.vercel.app) website as an iPhone app, in the same design
(the paper grid, DM Sans and Instrument Serif, the index / show / play / link dock, light and dark
mode). It finds your screen on your Wi-Fi, sets up its Wi-Fi, sends pictures, signs and games to
it, and shows its log. **Everything is over Wi-Fi: there is no USB at all.** Installing or
updating a screen's player stays on the website, over USB.

It is the same app as [Kybernetics for Android](https://github.com/0xMeePok/esper-magician-android)
(same page code in `src/`, same Rust in `src-tauri/src/`), plus a small Swift plugin for the
things iOS does its own way.

- **Builds:** `builds/Kybernetics-<version>-ios-simulator.zip`, for the iPhone Simulator on an
  Apple silicon Mac, and `Kybernetics-<version>-ios-unsigned.ipa`, for a real iPhone once a
  sideloading tool has signed it. Building needs Xcode: on a Mac (TESTING.md, part 1), or on
  GitHub's Macs with the **Build iOS** workflow (TESTING.md, part 6). The **Test iOS in the
  Simulator** workflow tests it there in the iPhone Simulator (part 7).
- **On your own iPhone, with a free Apple ID:** from a Mac with Xcode (TESTING.md, part 4), or
  from Windows with Sideloadly and the workflow's `.ipa` (TESTING.md, part 6). Either way the
  app lasts 7 days, then you install it again.
- iOS 15 or newer. Bundle identifier `io.github.kybernetics`.

## Your screen's player decides what it can take

The app talks to the player (the screen's firmware) through its Wi-Fi web server. On the
website, players from **1.6.1 on are built with Wi-Fi off**: the radio is used for the Link
between boards instead, and the two can't be on together. A player built with Wi-Fi on
(`CONFIG_ESPER_WIFI=y`) has the Link off.

| What you send | Needs a player built with Wi-Fi, version |
| --- | --- |
| Pictures and GIFs, the callout | any (1.0.0 on) |
| Text designs (signs) | 1.6.0 or newer |
| Shot counter | 1.7.0 or newer |
| Forehead | 1.13.0 or newer, on a board with the gyro |
| Spin the Bottle | 1.17.0 or newer, on a board with the gyro |

The app reads the player's version (`GET /info`) before every send and, if it's too old, says
so instead of sending. Your test screen (`esper-49f5c0`) runs **1.4.0**, so today it takes
pictures, GIFs and the callout. For the rest it needs a newer player built with Wi-Fi on. The
website doesn't publish one, so [`firmware/`](firmware/) has the website's newest player, 1.23.0,
built with Wi-Fi on for each board it builds for (the 38-pin and 30-pin DevKits and the ESP32-C3
Super Mini). Installing one takes USB, from a computer; `firmware/README.md` says how.

## What it does

The website's pages, over Wi-Fi:

- **index:** the home page with the keychain, the slides and the cards.
- **show → Pictures:** your uploads (kept on the phone), crop and turn, compression with
  MozJPEG (jSquash) for pictures and gifuct-js + gifenc for GIFs.
- **show → Screens:** the callout (your name, a short description and a QR code).
- **show → Text:** sign designs, drawn by the screen itself.
- **play → Shots, Forehead, Bottle:** the shot counter, the guessing game and Spin the Bottle.
- **Brightness** on every page that sends.
- **Send to several screens at once:** tick more than one under **Send to** on any page, and the
  app sends to each over Wi-Fi in turn.

And three pages where the website has Boards and Proximity, under **link**:

- **link → screen:** find your screen by **Bonjour** (the app lists the screens on your Wi-Fi by
  itself), by its Wi-Fi name (`ESPER-49F5C0`), its `.local` name, an IP address, or a `?screen=`
  link. Each is checked with `GET /info` before it's used.
- **link → setup:** set up a screen's Wi-Fi from its `ESPER-XXXXXX` hotspot (`GET /scan`,
  `POST /wifi`, `GET /status`). You join the hotspot yourself in **Settings → Wi-Fi**: joining
  it from inside the app needs Apple's Hotspot Configuration capability, which a free Apple ID
  can't use.
- **link → logs:** the screen's own log (`GET /log` every second), **What the screen reported**,
  and the **App log**. Copy, Export (to **Files → On My iPhone → Kybernetics**) and Share (the
  share sheet) for both.

### Left out, because they need USB

- **Installing or updating a player**, and the board picker.
- **The digital clock:** the screen only learns the time over USB, or from a board linked to it
  over USB. Sent over Wi-Fi it would wait for the time for ever.
- **Proximity** and **Boards**: they work through the radio Link between boards, which is off in
  a player built with Wi-Fi, and pairing a C3 with a DevKit is done over USB. Sending to several
  boards through a hub is replaced by sending to each screen over Wi-Fi.
- **Live controls over USB** (changing a shot counter or spinning the bottle while the board is
  plugged in). Over Wi-Fi the app sends the game, and the screen's button and gyro play it.

### iOS specifics

- **Local Network.** iOS asks once whether Kybernetics may "find and connect to devices on your
  local network". Allow it: Bonjour and every request to the screen need it. If you said no,
  turn it on in **Settings → Privacy & Security → Local Network**; the app says so when Bonjour is
  blocked.
- **Bonjour** goes through Apple's `NWBrowser`, in the app's Swift plugin
  ([`src-tauri/plugins/kybernetics/ios/Sources/KyberneticsPlugin.swift`](src-tauri/plugins/kybernetics/ios/Sources/KyberneticsPlugin.swift)),
  allowed by `NSBonjourServices` (`_http._tcp`) in Info.plist. Raw multicast, as the Android app
  uses, needs an entitlement Apple must grant. NWBrowser gives a service's address but not its
  host name, so the app gets the `esper-xxxxxx` name from `GET /info`.
- **Native HTTP:** requests go through the app's Rust code, as on Android, so there are no
  https-to-http or CORS blocks.
- The plugin also does the clipboard, the share sheet and **Open Settings** (the app's own page
  in Settings; iOS doesn't let an app open the Wi-Fi page).

## Status

Everything up to building the app is done and checked on this Mac without Xcode: the page code
and its tests (the same 275 as on Android), the Xcode project (made by `tauri ios init`), and
the Swift plugin, type-checked against Tauri's own Swift code. Building the app needs Xcode, so
the Simulator build and its Release come once Xcode is installed (TESTING.md, part 1).

On 5 December 2026 the work moved to a Windows PC and that Mac's build tools were removed
([Kybernetics for Android's WINDOWS.md](https://github.com/0xMeePok/esper-magician-android/blob/main/WINDOWS.md)
has the hand-over). Xcode only runs on macOS, so since 6 December the **Build iOS** workflow
(`.github/workflows/build-ios.yml`) builds the app on GitHub's Macs instead: the unsigned iPhone
`.ipa` always, the Simulator app when asked, and **Test iOS in the Simulator** tests it there.
Both are started by hand; they cost nothing, since this repo is public.

## Where this code came from

The same as the Android app: the website,
[`0xMeePok/kybernetics`](https://github.com/0xMeePok/kybernetics), at commit **`3d72f51`**
(4 Dec 2026), with USB and the Link removed and the app's own pages added. The Android repo's
README lists every change. On top of that, here:

- `src-tauri/plugins/kybernetics/`: the Swift plugin (`browse_start`, `browse_stop`,
  `copy_text`, `share_text`, `open_settings`).
- `src-tauri/gen/apple/`: the Xcode project. `project.yml` is what to edit (then run `xcodegen`
  in that folder): it carries the Local Network and Bonjour keys, and puts Homebrew's Node and
  rustup's Rust on the PATH of the "Build Rust Code" step, because Xcode doesn't see your
  Terminal's PATH.
- `src-tauri/Info.ios.plist`: the same keys, which Tauri's command-line builds merge in.

Keep `src/` the same as in the Android repo.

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

It runs the tests, builds the app for the iPhone Simulator (no signing needed) and zips it into
`builds/` with its `.sha256`. For your own iPhone, `scripts/open-xcode.sh` opens the project in
Xcode with Tauri's tool running beside it (TESTING.md, part 4).

`scripts/build-ios-unsigned.sh` builds the iPhone app without signing it
(`tauri ios build --target aarch64 --no-sign`) into
`builds/Kybernetics-<version>-ios-unsigned.ipa`, for Sideloadly or AltStore to sign with your
Apple ID. The **Build iOS** workflow runs it on GitHub's Macs (TESTING.md, part 6).

## The mock screen and the smoke test

[`tools/mock-screen/mock_screen.py`](tools/mock-screen/mock_screen.py) stands in for a screen
(Python 3, nothing else). The Simulator shares your Mac's network, so the mock is at
`127.0.0.1` there, and Bonjour finds it.

The app can press its own buttons for a quick check of a build (it does nothing unless asked):

```bash
xcrun simctl launch booted io.github.kybernetics --autotest '{"screen":"127.0.0.1","send":["callout","text","shots"]}'
```

Its `autotest: …` lines are in the App log, and in the Mac's log stream (TESTING.md).

`scripts/simulator-test.sh` does the whole check in one command: it starts three mocks (a
1.23.0 screen, one in set-up mode, a 1.4.0 player), boots an iPhone Simulator, installs the
Simulator app and runs the autotest twice, expecting 0 problems against the 1.23.0 mock and
exactly the four "too old" refusals against the 1.4.0 one. There's no iPhone Simulator for
Windows, so without a Mac the **Test iOS in the Simulator** workflow
(`.github/workflows/test-ios-simulator.yml`) runs it on GitHub's Macs (TESTING.md, part 7).

## Project layout

```
src/                         the page (React 19 + TypeScript), the same as the Android app's
src-tauri/                   the Rust side (Tauri 2): http.rs, discovery.rs, files.rs
  plugins/kybernetics/       the Swift plugin: Bonjour (NWBrowser), clipboard, share sheet, Settings
  gen/apple/                 the Xcode project (project.yml → kybernetics.xcodeproj)
  Info.ios.plist             Local Network and Bonjour keys
tools/mock-screen/           the mock screen
scripts/                     build-ios-sim.sh, build-ios-unsigned.sh, simulator-test.sh, open-xcode.sh, env.sh
.github/workflows/           build-ios.yml (the builds) and test-ios-simulator.yml (the Simulator
                             test) on GitHub's Macs, started by hand
builds/                      the Simulator build and its SHA-256
```

## Licence

MIT, like the website. See [LICENSE](LICENSE).
