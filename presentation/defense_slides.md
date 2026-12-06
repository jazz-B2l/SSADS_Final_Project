# SSADS — Secure Banking Database Infrastructure
## M1 Cybersecurity Oral Defense Presentation

---

## Slide 1: Project Title & Team Mission
### Secure Banking Database Infrastructure (`ssads_secure`)

- **Objective:** Eliminate baseline critical flaws (superuser DB connections, plaintext PII, SQL injection, insider ledger tampering, weak auth) using full-stack defense-in-depth.
- **Database Engine:** PostgreSQL 16 (`ssads_secure`, schemas `bank` + `audit`)
- **Application Layer:** Async FastAPI REST API (`port 8000`) + Read-Only Auditor Dashboard (`port 5003`)
- **Clients:** Flutter Mobile App (`10_apps/mobile_app`) + Electron Desktop Platform (`10_apps/desktop_app`)
- **Policy:** Synthetic lab dataset only (`scripts/seed_demo.py`, `scripts/synthetic_identities.py`)

---

## Slide 2: End-to-End Architecture

```mermaid
flowchart LR
    Mobile["Flutter Mobile App<br/>(Customer)"] -->|HTTPS / Bearer JWT| API["FastAPI Backend (:8000)<br/>Argon2id + PyOTP + HS256 JWT"]
    Desktop["Electron Desktop App<br/>(Staff / Auditor)"] -->|In-Memory JWT + CSP| API
    Monitor["Auditor Dashboard (:5003)"] -->|SET LOCAL ROLE auditor_role| DB[("PostgreSQL 16<br/>ssads_secure")]
    API -->|"api_login (NOINHERIT)<br/>SET LOCAL ROLE + set_config(..., true)"| DB
    DB -->|"Merkle Root Only"| Blockchain["Private Blockchain Anchor"]
```

- **Strict Separation:** Clients never talk directly to PostgreSQL; every API connection uses `api_login` (`NOINHERIT`, zero direct table grants).

---

## Slide 3: Least Privilege, RBAC & Row-Level Security (VULN-01)

- **Role Architecture ([03_rbac.sql](file:///E:/study/SSADS_Final_Project/03_rbac/03_rbac.sql), [04_rls.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_rls.sql)):**
  - `api_login`: Login connection pool role (`NOINHERIT`, `NOBYPASSRLS`, `CONNECTION LIMIT 30`) — holds zero table privileges.
  - `api_auth` (`NOLOGIN`): Execute-only on `auth_lookup_*`, `auth_register_*`, and `auth_record_login`.
  - `api_customer` (`NOLOGIN`): `SELECT` on `customers` / `accounts` / `transactions` filtered by RLS (`customer_id = bank.current_customer_id()`) + `transfer_funds()`.
  - `api_staff` (`NOLOGIN`): Direct `*_staff` table policies dropped; employees call masked `SECURITY DEFINER` routines only (`staff_*`).
  - `auditor_role` (`NOLOGIN`): Read-only access to `login_events`, `audit_logs`, `access_events`, `ledger_anchors`, and verification functions.
  - `dba_role` & `anchor_service`: Deliberately **not** granted to `api_login`.
- **Transaction Safety:** `SET LOCAL ROLE` and `set_config(..., true)` automatically reset when every pooled transaction ends.

---

## Slide 4: Cryptography, Credentials & PII Isolation (VULN-02)

- **Argon2id + TOTP MFA ([security.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/core/security.py)):**
  - Passwords hashed with OWASP-profile Argon2id (`19 MiB` memory, `time_cost=2`, `parallelism=1`).
  - Constant-work dummy checks (`consume_dummy_check`) mitigate user-enumeration timing side-channels.
  - Employee 2-step login (`/employee/login-challenge` -> `/employee/verify-mfa`) validates single-use 5-min challenge tokens + 6-digit `pyotp` TOTP codes (`valid_window=1`).
- **Sealed PII (`bank.customer_pii` + [05_data_protection.sql](file:///E:/study/SSADS_Final_Project/05_data_protection/05_data_protection.sql)):**
  - `pgp_sym_encrypt` via `bank.seal_text()` + keyed SHA-256 lookup digests via `bank.hmac_text()`.
  - Raw `pgcrypto` functions revoked from `PUBLIC`.
  - Manager-only `/staff/customers/{id}/pii/reveal` requires a written reason, logged permanently in `audit.access_events`.

---

## Slide 5: FastAPI Security & Client Hardening (VULN-03, VULN-05, VULN-06, VULN-07)

- **FastAPI Guards (`10_apps/backend_api`):**
  - Parameterized SQLAlchemy Core (`:param`) queries everywhere + `ESCAPE '\'` inside `staff_search_customers`.
  - Short-lived HS256 JWT (`15m` access / `8h` rotating refresh) with strict claims (`iss`, `aud`, `jti`, `nbf`, `exp`), `alg:none` rejection, and `/logout` JTI denylist.
  - Sliding-window `RateLimitMiddleware` (`429 Retry-After`), Pydantic `ConfigDict(extra='forbid')` (`422` mass-assignment block), DBA self-registration rejection (`422`), strict CORS origin allowlist, and defensive response headers (`nosniff`, `DENY`, `no-store`).
- **Client Hardening:**
  - **Desktop (`10_apps/desktop_app`):** Strict CSP, `sandbox: true`, `contextIsolation: true`, in-memory JWT storage (`client.ts`).
  - **Mobile (`10_apps/mobile_app`):** HTTPS default (`ALLOW_CLEARTEXT_LOOPBACK` only for lab loopback), leaf DER SHA-256 `CertificatePinning`, `FlutterSecureStorage`, queued refresh `AuthInterceptor`, UUID v4 idempotency persistence, and `SignUpScreen`.

---

## Slide 6: PostgreSQL 16 & Windows OS Hardening (`04_hardening/`)

- **Network & Transport Hardening (`postgresql.conf` & `pg_hba.conf`):**
  - Loopback binding (`listen_addresses = 'localhost'`), TLS 1.2+ (`ssl = on`), `password_encryption = scram-sha-256`.
  - `pg_hba.conf`: `hostnossl ... reject` followed by `hostssl ssads_secure api_login 127.0.0.1/32 scram-sha-256`.
- **Host Controls:**
  - **BitLocker FDE** on volumes holding PostgreSQL `data/` and binary backups (`backup_bank.dump`).
  - **Windows Defender Firewall** blocking external ingress on TCP `5432`.
  - **NTFS ACLs (`icacls`)** restricting `bin/`, `data/`, and `server.key` exclusively to `NT SERVICE\postgresql-x64-16`, `Administrators`, and `SYSTEM`.

---

## Slide 7: Multi-Layer Auditing & Tamper-Evident Ledger (VULN-04)

- **Three Audit Layers:**
  1. `postgresql.conf` connection/statement logs + `pgAudit` (`write, ddl, role, misc`).
  2. Trigger-based `audit.audit_logs` (`audit.log_change()`) recording `actor_type`, `actor_id`, and `client_ip` with password/MFA/PII column redaction.
  3. Immutable `audit.access_events` recording staff searches, views, account status changes, and manager PII reveals.
- **Level 1 & Level 2 Ledger Integrity:**
  - `bank.block_change()` triggers block `UPDATE`, `DELETE`, and `TRUNCATE` on `transactions`, `login_events`, `audit_logs`, and `ledger_anchors`.
  - `bank.chain_tx_row()` computes per-account SHA-256 `row_hash` under `pg_advisory_xact_lock` (locked in ascending `account_id` order inside `transfer_funds` / `staff_transfer_funds`).
  - Malicious DBA simulation ([05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql)): disabling `trg_tx_immutable` bypasses audit logs, yet `audit.verify_tx_chain()` immediately flags corrupted rows and broken links; `audit.compute_merkle_root()` commits batch roots off-database.

---

## Slide 8: Live SQLi Lab & Integrated Verification Results

- **SQLi Lab (`06_sqli_lab/` on isolated `ssads_baseline`):**
  - `vulnerable_app.py` (`:5000`, `LAB_ACK` guarded) proves how string concatenation + raw errors expose tables.
  - `secure_app.py` (`:5001`) proves `api_login` + `SET LOCAL ROLE api_staff` + parameterized `staff_search_customers` stops injection cleanly.
- **Verified Automated Suites (Latest Observed Runs):**
  - **FastAPI Contract, Unit & Live PostgreSQL Integration Tests:** **13 passed** (`-m "not integration"`) against default config and **14 / 14 passed** (including `test_postgres_integration.py`) against live PostgreSQL (`ssads_test`).
  - **Live `ssads_secure` + Mobile HTTP Verification:** `final_db_audit.sql` + `verify_tx_chain()` (`0` broken rows, `0` PII/credential grants, `11` RLS tables, `api_login` `NOINHERIT`) and `11` live Mobile HTTP flows (`:8000` -> login, MFA, RLS, replay, refresh, logout) passed; mutating SignUp + `250.00 DZD` transfer verified on `ssads_test`.
  - **Security Pentest Suite ([run_pentest.py](file:///E:/study/SSADS_Final_Project/09_assessment/run_pentest.py) `--in-process`):** **8 / 8 scenarios SECURE** (No-JWT `401`, cross-actor `403`, DBA signup `422`, mass-assignment `422`, SQLi `leak=False`, strict CORS + security headers, JWT `alg:none` & logout revocation `401`, auth rate limit `429`).
  - **Desktop App (`10_apps/desktop_app`):** Main & renderer `tsc` + Vite bundle succeeded; Vitest passed **5 test files / 23 tests**.

---

## Slide 9: Deployment Commands & Pending Host Checks

- **Database & Seed Bootstrap (copy `.env.example` to `.env` and set DB passwords / `JWT_SECRET` / `PII_KEY`):**
  ```powershell
  .\10_apps\backend_api\.venv\Scripts\python.exe scripts\apply_schema.py --target secure --database ssads_secure
  .\10_apps\backend_api\.venv\Scripts\python.exe scripts\seed_demo.py
  psql -U postgres -d ssads_secure -f 09_assessment\final_db_audit.sql
  ```
- **Run Canonical Stack:**
  ```powershell
  # Terminal 1 — FastAPI Backend (:8000)
  .\10_apps\backend_api\.venv\Scripts\uvicorn.exe app.main:app --app-dir 10_apps\backend_api --host 127.0.0.1 --port 8000

  # Terminal 2 — Standalone Auditor Dashboard (:5003)
  .\10_apps\backend_api\.venv\Scripts\python.exe 10_apps\backend_api\dashboard.py

  # Terminal 3 — Electron Desktop App
  npm --prefix 10_apps\desktop_app run dev
  ```
- **Host Pending Item (Explicit Scope):** Flutter CLI (`flutter analyze`, `flutter test`) and interactive device/emulator UI testing remain pending on a machine with Flutter SDK installed.
