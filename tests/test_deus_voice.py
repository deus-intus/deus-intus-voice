"""Standalone safety and behaviour tests for Deus Intus Voice. No network, no real accounts."""
from __future__ import annotations

import http.client
import json
import os
import pathlib
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import deus_voice
import server as voice_server


class StandaloneVoiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        deus_voice.RECEIPTS = pathlib.Path(self._tmp.name) / "receipts.jsonl"
        self.httpd = voice_server.create_server("127.0.0.1", 0, pin="246810", secret=b"test-secret-" * 4)
        self.port = self.httpd.server_address[1]
        self.host = f"127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def _request(self, method: str, path: str, body: bytes | None = None, headers: dict[str, str] | None = None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            data = resp.read()
            return resp.status, dict(resp.getheaders()), data
        finally:
            conn.close()

    def _login(self, pin: str = "246810"):
        body = f"pin={pin}".encode("utf-8")
        headers = {
            "Host": self.host,
            "Origin": f"http://{self.host}",
            "Content-Type": "application/x-www-form-urlencoded",
        }
        return self._request("POST", "/voice/login", body=body, headers=headers)

    def test_root_redirects_to_voice_and_healthz_ok(self) -> None:
        status, headers, _ = self._request("GET", "/")
        self.assertEqual(status, 302)
        self.assertEqual(headers.get("Location"), "/voice")

        status, _, data = self._request("GET", "/healthz")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data), {"ok": True, "service": "deus-intus-voice"})

    def test_login_page_and_security_headers(self) -> None:
        status, headers, data = self._request("GET", "/voice")
        self.assertEqual(status, 200)
        self.assertIn(b"Access PIN", data)
        self.assertNotIn(b"/iso-brand/", data)
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))

    def test_static_assets_served(self) -> None:
        for asset in ("/voice.css", "/voice.js", "/voice-orb.js", "/voice-sw.js", "/voice.webmanifest", "/voice-icon-192.png", "/voice-icon-512.png"):
            status, _, data = self._request("GET", asset)
            self.assertEqual(status, 200, asset)
            self.assertGreater(len(data), 0, asset)

    def test_unauthenticated_state_and_post_rejected(self) -> None:
        status, _, _ = self._request("GET", "/voice/state")
        self.assertEqual(status, 401)

        status, _, _ = self._request(
            "POST",
            "/voice/tool",
            body=json.dumps({"name": "check_progress", "arguments": {}}).encode(),
            headers={"Host": self.host, "Origin": f"http://{self.host}", "Content-Type": "application/json"},
        )
        self.assertEqual(status, 401)

    def test_mismatched_origin_rejected_with_403(self) -> None:
        status, _, _ = self._request(
            "POST",
            "/voice/login",
            body=b"pin=246810",
            headers={"Host": self.host, "Origin": "https://evil.example", "Content-Type": "application/x-www-form-urlencoded"},
        )
        self.assertEqual(status, 403)

    def test_pin_login_sets_cookie_and_unlocks_app(self) -> None:
        status, headers, _ = self._login("999999")
        self.assertEqual(status, 303)
        self.assertEqual(headers.get("Location"), "/voice?try=again")
        self.assertNotIn("Set-Cookie", headers)

        status, headers, _ = self._login("246810")
        self.assertEqual(status, 303)
        self.assertEqual(headers.get("Location"), "/voice")
        cookie = headers.get("Set-Cookie", "")
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)

        cookie_pair = cookie.split(";", 1)[0]
        status, _, data = self._request("GET", "/voice", headers={"Cookie": cookie_pair})
        self.assertEqual(status, 200)
        self.assertIn(b"What do you need?", data)

        status, _, state_data = self._request("GET", "/voice/state", headers={"Cookie": cookie_pair})
        self.assertEqual(status, 200)
        state = json.loads(state_data)
        self.assertIn("specialists", state)
        self.assertIn("jobs", state)
        self.assertIn("cards", state)

    def test_login_rate_limit_blocks_after_five_failures(self) -> None:
        for _ in range(5):
            status, headers, _ = self._login("000000")
            self.assertEqual(headers.get("Location"), "/voice?try=again")
        status, headers, _ = self._login("246810")
        self.assertEqual(status, 303)
        self.assertEqual(headers.get("Location"), "/voice?try=later")

    def test_approval_card_gates_mac_control_and_refusal_never_runs(self) -> None:
        _, headers, _ = self._login("246810")
        cookie_pair = headers["Set-Cookie"].split(";", 1)[0]
        req_headers = {"Host": self.host, "Origin": f"http://{self.host}", "Cookie": cookie_pair, "Content-Type": "application/json"}

        with mock.patch("deus_voice.run") as run_mock:
            status, _, data = self._request(
                "POST",
                "/voice/tool",
                body=json.dumps({"name": "mac_control", "arguments": {"action": "set_volume", "value": "30"}}).encode(),
                headers=req_headers,
            )
            self.assertEqual(status, 200)
            payload = json.loads(data)
            self.assertIn("card", payload)
            run_mock.assert_not_called()

            card_id = payload["card"]["id"]
            status, _, data = self._request(
                "POST",
                "/voice/decide",
                body=json.dumps({"card": card_id, "approve": False}).encode(),
                headers=req_headers,
            )
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(data)["state"], "refused")
            run_mock.assert_not_called()

    def test_approval_card_executes_only_after_approve(self) -> None:
        _, headers, _ = self._login("246810")
        cookie_pair = headers["Set-Cookie"].split(";", 1)[0]
        req_headers = {"Host": self.host, "Origin": f"http://{self.host}", "Cookie": cookie_pair, "Content-Type": "application/json"}

        ran = []
        def fake_run(args, timeout=60, stdin=None):
            ran.append(args)
            return 0, "ok", ""

        with mock.patch("deus_voice.run", side_effect=fake_run):
            _, _, data = self._request(
                "POST",
                "/voice/tool",
                body=json.dumps({"name": "mac_control", "arguments": {"action": "set_volume", "value": "42"}}).encode(),
                headers=req_headers,
            )
            card_id = json.loads(data)["card"]["id"]
            status, _, data = self._request(
                "POST",
                "/voice/decide",
                body=json.dumps({"card": card_id, "approve": True}).encode(),
                headers=req_headers,
            )
            self.assertEqual(status, 200)
            job_id = json.loads(data)["job"]
            for _ in range(50):
                _, _, jdata = self._request("GET", f"/voice/job/{job_id}", headers={"Cookie": cookie_pair})
                job = json.loads(jdata)
                if job["state"] != "running":
                    break
                time.sleep(0.05)
            self.assertEqual(job["state"], "done")
            self.assertEqual(len(ran), 1)
            self.assertIn("42", " ".join(ran[0]))

    def test_csv_upload_sums_columns_locally(self) -> None:
        _, headers, _ = self._login("246810")
        cookie_pair = headers["Set-Cookie"].split(";", 1)[0]
        csv_bytes = b'Item,Amount\nRent,"1,200"\nTea,10.50\n'
        status, _, data = self._request(
            "POST",
            "/voice/file",
            body=csv_bytes,
            headers={
                "Host": self.host,
                "Origin": f"http://{self.host}",
                "Cookie": cookie_pair,
                "Content-Type": "application/octet-stream",
                "X-File-Name": "costs.csv",
            },
        )
        self.assertEqual(status, 200)
        job_id = json.loads(data)["job"]
        for _ in range(80):
            _, _, jdata = self._request("GET", f"/voice/job/{job_id}", headers={"Cookie": cookie_pair})
            job = json.loads(jdata)
            if job["state"] != "running":
                break
            time.sleep(0.05)
        self.assertEqual(job["state"], "done")
        self.assertIn("Amount: total 1210.5, lowest 10.5, highest 1200", job["result"]["opening"])

    def test_optional_integrations_fail_gracefully_when_unconfigured(self) -> None:
        voice = self.httpd.voice
        self.assertIn("error", voice.tool("search_notebooks", {"words": "notes"}))
        self.assertIn("error", voice.tool("build_with_review", {"job": "add a button"}))
        self.assertIn("error", deus_voice.run_codon(voice.codons, "1", {}))

    def test_banned_words_and_page_address_guards(self) -> None:
        with self.assertRaises(ValueError):
            deus_voice.page_address("javascript:alert(1)")
        with self.assertRaises(ValueError):
            deus_voice.page_address("https://user:pass@example.com")
        self.assertEqual(deus_voice.page_address("localhost:8080").scheme, "http")
        self.assertEqual(deus_voice.page_address("example.com").scheme, "https")

    def test_llm_auth_header_reads_env_and_omits_when_empty(self) -> None:
        with mock.patch.dict(os.environ, {"DEUS_VOICE_LLM_API_KEY": ""}, clear=False):
            self.assertEqual(deus_voice._llm_auth_header(), {})
        with mock.patch.dict(os.environ, {"DEUS_VOICE_LLM_API_KEY": "sk-test-123"}, clear=False):
            self.assertEqual(deus_voice._llm_auth_header(), {"Authorization": "Bearer sk-test-123"})


if __name__ == "__main__":
    unittest.main()
