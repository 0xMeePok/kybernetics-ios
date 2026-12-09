# Testing Kybernetics for iPhone

This walks you through testing the app on your Mac in the **iPhone Simulator**, against a
**mock screen** that runs on your Mac, then on **your own iPhone** with a free Apple ID, and with
a real screen on player **1.29.0**.

**No Mac?** Skip to [part 6](#6-without-a-mac-build-on-github-install-from-windows): GitHub's
Macs build the app, and a Windows sideloading tool signs it with your free Apple ID and puts it
on your iPhone, where you test it by hand.

Judge by what the app shows as well as by the glass: the screen's answers (`/info`), its log
under **link → Logs**, and **What the screen reported** after each send (the screen's CRC
against the app's). The mock screen shows the last picture it received at
`http://127.0.0.1/mock`.

## What you need

- This Mac (Apple silicon), with about **25 GB free** for Xcode and the iOS Simulator.
- An **Apple ID** (the one you use for the App Store is fine). No paid developer account.
- Python 3, for the mock screen (macOS has it).
- This repo on your Mac, at `~/Desktop/Repos/kybernetics-ios`:
  `git clone https://github.com/0xMeePok/kybernetics-ios.git ~/Desktop/Repos/kybernetics-ios`.
- For the firmware checks in the tests: the website repo, at `~/Desktop/Repos/esper-magician`.
- For part 4: your iPhone and its cable. The cable only puts the app on the phone; the app
  itself never uses USB.

## 1. Install Xcode (once)

Everything that builds or runs an iPhone app needs Xcode, Apple's developer app. It's free.

1. **Make room.** Xcode plus the iOS Simulator take roughly 20 GB, and building needs a few more.
   Check under **Apple menu → System Settings → General → Storage**.
2. Open the **App Store**, search for **Xcode**, and click **Get** (sign in with your Apple ID if
   it asks). The download is large; leave it running.
3. Open **Xcode** from Applications once it's installed. Agree to the licence (it asks for your
   Mac password). When it asks which platforms you want, tick **iOS** and click **Download &
   Install**: that is the iOS Simulator. (Missed it? **Xcode → Settings → Components**, then
   **Get** next to the latest iOS.)
4. In **Terminal**, point the command-line tools at Xcode (it asks for your Mac password):

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   ```

## 2. Build the Simulator app

```bash
cd ~/Desktop/Repos/kybernetics-ios
```

```bash
scripts/build-ios-sim.sh
```

The first build takes several minutes. It runs the tests, builds the app for the Simulator (no
signing or Apple ID involved) and ends by printing the path of
`builds/Kybernetics-0.3.0-ios-simulator.zip` and its SHA-256.

The tests that check the app against the player's own C code need the website's firmware
sources, and skip without them. To run every test (381):

```bash
KYBERNETICS_FIRMWARE=~/Desktop/Repos/esper-magician/firmware npm test
```

## 3. Test in the Simulator

**Start the mock screens**

1. In **Terminal**:

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && python3 tools/mock-screen/mock_screen.py
   ```

   It answers like a screen running player **1.29.0** on port 80, as if your phone were on its
   own Wi-Fi (`ESPER-4D4F43`). Leave the window open; **Ctrl+C** stops it.

2. For the old-player test, in a **new Terminal window**, a player from before its own Wi-Fi:

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && python3 tools/mock-screen/mock_screen.py --player 1.23.0 --port 8082 --code c0ffee
   ```

The Simulator shares your Mac's network, so it can't join a screen's own Wi-Fi (that's part 5,
on a real iPhone). In the app, you reach the mocks by address.

**Install the app in the Simulator**

1. Open the Simulator: in Xcode, **Xcode → Open Developer Tool → Simulator**. An iPhone starts up.
2. Double-click `Kybernetics-0.3.0-ios-simulator.zip` in Finder (in the repo's `builds` folder)
   to get **Kybernetics.app**.
3. Drag **Kybernetics.app** onto the Simulator's iPhone screen. Its icon (a red star on graph
   paper) appears on the home screen. Or in Terminal:

   ```bash
   xcrun simctl install booted ~/Desktop/Repos/kybernetics-ios/src-tauri/gen/apple/build/arm64-sim/Kybernetics.app
   ```

4. Tap **Kybernetics**. If iOS asks to find devices on your local network, tap **Allow** (the
   Simulator may not ask; a real iPhone does).

**Feature checklist**

The dock at the bottom has **index**, **show**, **play** and **link**; each page has its own
tabs under the title.

- [ ] **The design:** the home page looks like <https://kybernetics.vercel.app> on a phone: the
      red star, the keychain, the slides and the cards. **Dark mode** switches and stays after
      you quit and reopen the app.
- [ ] **link → Logs:** open **On another network? Connect by address**, type `127.0.0.1:8082`
      and **Connect**: "Your screen's firmware is too old to use over Wi-Fi…" (1.24.0 or newer).
- [ ] Type `127.0.0.1` and **Connect**: **Your screen's log** fills, live. The page doesn't
      zoom in when you tap the field, and doesn't scroll sideways.
- [ ] **show → Pictures:** **Upload a picture or GIF** opens the photo picker (drag a picture
      from Finder onto the Simulator first to put it in Photos). Crop, set **Brightness**, then
      **Send over Wi-Fi**: a progress bar, then "Done". The mock's window shows `POST /media` and
      `CRC 0x… OK`; `http://127.0.0.1/mock` in Safari on the Mac shows the picture. **What the
      screen reported** says "Picture matches what this app sent".
- [ ] **show → Screens:** the clock and the callout send. **show → Text** and **play → Shots,
      Forehead, Bottle** send too; each ends with "Done".
- [ ] **link → Boards:** your screen is listed. **Find your screens** after quitting and
      reopening the app connects to it again.
- [ ] **link → Update → Update your screen:** **Get the update ready** (the player comes with
      the app; no internet needed), then **Send the update**. The mock says it took a signed
      update and restarts.
- [ ] **When things go wrong:** `curl "http://127.0.0.1/mock/fail?next=crc"` on the Mac, then
      send: the app says the picture arrived damaged. Stop the mock: the log says it isn't
      answering; start it again and it carries on.
- [ ] **App log** (link → Logs): every request with its status, size and time. **Copy**;
      **Export** ("Saved to …"; find it in the **Files** app under **On My iPhone →
      Kybernetics**); **Share** opens the share sheet.

To test a screen on a shared network, start the first mock with `--shared` (it then leaves its
own Wi-Fi's password out of `/info`, as a real screen does with a phone that isn't on it), and
add `--peer 192.168.0.99=ESPER-ABCDEF` for another screen it hears there (`GET /screens`).

There's no automatic Simulator test for 0.3.0 yet: the old `--autotest` run and
`scripts/simulator-test.sh` tested the Bonjour and hotspot set-up of the players before 1.24,
and were removed with them.

## 4. On your own iPhone, with a free Apple ID

Apps you build with a free Apple ID work for **7 days**; after that the app won't open until you
build it onto the phone again (step 6). Up to 3 such apps can be on a phone at once.

1. **Add your Apple ID to Xcode:** **Xcode → Settings → Accounts → +** → **Apple ID**, sign in.
   A "Personal Team" appears under your name.
2. **Connect the iPhone** with its cable and unlock it. Tap **Trust** when it asks whether to
   trust this computer.
3. **Turn on Developer Mode** (iOS 16 and newer): on the iPhone, **Settings → Privacy &
   Security → Developer Mode** → on, then restart the phone and confirm. (The switch only shows
   after the phone has been connected to Xcode once.)
4. **Open the project:** in Terminal,

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && scripts/open-xcode.sh
   ```

   It builds the page and opens Xcode. **Leave this Terminal window open** while you use Xcode:
   Xcode's "Build Rust Code" step asks it how to build.
5. In Xcode:
   - Click **kybernetics** at the top of the left sidebar, then the **kybernetics_iOS** target,
     then the **Signing & Capabilities** tab.
   - Tick **Automatically manage signing** and pick your **Personal Team** under **Team**.
   - If Xcode says the bundle identifier isn't available, change **Bundle Identifier** to
     something only you would use, like `io.github.yourname.kybernetics`.
   - At the top of the window, choose your iPhone as the place to run (next to
     **kybernetics_iOS**).
   - Press **▶** (Run). The first build takes several minutes.
6. **Trust yourself on the phone** (first time only): if the iPhone says "Untrusted Developer",
   open **Settings → General → VPN & Device Management**, tap your Apple ID under **Developer
   App**, and **Trust**. Then open Kybernetics.
7. When it asks to find devices on your local network, tap **Allow**.

To refresh it after 7 days, connect the phone and repeat steps 4 and 5 (press ▶ again).

## 5. Test with your real screen

A screen needs player **1.24.0 or newer** (1.29.0 is the newest). If it's older, update it once
on the Kybernetics website with a USB cable; from then on the app updates it.

**Its own Wi-Fi (a real iPhone; the Simulator can't):**

1. **Settings → Wi-Fi → ESPER-XXXXXX**, with the 12-digit password on the card (or point the
   camera at the QR code the screen shows). iOS says "No Internet Connection": stay on it.
2. In Kybernetics, **Connect**. Send a picture, a text design and each game; **What the screen
   reported** should match each time.
3. **link → Boards → Put a screen on the network**: pick your home Wi-Fi (or your phone's
   hotspot), type its password, and the screen joins it. Then switch the phone back to that
   network: the screen is reached at its new address.

**On a network you share (the iPhone or the Simulator):** **link → Logs → On another network?
Connect by address**, with the address the screen shows or says. Then:

- the live log, and a send of each kind;
- **link → Boards**: the screen and any others it hears (players 1.27.0 on); quit and reopen the
  app, then **Find your screens**;
- **link → Update**: **Send the update**. The screen restarts on the other app slot and keeps
  what it showed.

**Tested on 10 December 2026,** in the Simulator, with an ESP32-C3 Super Mini on 1.29.0 on home
Wi-Fi, by address: the live log; a text design (the screen's log said `CRC … OK` and drew it);
Boards and **Find your screens** after a restart; and the update (the C3 moved from `ota_0` to
`ota_1`, kept its design and came back at the same address). The own-Wi-Fi steps above haven't
been tried on a real iPhone yet.

## 6. Without a Mac: build on GitHub, install from Windows

Xcode only runs on macOS, but GitHub rents out Macs to run a repo's workflows (**Actions**).
This repo's workflow, `.github/workflows/build-ios.yml`, builds the iPhone app there **without
signing it**. A sideloading tool on Windows then signs it with your own free Apple ID and
installs it, like Xcode does in part 4. The same limits apply: the app works for **7 days**, then
you install it again, and up to 3 such apps can be on a phone at once.

**It costs nothing:** this repo is public, and GitHub runs public repos' workflows free, Macs
included. (In a private repo each Mac minute would count as 10 of the account's monthly Actions
minutes.) Actions do stop when the GitHub account has a billing problem, public repos included:
a run that says "the job was not started because your account is locked due to a billing issue"
needs **Settings → Billing and plans** sorted out first. A first build takes roughly 20 to 30
minutes; later ones are faster because the Rust build is cached. The workflow only runs when you
start it.

### Build it on GitHub

1. On GitHub, open the repo's **Actions** tab, pick **Build iOS** on the left, click **Run
   workflow**, leave **Also build the iPhone Simulator app** unticked, and **Run workflow**. Or
   from PowerShell:

   ```powershell
   gh workflow run build-ios.yml --repo 0xMeePok/kybernetics-ios
   ```

2. When the run has a green tick, open it and download the artifact
   **kybernetics-ios-…** at the bottom (a zip), or from PowerShell, into a new folder:

   ```powershell
   gh run download --repo 0xMeePok/kybernetics-ios --dir E:\dev\downloads\kybernetics-ios
   ```

   Inside is `Kybernetics-0.3.0-ios-unsigned.ipa` and its `.sha256`. Check the file is the one
   the run made (the two values must match):

   ```powershell
   Get-FileHash E:\dev\downloads\kybernetics-ios\*\Kybernetics-0.3.0-ios-unsigned.ipa; Get-Content E:\dev\downloads\kybernetics-ios\*\Kybernetics-0.3.0-ios-unsigned.ipa.sha256
   ```

   The run's log ("Build the unsigned iPhone app") also prints the app's bundle identifier,
   version and Local Network text, and "signature: none": an unsigned app is expected here.

### Put it on your iPhone with Sideloadly

[Sideloadly](https://sideloadly.io) is a free Windows (and Mac) tool that does what Xcode's
**Run** does: it signs the app with your Apple ID and installs it. (AltStore's AltServer for
Windows works too; the steps are similar.) Both are third-party tools, not Apple's: you type your
Apple ID into them yourself. Some people make a second Apple ID just for this.

1. Install what Sideloadly's download page asks for on Windows (Apple's **iTunes** and
   **iCloud**; it says which versions), then Sideloadly itself.
2. **Connect the iPhone** to the PC with its cable, unlock it, and tap **Trust**. The cable only
   puts the app on the phone; the app itself never uses USB. To install over Wi-Fi from then on,
   tick **Sync with this iPhone over Wi-Fi** in iTunes once while the cable is in.
3. In Sideloadly, drag `Kybernetics-0.3.0-ios-unsigned.ipa` onto the window, pick your iPhone,
   type your Apple ID, and click **Start**. It asks for your Apple ID password and, if you have
   two-factor authentication, the code Apple sends to your devices.
4. **Turn on Developer Mode** (iOS 16 and newer): **Settings → Privacy & Security → Developer
   Mode** → on, restart the phone and confirm.
5. **Trust yourself:** **Settings → General → VPN & Device Management**, tap your Apple ID under
   **Developer App**, and **Trust**.
6. Open **Kybernetics**. When it asks to find devices on your local network, tap **Allow**.

After 7 days the app stops opening: install the same `.ipa` again with Sideloadly (step 3).

### Test on the iPhone, with the mock screen on the PC

The checklist in part 3 works on the iPhone too, with the mock screens running on the Windows
PC instead of a Mac. The phone and the PC must be on the same Wi-Fi.

1. In the repo folder on the PC, start the mocks (Windows Firewall asks about Python: allow it
   on **private** networks):

   ```powershell
   python tools\mock-screen\mock_screen.py --save-media test-results\iphone\media
   ```

   ```powershell
   python tools\mock-screen\mock_screen.py --player 1.23.0 --port 8082 --code c0ffee
   ```

   The first one prints the PC's address on your Wi-Fi, for example `192.168.0.23`.
   (`--save-media` keeps every send the iPhone makes, whole.)
2. Go through the checklist in part 3 with the **PC's address** wherever it says `127.0.0.1`
   (`192.168.0.23`, `192.168.0.23:8082`), and open `http://127.0.0.1/mock` on the PC to see the
   last picture.
