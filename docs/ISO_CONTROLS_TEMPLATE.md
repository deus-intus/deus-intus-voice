# ISO Controls Mapping Template (Draft / Unassessed)

| Framework | Control Area | Repo Evidence | Status |
| :--- | :--- | :--- | :--- |
| ISO/IEC 27001:2022 | Access & transport guards | `server.py` (PIN, rate limit, `HttpOnly`, `Origin`) | Partial (needs formal review) |
| ISO/IEC 42001:2023 | AI lifecycle & fallback | `deus_voice.py`, `docs/AI_INVENTORY.md` | Draft |
| ISO/IEC 25010 | Functional suitability & tests | `tests/test_deus_voice.py` | Partial |
| ISO/IEC 5055:2021 | Static & syntax checks | `.github/workflows/ci.yml` | Partial |
