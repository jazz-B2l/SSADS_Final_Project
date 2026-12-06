# SSADS — Secure Banking Database Infrastructure (M1 Cybersecurity)

Consolidated repository targeting PostgreSQL 16 (`ssads_secure` via `01_design/01_schema.sql` and `api_login` least-privilege `NOINHERIT` role).

## Repository Structure

- `01_design/` — Guardrail, database reset & canonical `ssads_secure` schema (`00_guard.sql`, `00_reset.sql`, `01_schema.sql`)
- `02_sql_queries/` — Security-definer transfers, registration, OTP helpers & PII masking (`02_secure_functions.sql`)
- `03_rbac/` — Least-privilege RBAC grants (`03_rbac.sql`), strict RLS (`04_rls.sql`), `api_login` bootstrap (`99_api_login_password.sql`), and RBAC/RLS verification (`04_test_access.sql`)
- `04_hardening/` — PostgreSQL 16 (`postgresql.conf`, `pg_hba.conf`) & Windows OS hardening (`hardening_guide.md`)
- `05_data_protection/` — Sealed `pgcrypto` PII helpers (`05_data_protection.sql`) and binary database backup (`backup_bank.dump`)
- `06_sqli_lab/` — Isolated `ssads_baseline` SQLi lab: Vulnerable (`port 5000`, `vulnerable_app.py`) vs. Parameterized (`port 5001`, `secure_app.py`)
- `07_auditing/` — `audit.access_events` + masked staff/manager SECURITY DEFINER procedures (`06_auditing.sql`) and PostgreSQL log samples
- `08_integrity/` — Malicious DBA ledger tamper simulation (`05_tamper_test.sql`)
- `09_assessment/` — Vulnerability Register & Technical Report Outline (`report_outline.md`), DB privilege audit (`final_db_audit.sql`), and FastAPI security test suite (`run_pentest.py`)
- `10_apps/` — FastAPI Backend (`10_apps/backend_api`, `port 8000`), Read-Only Auditor Dashboard (`10_apps/backend_api/dashboard.py`, `port 5003`), Electron Desktop App (`10_apps/desktop_app`), and Flutter Mobile App (`10_apps/mobile_app`)
- `scripts/` — Database schema applier (`apply_schema.py`), synthetic dataset seeder (`seed_demo.py`), and helper SQL runner (`sql_script.py`)
- `evidence/` — Screenshots & test outputs for final submission
- `report/` — Project specification PDF & final Technical Report (`Technical_Report.md`)
- `presentation/` — Oral defense slides (`defense_slides.md`)

## Database Bootstrap & Seeding Order

```powershell
# 1. Create .env from .env.example and set PostgreSQL passwords + JWT_SECRET + PII_KEY
Copy-Item .env.example .env

# 2. Apply schema & set api_login password, then seed synthetic demo data
.\10_apps\backend_api\.venv\Scripts\python.exe scripts\apply_schema.py --target secure --database ssads_secure
.\10_apps\backend_api\.venv\Scripts\python.exe scripts\seed_demo.py
```

`apply_schema.py` executes in order:
1. `01_design/00_guard.sql` & `01_design/01_schema.sql`
2. `02_sql_queries/02_secure_functions.sql`
3. `03_rbac/03_rbac.sql` & `03_rbac/04_rls.sql`
4. `05_data_protection/05_data_protection.sql`
5. `07_auditing/06_auditing.sql`
6. Configures `api_login` password via `API_DB_PASSWORD` (reads `.env` automatically).

## Running the Python Services

```powershell
# 1. Start the canonical FastAPI backend (Port 8000) directly from repo root
.\10_apps\backend_api\.venv\Scripts\uvicorn.exe app.main:app --app-dir 10_apps\backend_api --host 127.0.0.1 --port 8000

# 2. Optionally start the standalone read-only Auditor Dashboard (Port 5003)
.\10_apps\backend_api\.venv\Scripts\python.exe 10_apps\backend_api\dashboard.py
```
