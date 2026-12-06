# SSADS FastAPI Backend

Shared REST API for the **SSADS – Secured Systems Administration: Databases Security** project, serving both the **Flutter Mobile Customer App** (`10_apps/mobile_app`) and the **Electron Staff & Auditor Desktop Platform** (`10_apps/desktop_app`), backed by PostgreSQL 16 (`ssads_secure`) with Row-Level Security (RLS) and `SECURITY DEFINER` masked procedures.

## Running Locally

```powershell
cd E:\study\SSADS_Final_Project\10_apps\backend_api
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Or run the standalone read-only Auditor Monitoring Dashboard (`auditor_role`):

```powershell
python dashboard.py   # Port 5003
```
