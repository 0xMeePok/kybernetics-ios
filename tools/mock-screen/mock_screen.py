#!/usr/bin/env python3
"""
A stand-in for an ESPER screen, for testing the app without the hardware.

It answers the same HTTP routes as the player firmware 1.29.0
(kybernetics/firmware/main/wifi_update.c), keeps the same kind of log, and
checks every picture it is sent the way the screen does (header, kind, screen
size, CRC-32). It takes every kind the player shows: pictures (JPEG, GIF), text
designs, the shot counter, the clock, proximity, Forehead and Spin the Bottle.
--player 1.23.0 makes it a player from before its own Wi-Fi, which the app
turns down.

  GET  /info             firmware, version, board, own (its Wi-Fi's name), password, network...
  GET  /log?since=N      the last 8 KB of log, with X-Log-Start and X-Log-Next
  POST /serial           command lines, as over USB ("wifi?", "time ...", "shots 3", "near ?"...)
  POST /media            the 4 KB header + the picture; OK only if the CRC matches
  POST /update?board=ID&sig=HEX
                         a signed player (refused for another board, or unsigned)
  POST /network          ssid=...&password=... : join a shared network (Boards); empty ssid forgets
  GET  /screens          the screens it hears on the shared network, itself first

A real screen gives its own Wi-Fi's password (in /info) only to a phone on that
Wi-Fi. The mock can't tell, so it gives it to everyone, as if every phone were
on its own Wi-Fi; --shared makes it answer as a screen on a shared network.

Extra routes that only the mock has, for testing:

  GET  /mock             a page showing the last picture received ("what the glass shows")
  GET  /mock/picture     the last picture received, as a .jpg or .gif
  GET  /mock/fail?next=crc|size|drop|busy
                         make the next picture send fail in that way, once

Nothing but the Python 3 standard library is needed.

Run it with:    python3 tools/mock-screen/mock_screen.py
Stop it with:   Ctrl+C
Options:        python3 tools/mock-screen/mock_screen.py --help
"""

from __future__ import annotations

import argparse
import html
import json
import os
import signal
import socket
import struct
import sys
import threading
import time
import zlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

FIRMWARE = "ESPER player"
VERSION = "1.29.0"
OWN_WIFI_VERSION = "1.24.0"  # the first player with its own Wi-Fi
MEDIA_PARTITION = 0x230000  # 2,240 KB, like firmware/partitions.media.csv
HEADER_BYTES = 4096
LOG_BYTES = 8192  # logbuf.c keeps the last 8 KB
OWN_IP = "192.168.4.1"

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

# Networks a screen can be told to join (POST /network). "result" is what joining it
# does; any other name joins too.
NETWORKS = [
    {"ssid": "HomeWiFi", "rssi": -48, "password": "esper1234", "result": "ok"},
    {"ssid": "CoffeeShop", "rssi": -63, "password": None, "result": "ok"},
    {"ssid": "Neighbour", "rssi": -71, "password": "not-yours", "result": "ok"},
    {"ssid": "Silent", "rssi": -80, "password": "silent123", "result": "the router didn't answer"},
    {"ssid": "FarAway", "rssi": -91, "password": "faraway123", "result": "network not found (out of range, or 5 GHz only)"},
]
PROBLEM_WORD = {
    "wrong password": "password",
    "network not found (out of range, or 5 GHz only)": "not-found",
    "the router didn't answer": "no-answer",
}


def log_line(level: str, ms: int, tag: str, message: str) -> str:
    # The ESP32 Wi-Fi driver's own lines have no space after the tag ("wifi:wifi driver task: …");
    # the player's own "wifi" lines (wifi_update.c) have one.
    gap = "" if tag == "wifi" and message.startswith("wifi driver") else " "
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
        self.own_name = f"ESPER-{self.code.upper()}"
        # Twelve digits, kept in NVS on a real screen; the same every run here.
        self.own_password = args.own_password or str(zlib.crc32(self.code.encode()) * 997 % 10**12).zfill(12)
        width, height = (int(part) for part in args.screen.lower().split("x"))
        self.width, self.height = width, height
        self.ip = args.advertise_ip or lan_ip()
        port = "" if args.port == 80 else f":{args.port}"
        self.url = f"http://{self.ip}{port}/"
        # The shared network (Boards): none until it's told one, unless --shared.
        self.net = "joined" if args.shared else "none"
        self.network = "HomeWiFi" if args.shared else ""
        self.address = self.ip if args.shared else ""
        self.fail_next: str | None = None
        self.picture: bytes | None = None
        self.picture_kind: str | None = None
        self.save_dir = Path(args.save_dir).expanduser().resolve()
        self.save_dir.mkdir(parents=True, exist_ok=True)
        self.version = args.player
        # Every send kept whole (header and all), as it lands in the media partition.
        self.media_dir = Path(args.save_media).expanduser().resolve() if args.save_media else None
        self.media_sent = 0
        # Other screens it hears on the shared network: "ip=ESPER-NAME" from --peer.
        self.peers = [tuple(item.split("=", 1)) for item in args.peer]

    @property
    def own_wifi(self) -> bool:
        return not older(self.version, OWN_WIFI_VERSION)

    # ---- start-up, like app_main() in main.c and wifi_update_start() ----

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
        log.add("I", "phy_init", "phy_version 4863,a3a4459,Oct 28 2025,14:30:06", at=1158)
        log.blank()
        if self.own_wifi:
            network = f"; network {self.network}" if self.network else ""
            log.add("I", "wifi", f"own Wi-Fi {self.own_name} at http://{OWN_IP}/{network}", at=1248)
            if self.net == "joined":
                log.add("I", "wifi", f"@network joined {self.address}", at=2400)
        log.add("I", "esper", "running from ota_0; ota_1 is free for the next version", at=1268)

    # ---- the shared network, like set_network() and say_network() ----

    def say_network(self) -> None:
        if self.net == "joined":
            self.log.add("I", "wifi", f"@network joined {self.address}")
        elif self.net == "joining":
            self.log.add("I", "wifi", f"@network joining {self.network}")
        elif self.net == "failed":
            self.log.add("W", "wifi", f"@network failed {self.problem}")
        else:
            self.log.add("I", "wifi", "@network none")

    def set_network(self, ssid: str, password: str) -> None:
        with self.lock:
            self.network = ssid
            self.address = ""
            self.net = "joining" if ssid else "none"
        if not ssid:
            self.log.add("I", "wifi", "@forgot")
            self.say_network()
            return
        self.log.add("I", "wifi", f"@saved {ssid}")
        threading.Thread(target=self._join, args=(ssid, password), daemon=True).start()

    def _join(self, ssid: str, password: str) -> None:
        time.sleep(1)
        self.say_network()
        net = next((n for n in NETWORKS if n["ssid"] == ssid), None)
        if net is not None and net["password"] is not None and password != net["password"]:
            result = "wrong password"
        else:
            result = net["result"] if net else "ok"
        time.sleep(self.args.join_seconds)
        with self.lock:
            if self.network != ssid:
                return  # told another one meanwhile
            if result == "ok":
                self.net, self.address = "joined", self.ip
            else:
                self.net, self.problem = "failed", PROBLEM_WORD.get(result, "other")
        self.say_network()

    # ---- commands, like serial_cmd_wifi() ----

    def command(self, line: str) -> None:
        log = self.log
        line = line.strip()
        if not line:
            return
        if line == "wifi?":
            log.add("I", "wifi", f"@own {self.own_name}")  # the password only over USB
            self.say_network()
        elif line.startswith("time "):
            log.add("I", "clock", "time set")
        elif line.startswith("shots"):
            log.add("I", "shots", line[len("shots ") :] if line != "shots" else "count 0")
        elif line.startswith("near"):
            log.add("W", "near", "the mock has no radio: no boards nearby")
        else:
            log.add("I", "serial", f"> {line}")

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
                ("W", "picture was made by a newer website; update the firmware"),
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
    """A page on a private network, like wu_private_origin() in wifi_update_core.c."""
    host = urlsplit(origin).hostname or ""
    if host == "localhost":
        return True
    parts = host.split(".")
    if len(parts) != 4 or not all(part.isdigit() for part in parts):
        return False
    a, b = int(parts[0]), int(parts[1])
    return a in (10, 127) or (a == 192 and b == 168) or (a == 172 and 16 <= b <= 31)


def make_handler(screen: Screen):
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
            self.send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

        # -- routes --

        def do_OPTIONS(self) -> None:
            with screen.http_lock:
                if screen.own_wifi:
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
                    info = {"firmware": FIRMWARE, "version": screen.version, "board": screen.args.board, "hostname": screen.hostname}
                    if screen.own_wifi:
                        info["own"] = screen.own_name
                        if not screen.args.shared:
                            info["password"] = screen.own_password
                    info["screen"] = {"width": screen.width, "height": screen.height}
                    info["capacity"] = MEDIA_PARTITION
                    if screen.own_wifi:
                        with screen.lock:
                            info.update(network=screen.net, networkName=screen.network, address=screen.address, signed=True)
                    self.json(HTTPStatus.OK, info, cors=True)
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
                elif path == "/screens" and screen.own_wifi:
                    with screen.lock:
                        me = {"own": screen.own_name, "address": screen.address if screen.net == "joined" else "",
                              "board": screen.args.board, "version": screen.version, "heard": 0}
                    others = [{"own": name, "address": ip, "board": screen.args.board, "version": screen.version, "heard": 2}
                              for ip, name in screen.peers]
                    self.json(HTTPStatus.OK, {"screens": [me, *others]}, cors=True)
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
                elif not screen.own_wifi:
                    if announced:
                        self.rfile.read(announced)
                    self.not_found()
                elif path == "/serial":
                    if announced > 4096:
                        self.rfile.read(announced)
                        self.reply(HTTPStatus.BAD_REQUEST, False, "The command didn't arrive.")
                        return
                    for line in self.rfile.read(announced).decode("utf-8", "replace").split("\n"):
                        screen.command(line)
                    self.reply(HTTPStatus.OK, True, "")
                elif path == "/network":
                    body = self.rfile.read(announced).decode("utf-8", "replace") if announced < 400 else ""
                    form = parse_qs(body, keep_blank_values=True)
                    ssid, password = form.get("ssid", [""])[0], form.get("password", [""])[0]
                    if "ssid" not in form or len(ssid) > 32 or (password and not 8 <= len(password) <= 63):
                        self.reply(HTTPStatus.BAD_REQUEST, False, "Check the Wi-Fi network's name and password.")
                        return
                    screen.set_network(ssid, password)
                    self.reply(HTTPStatus.ACCEPTED, True, "Saved. Your screen is joining the network." if ssid else "Forgotten.")
                elif path == "/update":
                    self.update(announced)
                else:
                    if announced:
                        self.rfile.read(announced)
                    self.not_found()

        def update(self, announced: int) -> None:
            """Like update() in wifi_update.c, short of checking the signature itself."""
            query = self.query()
            body = self.rfile.read(announced) if 0 < announced <= 2 * 1024 * 1024 else b""
            board, sig = query.get("board", ""), query.get("sig", "")
            log = screen.log
            if board != screen.args.board:
                log.add("W", "wifi", f"@failed other-board {board}")
                self.reply(HTTPStatus.CONFLICT, False, "That update is for a different board.")
                return
            if len(sig) != 128 or any(c not in "0123456789abcdef" for c in sig):
                log.add("W", "wifi", "@failed unsigned")
                self.reply(HTTPStatus.FORBIDDEN, False, "That update isn't signed by Kybernetics.")
                return
            if len(body) < 64 * 1024 or len(body) != announced:
                log.add("W", "wifi", "@failed size")
                self.reply(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, False, "That isn't an update for this screen.")
                return
            for percent in (25, 50, 75, 100):
                log.add("I", "wifi", f"@progress {percent}")
            log.add("I", "wifi", f"@updated {screen.version}")
            self.reply(HTTPStatus.OK, True, "Updated. Your screen is restarting.")
            print(f"  mock       | took a signed update for {board} ({len(body)} bytes); a real screen restarts on it", flush=True)
            threading.Timer(1.0, screen.boot).start()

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
                state = f"on “{screen.network}” at {screen.address}" if screen.net == "joined" else f"own Wi-Fi {screen.own_name} only"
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
<p>Address <code>{html.escape(screen.url)}</code> · its own Wi-Fi {html.escape(screen.own_name)}, password <code>{html.escape(screen.own_password)}</code></p>
<h2>What the glass would show</h2><div class="glass">{picture}</div>
<p>This page refreshes every 3 seconds.</p></body></html>""".encode()

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser(description="A stand-in ESPER screen for testing the app.")
    parser.add_argument("--port", type=int, default=80, help="HTTP port (default 80, like the real screen)")
    parser.add_argument("--bind", default="0.0.0.0", help="address to listen on (default: every network)")
    parser.add_argument("--shared", action="store_true",
                        help="answer as a screen on a shared network (HomeWiFi) rather than to a phone on its own Wi-Fi")
    parser.add_argument("--own-password", help="its own Wi-Fi's 12-digit password (default: made from --code)")
    parser.add_argument("--peer", action="append", default=[], metavar="IP=ESPER-NAME",
                        help="another screen it hears on the shared network, for GET /screens (repeatable)")
    parser.add_argument("--code", default="4d4f43", help="the six hex digits in esper-xxxxxx (default 4d4f43)")
    parser.add_argument("--board", choices=sorted(BOARDS), default="devkit-30")
    parser.add_argument("--player", default=VERSION, help=f"player version it says it runs (default {VERSION}); before {OWN_WIFI_VERSION} it has no own Wi-Fi")
    parser.add_argument("--screen", default="170x320", help="screen size it reports (default 170x320)")
    parser.add_argument("--advertise-ip", help="address to report (default: this computer's LAN address)")
    parser.add_argument("--kbps", type=float, default=0, help="receive pictures this slowly, in KB/s (default: full speed)")
    parser.add_argument("--join-seconds", type=float, default=4, help="how long joining a shared network takes (default 4)")
    parser.add_argument("--save-dir", default=str(Path(__file__).with_name("received")), help="where the last picture is saved")
    parser.add_argument("--save-media", help="also keep every send whole (header and all) in this folder, numbered")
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

    print(f"Mock screen {screen.own_name} ({screen.width}x{screen.height}, player {screen.version}, {args.board})")
    print(f"  Its own Wi-Fi: {screen.own_name}, password {screen.own_password} (a real one is at http://{OWN_IP}/)")
    print(f"  {'On the shared network HomeWiFi' if args.shared else 'Answering as if every phone were on its own Wi-Fi'}")
    print(f"  This computer:     http://127.0.0.1{'' if args.port == 80 else f':{args.port}'}/")
    print(f"  iOS Simulator:     http://127.0.0.1{'' if args.port == 80 else f':{args.port}'}/ (type it under Connect by address)")
    print(f"  Other devices:     {screen.url}")
    print(f"  Android emulator:  http://10.0.2.2{'' if args.port == 80 else f':{args.port}'}/")
    print(f"  Last picture page: {screen.url}mock  (saved under {screen.save_dir})")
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
        server.server_close()
        print("\nMock screen stopped.")


if __name__ == "__main__":
    main()
