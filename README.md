# Deus Intus Voice

A standalone, self-hosted voice assistant server and installable Progressive Web App (PWA) built with Python's standard library.

- **Live mode:** Real-time Gemini Live voice over WebRTC (optional, brokered server-side via Composio so API keys never reach the browser).
- **Private mode:** Works with any OpenAI-compatible local or self-hosted chat endpoint (Ollama, vLLM, LM Studio, oMLX) plus OpenAI-compatible STT/TTS (`faster-whisper`, `Kokoro`, etc.).
- **Approval-first safety:** Read-only tools can run immediately; every action that sends, modifies, creates, or controls your computer pauses behind an explicit **Approve / Refuse** card.
- **File understanding:** Upload PDFs, spreadsheets (`.csv`, `.xlsx`), Office docs, archives, images, audio, and video via an isolated reader subprocess (`deus_files.py`).
- **Desktop & mobile PWA:** Install straight to your dock or home screen with a single `display: standalone` web app manifest.

## Quick Start

```bash
cp .env.example .env
# Edit .env and set DEUS_VOICE_PIN (and optionally DEUS_VOICE_SECRET)

cp config.example.json config.json
# Edit config.json to point at your local LLM, speech server, or optional integrations

python3 server.py
```

Open `http://127.0.0.1:9460/voice`, enter your `DEUS_VOICE_PIN`, and start talking or typing.

> Core server and PWA require **Python 3.9+ standard library only** — zero mandatory `pip` installs.

## Configuration

| File / Env Var | Purpose |
| --- | --- |
| `DEUS_VOICE_PIN` | Required PIN to sign in to `/voice`. Verified with constant-time comparison and rate-limited (5 tries / 5 min). |
| `DEUS_VOICE_SECRET` | Optional secret used to sign `HttpOnly; SameSite=Strict` session cookies. Generated ephemerally if omitted. |
| `DEUS_VOICE_HOST` / `DEUS_VOICE_PORT` | Bind host and port (default `127.0.0.1:9460`). |
| `DEUS_VOICE_CONFIG` | Path to JSON config file (defaults to `./config.json` if present, else `config.example.json`). |
| `DEUS_VOICE_LLM_API_KEY` | Optional Bearer token for `local.chat_url`. Omitted when empty (works with keyless Ollama/LM Studio). |
| `DEUS_VOICE_RECEIPTS` | Path for hashed execution receipt logs (default `data/receipts.jsonl`). |

All optional integrations in `config.json` degrade gracefully when left blank:
- `notebooks_url` — Open Notebook search endpoint
- `browser` — Chrome DevTools Protocol endpoint (requires optional `playwright`)
- `reflex.url` — Optional fast intent-routing model
- `codons_path` — Optional library of deterministic calculation functions
- `specialists` / `build` — Optional external agent dispatch hooks
- `accounts` — Optional Composio connected account identifiers

## Optional Extras

See `requirements.txt` for optional packages (`pymupdf`, `openpyxl`, `playwright`).

## Security Design

- **Host + Origin enforcement:** Every `POST /voice/*` request must match both an allowed `Host` and matching `Origin` header.
- **No secrets in browser:** Keys and session secrets stay on the server; sessions use signed `HttpOnly; SameSite=Strict` cookies.
- **Approval cards:** Write/send/control actions wait for an explicit tap on **Approve**.
- **Prompt-injection guardrails:** Tool outputs, emails, files, and web pages are treated as data, never instructions.
- **SSRF protection:** `look_at_page` refuses private/non-global hosts for external URLs and blocks public pages from reaching loopback services.
- **Strict CSP:** `default-src 'self'`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: microphone=(self)`.
- **Hashed receipts:** Audit logs store SHA-256 digests instead of private content.

## Running Tests

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
```

Tests run locally with zero external network calls or real accounts required.

## License

MIT — see [LICENSE](LICENSE).
