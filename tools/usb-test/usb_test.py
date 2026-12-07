"""Tests a real ESPER screen plugged into this computer by USB, from a fresh start every run.

    python tools/usb-test/usb_test.py [--port COM3] [--media-dir DIR] [--wifi NAME] [--keep]

Run it through scripts\\usb-test.cmd, which finds a Python with esptool 5 and pyserial (both come
with ESP-IDF; or: python -m pip install esptool) and asks for the Wi-Fi password itself.

Every run treats the screen as if it had just come out of the box:

 1. FRESH: backs up the screen's settings (NVS: its saved Wi-Fi) and picture area, wipes both,
    restarts it and checks it does what a new screen does: "no Wi-Fi saved yet", opens its setup
    hotspot ESPER-XXXXXX, shows the test card, and says over Improv it's ready for Wi-Fi details.
 2. SET-UP: gives it Wi-Fi details over USB (Improv Serial, as the website does). The hotspot's
    page (POST /wifi) and Improv both call the same join() in the player, so this runs the same
    joining code as the app's hotspot set-up; only the hotspot's web page itself needs a computer
    or phone with Wi-Fi.
      - with --wifi NAME (password in ESPER_WIFI_PASSWORD; usb-test.cmd asks for it): joins your
        real Wi-Fi, checks the screen reports its address, then reaches it from this computer
        (GET /info) through your router, wired or not;
      - without: joins a network that doesn't exist, checks it fails cleanly and keeps the hotspot
        on, then restarts it with those details saved and checks it gives up and reopens the
        hotspot (what happens away from home). Then wipes the settings again.
 3. SENDS: each send the app made in the last scripts\\emulator-test.cmd run (media\\): over Wi-Fi
    (POST /media, exactly as the app does) when step 2 joined, else written over USB into the
    picture area and the screen restarted. Either way the screen's log must report the kind, size
    and CRC-32 that were sent and draw it, with no crash or restart.
 4. LIVE CONTROLS over USB: the gyro, the shot counter (report, count, drink, turn) and Spin the
    Bottle (spin, truth).
 5. Puts the settings and picture back as they were before the run (unless --keep, which leaves
    the screen as the test left it: on your Wi-Fi if it joined, else fresh).

Everything lands in test-results/<time>-usb/: the screen's whole serial log, the backups and
summary.txt. Exit code 0 when every check passed.
"""

import argparse
import json
import os
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import serial
from serial.tools import list_ports

REPO = Path(__file__).resolve().parents[2]
NVS_AT, NVS_SIZE = 0x9000, 0x5000  # firmware/partitions.*.csv: the same on every layout
MEDIA_AT, MEDIA_SIZE = 0x1D0000, 0x230000
KINDS = {1: "JPEG", 2: "GIF", 3: "Text design", 4: "Shot counter", 5: "Clock", 6: "Proximity",
         7: "Forehead", 8: "Spin the Bottle"}
# What the player logs once it has drawn (or set up) each kind; some come before the CRC line.
DRAWN = {1: r"drew JPEG \d+x\d+", 2: r"GIF played \d+ frames", 3: r"drew design \d+x\d+",
         4: r"drew shot counter", 5: r"drew clock|needs the time", 7: r"Forehead: \d+ decks",
         8: r"Spin the Bottle: \d+ truths"}
CRASH = re.compile(r"Guru Meditation|abort\(\) was called|Backtrace:|Brownout|stack overflow", re.I)
BOOT = re.compile(r"\brst:0x")
USB_CHIPS = {0x303A: "the chip's own USB (ESP32-C3)", 0x10C4: "CP210x (38-pin DevKit)",
             0x1A86: "CH340 (30-pin DevKit)"}
ANSI = re.compile(r"\x1b\[[0-9;]*m")
FAKE_WIFI = "kybernetics-usb-test"
IMPROV_STATE, IMPROV_ERROR, IMPROV_RESULT = 0x01, 0x02, 0x04
IMPROV_STATES = {2: "ready for Wi-Fi details", 3: "joining", 4: "on Wi-Fi"}


class Results:
    def __init__(self, folder: Path):
        self.folder = folder
        self.checks: list[tuple[str, bool, str]] = []
        self.log = (folder / "serial.log").open("a", encoding="utf-8")

    def check(self, name: str, ok: bool, detail: str = "") -> bool:
        self.checks.append((name, ok, detail))
        print(f"  {'ok  ' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
        return ok

    def note(self, text: str) -> None:
        print(f"  {text}", flush=True)
        self.log.write(f"--- {text}\n")
        self.log.flush()


class Screen:
    """The screen's USB serial port: its log, the commands it takes, and resets."""

    def __init__(self, port: str, results: Results):
        self.port, self.results = port, results
        self.ser: serial.Serial | None = None
        self.pending = b""

    def open(self) -> None:
        deadline = time.monotonic() + 8
        while True:
            try:
                ser = serial.Serial()
                ser.port, ser.baudrate, ser.timeout = self.port, 115200, 0.1
                ser.dtr = False  # GPIO0 / GPIO9 high: start the player, not the ROM's download mode
                ser.rts = False
                ser.open()
                self.ser, self.pending = ser, b""
                return
            except (serial.SerialException, OSError):
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.3)

    def close(self) -> None:
        if self.ser:
            self.ser.close()
            self.ser = None

    def reset(self) -> None:
        """Restarts the chip into the player (EN low, then high)."""
        if not self.ser:
            self.open()
        self.ser.rts = True
        self.ser.dtr = self.ser.dtr  # Windows' usbser.sys only sends a new RTS along with DTR
        time.sleep(0.15)
        self.ser.rts = False
        self.ser.dtr = self.ser.dtr

    def send(self, line: str) -> None:
        self.results.log.write(f">>> {line}\n")
        self.ser.write(line.encode() + b"\n")
        self.ser.flush()

    def lines(self, until: str | None, seconds: float) -> tuple[list[str], bool]:
        """Reads log lines until one matches `until` or time runs out; returns them and whether it matched."""
        pattern = re.compile(until) if until else None
        got: list[str] = []
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            try:
                self.pending += self.ser.read(4096)
            except (serial.SerialException, OSError):
                self.close()
                self.open()
                continue
            while b"\n" in self.pending:
                raw, self.pending = self.pending.split(b"\n", 1)
                line = ANSI.sub("", raw.decode("utf-8", "replace")).rstrip("\r")
                got.append(line)
                self.results.log.write(f"{time.strftime('%H:%M:%S')} {line}\n")
                if pattern and pattern.search(line):
                    self.results.log.flush()
                    return got, True
        self.results.log.flush()
        return got, False

    def improv(self, command: int, payload: bytes = b"", until: int | None = None,
               seconds: float = 3) -> tuple[list[tuple[int, bytes]], list[str]]:
        """Sends an Improv Serial RPC; returns the Improv packets (type, data) and the log lines that
        came back. Stops early once a packet of type `until`, or an error, arrives."""
        body = b"IMPROV" + bytes([1, 0x03, len(payload) + 2, command, len(payload)]) + payload
        self.results.log.write(f">>> Improv command {command}\n")
        self.ser.write(body + bytes([sum(body) & 0xFF]) + b"\n")
        self.ser.flush()
        packets: list[tuple[int, bytes]] = []
        log: list[str] = []
        buf = self.pending
        self.pending = b""
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            buf += self.ser.read(4096)
            while (i := buf.find(b"IMPROV")) >= 0 and len(buf) >= i + 9 and len(buf) >= i + 10 + buf[i + 8]:
                log += self._text(buf[:i])
                kind, length = buf[i + 7], buf[i + 8]
                packets.append((kind, buf[i + 9:i + 9 + length]))
                buf = buf[i + 10 + length:]
            if until is not None and any(k in (until, IMPROV_ERROR) for k, _ in packets):
                break
        cut = buf.rfind(b"\n") + 1
        log += self._text(buf[:cut])
        self.pending = buf[cut:]
        return packets, log

    def _text(self, data: bytes) -> list[str]:
        out = [ANSI.sub("", l.decode("utf-8", "replace")).rstrip("\r") for l in data.split(b"\n") if l.strip()]
        for line in out:
            self.results.log.write(f"{time.strftime('%H:%M:%S')} {line}\n")
        self.results.log.flush()
        return out


def esptool(port: str, *args: str) -> None:
    """Runs esptool, leaving the chip in its flasher afterwards (the next reset starts the player)."""
    command = [sys.executable, "-m", "esptool", "--port", port, "--before", "default-reset",
               "--after", "no-reset", *args]
    done = subprocess.run(command, capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError(f"esptool {' '.join(args)} failed:\n{done.stdout[-1500:]}{done.stderr[-1500:]}")


def find_port() -> str:
    for p in list_ports.comports():
        if p.vid in USB_CHIPS:
            print(f"Screen on {p.device}: {USB_CHIPS[p.vid]}")
            return p.device
    raise SystemExit("No ESP32 found on USB (looked for Espressif, CP210x and CH340 ports). Plug it in, or pass --port.")


def newest_media_dir() -> Path | None:
    runs = sorted((REPO / "test-results").glob("*/media"), key=lambda p: max(f.stat().st_mtime for f in [p, *p.iterdir()]))
    return runs[-1] if runs else None


def read_header(image: bytes) -> tuple[int, int, int, int, int]:
    """kind, width, height, length, crc32 from a media image's 4 KB header (media_format.h)."""
    if image[:4] != b"ESPM":
        raise ValueError("not a media image (no ESPM header)")
    _version, kind, width, height, length, crc = struct.unpack("<HHHHII", image[4:20])
    return kind, width, height, length, crc


def strings(data: bytes) -> list[str]:
    """The strings in an Improv RPC result: command, total length, then length-prefixed strings."""
    out, j = [], 2
    while j < len(data):
        n = data[j]
        out.append(data[j + 1:j + 1 + n].decode("utf-8", "replace"))
        j += 1 + n
    return out


def start(screen: Screen, seconds: float = 12) -> str:
    """Restarts the screen and returns its start-up log, up to a few seconds after the picture."""
    screen.reset()
    lines, _ = screen.lines(r"backlight on", seconds)
    more, _ = screen.lines(None, 3)  # the hotspot comes up after the picture; a GIF loops once
    return "\n".join(lines + more)


def improv_state(screen: Screen) -> int | None:
    packets, _ = screen.improv(0x02, until=IMPROV_STATE)
    state = [d[0] for k, d in packets if k == IMPROV_STATE and d]
    return state[-1] if state else None


def http(url: str, body: bytes | None = None, timeout: float = 30) -> tuple[int, str]:
    request = urllib.request.Request(url, data=body, method="POST" if body is not None else "GET")
    if body is not None:
        request.add_header("Content-Type", "application/octet-stream")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            return answer.status, answer.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf-8", "replace")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", help="the screen's serial port (default: the first ESP32 found)")
    parser.add_argument("--media-dir", help="sends to use (default: the most recent test-results/*/media)")
    parser.add_argument("--wifi", help="your Wi-Fi's name, to join for real (password in ESPER_WIFI_PASSWORD)")
    parser.add_argument("--keep", action="store_true", help="leave the screen as the test left it")
    parser.add_argument("--watch", action="store_true", help="only print the screen's log, without restarting it")
    parser.add_argument("--fresh", action="store_true", help="only back up, wipe and restart the screen, for set-up by hand")
    parser.add_argument("--restore", metavar="DIR", help="only put back the settings and picture backed up in DIR")
    args = parser.parse_args()

    port = args.port or find_port()
    if args.watch:
        return watch(port)
    if args.fresh or args.restore:
        return fresh_or_restore(port, args.restore)
    media_dir = Path(args.media_dir) if args.media_dir else newest_media_dir()
    images = sorted(media_dir.glob("*.media")) if media_dir else []
    if not images:
        raise SystemExit("No sends to use: run scripts\\emulator-test.cmd first (it keeps them in media\\), or pass --media-dir.")
    folder = REPO / "test-results" / f"{time.strftime('%Y%m%d-%H%M%S')}-usb"
    folder.mkdir(parents=True)
    r = Results(folder)
    screen = Screen(port, r)
    print(f"Sends from {media_dir} ({len(images)}); results in {folder}")

    print("\n== Backing up the screen's settings and picture area")
    esptool(port, "read-flash", hex(NVS_AT), hex(NVS_SIZE), str(folder / "nvs-before.bin"))
    esptool(port, "read-flash", hex(MEDIA_AT), hex(MEDIA_SIZE), str(folder / "media-before.bin"))
    r.note(f"saved nvs-before.bin and media-before.bin ({MEDIA_SIZE // 1024} KB)")

    url = None
    try:
        print("\n== 1. A fresh screen, as if new")
        fresh(port, r)
        screen.open()
        text = start(screen)
        player = re.search(r"ESPER player (\S+) on a (\d+x\d+) screen", text)
        board = re.search(r"board (\S+): ([^,]+)", text)
        hotspot = re.search(r'hotspot on: join "([^"]+)"', text)
        r.check("player starts", bool(player), f"{player.group(1)} on a {player.group(2)} screen" if player else "no 'ESPER player' line")
        r.check("board", bool(board), f"{board.group(1)} ({board.group(2)})" if board else "no board line")
        gyro = re.search(r"gyro board: (\S+)", text)
        r.note(f"gyro board: {gyro.group(1) if gyro else 'none found'}")
        r.check("no crash at start", not CRASH.search(text))
        if not re.search(r"wifi:mode|no Wi-Fi saved", text):
            r.check("Wi-Fi on in this player", False, "built with Wi-Fi off: install a player from firmware/")
            return 1
        r.check("says no Wi-Fi saved yet", "no Wi-Fi saved yet" in text)
        r.check("opens its setup hotspot", bool(hotspot), f'"{hotspot.group(1)}", no password, http://192.168.4.1/' if hotspot else "no 'hotspot on' line")
        r.check("shows the test card (no picture yet)", "no picture yet: showing the test card" in text)
        packets, _ = screen.improv(0x03, until=IMPROV_RESULT)
        info = [d for k, d in packets if k == IMPROV_RESULT]
        r.check("Improv: what it is", bool(info), ", ".join(strings(info[0])) if info else "no answer")
        state = improv_state(screen)
        r.check("Improv: ready for Wi-Fi details", state == 2, IMPROV_STATES.get(state, f"state {state}"))

        print("\n== 2. Set-up: Wi-Fi details over USB (the same join the hotspot page runs)")
        if args.wifi:
            url = join_real(screen, r, args.wifi, os.environ.get("ESPER_WIFI_PASSWORD", ""))
        else:
            join_fake(screen, port, r)

        print(f"\n== 3. Each send the app made, {'over Wi-Fi to ' + url if url else 'written over USB'}")
        for image_path in images:
            image = image_path.read_bytes()
            kind, _width, _height, length, crc = read_header(image)
            name = KINDS.get(kind, f"kind {kind}")
            if url:
                status, answer = http(url + "media", image)
                lines, _ = screen.lines(DRAWN.get(kind, r"CRC 0x"), 20)
                more, _ = screen.lines(None, 1.5)
                text, reply_ok = "\n".join(lines + more), status == 200 and '"ok":true' in answer
                extra, restarts = f"HTTP {status}; ", len(BOOT.findall("\n".join(lines + more)))
            else:
                screen.close()
                esptool(port, "write-flash", hex(MEDIA_AT), str(image_path))
                screen.open()
                text, reply_ok, extra = start(screen, 15), True, ""
                restarts = len(BOOT.findall(text)) - 1  # the one restart we asked for
            read_back = re.search(rf"{re.escape(name)}, {length} bytes, CRC 0x{crc:08x} OK", text)
            drawn = re.search(DRAWN[kind], text) if kind in DRAWN else True
            crashed = CRASH.search(text)
            detail = (f"CRC 0x{crc:08x} read back, drawn" if read_back and drawn else
                      "no CRC line" if not read_back else "not drawn")
            ok = r.check(f"{image_path.name}: {name}, {length} bytes",
                         bool(read_back and drawn and reply_ok and not crashed and restarts <= 0),
                         extra + detail + ("; CRASHED" if crashed else "") + ("; restarted" if restarts > 0 else ""))
            if ok and kind == 4:
                live_shots(screen, r)
            elif ok and kind == 8:
                live_bottle(screen, r)

        print("\n== 4. The gyro over USB")
        screen.send("imu?")
        lines, ok = screen.lines(r"imu: .*accel", 4)
        r.check("imu? answers", ok, next((l.split("imu: ", 1)[1] for l in lines if "accel" in l), "no answer (no gyro board?)"))
    finally:
        screen.close()
        if args.keep:
            print("\n== Leaving the screen as the test left it (--keep)")
            r.note(f"on your Wi-Fi at {url}" if url else "fresh: no Wi-Fi saved, the last send showing")
        else:
            print("\n== 5. Putting its settings and picture back")
            esptool(port, "write-flash", hex(NVS_AT), str(folder / "nvs-before.bin"),
                    hex(MEDIA_AT), str(folder / "media-before.bin"))
            screen.open()
            text = start(screen)
            screen.close()
            shown = re.search(r"[A-Z][\w ]*, \d+ bytes, CRC 0x[0-9a-f]+ OK", text)
            r.check("starts again as before", "ESPER player" in text and not CRASH.search(text),
                    shown.group(0) if shown else "showing the test card" if "test card" in text else "started")
    return finish(r)


def fresh(port: str, r: Results) -> None:
    """Wipes the saved settings (Wi-Fi included) and the picture: what a new screen has."""
    esptool(port, "erase-region", hex(NVS_AT), hex(NVS_SIZE))
    esptool(port, "erase-region", hex(MEDIA_AT), "0x1000")
    r.note("wiped its settings (NVS, with any saved Wi-Fi) and its picture")


def join_real(screen: Screen, r: Results, name: str, password: str) -> str | None:
    r.note(f'joining "{name}" (up to 40 s)...')
    ssid, secret = name.encode(), password.encode()
    payload = bytes([len(ssid)]) + ssid + bytes([len(secret)]) + secret
    packets, log = screen.improv(0x01, payload, until=IMPROV_RESULT, seconds=40)
    more, _ = screen.lines(None, 2)
    text = "\n".join(log + more)
    result = [strings(d) for k, d in packets if k == IMPROV_RESULT]
    errors = [d[0] for k, d in packets if k == IMPROV_ERROR and d]
    address = re.search(r"on Wi-Fi at (http://[\d.]+/)", text)
    url = (result[0][0] if result and result[0] else None) or (address.group(1) if address else None)
    why = re.search(r"couldn't join \"[^\"]*\": ([^\n]+)", text)
    if not r.check(f'joins "{name}"', bool(url),
                   url or (why.group(1) if why else f"Improv error {errors[-1]}" if errors else "no answer in 40 s")):
        return None
    state = improv_state(screen)
    r.check("Improv: on Wi-Fi", state == 4, IMPROV_STATES.get(state, f"state {state}"))
    try:
        status, body = http(url + "info", timeout=10)
        info = json.loads(body) if status == 200 else {}
        reached = r.check("reached from this computer (GET /info)", status == 200,
                          f"{info.get('firmware')} {info.get('version')}, {info.get('hostname')}.local, "
                          f"{info.get('screen', {}).get('width')}x{info.get('screen', {}).get('height')}")
    except OSError as error:
        reached = r.check("reached from this computer (GET /info)", False,
                          f"{error}: this computer may not be on the same network (a guest Wi-Fi, or a router "
                          "that keeps wireless devices apart); the sends go over USB instead")
    return url if reached else None


def join_fake(screen: Screen, port: str, r: Results) -> None:
    r.note(f'no -Wifi given: joining a network that doesn\'t exist ("{FAKE_WIFI}"), up to 40 s...')
    payload = bytes([len(FAKE_WIFI)]) + FAKE_WIFI.encode() + bytes([0])
    packets, log = screen.improv(0x01, payload, until=IMPROV_RESULT, seconds=40)
    more, _ = screen.lines(None, 2)
    text = "\n".join(log + more)
    why = re.search(rf'couldn\'t join "{FAKE_WIFI}": ([^\n]+)', text)
    refused = any(k == IMPROV_ERROR and d[:1] == b"\x03" for k, d in packets)
    r.check("join runs, then fails cleanly", bool(why) and refused and not CRASH.search(text),
            (why.group(1) if why else "no 'couldn't join' line") + ("; Improv: unable to connect" if refused else "; no Improv error"))
    r.check("hotspot stays on after a failed join", "hotspot off" not in text)
    state = improv_state(screen)
    r.check("Improv: ready for new details", state == 2, IMPROV_STATES.get(state, f"state {state}"))

    r.note("restarting with those details saved: it should give up and reopen the hotspot (up to 90 s)...")
    screen.reset()
    lines, reopened = screen.lines(r"can't reach the saved Wi-Fi: opening the setup hotspot", 90)
    more, _ = screen.lines(r"hotspot on:", 5)
    text = "\n".join(lines + more)
    r.check(f'tries the saved Wi-Fi "{FAKE_WIFI}"', f'joining saved Wi-Fi "{FAKE_WIFI}"' in text)
    r.check("gives up and reopens the hotspot", reopened and "hotspot on:" in text,
            "as when you take it away from home" if reopened else "no 'opening the setup hotspot' line in 90 s")
    screen.close()
    esptool(port, "erase-region", hex(NVS_AT), hex(NVS_SIZE))
    r.note("wiped the made-up Wi-Fi again: fresh for the sends")
    screen.open()


def live_shots(screen: Screen, r: Results) -> None:
    for command, expect, label in (("shots ?", r"shots: count \d+", "report"),
                                   ("shots 7", r"shots: count 7", "set the count"),
                                   ("shots drink 2", r"shots: drink \w+", "pick a drink"),
                                   ("shots turn 1", r"shots: drink \w+, turn 1", "turn sideways")):
        screen.send(command)
        lines, ok = screen.lines(expect, 5)
        r.check(f"  {command} ({label})", ok, next((l.split(": ", 1)[1] for l in lines if re.search(expect, l)), "no answer"))


def live_bottle(screen: Screen, r: Results) -> None:
    screen.send("bottle spin")
    lines, ok = screen.lines(r"bottle: stopped, pointing", 15)
    r.check("  bottle spin", ok, next((l.split("bottle: ", 1)[1] for l in lines if "stopped" in l), "didn't stop in 15 s"))
    screen.send("bottle truth")
    lines, ok = screen.lines(r"bottle: truth: ", 8)
    r.check("  bottle truth", ok, next((l.split("truth: ", 1)[1][:60] for l in lines if "truth: " in l), "no truth shown"))


def fresh_or_restore(port: str, restore: str | None) -> int:
    """--fresh: backs up the settings and picture, wipes them and restarts the screen as if new.
    --restore DIR: writes back a --fresh (or test run) backup and restarts the screen."""
    if restore:
        folder = Path(restore).resolve()
        if not (folder / "nvs-before.bin").exists() or not (folder / "media-before.bin").exists():
            raise SystemExit(f"No nvs-before.bin and media-before.bin in {folder}")
        print(f"Putting back the settings and picture saved in {folder}...")
    else:
        folder = REPO / "test-results" / f"{time.strftime('%Y%m%d-%H%M%S')}-fresh"
        folder.mkdir(parents=True)
        print(f"Backing up the settings and picture to {folder}...")
    r = Results(folder)
    if restore:
        esptool(port, "write-flash", hex(NVS_AT), str(folder / "nvs-before.bin"),
                hex(MEDIA_AT), str(folder / "media-before.bin"))
    else:
        esptool(port, "read-flash", hex(NVS_AT), hex(NVS_SIZE), str(folder / "nvs-before.bin"))
        esptool(port, "read-flash", hex(MEDIA_AT), hex(MEDIA_SIZE), str(folder / "media-before.bin"))
        fresh(port, r)
    screen = Screen(port, r)
    screen.open()
    text = start(screen)
    screen.close()
    hotspot = re.search(r'hotspot on: join "([^"]+)"', text)
    joining = re.search(r'joining saved Wi-Fi "([^"]+)"', text)
    if restore:
        r.check("starts again", "ESPER player" in text and not CRASH.search(text),
                f'joining its saved Wi-Fi "{joining.group(1)}"' if joining else
                f'no Wi-Fi saved: hotspot "{hotspot.group(1)}"' if hotspot else "started")
    else:
        r.check("starts fresh", "no Wi-Fi saved yet" in text and bool(hotspot),
                f'hotspot "{hotspot.group(1)}" is on (no password); the test card is showing' if hotspot else "no hotspot line")
        print(f"\nTo put it back afterwards: scripts\\usb-test.cmd -Restore {folder}")
    r.log.close()
    return 0 if all(ok for _, ok, _ in r.checks) else 1


def watch(port: str) -> int:
    """Prints the screen's log as it comes, for testing by hand (Ctrl+C to stop). Opening the port
    this way doesn't restart the screen; it also keeps a copy in test-results/<time>-log.txt."""
    path = REPO / "test-results" / f"{time.strftime('%Y%m%d-%H%M%S')}-log.txt"
    path.parent.mkdir(exist_ok=True)
    print(f"The screen's log on {port} (Ctrl+C to stop); a copy goes to {path}\n", flush=True)
    screen, pending = None, b""
    with path.open("a", encoding="utf-8") as log:
        try:
            while True:
                if screen is None:
                    try:
                        screen = serial.Serial()
                        screen.port, screen.baudrate, screen.timeout = port, 115200, 0.2
                        screen.dtr = screen.rts = False
                        screen.open()
                    except (serial.SerialException, OSError):
                        screen = None
                        time.sleep(0.5)
                        continue
                try:
                    pending += screen.read(4096)
                except (serial.SerialException, OSError):
                    screen.close()
                    screen = None
                    print("(the screen's USB went away: waiting for it)", flush=True)
                    continue
                while b"\n" in pending:
                    raw, pending = pending.split(b"\n", 1)
                    line = f"{time.strftime('%H:%M:%S')} {ANSI.sub('', raw.decode('utf-8', 'replace')).rstrip()}"
                    print(line, flush=True)
                    log.write(line + "\n")
                    log.flush()
        except KeyboardInterrupt:
            return 0


def finish(r: Results) -> int:
    failed = [c for c in r.checks if not c[1]]
    summary = [f"{'ok  ' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}" for name, ok, detail in r.checks]
    (r.folder / "summary.txt").write_text("\n".join(summary) + "\n", encoding="utf-8")
    r.log.close()
    print(f"\nResults: {r.folder}")
    if failed:
        print(f"{len(failed)} of {len(r.checks)} checks failed.")
        return 1
    print(f"All {len(r.checks)} checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
