#!/usr/bin/env python3
"""
A stand-in for an ESPER screen, for testing the app without the hardware.

It answers the same HTTP routes as the player firmware 1.23.0 built with
Wi-Fi on (ESPER_WIFI; kybernetics/firmware/main/web.c), keeps the same kind of
log, and checks everything it is sent the way the screen does (header, kind,
screen size, CRC-32). It takes every kind the player shows: pictures (JPEG,
GIF), text designs, the shot counter, the clock, Forehead and Spin the Bottle.
Like a real Wi-Fi build, it has no Link, so it turns down the proximity screen.
--player 1.4.0 makes it an older player that only shows pictures and GIFs.

  GET  /info             firmware, version, hostname, screen size, capacity
  POST /media            the 4 KB header + JPEG or GIF; OK only if the CRC matches
  GET  /log?since=N      the last 8 KB of log, with X-Log-Start and X-Log-Next
  GET  /scan             Wi-Fi networks "nearby" (made up, see NETWORKS below)
  POST /wifi             ssid=...&password=... from the setup page or the app
  GET  /status           how joining from the setup page is going
  GET  /setup            the screen's real setup page (setup.html)

Extra routes that only the mock has, for testing:

  GET  /mock             a page showing the last picture received ("what the glass shows")
  GET  /mock/picture     the last picture received, as a .jpg or .gif
  GET  /mock/fail?next=crc|size|drop|busy
                         make the next picture send fail in that way, once
  GET  /mock/hotspot     go back to set-up mode (no Wi-Fi saved, hotspot on)

Nothing but the Python 3 standard library is needed. On macOS it also
advertises itself over Bonjour (mDNS) like a real screen, using the built-in
`dns-sd` command.

Run it with:    python3 tools/mock-screen/mock_screen.py
Stop it with:   Ctrl+C
Options:        python3 tools/mock-screen/mock_screen.py --help
"""

from __future__ import annotations

import argparse
import html
import json
import os
import platform
import shutil
import signal
import socket
import struct
import subprocess
import sys
import threading
import time
import zlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

FIRMWARE = "ESPER player"
VERSION = "1.23.0"
MEDIA_PARTITION = 0x230000  # 2,240 KB, like firmware/partitions.media.csv
HEADER_BYTES = 4096
LOG_BYTES = 8192  # logbuf.c keeps the last 8 KB
SETUP_IP = "192.168.4.1"
SITE = "https://kybernetics.vercel.app"

BOARDS = {
    "devkit-30": ("1.9-inch ST7789 on an ESP32 DevKit 30-pin", 17, 16),
    "devkit-38": ("1.9-inch ST7789 on an ESP32 DevKit 38-pin", 32, 33),
    "c3-mini": ("1.9-inch ST7789 on an ESP32-C3 Super Mini", 5, 9),
}

# The first player that shows each kind (media_format.h); older ones call it a damaged header.
KINDS = {
    1: ("JPEG", "1.0.0"),
    2: ("GIF", "1.0.0"),
    3: ("Text design", "1.6.0"),
    4: ("Shot counter", "1.7.0"),
    5: ("Clock", "1.8.0"),
    6: ("Proximity", "1.10.0"),
    7: ("Forehead", "1.13.0"),
    8: ("Spin the Bottle", "1.17.0"),
}
DRINKS = ["beer", "tequila", "cognac", "cocktail"]
PLACES = ["flat", "forehead", "left", "right"]


def older(version: str, than: str) -> bool:
    a = [int(part) for part in version.split(".")]
    b = [int(part) for part in than.split(".")]
    return a < b

# The networks /scan reports. "password" None means an open network; "result" is
# what joining it does (the screen's own words, from reason_words() in network.c).
NETWORKS = [
    {"ssid": "HomeWiFi", "rssi": -48, "password": "esper1234", "result": "ok"},
    {"ssid": "CoffeeShop", "rssi": -63, "password": None, "result": "ok"},
    {"ssid": "Neighbour", "rssi": -71, "password": "not-yours", "result": "ok"},
    {"ssid": "Silent", "rssi": -80, "password": "silent123", "result": "the router didn't answer"},
    {"ssid": "FarAway", "rssi": -91, "password": "faraway123", "result": "network not found (out of range, or 5 GHz only)"},
]
REASON_CODE = {
    "wrong password": 15,
    "network not found (out of range, or 5 GHz only)": 201,
    "the router didn't answer": 205,
}


def log_line(level: str, ms: int, tag: str, message: str) -> str:
    # The ESP32 Wi-Fi driver's own lines have no space after the tag ("wifi:connected with …").
    gap = "" if tag == "wifi" else " "
    return f"{level} ({ms}) {tag}:{gap}{message}\n"


class LogBuffer:
    """The last 8 KB of log, read by a running byte count (logbuf.c)."""

    def __init__(self, echo: bool) -> None:
        self.ring = bytearray(LOG_BYTES)
        self.written = 0
        self.lock = threading.Lock()
        self.echo = echo
        self.started = time.monotonic()

    def ms(self) -> int:
        # Milliseconds since "power on"; the boot lines below are stamped before this.
        return int((time.monotonic() - self.started) * 1000) + 3300

    def add(self, level: str, tag: str, message: str, at: int | None = None) -> None:
        text = log_line(level, self.ms() if at is None else at, tag, message).encode()
        with self.lock:
            for byte in text:
                self.ring[self.written % LOG_BYTES] = byte
                self.written += 1
        if self.echo:
            sys.stdout.write("  screen log | " + text.decode())
            sys.stdout.flush()

    def blank(self) -> None:
        # The ESP32 Wi-Fi driver prints a few empty lines; the real log has them too.
        with self.lock:
            self.ring[self.written % LOG_BYTES] = 0x0A
            self.written += 1

    def read(self, since: int) -> tuple[int, bytes]:
        with self.lock:
            oldest = self.written - LOG_BYTES if self.written > LOG_BYTES else 0
            start = oldest if since < oldest or since > self.written else since
            out = bytes(self.ring[(start + i) % LOG_BYTES] for i in range(self.written - start))
            return start, out


def crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


def jpeg_info(data: bytes) -> tuple[int, int, bool] | None:
    """Width, height and whether it is baseline, from the JPEG's SOF marker."""
    if data[:2] != b"\xff\xd8":
        return None
    at = 2
    while at + 4 <= len(data):
        if data[at] != 0xFF:
            at += 1
            continue
        marker = data[at + 1]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            at += 2
            continue
        length = struct.unpack(">H", data[at + 2 : at + 4])[0]
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            height, width = struct.unpack(">HH", data[at + 5 : at + 9])
            return width, height, marker == 0xC0
        at += 2 + length
    return None


def gif_info(data: bytes) -> tuple[int, int] | None:
    if data[:6] not in (b"GIF87a", b"GIF89a") or len(data) < 10:
        return None
    return struct.unpack("<HH", data[6:10])


def lan_ip() -> str:
    """This computer's address on the local network (no packets are sent)."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))  # TEST-NET-1: never routed, nothing is sent
        return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        probe.close()


class Screen:
    """Everything the stand-in screen remembers."""

    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.lock = threading.RLock()
        self.http_lock = threading.Lock()  # esp_http_server handles one request at a time
        self.log = LogBuffer(echo=not args.quiet)
        self.code = args.code.lower()
        self.hostname = f"esper-{self.code}"
        self.hotspot_name = f"ESPER-{self.code.upper()}"
        width, height = (int(part) for part in args.screen.lower().split("x"))
        self.width, self.height = width, height
        self.ip = args.advertise_ip or lan_ip()
        port = "" if args.port == 80 else f":{args.port}"
        self.url = f"http://{self.ip}{port}/"
        self.local_url = f"http://{self.hostname}.local{port}/"
        self.connected = False
        self.network: str | None = None
        self.setup = False
        self.setup_state = "idle"
        self.setup_ssid = ""
        self.setup_problem = ""
        self.fail_next: str | None = None
        self.picture: bytes | None = None
        self.picture_kind: str | None = None
        self.save_dir = Path(args.save_dir).expanduser().resolve()
        self.save_dir.mkdir(parents=True, exist_ok=True)
        self.hotspot_timer: threading.Timer | None = None
        self.version = args.player
        # Every send kept whole (header and all), as it lands in the media partition, for
        # scripts/usb-test.cmd to write to a real screen over USB.
        self.media_dir = Path(args.save_media).expanduser().resolve() if args.save_media else None
        self.media_sent = 0

    # ---- start-up, like app_main() in main.c and network_start() ----

    def boot(self) -> None:
        log = self.log
        log.add("I", "media", "media partition: 2240 KB at 0x1d0000", at=688)
        log.add("I", "esper", f"{FIRMWARE} {self.version} on a {self.width}x{self.height} screen", at=688)
        name, blk, button = BOARDS[self.args.board]
        # Players before 1.14.0 also give the button's pin.
        pins = f"BLK GPIO {blk}, button GPIO {button}" if older(self.version, "1.14.0") else f"BLK GPIO {blk}"
        log.add("I", "esper", f"board {self.args.board}: {name}, {pins}", at=688)
        log.add("I", "esper", "no picture yet: showing the test card", at=760)
        log.add("I", "esper", "backlight on: showing the test card", at=1068)
        log.add("I", "wifi", "wifi driver task: 3ffcb924, prio:23, stack:6656, core=0", at=1078)
        log.add("I", "wifi_init", "rx ba win: 6", at=1128)
        log.add("I", "phy_init", "phy_version 4863,a3a4459,Oct 28 2025,14:30:06", at=1158)
        log.add("I", "wifi", f"mode : sta (b0:3f:d3:{self.code[0:2]}:{self.code[2:4]}:{self.code[4:6]})", at=1238)
        log.add("I", "wifi", "Set ps type: 0, coexist: 0", at=1248)
        log.blank()
        if self.args.mode == "hotspot":
            log.add("I", "setup", "no Wi-Fi saved yet", at=1248)
            self.hotspot_on()
        else:
            log.add("I", "network", 'joining saved Wi-Fi "HomeWiFi"', at=1248)
            log.add("I", "esper", "running from ota_0; ota_1 is free for the next version", at=1268)
            self.joined("HomeWiFi")
        if self.args.mode == "hotspot":
            log.add("I", "esper", "running from ota_0; ota_1 is free for the next version")

    def hotspot_on(self) -> None:
        with self.lock:
            if self.setup:
                return
            self.setup = True
            self.setup_state = "idle"
        self.log.add("I", "setup", f'hotspot on: join "{self.hotspot_name}" (no password), then open http://{SETUP_IP}/')

    def hotspot_off(self) -> None:
        with self.lock:
            if not self.setup:
                return
            self.setup = False
            self.setup_state = "idle"
        self.log.add("I", "setup", "hotspot off")

    def joined(self, ssid: str) -> None:
        net = next((n for n in NETWORKS if n["ssid"] == ssid), None)
        rssi = net["rssi"] if net else -55
        security = "WPA2-PSK" if net is None or net["password"] else "OPEN"
        log = self.log
        log.add("I", "wifi", "state: init -> auth (0xb0)")
        log.add("I", "wifi", "state: auth -> assoc (0x0)")
        log.add("I", "wifi", "state: assoc -> run (0x10)")
        log.add("I", "wifi", f"connected with {ssid}, aid = 1, channel 6, BW20, bssid = 20:e1:5d:6e:81:08")
        log.add("I", "wifi", f"security: {security}, phy: bgn, rssi: {rssi}, cipher(pairwise:0x3, group:0x3), pmf:0")
        log.add("I", "esp_netif_handlers", f"sta ip: {self.ip}, mask: 255.255.255.0, gw: 192.168.0.1")
        with self.lock:
            self.connected = True
            self.network = ssid
        log.add("I", "network", f"on Wi-Fi at {self.url} (also {self.local_url})")

    # ---- the setup page's join, like setup_task() in network.c ----

    def start_join(self, ssid: str, password: str) -> bool:
        with self.lock:
            if not ssid or len(ssid) >= 33 or len(password) >= 65 or self.setup_state == "joining":
                return False
            self.setup_state = "joining"
            self.setup_ssid = ssid
            self.setup_problem = ""
        threading.Thread(target=self._join, args=(ssid, password), daemon=True).start()
        return True

    def _join(self, ssid: str, password: str) -> None:
        log = self.log
        log.add("I", "network", f'joining "{ssid}"')
        net = next((n for n in NETWORKS if n["ssid"] == ssid), None)
        if net is None:
            result = "network not found (out of range, or 5 GHz only)"
        elif net["password"] is not None and password != net["password"]:
            result = "wrong password"
        else:
            result = net["result"]
        time.sleep(self.args.join_seconds)
        if result == "ok":
            self.joined(ssid)
            with self.lock:
                self.setup_state = "joined"
            log.add("I", "setup", f'joined "{ssid}" from the setup page; hotspot off in {self.args.hotspot_off} s')
            self.hotspot_timer = threading.Timer(self.args.hotspot_off, self.hotspot_off)
            self.hotspot_timer.daemon = True
            self.hotspot_timer.start()
            return
        # Five tries, then give up (JOIN_RETRIES), each with the router's reason.
        with self.lock:
            self.connected = False
        for _ in range(6):
            log.add("W", "network", f'Wi-Fi "{ssid}": {result} (reason {REASON_CODE.get(result, 2)})')
        log.add("W", "network", f'couldn\'t join "{ssid}": {result}')
        with self.lock:
            self.setup_state = "failed"
            self.setup_problem = result

    def back_to_setup(self) -> None:
        with self.lock:
            self.connected = False
            self.network = None
        self.log.add("I", "wifi", "state: run -> init (0x0)")
        self.log.add("I", "setup", "no Wi-Fi saved yet")
        self.hotspot_on()

    # ---- pictures, like receive() in web.c and media_write_end() in media.c ----

    def receive(self, body: bytes, announced: int) -> tuple[HTTPStatus, bool, str]:
        log = self.log
        with self.lock:
            fail, self.fail_next = self.fail_next, None
        if fail == "busy":
            return HTTPStatus.INTERNAL_SERVER_ERROR, False, "The screen ran out of memory."
        if len(body) < announced:
            log.add("W", "web", "picture not saved: ESP_FAIL")
            log.add("I", "esper", "no picture yet: showing the test card")
            return HTTPStatus.BAD_REQUEST, False, "The screen couldn’t save the picture."
        if fail == "crc":
            body = body[:-1] + bytes([body[-1] ^ 0xFF])  # as if a byte went wrong on the way
        head, payload = body[:HEADER_BYTES], body[HEADER_BYTES:]

        def not_saved(err: str, message: str, why: tuple[str, str] | None = None):
            if why:
                log.add(why[0], "media", why[1])
            log.add("W", "web", f"picture not saved: {err}")
            log.add("I", "esper", "no picture yet: showing the test card")
            with self.lock:
                self.picture, self.picture_kind = None, None
            return HTTPStatus.BAD_REQUEST, False, message

        if head[:4] != b"ESPM":
            return not_saved("ESP_ERR_NOT_FOUND", "The screen couldn’t save the picture.")
        version, kind, width, height, length, crc = struct.unpack("<HHHHII", head[4:20])
        if version != 1:
            return not_saved(
                "ESP_ERR_NOT_SUPPORTED",
                "The screen couldn’t save the picture.",
                ("W", "picture was made by a newer website; update the firmware over USB"),
            )
        known = KINDS.get(kind)
        if not known or older(self.version, known[1]) or length == 0 or length > MEDIA_PARTITION - HEADER_BYTES:
            return not_saved("ESP_ERR_INVALID_STATE", "The screen couldn’t save the picture.", ("W", "picture header is damaged"))
        if fail == "size" or (width, height) != (self.width, self.height):
            shown = (width + 1, height) if fail == "size" else (width, height)
            return not_saved(
                "ESP_ERR_INVALID_SIZE",
                "That picture was made for a different screen.",
                ("W", f"picture is for a {shown[0]}x{shown[1]} screen"),
            )
        stored = (payload + b"\xff" * length)[:length]  # flash reads 0xFF past what was written
        actual = crc32(stored)
        if actual != crc:
            return not_saved(
                "ESP_ERR_INVALID_CRC",
                "The picture arrived damaged. Try again.",
                ("W", f"picture is damaged (CRC 0x{actual:08x}, expected 0x{crc:08x})"),
            )
        name = KINDS[kind][0]
        if kind == 6:
            # A Wi-Fi build has no Link (ESPER_LINK depends on !ESPER_WIFI).
            return not_saved(
                "ESP_ERR_NOT_SUPPORTED",
                "The screen couldn’t save the picture.",
                ("W", "the proximity screen needs the radio link (ESPER_LINK)"),
            )
        with self.lock:
            self.picture, self.picture_kind = stored, name
        self._save(stored, name)
        self._save_media(body[:HEADER_BYTES + length], kind)
        if kind > 2:
            for _ in range(2):
                log.add("I", "media", f"{name}, {length} bytes, CRC 0x{crc:08x} OK")
            self._kind_lines(kind, stored)
            return HTTPStatus.OK, True, "Saved"
        # media_write_end() loads it once, then the main loop loads it again and draws it.
        for _ in range(2):
            if name == "GIF":
                size = gif_info(stored)
                if not size:
                    log.add("W", "media", "GIF won't open (-2)")
                    return HTTPStatus.OK, True, "Saved"
                x, y = (self.width - size[0]) // 2, (self.height - size[1]) // 2
                log.add("I", "media", f"GIF {size[0]}x{size[1]} at ({x},{y})")
            log.add("I", "media", f"{name}, {length} bytes, CRC 0x{crc:08x} OK")
        if name == "JPEG":
            info = jpeg_info(stored)
            if not info or not info[2]:
                log.add("W", "media", "JPEG decode failed (8)")  # TJpgDec reads baseline JPEGs only
                log.add("I", "esper", "no picture yet: showing the test card")
            else:
                x, y = (self.width - info[0]) // 2, (self.height - info[1]) // 2
                log.add("I", "media", f"drew JPEG {info[0]}x{info[1]} at ({x},{y})")
        return HTTPStatus.OK, True, "Saved"

    def _kind_lines(self, kind: int, p: bytes) -> None:
        """What the player logs as it starts each of the newer kinds (shots.c, guess_screen.c...)."""
        log = self.log
        if kind == 3:
            log.add("I", "scene", f"design: 1 parts over a colour, {len(p)} bytes; 98304 bytes of memory free")
            log.add("I", "scene", "drew design 320x170 with 1 parts")
        elif kind == 4 and len(p) >= 15 and p[:4] == b"SHOT":
            count = struct.unpack("<H", p[6:8])[0]
            drink, turn, place = p[12], p[13] & 3, p[14]
            log.add("I", "shots", f"count {count}")
            log.add("I", "shots", f"drink {DRINKS[min(drink, 3)]}, turn {turn}, place {PLACES[min(place, 3)]}")
            log.add("W", "shots", "no gyro board: nothing counts tips, so the count only changes from the website")
            log.add("I", "shots", f"drew shot counter {320 if turn & 1 else 170}x{170 if turn & 1 else 320} in 24 ms")
        elif kind == 5:
            log.add("I", "clock", "clock: needs the time")
        elif kind == 7 and len(p) >= 9 and p[:4] == b"GUES":
            decks, words, at = p[8], 0, 9
            for _ in range(decks):
                at += 1 + p[at]
                count = p[at]
                at += 1
                for _ in range(count):
                    at += 1 + p[at]
                words += count
            side = "left" if p[6] == 3 else "right"
            log.add("I", "guess", f"Forehead: {decks} decks, {words} words, {p[7]} s a round, held with the pins on the {side}")
            log.add("W", "guess", "no gyro board: it can't tell when it's tipped, so no round can start")
        elif kind == 8 and len(p) >= 9 and p[:4] == b"BOTL":
            log.add("I", "bottle", f"Spin the Bottle: {p[6]} truths, {p[7]} dares, {p[8]} slices")
            log.add("W", "bottle", "no gyro board: spin it and pick from the website")

    def _save_media(self, image: bytes, kind: int) -> None:
        if not self.media_dir:
            return
        self.media_dir.mkdir(parents=True, exist_ok=True)
        with self.lock:
            self.media_sent += 1
            number = self.media_sent
        slug = KINDS[kind][0].lower().replace(" ", "-")
        (self.media_dir / f"{number:02d}-{slug}.media").write_bytes(image)

    def _save(self, payload: bytes, name: str) -> None:
        extension = {"GIF": "gif", "JPEG": "jpg"}.get(name, "bin")
        for old in self.save_dir.glob("last-picture.*"):
            old.unlink()
        path = self.save_dir / f"last-picture.{extension}"
        path.write_bytes(payload)
        if not self.args.quiet:
            print(f"  mock       | saved what the screen would show to {path}", flush=True)


def allowed_origin(origin: str) -> bool:
    """Same as allowed_origin() in web.c."""
    if origin == SITE:
        return True
    prefix, suffix = "https://kybernetics-", ".vercel.app"
    if origin.startswith(prefix) and origin.endswith(suffix) and len(origin) > len(prefix) + len(suffix):
        middle = origin[len(prefix) : -len(suffix)]
        return all(c.islower() or c.isdigit() or c == "-" for c in middle)
    for local in ("http://localhost", "http://127.0.0.1"):
        if origin.startswith(local):
            rest = origin[len(local) :]
            return rest == "" or (rest.startswith(":") and rest[1:].isdigit())
    return False


def make_handler(screen: Screen):
    setup_page = (Path(__file__).with_name("setup.html")).read_bytes()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "ESPER-mock"
        sys_version = ""

        def log_message(self, format: str, *args) -> None:  # noqa: A002
            if not screen.args.quiet:
                sys.stdout.write(f"  http       | {self.client_address[0]} {format % args}\n")
                sys.stdout.flush()

        # -- helpers --

        def cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin and allowed_origin(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Access-Control-Expose-Headers", "X-Log-Start, X-Log-Next")

        def send(self, status: HTTPStatus, body: bytes, kind: str, extra: dict[str, str] | None = None, cors: bool = False) -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for key, value in (extra or {}).items():
                self.send_header(key, value)
            if cors:
                self.cors()
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def json(self, status: HTTPStatus, value, cors: bool = False) -> None:
            self.send(status, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(), "application/json", cors=cors)

        def reply(self, status: HTTPStatus, ok: bool, message: str) -> None:
            self.json(status, {"ok": ok, "message": message}, cors=True)

        def query(self) -> dict[str, str]:
            return {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}

        def not_found(self) -> None:
            if screen.setup:
                self.send_response(HTTPStatus.FOUND)
                self.send_header("Location", f"http://{SETUP_IP}/setup")
                self.send_header("Content-Length", "0")
                self.end_headers()
            else:
                self.send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

        # -- routes --

        def do_OPTIONS(self) -> None:
            with screen.http_lock:
                if urlsplit(self.path).path in ("/info", "/media", "/log"):
                    self.send_response(HTTPStatus.NO_CONTENT)
                    self.cors()
                    self.send_header("Access-Control-Allow-Methods", "GET, POST")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type")
                    self.send_header("Access-Control-Max-Age", "600")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                else:
                    self.not_found()

        def do_GET(self) -> None:
            with screen.http_lock:
                path = urlsplit(self.path).path
                if path == "/info":
                    self.json(
                        HTTPStatus.OK,
                        {
                            "firmware": FIRMWARE,
                            "version": screen.version,
                            "hostname": screen.hostname,
                            "screen": {"width": screen.width, "height": screen.height},
                            "capacity": MEDIA_PARTITION,
                        },
                        cors=True,
                    )
                elif path == "/log":
                    try:
                        since = int(self.query().get("since", "0"))
                    except ValueError:
                        since = 0
                    start, text = screen.log.read(max(0, since))
                    self.send(
                        HTTPStatus.OK,
                        text,
                        "text/plain; charset=utf-8",
                        {"X-Log-Start": str(start), "X-Log-Next": str(start + len(text))},
                        cors=True,
                    )
                elif path == "/scan":
                    if screen.setup_state == "joining":
                        self.json(HTTPStatus.OK, [])
                        return
                    time.sleep(screen.args.scan_seconds)  # a real scan takes a moment
                    nets = sorted(NETWORKS, key=lambda n: -n["rssi"])
                    self.json(HTTPStatus.OK, [{"ssid": n["ssid"], "rssi": n["rssi"], "locked": n["password"] is not None} for n in nets])
                elif path == "/status":
                    with screen.lock:
                        self.json(
                            HTTPStatus.OK,
                            {
                                "setup": screen.setup,
                                "hotspot": screen.hotspot_name,
                                "state": screen.setup_state,
                                "ssid": screen.setup_ssid,
                                "problem": screen.setup_problem if screen.setup_state == "failed" else "",
                                "url": screen.url if screen.connected else "",
                                "local": screen.local_url,
                            },
                        )
                elif path == "/setup" or (path == "/" and screen.setup and not screen.connected):
                    self.send(HTTPStatus.OK, setup_page, "text/html")
                elif path == "/":
                    self.send(HTTPStatus.OK, self.home_page(), "text/html; charset=utf-8")
                elif path == "/mock":
                    self.send(HTTPStatus.OK, self.home_page(), "text/html; charset=utf-8")
                elif path == "/mock/picture":
                    if screen.picture is None:
                        self.send(HTTPStatus.NOT_FOUND, b"No picture yet", "text/plain")
                    else:
                        kind = {"GIF": "image/gif", "JPEG": "image/jpeg"}.get(screen.picture_kind or "", "application/octet-stream")
                        self.send(HTTPStatus.OK, screen.picture, kind)
                elif path == "/mock/fail":
                    what = self.query().get("next", "")
                    if what not in ("crc", "size", "drop", "busy", ""):
                        self.send(HTTPStatus.BAD_REQUEST, b"next= crc, size, drop or busy\n", "text/plain")
                        return
                    screen.fail_next = what or None
                    print(f"  mock       | the next picture send will fail: {what or 'no, back to normal'}", flush=True)
                    self.send(HTTPStatus.OK, f"next send: {what or 'normal'}\n".encode(), "text/plain")
                elif path == "/mock/hotspot":
                    screen.back_to_setup()
                    self.send(HTTPStatus.OK, b"set-up mode: hotspot on, no Wi-Fi saved\n", "text/plain")
                else:
                    self.not_found()

        def do_HEAD(self) -> None:
            self.do_GET()

        def do_POST(self) -> None:
            with screen.http_lock:
                path = urlsplit(self.path).path
                if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
                    # esp_http_server sees no Content-Length, so a chunked body reads as empty.
                    announced = 0
                else:
                    try:
                        announced = int(self.headers.get("Content-Length", "0"))
                    except ValueError:
                        announced = 0
                if path == "/media":
                    self.media(announced)
                elif path == "/wifi":
                    if announced >= 256:
                        self.rfile.read(announced)
                        self.reply(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, False, "Those details are too long.")
                        return
                    form = parse_qs(self.rfile.read(announced).decode("utf-8", "replace"), keep_blank_values=True)
                    ssid = form.get("ssid", [""])[0]
                    password = form.get("password", [""])[0]
                    if screen.start_join(ssid, password):
                        self.reply(HTTPStatus.ACCEPTED, True, "Joining")
                    else:
                        self.reply(HTTPStatus.BAD_REQUEST, False, "Check the network name and password.")
                else:
                    if announced:
                        self.rfile.read(announced)
                    self.not_found()

        def media(self, announced: int) -> None:
            if announced <= HEADER_BYTES or announced > MEDIA_PARTITION:
                if 0 < announced <= 4 * 1024 * 1024:
                    self.rfile.read(announced)
                else:
                    self.close_connection = True
                self.reply(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, False, "That picture is too big for this screen.")
                return
            body = bytearray()
            per_chunk = 4096
            delay = per_chunk / (screen.args.kbps * 1024) if screen.args.kbps > 0 else 0
            drop_at = announced // 2 if screen.fail_next == "drop" else None
            while len(body) < announced:
                chunk = self.rfile.read(min(per_chunk, announced - len(body)))
                if not chunk:
                    break
                body += chunk
                if delay:
                    time.sleep(delay)
                if drop_at is not None and len(body) >= drop_at:
                    screen.fail_next = None
                    screen.log.add("W", "web", "picture not saved: ESP_FAIL")
                    screen.log.add("I", "esper", "no picture yet: showing the test card")
                    print("  mock       | dropped the connection half way, as asked", flush=True)
                    self.close_connection = True
                    self.connection.shutdown(socket.SHUT_RDWR)
                    return
            status, ok, message = screen.receive(bytes(body), announced)
            self.reply(status, ok, message)

        def home_page(self) -> bytes:
            with screen.lock:
                state = "set-up mode (hotspot on)" if screen.setup and not screen.connected else f"on Wi-Fi “{screen.network}”"
                picture = (
                    f'<img src="/mock/picture?{int(time.time())}" width="{screen.width}" height="{screen.height}" alt="last picture">'
                    if screen.picture
                    else "<p>No picture yet: a real screen would show its colour test card.</p>"
                )
            return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Mock ESPER screen</title><meta http-equiv="refresh" content="3">
<style>body{{font:16px system-ui;margin:2rem;background:#f6f5f1}} .glass{{display:inline-block;background:#000;padding:12px;border-radius:12px}}
img{{display:block;image-rendering:pixelated;object-fit:contain;background:#000}} code{{background:#fff;padding:0 .3em}}</style></head>
<body><h1>Mock ESPER screen</h1>
<p>{html.escape(screen.hostname)} · {screen.width}×{screen.height} · player {screen.version} · {html.escape(state)}</p>
<p>Address <code>{html.escape(screen.url)}</code> (also <code>{html.escape(screen.local_url)}</code>)</p>
<h2>What the glass would show</h2><div class="glass">{picture}</div>
<p>This page refreshes every 3 seconds.</p></body></html>""".encode()

    return Handler


class Advert:
    """Bonjour/mDNS advert like the firmware's (_http._tcp, "ESPER screen", esper-xxxxxx.local)."""

    def __init__(self, screen: Screen, port: int) -> None:
        self.screen = screen
        self.port = port
        self.process: subprocess.Popen | None = None
        self.zeroconf = None

    def start(self) -> str:
        # The firmware calls itself "ESPER screen"; "(mock)" tells the two apart on one network.
        name = "ESPER screen (mock)"
        host = f"{self.screen.hostname}.local"
        if platform.system() == "Darwin" and shutil.which("dns-sd"):
            # -P registers the service *and* a host name pointing at this computer's address.
            self.process = subprocess.Popen(
                ["dns-sd", "-P", name, "_http._tcp", "local", str(self.port), host, self.screen.ip],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return f"Bonjour: advertising “{name}” (_http._tcp) at {host} → {self.screen.ip}:{self.port} with dns-sd"
        try:
            from zeroconf import ServiceInfo, Zeroconf  # type: ignore

            info = ServiceInfo(
                "_http._tcp.local.",
                f"{name}._http._tcp.local.",
                addresses=[socket.inet_aton(self.screen.ip)],
                port=self.port,
                server=f"{host}.",
            )
            self.zeroconf = Zeroconf()
            self.zeroconf.register_service(info)
            return f"mDNS: advertising {host} → {self.screen.ip}:{self.port} with python-zeroconf"
        except Exception:  # noqa: BLE001
            return "mDNS: not advertising (needs macOS's dns-sd, or `pip install zeroconf`). Use the address instead."

    def stop(self) -> None:
        if self.process and self.process.poll() is None:
            self.process.terminate()
        if self.zeroconf:
            self.zeroconf.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="A stand-in ESPER screen for testing the app.")
    parser.add_argument("--port", type=int, default=80, help="HTTP port (default 80, like the real screen)")
    parser.add_argument("--bind", default="0.0.0.0", help="address to listen on (default: every network)")
    parser.add_argument("--mode", choices=["wifi", "hotspot"], default="wifi",
                        help="wifi: already on HomeWiFi (default). hotspot: no Wi-Fi saved, set-up mode")
    parser.add_argument("--code", default="4d4f43", help="the six hex digits in esper-xxxxxx (default 4d4f43)")
    parser.add_argument("--board", choices=sorted(BOARDS), default="devkit-30")
    parser.add_argument("--player", default=VERSION, help=f"player version it says it runs (default {VERSION}); 1.4.0 shows only pictures and GIFs")
    parser.add_argument("--screen", default="170x320", help="screen size it reports (default 170x320)")
    parser.add_argument("--advertise-ip", help="address to report and advertise (default: this computer's LAN address)")
    parser.add_argument("--kbps", type=float, default=0, help="receive pictures this slowly, in KB/s (default: full speed)")
    parser.add_argument("--join-seconds", type=float, default=4, help="how long joining a Wi-Fi takes (default 4)")
    parser.add_argument("--scan-seconds", type=float, default=1.5, help="how long a Wi-Fi scan takes (default 1.5)")
    parser.add_argument("--hotspot-off", type=int, default=90, help="seconds the hotspot stays on after joining (default 90)")
    parser.add_argument("--save-dir", default=str(Path(__file__).with_name("received")), help="where the last picture is saved")
    parser.add_argument("--save-media", help="also keep every send whole (header and all) in this folder, numbered, for scripts/usb-test.cmd")
    parser.add_argument("--no-mdns", action="store_true", help="don't advertise over Bonjour/mDNS")
    parser.add_argument("--quiet", action="store_true", help="don't print the log and requests")
    args = parser.parse_args()
    if len(args.code) != 6 or any(c not in "0123456789abcdefABCDEF" for c in args.code):
        parser.error("--code must be six hex digits, like 4d4f43")

    screen = Screen(args)
    try:
        server = ThreadingHTTPServer((args.bind, args.port), make_handler(screen))
    except PermissionError:
        sys.exit(f"Can't listen on port {args.port}. Try --port 8080.")
    except OSError as error:
        sys.exit(f"Can't listen on port {args.port}: {error.strerror}. Is another mock (or a web server) running? Try --port 8080.")
    server.daemon_threads = True

    print(f"Mock screen {screen.hostname} ({screen.width}x{screen.height}, player {screen.version} with Wi-Fi, {args.board})")
    print(f"  Mode: {'set-up hotspot (no Wi-Fi saved)' if args.mode == 'hotspot' else 'on Wi-Fi “HomeWiFi”'}")
    print(f"  This computer:     http://127.0.0.1{'' if args.port == 80 else f':{args.port}'}/")
    print(f"  Other devices:     {screen.url}")
    print(f"  Android emulator:  http://10.0.2.2{'' if args.port == 80 else f':{args.port}'}/")
    print(f"  Last picture page: {screen.url}mock  (saved under {screen.save_dir})")
    print("  Wi-Fi set-up: HomeWiFi's password is esper1234; FarAway is out of range; Silent never answers.")
    advert = None
    if not args.no_mdns:
        advert = Advert(screen, args.port)
        print("  " + advert.start())
    print("Press Ctrl+C to stop.\n", flush=True)
    screen.boot()

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    try:
        server.serve_forever(poll_interval=0.3)
    except KeyboardInterrupt:
        pass
    finally:
        if advert:
            advert.stop()
        server.server_close()
        print("\nMock screen stopped.")


if __name__ == "__main__":
    main()
