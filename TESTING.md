# Testing Kybernetics for iPhone

This walks you through testing the app on your Mac in the **iPhone Simulator**, against a
**mock screen** that runs on your Mac, then on **your own iPhone** with a free Apple ID, and with
your real screen.

**No Mac?** Skip to [part 6](#6-without-a-mac-build-on-github-install-from-windows): GitHub's
Macs build the app, and a Windows sideloading tool signs it with your free Apple ID and puts it
on your iPhone, where you test it by hand. [Part 7](#7-without-a-mac-the-simulator-on-githubs-macs)
runs the automatic test in the iPhone Simulator on GitHub's Macs.

Your screen's display is dark, so don't judge by the glass. Judge by what the app shows: the
screen's answers (`/info`), its log, the CRC check, and **What the screen reported** under
link → logs. The mock screen also saves every picture it receives so you can look at it.

## What you need

- This Mac (Apple silicon), with about **25 GB free** for Xcode and the iOS Simulator.
- An **Apple ID** (the one you use for the App Store is fine). No paid developer account.
- Python 3, for the mock screen (macOS has it).
- This repo on your Mac, at `~/Desktop/Repos/kybernetics-ios`:
  `git clone https://github.com/0xMeePok/kybernetics-ios.git ~/Desktop/Repos/kybernetics-ios`.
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

If the repo's Releases page already has `Kybernetics-0.2.0-ios-simulator.zip`, you can use that
and skip to part 3. To build it yourself:

```bash
cd ~/Desktop/Repos/kybernetics-ios
```

```bash
scripts/build-ios-sim.sh
```

The first build takes several minutes. It runs the tests, builds the app for the Simulator (no
signing or Apple ID involved) and ends by printing the path of
`builds/Kybernetics-0.2.0-ios-simulator.zip` and its SHA-256.

## 3. Test in the Simulator

**Start the mock screens**

1. In **Terminal**:

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && python3 tools/mock-screen/mock_screen.py
   ```

   It answers like a screen running player **1.23.0 built with Wi-Fi** on port 80. The
   Simulator shares your Mac's network, so the mock is at **`127.0.0.1`** there, and Bonjour
   finds it. Leave the window open; **Ctrl+C** stops it.

2. For the Wi-Fi set-up tests, in a **new Terminal window**:

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && python3 tools/mock-screen/mock_screen.py --mode hotspot --port 8081 --code 5e7a90 --no-mdns
   ```

   Its made-up networks: **HomeWiFi** (password `esper1234`), **CoffeeShop** (open),
   **Neighbour**, **Silent** (never answers) and **FarAway** (out of range). Once it has joined
   a network it stays joined: Ctrl+C and start it again to repeat the set-up tests.

3. For the old-player and several-screens tests, a mock with your real screen's player,
   **1.4.0**, in another window:

   ```bash
   cd ~/Desktop/Repos/kybernetics-ios && python3 tools/mock-screen/mock_screen.py --player 1.4.0 --port 8082 --code c0ffee --no-mdns
   ```

**Install the app in the Simulator**

1. Open the Simulator: in Xcode, **Xcode → Open Developer Tool → Simulator**. An iPhone starts up.
2. Double-click `Kybernetics-0.2.0-ios-simulator.zip` in Finder (in the repo's `builds` folder,
   or your Downloads) to get **Kybernetics.app**.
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
- [ ] **link → screen:** **Screens on this network** lists `ESPER screen (mock)` with a ✓ and
      "ESPER player 1.23.0, 170×320"; its name `esper-4d4f43.local` appears once the app has
      asked it (`GET /info`). Other `_http._tcp` devices (printers) appear under "Not screens".
- [ ] **Use this screen**, or type `127.0.0.1` into **Your screen on Wi-Fi** and tap
      **Connect**: it shows the player, name, size and picture space. `10.255.255.1` (nothing
      there) says it couldn't reach a screen, and why.
- [ ] Connect to `127.0.0.1:8082` too, then use `127.0.0.1` again: **Screens you've used**
      lists `esper-4d4f43` and `esper-c0ffee`.
- [ ] **show → Pictures:** **Upload a picture or GIF** opens the photo picker (drag a picture
      from Finder onto the Simulator first to put it in Photos). Crop, set **Brightness**, then
      **Send over Wi-Fi**: a progress bar, then "Done. Your screen is showing it now." The mock's
      window shows `POST /media` and `CRC 0x… OK`; `http://127.0.0.1/mock` in Safari on the Mac
      shows the picture.
- [ ] **show → Screens:** only **Callout** (the website's digital clock needs USB for its time).
      Type a name and send it.
- [ ] **show → Text**, **play → Shots, Forehead, Bottle:** send each; each ends with "Done".
- [ ] **An old player:** use `esper-c0ffee` (the 1.4.0 mock). Pictures and the callout send;
      Text, Shots, Forehead and Bottle say "Your screen's player (1.4.0) is too old for …" and
      send nothing. Use `esper-4d4f43` again afterwards.
- [ ] **Several screens:** under **Send to**, tick both screens: the button reads **Send to 2
      screens**, and the result says "Done. esper-4d4f43, esper-c0ffee are showing it now."
- [ ] **link → logs:** the screen's log updates every second; **What the screen reported** has
      its ticks; the **App log** lists every request. **Copy**; **Export** ("Saved to …"; find it
      in the **Files** app under **On My iPhone → Kybernetics**); **Share** opens the share sheet.
- [ ] **When things go wrong:** `curl "http://127.0.0.1/mock/fail?next=crc"` on the Mac, then
      send: "The picture arrived damaged. Try again." Stop the first mock: the log says it isn't
      answering and keeps trying every 5 seconds; start it again and it carries on.
- [ ] **link → setup** with the set-up mock: set **Screen's set-up address** to
      `127.0.0.1:8081`, **Check set-up mode** ("ESPER-5E7A90 is in set-up mode."), **Find
      networks**, try HomeWiFi with a wrong password, then with `esper1234`: "Your screen is on
      HomeWiFi at http://…:8081/". **Open Settings** opens the app's page in Settings.

**Automatic smoke test (optional)**

With the first two mocks running, watch the app's log in one Terminal window:

```bash
xcrun simctl spawn booted log stream --level info --predicate 'subsystem == "io.github.kybernetics"' | grep autotest
```

and start the test from another:

```bash
xcrun simctl launch --terminate-running-process booted io.github.kybernetics --autotest '{"discovery":8,"screen":"127.0.0.1","send":["callout","upload","gif","text","shots","forehead","bottle"],"brightness":60,"setup":"127.0.0.1:8081","exportLogs":true}'
```

Each send says "the screen's log reports the same CRC", and it ends with
`autotest: finished with 0 problems`.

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

Your test screen is `esper-49f5c0` (`ESPER-49F5C0`), at `192.168.0.16` on your home Wi-Fi, with
player **1.4.0**: it takes pictures, GIFs and the callout. Text designs and games need a newer
player built with Wi-Fi on (README, "Your screen's player decides what it can take"):
[`firmware/`](firmware/) has 1.23.0 built that way for each board, installed over USB from a
computer. The ESP32-C3 Super Mini one runs on a real C3 (the USB test below); the two DevKit
ones haven't run on a board yet, so their first install is also their first test.

**On your Wi-Fi:** with the iPhone (or the Simulator) on your home Wi-Fi, the screen should
appear under **Screens on this network**; if not, type `192.168.0.16`. Send a picture and check
the log and **What the screen reported**: the display stays dark because it's broken.

**The hotspot set-up:** the screen opens its own Wi-Fi, `ESPER-49F5C0` (no password), when it
has no Wi-Fi saved or after 6 failed tries on the saved one. Without a USB cable, switch off your
router's 2.4 GHz Wi-Fi for a minute (if your router allows it), or take the screen out of range;
within about 20 seconds it opens the hotspot. Switch the router back on. Then on the iPhone:

1. **Settings → Wi-Fi → ESPER-49F5C0**. iOS says "No Internet Connection"; that's expected.
2. Back in Kybernetics, **link → setup**: keep the address `192.168.4.1`, **Check set-up mode**,
   **Find networks**, pick your home Wi-Fi, type its password, **Join**.
3. When it says "Your screen is on … at http://…", go back to **Settings → Wi-Fi**, join your
   home Wi-Fi again, and press **Check the screen**. The hotspot turns itself off 90 seconds
   after joining.

**From a fresh screen, every time: `scripts\usb-test.cmd` (Windows, screen on USB)**

For a Windows computer with no Wi-Fi of its own. Plug the screen in by USB (it needs a player from
[`firmware/`](firmware/)). The test sends the screen what the app sent, so it needs the app's
sends first, in a `media\` folder. Any of these gives you one (the most recent is used; or pass
`-MediaDir <folder>`):

- the iPhone with the mock screen on the PC (part 6, "Test on the iPhone, with the mock screen on
  the PC"): the first mock keeps every send in `test-results\iphone\media\`;
- the Simulator test on GitHub's Macs (part 7): its artifact has `test-results\<run>\media\`;
- the Android app's emulator test (`scripts\emulator-test.cmd` in the Android repo): the bytes
  are the same, as both apps make the same sends.

Each run of `scripts\usb-test.cmd` then:

1. backs up the screen's settings and picture, **wipes them**, restarts it and checks it acts
   like a new screen: "no Wi-Fi saved yet", its hotspot `ESPER-XXXXXX` on, the test card showing,
   and "ready for Wi-Fi details" over Improv;
2. gives it Wi-Fi details over USB. The hotspot page's Join and the USB set-up run the same
   joining code in the player, so this tests what the app's hotspot set-up makes the screen do.
   Without `-Wifi` it uses a network that doesn't exist: the join must fail cleanly with the
   hotspot staying on, and after a restart the screen must try the saved network, give up and
   reopen the hotspot (what happens away from home). With `-Wifi "Your WiFi"` it asks for the
   password, joins for real, and checks this computer reaches the screen through your router;
3. sends it everything the app sent (2 pictures, a GIF, a text design, the shot counter,
   Forehead, Spin the Bottle): over Wi-Fi exactly as the app does with `-Wifi`, else written over
   USB. The screen's log must report the same kind, size and CRC-32 and draw it;
4. tries the live USB controls: gyro, shot counter (count, drink, turn), Spin the Bottle;
5. puts the settings and picture back (`-Keep` leaves the screen as the test left it).

Results go to `test-results\<time>-usb\`: `summary.txt` and the screen's whole `serial.log`.
It needs a Python with esptool and pyserial: ESP-IDF's, or `python -m pip install esptool`.
What it can't do without Wi-Fi on the computer: open the hotspot's own web page. The app's side
of that is part 3's set-up checks against the mock, and the iPhone by hand below.

**From a fresh screen, by hand (iPhone + USB)**

1. `scripts\usb-test.cmd -Fresh` backs up the screen, wipes its settings and picture and
   restarts it. The screen shows the test card; the script prints the hotspot's name and the
   folder of the backup.
2. In a second window, `scripts\usb-test.cmd -Watch` shows the screen's log live (it doesn't
   restart the screen). Leave it running.
3. On the iPhone: **Settings → Wi-Fi → ESPER-XXXXXX** (no password; "No Internet Connection" is
   expected). In Kybernetics, **link → setup**: **Check set-up mode**, **Find networks**, pick
   your home Wi-Fi, type its password, **Join**. The log shows `joining "…"`, then
   `on Wi-Fi at http://192.168.x.x/` and `joined "…" from the setup page; hotspot off in 90 s`.
4. **Settings → Wi-Fi**, back to your home Wi-Fi, then **Check the screen** in the app. The
   screen should be listed under **Screens on this network**.
5. Send a picture, a GIF, a text design and each game. For each, the log shows
   `<kind>, <size> bytes, CRC 0x… OK` and a "drew …" line, and **What the screen reported** in
   the app shows the same CRC.
6. The computer can see it too, through the router, even on a cable: open
   `http://192.168.x.x/info` (the address from step 3) in a browser.
7. Away from home: power the screen somewhere your Wi-Fi doesn't reach (or switch the router's
   2.4 GHz Wi-Fi off). After about 30 seconds the hotspot comes back
   (`can't reach the saved Wi-Fi: opening the setup hotspot`).
8. `scripts\usb-test.cmd -Restore <folder from step 1>` puts the screen back as it was. Or run
   `-Fresh` again to repeat from scratch.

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

   Inside is `Kybernetics-0.2.0-ios-unsigned.ipa` and its `.sha256`. Check the file is the one
   the run made (the two values must match):

   ```powershell
   Get-FileHash E:\dev\downloads\kybernetics-ios\*\Kybernetics-0.2.0-ios-unsigned.ipa; Get-Content E:\dev\downloads\kybernetics-ios\*\Kybernetics-0.2.0-ios-unsigned.ipa.sha256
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
3. In Sideloadly, drag `Kybernetics-0.2.0-ios-unsigned.ipa` onto the window, pick your iPhone,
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

1. In the repo folder on the PC, start the mocks without `--bind 127.0.0.1`, so the phone can
   reach them (Windows Firewall asks about Python: allow it on **private** networks):

   ```powershell
   python tools\mock-screen\mock_screen.py --save-media test-results\iphone\media
   ```

   (`--save-media` keeps every send the iPhone makes, for the USB test in part 5.)

   ```powershell
   python tools\mock-screen\mock_screen.py --mode hotspot --port 8081 --code 5e7a90 --no-mdns
   ```

   ```powershell
   python tools\mock-screen\mock_screen.py --player 1.4.0 --port 8082 --code c0ffee --no-mdns
   ```

   The first one prints the PC's address on your Wi-Fi, for example `192.168.0.23`.
2. Go through the checklist in part 3 with the **PC's address** wherever it says `127.0.0.1`
   (`192.168.0.23`, `192.168.0.23:8081`, `192.168.0.23:8082`), and open
   `http://127.0.0.1/mock` on the PC to see the last picture. Finding the mock by Bonjour needs
   `pip install zeroconf` on the PC; without it, type the address.
3. The automatic smoke test needs the Simulator (`xcrun simctl`), so it can't run on the PC. Part 7
   runs it on GitHub's Macs instead.

## 7. Without a Mac: the Simulator on GitHub's Macs

Apple's **iPhone Simulator** is the official way to run an iPhone app without an iPhone. It's part
of Xcode, so it only runs on macOS, and Apple's licence only allows macOS on Apple hardware. So
there is no iPhone emulator to install on Windows. The nearest official route is to run it on
GitHub's Macs: the workflow `.github/workflows/test-ios-simulator.yml` builds the Simulator app,
starts the three mock screens on that Mac, boots an iPhone Simulator, installs the app and runs
the automatic smoke test twice, with `scripts/simulator-test.sh`:

- **The full run** sends all seven kinds of screen to the Wi-Fi mock (each must come back with
  "the screen's log reports the same CRC"), sets the brightness, goes through the Wi-Fi set-up
  with a wrong and then the right password, and exports the log. It must end with **0 problems**.
- **The old-player run** sends the same seven to the 1.4.0 mock: text, shots, forehead and bottle
  must each be refused as "too old", and the pictures, GIF and callout must arrive (**4
  problems**, the right answer).

The run fails if either comes out differently. It doesn't cover Bonjour (the mocks run with
`--no-mdns`), the Local Network question (the Simulator doesn't ask it), or anything you'd judge
by eye: those stay in the part 3 checklist, on a Mac or on your iPhone (part 6).

Like part 6, a run is free (this repo is public) and takes roughly 15 to 30 minutes.

1. **Actions** tab → **Test iOS in the Simulator** → **Run workflow** (the **device** box can
   stay empty: it takes the newest iPhone available). Or from PowerShell:

   ```powershell
   gh workflow run test-ios-simulator.yml --repo 0xMeePok/kybernetics-ios
   ```

2. A green tick means both runs came out right. The step **Autotest in the Simulator against
   the mock screens** shows every autotest line. Download the artifact
   **kybernetics-ios-simulator-test-…** for the details (this fetches every such artifact still
   kept, each into a folder named after its commit):

   ```powershell
   gh run download --repo 0xMeePok/kybernetics-ios --pattern "kybernetics-ios-simulator-test-*" --dir E:\dev\downloads\kybernetics-ios-sim
   ```

   In its `test-results\<time>-simulator\`: `summary.txt`, `autotest-full.txt` and
   `autotest-old-player.txt` (the autotest lines), `app-log-*.txt` (the app's own log),
   `screen-*.png` (the Simulator's screen after each run) and the mocks' logs. The Simulator app
   itself (`Kybernetics-<version>-ios-simulator.zip`) is there too, for a Mac.

On a Mac, the same script runs the same test locally after `scripts/build-ios-sim.sh`:

```bash
scripts/simulator-test.sh
```

(`KYB_DEVICE="iPhone 16 Pro" scripts/simulator-test.sh` picks a particular Simulator.)
