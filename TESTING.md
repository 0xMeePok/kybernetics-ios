# Testing Kybernetics for iPhone

This walks you through testing the app on your Mac in the **iPhone Simulator**, against a
**mock screen** that runs on your Mac, then on **your own iPhone** with a free Apple ID, and with
your real screen.

Your screen's display is dark, so don't judge by the glass. Judge by what the app shows: the
screen's answers (`/info`), its log, the CRC check, and **What the screen reported** under
link → logs. The mock screen also saves every picture it receives so you can look at it.

## What you need

- This Mac (Apple silicon), with about **25 GB free** for Xcode and the iOS Simulator.
- An **Apple ID** (the one you use for the App Store is fine). No paid developer account.
- Python 3, for the mock screen (macOS has it).
- This repo on your Mac: `~/Desktop/Repos/kybernetics-ios`.
- For part 4: your iPhone and its cable. The cable only puts the app on the phone; the app
  itself never uses USB.

## 1. Install Xcode (once)

Everything that builds or runs an iPhone app needs Xcode, Apple's developer app. It's free.

1. **Make room.** Xcode plus the iOS Simulator take roughly 20 GB, and this Mac had about 29 GB
   free on 5 December. These two folders are only build leftovers (the apps rebuild them when
   needed) and free about 5 GB:

   ```bash
   rm -rf ~/Desktop/Repos/esper-magician-android/src-tauri/target ~/Desktop/Repos/esper-magician-macos/src-tauri/target
   ```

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
player built with Wi-Fi on (README, "Your screen's player decides what it can take").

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
