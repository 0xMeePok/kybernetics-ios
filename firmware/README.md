# Players with Wi-Fi on

The app only talks to a screen over Wi-Fi, but the players the website installs have had
Wi-Fi off since 1.6.1 (their radio runs the Link between boards instead). So the app can't
reach a screen running any of them. This folder has the website's newest player, **1.23.0**,
built with Wi-Fi on for each board the website builds for:

| Folder | Board | Chip | Player |
| --- | --- | --- | --- |
| `esper-1.9-wifi/devkit-38/` | ESP32 DevKit 38-pin (BLK on GPIO 32) | ESP32 | 939,744 bytes |
| `esper-1.9-wifi/devkit-30/` | ESP32 DevKit 30-pin USB-C (BLK on GPIO 17) | ESP32 | 939,744 bytes |
| `esper-1.9-wifi/c3-mini/` | ESP32-C3 Super Mini (BLK on GPIO 5) | ESP32-C3 | 982,160 bytes |

Each folder has the bootloader, partition table, `ota_data_initial.bin` and the player, and a
`manifest.json` in the website's format (each file's offset, size and SHA-256), marked
`"wifi": true` with the commit and ESP-IDF it was built from. `SHA256SUMS` lists every file
(`sha256sum -c SHA256SUMS` on a Mac or Linux).

Install the build for the board you have. A build for another board never switches the
backlight on, and the screen looks dead.

## What's different from the website's 1.23.0

The same source, [0xMeePok/kybernetics](https://github.com/0xMeePok/kybernetics) at **3d72f51**
(4 December 2026, the website's newest), built with the same ESP-IDF (**v6.1**) and the website's
own settings for each board (`firmware/sdkconfig.defaults` and `sdkconfig.board.<board>`), plus:

- **Wi-Fi on** ([`sdkconfig.wifi`](sdkconfig.wifi)). The screen joins your Wi-Fi and is found as
  `esper-xxxxxx.local` and by Bonjour. It takes pictures, signs and games over Wi-Fi
  (`POST /media`) and keeps its log for `GET /log`. With no Wi-Fi saved, or one it can't reach
  for a while, it opens the `ESPER-XXXXXX` set-up hotspot, which the app's **link → setup** page
  uses.
- **The Link off**, as the website's own settings do whenever Wi-Fi is on (both need the one
  radio). So there's no Proximity, no running several screens from one, and no passing
  pictures or players between boards by radio. The website's Boards and Proximity pages won't
  find this screen.
- **One bigger slot for the player** ([`partitions.wifi.csv`](partitions.wifi.csv)). With Wi-Fi on,
  the player doesn't fit the website's two 896 KB slots: 918 KB on a DevKit, 959 KB on the C3. So
  it gets one 1.75 MB slot where those two were. The pictures stay where they are on the website's
  layout, at `0x1D0000` with 2.19 MB, so the app's and the website's picture sizes still hold. With
  one slot, a new version can't be written beside the running one. Nothing does that with Wi-Fi on
  anyway, since only the Link did. (The website's firmware README says only the C3 is too big
  with Wi-Fi on; at 1.23.0 the DevKits are too, by 22 KB.)

Everything else is the website's 1.23.0: pictures, GIFs, text designs, the shot counter,
Forehead, Spin the Bottle, the clock, the button and the gyro.

## Installing one

It takes USB, from a computer. The app can't do it: it has no USB, and a player can't take a
new player over Wi-Fi. The website only installs its own builds, so use **esptool**,
Espressif's flashing tool:

1. Get esptool: `python -m pip install esptool`. On the Windows PC, ESP-IDF's Python already has
   it (esptool 5.7):
   `E:\dev\.espressif\python_env\idf6.1_py3.11_env\Scripts\python.exe -m esptool`.
2. Plug the board in and find its port. On Windows, look in Device Manager → Ports (COM & LPT):
   `Silicon Labs CP210x` for the 38-pin DevKit, `USB-SERIAL CH340` for the 30-pin one, and
   `USB Serial Device` for the C3. On a Mac it's `/dev/cu.usbserial-…`, or `/dev/cu.usbmodem…`
   for the C3.
3. In the board's folder here, with your port in place of `COM5`:

   DevKit, 38-pin or 30-pin:

   ```powershell
   python -m esptool --chip esp32 --port COM5 write-flash 0x1000 bootloader.bin 0x8000 partition-table.bin 0xe000 ota_data_initial.bin 0x10000 esper_player.bin
   ```

   ESP32-C3 Super Mini (its bootloader goes at 0, not 0x1000):

   ```powershell
   python -m esptool --chip esp32c3 --port COM5 write-flash 0x0 bootloader.bin 0x8000 partition-table.bin 0xe000 ota_data_initial.bin 0x10000 esper_player.bin
   ```

   esptool older than 5 spells it `write_flash`. If it can't connect to a DevKit, hold **BOOT**,
   tap **EN**, release **BOOT** and try again. If it can't connect to a C3, hold **BOOT** while
   plugging it in.
4. The screen restarts with the new player. Pictures already on it stay, and so do its saved
   settings, because only the start of the flash is written. A screen that had an older player
   with Wi-Fi (like `esper-49f5c0`'s 1.4.0) should still have its Wi-Fi details, kept by ESP-IDF's
   Wi-Fi driver, and join that Wi-Fi again. Otherwise it opens its `ESPER-XXXXXX` hotspot: give it
   your Wi-Fi from the app's **link → setup** page, and from then on the app finds it on your
   Wi-Fi.

To go back to the website's player, install it from the website as usual. That puts the
website's layout back too.

## Checked, and not

- Built on the Windows PC with ESP-IDF v6.1, the version the website's players were built with.
- The same setup rebuilds the website's own 1.23.0 player. Built with the website's settings
  (Wi-Fi off) for the 30-pin DevKit, it matched the published file in every byte except 78: the
  build's version label (`60001cd-dirty` there, `3d72f51` here), the ELF hash and the image's
  checksums. The bootloader, partition table and `ota_data_initial.bin` matched exactly.
- These builds' bootloaders and `ota_data_initial.bin` are byte for byte the website's, for all
  three boards. The partition table reads back as the layout above.
- In each player: Wi-Fi on and the Link off (in its settings, and its strings: the Wi-Fi routes
  `/info`, `/media`, `/log`, `/setup`, `/scan`, `/status` are in, and the "Wi-Fi off" and Link
  lines aren't), its own board, and player 1.23.0.
- **None of these has run on a board yet.** The website's firmware README says Wi-Fi and the C3
  build haven't run on hardware either. The apps are tested against the mock screen, which
  answers as a 1.23.0 player with Wi-Fi does.

## Building them again

On Windows, with ESP-IDF v6.1 and a checkout of the website (the top of the script says how):

```powershell
powershell -ExecutionPolicy Bypass -File firmware\build-wifi-players.ps1
```

It builds all three, rewrites `esper-1.9-wifi\` and `SHA256SUMS`, and leaves the website
checkout as it was. Keep this folder the same in the Android and iPhone repos.
