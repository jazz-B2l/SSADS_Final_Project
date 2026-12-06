"""SSADS Auditor Monitoring Dashboard (Port 5003).

Connects to PostgreSQL 16 (`ssads_secure`) using the restricted `api_login`
role (`SET LOCAL ROLE auditor_role;`) so all queries run strictly with
read-only auditor privileges.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
import os
from pathlib import Path
from typing import Any

from flask import Flask, render_template_string
import psycopg2


def _load_dotenv() -> None:
    env_file = Path(__file__).resolve().parents[2] / ".env"
    if not env_file.is_file():
        return
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


_load_dotenv()

DB_CONFIG: dict[str, str] = {
    "dbname": os.environ.get("PGDATABASE", "ssads_secure"),
    "user": os.environ.get("PGUSER", "api_login"),
    "password": os.environ.get("API_DB_PASSWORD", os.environ.get("PGPASSWORD", "")),
    "host": os.environ.get("PGHOST", "127.0.0.1"),
    "port": os.environ.get("PGPORT", "5432"),
    "sslmode": os.environ.get("PGSSLMODE", "prefer"),
}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ssads.dashboard")

app = Flask(__name__)

DASHBOARD_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SSADS Auditor Monitoring Dashboard</title>
  <style>
    :root {
      --bg: #0f172a;
      --card: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --green: #16a34a;
      --green-bg: rgba(22, 163, 74, 0.16);
      --red: #dc2626;
      --red-bg: rgba(220, 38, 38, 0.18);
      --accent: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 2rem;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 1050px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 1.5rem;
      padding-bottom: 1rem;
      border-bottom: 1px solid var(--border);
    }
    h1 { margin: 0; font-size: 1.5rem; }
    .meta { color: var(--muted); font-size: 0.9rem; }
    .btn {
      background: var(--accent);
      color: #0f172a;
      font-weight: 600;
      border: none;
      border-radius: 6px;
      padding: 0.5rem 1rem;
      cursor: pointer;
      text-decoration: none;
      font-size: 0.9rem;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 1.25rem 1.5rem;
      margin-bottom: 1.5rem;
    }
    .card h2 {
      margin-top: 0;
      font-size: 1.15rem;
      margin-bottom: 1rem;
    }
    .status-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 1rem;
      padding: 1rem 1.25rem;
      border-radius: 8px;
      border: 1px solid transparent;
    }
    .status-secure {
      background: var(--green-bg);
      border-color: var(--green);
    }
    .status-tampered {
      background: var(--red-bg);
      border-color: var(--red);
    }
    .badge {
      display: inline-block;
      padding: 0.4rem 1rem;
      border-radius: 9999px;
      font-weight: 700;
      letter-spacing: 0.05em;
      font-size: 1rem;
      color: #ffffff;
    }
    .badge-secure { background: var(--green); }
    .badge-tampered { background: var(--red); }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.92rem;
    }
    th, td {
      text-align: left;
      padding: 0.65rem 0.75rem;
      border-bottom: 1px solid var(--border);
    }
    th {
      color: var(--muted);
      font-weight: 600;
      text-transform: uppercase;
      font-size: 0.78rem;
      letter-spacing: 0.04em;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .empty { color: var(--muted); font-style: italic; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>SSADS Auditor Monitoring Dashboard</h1>
        <div class="meta">
          Role: <span class="mono">auditor_role</span> &bull;
          Database: <span class="mono">{{ db_name }}</span> &bull;
          Checked at: <span class="mono">{{ checked_at }}</span>
        </div>
      </div>
      <a class="btn" href="/">Refresh Checks</a>
    </header>

    <section class="card">
      <h2>Level 1 Ledger Hash-Chain Integrity (<span class="mono">audit.verify_tx_chain()</span>)</h2>
      {% if broken_count == 0 %}
        <div class="status-banner status-secure">
          <div>
            <strong>All per-account SHA-256 hash chains verified.</strong><br>
            <span class="meta">Broken or altered ledger rows detected: 0</span>
          </div>
          <span class="badge badge-secure">SECURE</span>
        </div>
      {% else %}
        <div class="status-banner status-tampered">
          <div>
            <strong>Integrity violation detected in <span class="mono">bank.transactions</span>!</strong><br>
            <span class="meta">Broken or altered ledger rows detected: {{ broken_count }}</span>
          </div>
          <span class="badge badge-tampered">TAMPERED</span>
        </div>
        <table style="margin-top: 1rem;">
          <thead>
            <tr>
              <th>Account ID</th>
              <th>Transaction ID</th>
              <th>Detected Anomaly</th>
            </tr>
          </thead>
          <tbody>
            {% for row in broken_rows %}
              <tr>
                <td class="mono">{{ row[0] }}</td>
                <td class="mono">{{ row[1] }}</td>
                <td>{{ row[2] }}</td>
              </tr>
            {% endfor %}
          </tbody>
        </table>
      {% endif %}
    </section>

    <section class="card">
      <h2>Recent Failed Login Attempts (Last 5)</h2>
      {% if failed_logins %}
        <table>
          <thead>
            <tr>
              <th>Event ID</th>
              <th>Timestamp</th>
              <th>Actor Type</th>
              <th>Actor ID</th>
              <th>Channel</th>
              <th>Reason</th>
              <th>Client IP</th>
            </tr>
          </thead>
          <tbody>
            {% for ev in failed_logins %}
              <tr>
                <td class="mono">{{ ev[0] }}</td>
                <td class="mono">{{ ev[1] }}</td>
                <td>{{ ev[2] }}</td>
                <td class="mono">{{ ev[3] if ev[3] is not none else "NULL" }}</td>
                <td>{{ ev[4] }}</td>
                <td>{{ ev[6] or "unspecified" }}</td>
                <td class="mono">{{ ev[7] or "N/A" }}</td>
              </tr>
            {% endfor %}
          </tbody>
        </table>
      {% else %}
        <p class="empty">No failed login events recorded.</p>
      {% endif %}
    </section>
  </div>
</body>
</html>
"""

ERROR_HTML = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Dashboard Error</title></head>
<body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;padding:2rem;">
  <h2 style="color:#ef4444;">Auditor Dashboard Temporarily Unavailable</h2>
  <p>Unable to retrieve monitoring metrics. Please verify database connectivity and auditor permissions.</p>
</body>
</html>
"""


def fetch_auditor_metrics() -> tuple[int, list[tuple[Any, ...]], list[tuple[Any, ...]]]:
    """Query login failures and hash-chain verification strictly as `auditor_role`."""
    conn = psycopg2.connect(**DB_CONFIG)
    try:
        with conn.cursor() as cur:
            cur.execute("SET LOCAL ROLE auditor_role;")

            # 1. Failed Login Attempts
            cur.execute(
                "SELECT event_id, event_time, actor_type, actor_id, channel, success, reason, client_ip "
                "FROM bank.login_events WHERE success = false "
                "ORDER BY event_time DESC LIMIT 5;"
            )
            failed_logins = cur.fetchall()

            # 2. Ledger Integrity Status
            cur.execute("SELECT count(*) FROM audit.verify_tx_chain();")
            broken_count = int(cur.fetchone()[0])

            broken_rows: list[tuple[Any, ...]] = []
            if broken_count > 0:
                cur.execute(
                    "SELECT account_id, transaction_id, problem "
                    "FROM audit.verify_tx_chain();"
                )
                broken_rows = cur.fetchall()

        conn.commit()
        return broken_count, broken_rows, failed_logins
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.after_request
def add_security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
def index() -> tuple[str, int]:
    try:
        broken_count, broken_rows, failed_logins = fetch_auditor_metrics()
        checked_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        html = render_template_string(
            DASHBOARD_HTML,
            db_name=DB_CONFIG["dbname"],
            broken_count=broken_count,
            broken_rows=broken_rows,
            failed_logins=failed_logins,
            checked_at=checked_at,
        )
        return html, 200
    except psycopg2.Error:
        logger.exception("Database error while loading auditor dashboard")
        return render_template_string(ERROR_HTML), 500


if __name__ == "__main__":
    debug_mode = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(host="127.0.0.1", port=5003, debug=debug_mode)
