# SSADS — Secure Banking Database Infrastructure (M1 Cybersecurity)

Consolidated repository targeting PostgreSQL 16 (`bank_secure` via `01_design/01_schema_v3_1.sql`).

## Repository Structure

- `01_design/` — Database reset & canonical `bank_secure` v3.1 schema (`00_reset.sql`, `01_schema_v3_1.sql`)
- `02_sql_queries/` — Synthetic seed data & secure transfer PL/pgSQL (`02_seed_data.sql`, `07_secure_transfer.sql`)
- `03_rbac/` — Least-privilege RBAC grants & access tests (`03_rbac.sql`, `04_test_access.sql`)
- `04_hardening/` — PostgreSQL 16 (`postgresql.conf`, `pg_hba.conf`) & Windows OS hardening (`hardening_guide.md`)
- `05_data_protection/` — Encrypted/binary database backup (`backup_bank.dump`)
- `06_sqli_lab/` — Vulnerable (`port 5000`) vs. Parameterized (`port 5001`) SQL injection lab
- `07_auditing/` — Directory for exported `pgAudit` and PostgreSQL log samples
- `08_integrity/` — Malicious DBA ledger tamper simulation (`05_tamper_test.sql`)
- `09_assessment/` — Vulnerability Register & Technical Report Outline (`report_outline.md`)
- `10_apps/` — Flask Backend API (`port 5002`), Auditor Dashboard (`port 5003`), Electron Desktop App, and Flutter Mobile App
- `evidence/` — Screenshots & test outputs for final submission
- `report/` — Project specification PDF & final Technical Report
- `presentation/` — Oral defense slides

## Database Execution Order

1. `01_design/01_schema_v3_1.sql`
2. `02_sql_queries/02_seed_data.sql`
3. `03_rbac/03_rbac.sql`
4. `02_sql_queries/07_secure_transfer.sql`

## Running the Python Services

```powershell
$env:PGPASSWORD = "<your_postgres_password>"
python 10_apps\backend_api\backend_api.py   # Port 5002
python 10_apps\backend_api\dashboard.py     # Port 5003
```
