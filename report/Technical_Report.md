# SSADS — Secure Banking Database Infrastructure & Full-Stack Security Report

**Project:** Secure Systems Administration & Database Security (M1 Cybersecurity)  
**Target Database:** PostgreSQL 16 (`ssads_secure`)  
**Canonical Backend:** Async FastAPI Service (`10_apps/backend_api/app/main.py`, Port `8000`) & Standalone Read-Only Auditor Dashboard (`10_apps/backend_api/dashboard.py`, Port `5003`)  
**Client Applications:** Flutter Customer Mobile App (`10_apps/mobile_app`) & Electron Staff Desktop Platform (`10_apps/desktop_app`)  
**Verification Scope:** Synthetic lab dataset (`scripts/seed_demo.py`, `scripts/synthetic_identities.py`), in-process FastAPI unit/contract/security tests, and Electron TypeScript/Vitest suite.

---

## Executive Summary

This consolidated security report documents the hardened architecture, implementation, and integrated verification of the **SSADS Secure Banking System**. Rather than relying on a database superuser or ad-hoc plaintext storage, the platform enforces defense-in-depth across PostgreSQL 16 (`ssads_secure`), an asynchronous FastAPI middleware layer (`port 8000`), a separate read-only Auditor Monitoring Dashboard (`port 5003`), a Flutter customer mobile client, and an Electron staff desktop platform.

Key security controls implemented across the repository include:

1. **Least-Privilege Database Access (`api_login` + `NOINHERIT` + `SET LOCAL ROLE`)**: FastAPI (`app/db/transaction_context.py`) and the Auditor Dashboard connect as the unprivileged login role `api_login` (`NOINHERIT`, `NOSUPERUSER`, `NOBYPASSRLS`, `CONNECTION LIMIT 30`), which holds zero direct table privileges. Each database transaction switches explicitly to an allowlisted functional role (`api_auth`, `api_customer`, `api_staff`, or `auditor_role`) and binds `app.actor_type`, `app.actor_id`, `app.customer_id`, `app.client_ip`, `app.request_id`, and `app.pii_key` via `set_config(..., true)`.
2. **Dual-Layer Row-Level Security & Masked `SECURITY DEFINER` Workflows**: `api_customer` is constrained by RLS policies (`customers_self`, `accounts_self`, `tx_self`), while legacy `*_staff` direct table policies are dropped in [04_rls.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_rls.sql). Employees interact strictly through masked `SECURITY DEFINER` PL/pgSQL procedures (`SET search_path = pg_catalog, ...`) that enforce role rules in SQL as well as in FastAPI (`manager`-only PII reveals with mandatory reason logging in `audit.access_events`).
3. **Strong Cryptography & Identity Verification**:
   - **Argon2id Password Hashing** ([security.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/core/security.py)): OWASP-tuned `PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1, hash_len=32, salt_len=16, type=Type.ID)` with dummy constant-work timing defenses (`consume_dummy_check`).
   - **TOTP Two-Factor Authentication**: `pyotp` verification (`valid_window=1`) paired with `pgcrypto` encrypted secrets (`mfa_secret_enc`) and a two-step desktop login flow (`/api/v1/auth/employee/login-challenge` -> `/api/v1/auth/employee/verify-mfa`).
   - **Short-Lived HS256 JWTs with JTI Revocation**: `15`-minute access tokens, `8`-hour rotating refresh tokens, `5`-minute single-use challenge tokens, strict `algorithms=['HS256']`, and in-memory `jti` denylisting on refresh/logout.
   - **Confidential PII Sealing**: `bank.customer_pii` uses `bank.seal_text()` (`pgp_sym_encrypt`) and `bank.hmac_text()` (`hmac(..., 'sha256')`) with `PUBLIC` execute revoked on raw `pgcrypto` functions ([05_data_protection.sql](file:///E:/study/SSADS_Final_Project/05_data_protection/05_data_protection.sql)).
4. **Immutable Ledger Integrity (Hash Chaining + Merkle Root Anchoring)**: `bank.transactions`, `bank.login_events`, `audit.audit_logs`, and `audit.ledger_anchors` carry append-only triggers (`bank.block_change()`). Every transaction row is sequenced per account under `pg_advisory_xact_lock` and chained via SHA-256 (`bank.chain_tx_row()`), verified via `audit.verify_tx_chain()`, and batch-committed via `audit.compute_merkle_root()` and `audit.verify_root()`.
5. **Client Hardening**: Both desktop (`api/client.ts` + Electron `BrowserWindow` with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and CSP) and mobile (`FlutterSecureStorage`, HTTPS default with explicit `ALLOW_CLEARTEXT_LOOPBACK`, SHA-256 `CertificatePinning`, and UUID v4 idempotency persistence) avoid plaintext credential storage and enforce FastAPI `/api/v1/*` contracts.

---

## 1. System Architecture & Defense-in-Depth Topology

```mermaid
flowchart LR
    Mobile["Flutter Mobile App<br/>(Customer — MVVM/Riverpod)"] -->|HTTPS / Bearer JWT| API["FastAPI Backend<br/>10_apps/backend_api (:8000)"]
    Desktop["Electron Desktop App<br/>(Staff / Auditor — React TS)"] -->|HTTP/TLS + In-Memory JWT| API
    Monitor["Auditor Dashboard<br/>dashboard.py (:5003)"] -->|SET LOCAL ROLE auditor_role| DB[("PostgreSQL 16<br/>ssads_secure :5432")]
    API -->|"api_login (NOINHERIT)<br/>SET LOCAL ROLE + set_config(..., true)"| DB
    DB --> Anchor["Anchor Service (Future / Isolated)<br/>anchor_service role"]
    Anchor -->|"Merkle Root Only (audit.ledger_anchors)"| Chain["Private Blockchain"]
```

### Multi-Tier Trust Boundaries

1. **Client Boundary (`10_apps/mobile_app`, `10_apps/desktop_app`)**: Untrusted environment. No database drivers, no PostgreSQL credentials, and no plaintext secret storage. Desktop keeps access/refresh tokens solely in JS module memory (`client.ts`) protected by Electron `sandbox: true`, `contextIsolation: true`, and strict `Content-Security-Policy` headers ([index.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/main/index.ts)). Mobile stores tokens and pending transfer idempotency keys in `flutter_secure_storage` and enforces certificate leaf pinning via `CertificatePinning`.
2. **Application Boundary (`10_apps/backend_api`)**: Implements schema validation (`ConfigDict(extra='forbid')` against mass assignment), sliding-window rate limiting ([rate_limiting.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/middleware/rate_limiting.py)), defensive HTTP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`), strict CORS allowlist (prohibiting wildcard `*`), and JWT verification/revocation before database access.
3. **Database Boundary (`PostgreSQL 16 — ssads_secure`)**: Enforces SCRAM-SHA-256 + `hostssl` ([hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md)), transaction-local `SET LOCAL ROLE`, `search_path = 'pg_catalog'` safety, RLS, and `SECURITY DEFINER` encapsulation.

---

## 2. Database Design & Hardening (`ssads_secure`)

### 2.1 Schemas & Tables (`01_design/01_schema.sql` + `07_auditing/06_auditing.sql`)

| Schema | Table | Primary Purpose & Hardening Controls |
| :--- | :--- | :--- |
| `bank` | `employees` | Staff profiles with `job_role IN ('dba','teller','customer_service','auditor','manager')`; RLS enabled. |
| `bank` | `customers` | Customer profile attributes; `status IN ('active','suspended','closed')`; RLS policy `customers_self` for `api_customer`. |
| `bank` | `customer_pii` | Isolated confidential attributes encrypted via `bank.seal_text()` (`national_id_enc`, `address_enc`) + lookup digest `national_id_hash` (`hmac(..., 'sha256')`); RLS enabled; zero direct grants to `api_*` roles. |
| `bank` | `customer_credentials` | Argon2id `password_hash`, `pgp_sym_encrypt`-sealed `mfa_secret_enc`, `failed_attempts`, `locked_until`; RLS enabled; audited with `password_hash,mfa_secret_enc` redacted. |
| `bank` | `employee_credentials` | Separate employee credential store with brute-force lockout counters and redacted audit triggers. |
| `bank` | `accounts` | 20-digit `CHECK (account_number ~ '^[0-9]{20}$')`, non-negative `balance >= 0`, `status IN ('active','frozen','closed')`; RLS policy `accounts_self`. |
| `bank` | `transactions` | Append-only ledger with `idempotency_key` deduplication `UNIQUE (account_id, idempotency_key)`, `chain_seq`, `prev_hash`, `row_hash`, `trg_tx_immutable`, `trg_tx_no_truncate`, `trg_tx_chain`. |
| `bank` | `login_events` | Append-only authentication telemetry (`actor_type`, `channel`, `success`, `reason`, `client_ip`); immutable triggers + `auditor_role` SELECT RLS policy. |
| `audit` | `audit_logs` | Trigger-populated forensic table capturing `actor_type`, `actor_id`, `db_user`, `client_ip`, `action`, `old_data`, `new_data` with PII/credential redaction; immutable triggers + `auditor_role` RLS policy. |
| `audit` | `access_events` | Append-only record of sensitive staff actions (searches, customer views, PII reveals with justification, account freezes/unfreezes, integrity checks) ([06_auditing.sql](file:///E:/study/SSADS_Final_Project/07_auditing/06_auditing.sql)). |
| `audit` | `ledger_anchors` | Batch Merkle roots (`source IN ('transactions','audit_logs')`, `first_id`, `last_id`, `merkle_root`, blockchain metadata); no-delete / no-truncate triggers. |

### 2.2 Role Segregation & Least Privilege (`03_rbac/03_rbac.sql`, `03_rbac/04_rls.sql`)

- **`api_login`**: The sole connection account used by FastAPI and `dashboard.py`. Configured as `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 30`. Holds only `USAGE` on `bank`/`public` and `EXECUTE` on `bank.current_employee_status()`; zero direct table grants.
- **`api_auth` (`NOLOGIN`)**: Granted `EXECUTE` only on `bank.auth_lookup_*`, `bank.auth_register_*`, and `bank.auth_record_login` functions.
- **`api_customer` (`NOLOGIN`)**: Granted `SELECT` on `bank.customers`, `bank.accounts`, `bank.transactions` (all filtered by RLS `customer_id = bank.current_customer_id()`) plus `EXECUTE` on `bank.transfer_funds(...)`.
- **`api_staff` (`NOLOGIN`)**: Holds zero direct `SELECT`/`UPDATE` privileges on customer tables or PII. All staff operations execute inside masked `SECURITY DEFINER` routines (`staff_list_customers`, `staff_search_customers`, `staff_account_directory`, `staff_reveal_pii`, `staff_set_account_status`, `staff_transfer_funds`, etc.).
- **`auditor_role` (`NOLOGIN`)**: Read-only access to `bank.login_events`, `audit.audit_logs`, `audit.access_events`, `audit.ledger_anchors`, and `audit.verify_tx_chain()` / `audit.compute_merkle_root()` / `audit.verify_root()`.
- **`anchor_service` & `dba_role` (`NOLOGIN`)**: Deliberately **not** granted to `api_login`, guaranteeing that API compromise cannot elevate to DBA (`BYPASSRLS`) or forge blockchain anchor records.

### 2.3 Atomic Transfers & Concurrency Control

Customer transfers (`bank.transfer_funds`) and teller transfers (`bank.staff_transfer_funds`) inside [02_secure_functions.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/02_secure_functions.sql) lock source and destination accounts in deterministic ascending `account_id` order (`FOR UPDATE`), validate active account status, currency equality, and sufficient balance, check `(account_id, idempotency_key)` for safe retries, and insert the corresponding `transfer_out` and `transfer_in` rows cleanly under `trg_tx_chain`'s advisory transaction locks (`pg_advisory_xact_lock`).

---

## 3. FastAPI Backend Architecture & Controls (`10_apps/backend_api`)

The FastAPI service (`app/main.py`) exposes four versioned functional router groups plus `/health`:

| Router Prefix | Key Endpoints | Access Policy & DB Role |
| :--- | :--- | :--- |
| `/health` | `GET /health`, `GET /api/v1/health` | Unauthenticated liveness probes |
| `/api/v1/auth` | `POST /customer/login`, `/employee/login`, `/employee/login-challenge`, `/employee/verify-mfa`, `/register`, `/reauth`, `/refresh`, `/logout`, `GET /me` | `api_auth` inside `transaction_scope`; sliding-window `RateLimitMiddleware` (`AUTH_RATE_LIMIT=10/60s`); DBA self-registration blocked in both Pydantic `Literal` and PostgreSQL (`bank.auth_register_employee`) |
| `/api/v1/customer` | `GET /profile`, `/accounts`, `/accounts/{account_id}`, `/transactions`, `POST /transfers` | Requires `actor_type == "customer"`; verifies active status; switches to `api_customer` + sets `app.customer_id` |
| `/api/v1/staff` | `GET /dashboard-summary`, `/customers`, `/customers/directory`, `/customers/{id}`, `/customers/{id}/detail`, `/customers/{id}/accounts`, `/accounts`, `/accounts/{id}/transactions`, `/accounts/{id}/ledger`, `POST /customers/{id}/pii/reveal`, `POST /accounts/{id}/status`, `POST /transfers`, `POST /access-events` | Requires active non-DBA employee; enforces route-level roles (`manager` only for `/pii/reveal`, `staff_call` for `customer_service`/`teller`/`manager`) and switches to `api_staff` |
| `/api/v1/audit` | `GET /summary`, `/login-events`, `/logs`, `/access-events`, `/anchors`, `POST /verify-chain`, `POST /verify-root` | Requires `job_role == "auditor"`; switches to `auditor_role` |

---

## 4. Client Applications Integration

1. **Electron Desktop Platform (`10_apps/desktop_app`)**:
   - Connected directly to `http://127.0.0.1:8000/api/v1` via [client.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/api/client.ts).
   - Stores JWT `access_token` and `refresh_token` solely in module memory (`getInMemoryJwtToken` / `clearInMemoryJwtToken`) with automatic bearer injection and refresh rotation.
   - Supports 2-step employee login challenge + 6-digit TOTP MFA verification, self-registration (`SignUpPage.tsx` returning generated TOTP base32 secrets for newly registered staff), masked customer directory, manager PII reveal with mandatory justification modal, teller freeze/unfreeze and transfer forms, and auditor ledger/chain monitoring.
2. **Flutter Mobile Application (`10_apps/mobile_app`)**:
   - Uses MVVM + Riverpod + Dio + GoRouter (`/boot`, `/login`, `/signup`, `/home`, `/accounts`, `/transactions`, `/transfer`, `/profile`).
   - Wired to FastAPI `/api/v1/auth/*` and `/api/v1/customer/*` endpoints ([api_endpoints.dart](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/network/api_endpoints.dart)).
   - Enforces HTTPS by default (`https://127.0.0.1:8000`, cleartext restricted strictly to loopback when `ALLOW_CLEARTEXT_LOOPBACK=true`), leaf DER SHA-256 `CertificatePinning`, queued token refresh via `AuthInterceptor`, `RedactingLogInterceptor`, and persistent UUID v4 transfer idempotency keys in `flutter_secure_storage`.

---

## 5. SQL Injection Demonstration, Integrity & Hardening Guides

- **SQL Injection Lab (`06_sqli_lab/`)**: Isolated on database `ssads_baseline`. `vulnerable_app.py` (port `5000`, strictly gated behind `LAB_ACK=local-synthetic-only` and refused against `ssads_secure`) demonstrates classic string-concatenated SQLi and stack-trace leakage. `secure_app.py` (port `5001`) connects as `api_login`, executes `SET LOCAL ROLE api_staff`, and calls `bank.staff_search_customers` with parameterized queries and `ESCAPE '\'` LIKE sanitization.
- **Database Hardening (`04_hardening/`)**: Documents PostgreSQL 16 TLS configuration (`ssl = on`, `TLSv1.2+`, `scram-sha-256`), `pg_hba.conf` (`hostnossl ... reject`, `hostssl ssads_secure api_login 127.0.0.1/32 scram-sha-256`), `pgaudit` DDL/role/write logging, BitLocker FDE, Windows Firewall port `5432` rules, and `icacls` key ACLs (`server.key`).
- **Ledger Tamper Proof (`08_integrity/05_tamper_test.sql`)**: Simulates a malicious DBA disabling `trg_tx_immutable`, altering a transaction amount, and re-enabling the trigger without creating an `audit_logs` entry; `audit.verify_tx_chain()` detects both content hash mismatches and broken chain links immediately.
- **Database Backup (`05_data_protection/backup_bank.dump`)**: Custom binary `pg_dump -Fc` backup maintained alongside BitLocker protection guidance.

---

## 6. Vulnerability Register (Updated Architecture)

| ID | Vulnerability | Severity | Control / Proof in Codebase | Status |
| :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive Database Privileges & Tenant Cross-Read** | **Critical** | `api_login` (`NOINHERIT`, zero table grants) + per-transaction `SET LOCAL ROLE` (`transaction_context.py`) + PostgreSQL RLS (`customers_self`, `accounts_self`, `tx_self`) + live `ssads_secure` `final_db_audit.sql` proof (`0` direct PII/credential/audit grants, all `10` `has_table_privilege` checks `FALSE`, cross-tenant `/accounts/3` returns `404`). | **Mitigated & Verified (Live DB)** |
| **VULN-02** | **Plaintext PII, Weak Passwords & Secret Leakage in Audit Logs** | **Critical** | Argon2id (`19 MiB`, OWASP profile) + `pyotp` MFA (verified live with TOTP + repaired 16-char synthetic secrets) + `bank.seal_text()`/`hmac_text()` (`pgcrypto` revoked from `PUBLIC`) + redacted `audit.log_change()` triggers + `RedactingLogInterceptor`. | **Mitigated & Verified (Live DB)** |
| **VULN-03** | **SQL Injection & Verbose DB Error Leakage** | **Critical** | Bound SQLAlchemy Core `:param` queries everywhere + `ESCAPE '\'` in `staff_search_customers` + sanitized JSON error handlers (`install_error_handlers`); verified in `run_pentest.py` (`leak=False`) and `test_postgres_integration.py`. | **Mitigated & Verified** |
| **VULN-04** | **Insider / Malicious DBA Ledger Modification** | **High** | Append-only triggers (`block_change()`, all `19` triggers `ENABLED` in `ssads_secure`) + Level 1 SHA-256 chain (`trg_tx_chain` / `verify_tx_chain()`, `0` broken rows live) + Level 2 Merkle roots (`compute_merkle_root()`, `verify_root()`) + `05_tamper_test.sql`. | **Mitigated & Verified (Live DB)** |
| **VULN-05** | **Broken Auth, Mass Assignment, Weak CORS & Brute Force** | **High** | HS256 JWT (`exp`/`nbf`/`iss`/`aud`/`jti` + revocation), single-use 5-min MFA challenge, `ConfigDict(extra='forbid')` (`422`), strict CORS origin allowlist, and `RateLimitMiddleware` (`429`); verified by `pytest` + `run_pentest.py`. | **Mitigated & Verified (In-Process)** |
| **VULN-06** | **Privileged Self-Registration (`dba` Escalation)** | **Critical** | `RegisterRequest.job_role` Pydantic `Literal` excludes `dba`, and PostgreSQL `bank.auth_register_employee` rejects `dba`; verified in `run_pentest.py` (`HTTP 422`). | **Mitigated & Verified (In-Process)** |
| **VULN-07** | **Legacy Flask `:5002` / FastAPI `:8000` Client Divergence** | **High** | Desktop (`client.ts`) and Mobile (`api_endpoints.dart`, `SignUpScreen`, `AuthInterceptor`, `ErrorMapper`) unified onto canonical FastAPI `/api/v1/*` contracts; Electron build (`vite`) & Vitest (`23 tests`) pass. | **Mitigated & Integrated** |

---

## 7. Security Verification & Observed Test Evidence

### 7.1 Automated Backend, Pentest & Live PostgreSQL Results

- **Backend Unit & API Contract Suite** (`10_apps\backend_api\.venv\Scripts\pytest.exe 10_apps\backend_api\tests -v -m "not integration" -c 10_apps\backend_api\pytest.ini`):
  - **Result:** **13 passed, 1 deselected** (`integration` PostgreSQL test deselected cleanly under default `ssads_secure` configuration).
- **Full Backend Integration Suite Against Live PostgreSQL (`ssads_test`)** (`pytest -v` including `test_postgres_integration.py`):
  - **Result:** **14 / 14 passed** (verifying real PostgreSQL authentication, RLS customer isolation, same-account & over-balance error mapping, atomic transfers + idempotent replay `replayed=True`, employee `403` isolation, and `audit.verify_tx_chain() == []`).
- **Live PostgreSQL (`ssads_secure`) & Mobile HTTP (`:8000`) End-to-End Verification**:
  - Audited `ssads_secure` via [final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql) & `audit.verify_tx_chain()`: `api_login` verified `NOINHERIT`/`NOBYPASSRLS`, `11` tables RLS-enabled (`10` policies active), `0` direct PII/credential/audit grants, all `19` non-internal triggers `ENABLED`, all `10` `has_table_privilege` checks `FALSE`, and `0` broken hash-chain rows.
  - Verified live HTTP Mobile API contracts against `uvicorn` (`127.0.0.1:8000`) backed by `ssads_secure`: `/health` (`200`), CORS preflight (`http://10.0.2.2:8000`), customer login & MFA enforcement (`LABLEILAMFAAAAAA`), `/customer/profile`, RLS `/customer/accounts` (`404` on cross-tenant account `3`), `/customer/transactions`, idempotent transfer replay (`replayed=True` on `DEMO_TRANSFER_KEY`), refresh rotation & single-use replay rejection (`401`), `/logout` JTI revocation (`401`), and employee-on-mobile rejection (`401`).
  - Verified mutating customer self-registration (`POST /api/v1/auth/register` -> auto-created `4000...` checking account), duplicate registration conflict (`409`), funded `250.00 DZD` transfer + idempotent retry, and recipient ledger sync on disposable `ssads_test` before clean teardown.
- **Pentest / Security Regression Script** (`10_apps\backend_api\.venv\Scripts\python.exe 09_assessment\run_pentest.py --in-process`):
  - **Result:** **8 / 8 scenarios SECURE** (Overall Assessment: **SECURE**):
    1. Unauthorized Access (No JWT) -> HTTP `401, 401, 401` (**SECURE**)
    2. Cross-Actor Privilege Escalation -> HTTP `403, 403, 403` (**SECURE**)
    3. DBA Privilege Escalation on Self-Registration -> HTTP `422` (**SECURE**)
    4. Mass Assignment Defense (`extra='forbid'`) -> HTTP `422` (**SECURE**)
    5. SQL Injection Defense (`' OR '1'='1`) -> HTTP `200 (leak=False)` (**SECURE**)
    6. Strict CORS & Security Headers -> `allowed=http://127.0.0.1:5173`, `evil=None`, `nosniff`/`DENY`/`no-store` (**SECURE**)
    7. JWT `alg:none` Rejection & JTI Revocation -> `alg_none=401, logout=200, replay=401` (**SECURE**)
    8. Authentication Rate Limiting (15 rapid `/login`) -> `429 count=5` starting at request `#11` (**SECURE**)
- **Electron Desktop Build & Unit Tests** (`10_apps\desktop_app`: `npm run build` + `npm test`):
  - **Result:** Main & renderer TypeScript checks (`tsc`) and Vite production bundle succeeded (`exit 0`); Vitest passed **5 test files / 23 tests** (`permissions`, `masking`, `httpClient`, `authAndAudit`, `idempotency`).

### 7.2 Environment-Dependent Checks Remaining for Target Device

- **Flutter Analyzer & Widget Tests**: Flutter/Dart SDK is not installed on this workstation, so `flutter analyze` and `flutter test` (covering `test/features/mobile_integration_test.dart`, `auth_test.dart`, `banking_and_transfers_test.dart`, and `security_and_config_test.dart`) and interactive UI execution on an Android Emulator/device remain to be run on a machine with Flutter SDK installed.

---

## 8. Residual Risk & Production Recommendations

1. **In-Memory Security State vs. Distributed Store**: `RateLimitMiddleware` buckets and JWT `jti` revocation lists reside in process memory; deploy Redis or PostgreSQL-backed token revocation before scaling FastAPI beyond one worker/replica.
2. **Application-Supplied Key Material (`PII_KEY` / `JWT_SECRET`)**: In this lab, `PII_KEY` passes to PostgreSQL transaction-local GUCs via `.env`; production deployments should inject keys from a KMS/Vault/HSM with automated rotation.
3. **Loopback Cleartext HTTP in Local Development**: Local Electron and emulator lab runs allow `http://127.0.0.1:8000` / `ALLOW_CLEARTEXT_LOOPBACK=true`; staging and production builds must enforce HTTPS TLS 1.2+ end-to-end with pinned certificates (`CERT_PIN_SHA256`) and PostgreSQL `db_ssl = true`.
