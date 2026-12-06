# SSADS Phase 5: Vulnerability Register & Technical Report Outline

## Part 1 — Vulnerability Register

| ID | Vulnerability | Severity | Evidence | Remediation | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive Privileges** (`postgres` usage, open `PUBLIC`, no row isolation) | **Critical** | `03_rbac/03_rbac.sql`, `03_rbac/04_rls.sql`, and `09_assessment/final_db_audit.sql` verify `api_login` (`NOINHERIT`, zero direct tables), dropped direct `*_staff` policies, and active `customers_self` / `accounts_self` / `tx_self` policies. | Enforced per-request `SET LOCAL ROLE` and `set_config(..., true)` GUCs in `app/db/transaction_context.py` and `dashboard.py`; confined staff operations to masked `SECURITY DEFINER` routines. | **Mitigated** |
| **VULN-02** | **Plaintext PII, Weak Hashes & Unredacted Audit Trails** | **Critical** | Argon2id (`19 MiB`) in `app/core/security.py`, `pyotp` MFA, `bank.seal_text()`/`hmac_text()` in `05_data_protection/05_data_protection.sql`, and redacted triggers in `07_auditing/06_auditing.sql`. | Migrated passwords to Argon2id + `pyotp`; revoked `PUBLIC` on `pgcrypto` helpers; redacted `password_hash`, `mfa_secret_enc`, and PII fields inside `audit.log_change()`. | **Mitigated** |
| **VULN-03** | **SQL Injection (SQLi) & Verbose Error Leakage** | **Critical** | Demonstrated on isolated `ssads_baseline` (`06_sqli_lab/vulnerable_app.py`, port `5000`) vs. `06_sqli_lab/secure_app.py` (port `5001`) and FastAPI bound `:param` queries (`09_assessment/run_pentest.py` `leak=False`). | Used parameterized SQLAlchemy Core statements + `ESCAPE '\'` LIKE escaping and sanitized JSON error handlers (`app/api/errors.py`). | **Mitigated & Verified (In-Process)** |
| **VULN-04** | **Malicious DBA / Insider Ledger Tampering** | **High** | Simulated in `08_integrity/05_tamper_test.sql` (`DISABLE TRIGGER trg_tx_immutable` -> `UPDATE bank.transactions` -> `ENABLE TRIGGER`), immediately flagged by `audit.verify_tx_chain()`. | Enforced append-only triggers (`bank.block_change()`), per-account SHA-256 chaining (`bank.chain_tx_row()`), and Level 2 Merkle commitments (`audit.ledger_anchors`). | **Mitigated** |
| **VULN-05** | **Broken Auth, Mass Assignment, Wildcard CORS & Brute Force** | **High** | Verified by `10_apps/backend_api/tests` (13 passed, 1 integration deselected) and `09_assessment/run_pentest.py` (8 / 8 scenarios `SECURE`). | HS256 JWTs with `jti` revocation, 2-step employee login challenge, Pydantic `extra='forbid'`, strict CORS origin allowlist, and `RateLimitMiddleware` (`429`). | **Mitigated & Verified (In-Process)** |
| **VULN-06** | **Privileged `dba` Self-Registration & Client Divergence** | **Critical** | `RegisterRequest.job_role` + `bank.auth_register_employee` reject `dba` (`422`); Electron (`23` Vitest checks + `vite` build) & Flutter wired to `/api/v1/*` on port `8000`. | Unified Electron Desktop and Flutter Mobile onto FastAPI `:8000` with strict role allowlists and in-memory / `FlutterSecureStorage` token handling. | **Mitigated & Integrated** |

---

## Part 2 — Technical Report Structure

1. **System Architecture & Defense-in-Depth Topology**: Mobile (Flutter), Desktop (Electron), FastAPI (`:8000`), Auditor Dashboard (`:5003`), PostgreSQL 16 (`ssads_secure`), and Merkle anchoring.
2. **Database Design & Least Privilege**: 11 tables across `bank` and `audit`; `api_login` `NOINHERIT` connection role; `SET LOCAL ROLE`; RLS vs. `SECURITY DEFINER` masked procedures; deterministic lock-ordered `transfer_funds` / `staff_transfer_funds`.
3. **FastAPI Security Controls**: Argon2id (`19 MiB`), `pyotp` 2-step MFA challenge, HS256 JWT + JTI denylist, `RateLimitMiddleware`, `RequestContextMiddleware`, strict CORS, and `extra='forbid'`.
4. **Client Hardening**: Electron CSP / preload isolation / in-memory JWT; Flutter HTTPS enforcement, `CertificatePinning`, `AuthInterceptor`, `RedactingLogInterceptor`, and persistent UUID v4 idempotency.
5. **SQLi Lab, Hardening Guide & Tamper Proof**: `06_sqli_lab/` (`ssads_baseline`), `04_hardening/hardening_guide.md`, `08_integrity/05_tamper_test.sql`, `05_data_protection/backup_bank.dump`.
6. **Integrated Verification Results & Pending Host Runs**: Observed in-process FastAPI `pytest` (`13 passed`), `run_pentest.py` (`8/8 SECURE`), Electron `npm run build` + Vitest (`5 files / 23 tests`), plus explicit commands for live PostgreSQL SQL bootstrap and Flutter SDK verification.
