#!/usr/bin/env python3
"""Standalone HTTP server for Deus Intus Voice.

Serves the installable PWA at /voice, enforces signed HttpOnly session cookies
and PIN login rate-limiting, and exposes /healthz. Uses Python standard library only.
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import secrets
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from deus_voice import Voice


class StandaloneApp:
    """Minimal host object implementing the interface expected by Voice."""

    def __init__(self, port: int, pin: str, secret: bytes) -> None:
        self.port = port
        self._pin = pin
        self.governance_secret = secret
        self._lock = threading.Lock()
        self._attempts: dict[str, deque[float]] = {}
        self._max_attempts = 5
        self._window_seconds = 300

    def verify_pin(self, candidate: str) -> bool:
        if not self._pin:
            return False
        return hmac.compare_digest(candidate.strip().encode("utf-8"), self._pin.encode("utf-8"))

    def allow_login(self, client: str) -> bool:
        now = time.monotonic()
        with self._lock:
            bucket = self._attempts.setdefault(client, deque())
            while bucket and bucket[0] < now - self._window_seconds:
                bucket.popleft()
            return len(bucket) < self._max_attempts

    def record_login(self, client: str, outcome: str) -> None:
        with self._lock:
            if outcome == "ACCEPTED":
                self._attempts.pop(client, None)
            elif outcome == "REJECTED":
                bucket = self._attempts.setdefault(client, deque())
                bucket.append(time.monotonic())


class DeusVoiceHandler(BaseHTTPRequestHandler):
    server_version = "DeusIntusVoice/1.0"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        if os.environ.get("DEUS_VOICE_VERBOSE") == "1":
            super().log_message(format, *args)

    def send_body(
        self,
        status: int,
        body: bytes,
        content_type: str,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        self.send_response(status)
        self.server.voice.headers(self)  # type: ignore[attr-defined]
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for key, value in extra_headers or []:
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/":
            self.send_body(302, b"", "text/plain; charset=utf-8", [("Location", "/voice")])
            return
        if path in ("/health", "/healthz"):
            payload = json.dumps({"ok": True, "service": "deus-intus-voice"}).encode("utf-8")
            self.send_body(200, payload, "application/json; charset=utf-8")
            return
        if self.server.voice.handles(path):  # type: ignore[attr-defined]
            self.server.voice.get(self, path)  # type: ignore[attr-defined]
            return
        self.send_body(404, b'{"error":"Not found."}', "application/json; charset=utf-8")

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path.startswith("/voice/"):
            self.server.voice.post(self, path)  # type: ignore[attr-defined]
            return
        self.send_body(404, b'{"error":"Not found."}', "application/json; charset=utf-8")


def _load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def create_server(host: str, port: int, pin: str, secret: bytes | None = None) -> ThreadingHTTPServer:
    session_secret = secret if secret is not None else secrets.token_bytes(32)
    server = ThreadingHTTPServer((host, port), DeusVoiceHandler)
    actual_port = server.server_address[1]
    app = StandaloneApp(port=actual_port, pin=pin, secret=session_secret)
    server.app = app  # type: ignore[attr-defined]
    server.voice = Voice(app)  # type: ignore[attr-defined]
    return server


def main() -> None:
    _load_dotenv(Path(__file__).resolve().parent / ".env")
    parser = argparse.ArgumentParser(description="Run the standalone Deus Intus Voice server.")
    parser.add_argument("--host", default=os.environ.get("DEUS_VOICE_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("DEUS_VOICE_PORT", "9460")))
    args = parser.parse_args()

    pin = os.environ.get("DEUS_VOICE_PIN", "").strip()
    if not pin:
        raise SystemExit(
            "Error: DEUS_VOICE_PIN is required. Copy .env.example to .env and set DEUS_VOICE_PIN."
        )
    env_secret = os.environ.get("DEUS_VOICE_SECRET", "").strip()
    secret = env_secret.encode("utf-8") if env_secret else secrets.token_bytes(32)
    if not env_secret:
        print("Warning: DEUS_VOICE_SECRET not set; using an ephemeral secret (sessions reset on restart).")

    server = create_server(args.host, args.port, pin, secret)
    host, port = server.server_address[0], server.server_address[1]
    print(f"Deus Intus Voice running at http://{host}:{port}/voice")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Deus Intus Voice.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
