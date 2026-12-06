import os
from pathlib import Path
from flask import Flask, request
import psycopg2

for _raw in (Path(__file__).resolve().parents[1] / ".env").read_text(encoding="utf-8").splitlines() if (Path(__file__).resolve().parents[1] / ".env").is_file() else ():
    _line = _raw.strip()
    if _line and not _line.startswith("#") and "=" in _line:
        _k, _v = _line.split("=", 1)
        _v = _v.strip()
        if len(_v) >= 2 and _v[0] == _v[-1] and _v[0] in {"'", '"'}:
            _v = _v[1:-1]
        os.environ.setdefault(_k.strip(), _v)

if os.environ.get("LAB_ACK") != "local-synthetic-only":
    raise SystemExit("Refusing to start SQLi vulnerable lab without LAB_ACK=local-synthetic-only.")

DB_NAME = os.environ.get("PGDATABASE", "ssads_baseline")
if DB_NAME != "ssads_baseline":
    raise SystemExit(f"Refusing to start SQLi vulnerable lab against {DB_NAME!r} (only ssads_baseline allowed).")

app = Flask(__name__)

DB_CONFIG = {
    "dbname": DB_NAME,
    "user": os.environ.get("PGUSER", "baseline_app"),
    "password": os.environ.get("BASELINE_DB_PASSWORD", os.environ.get("PGPASSWORD", "")),
    "host": os.environ.get("PGHOST", "127.0.0.1"),
    "port": os.environ.get("PGPORT", "5432"),
}


@app.route("/search")
def search():
    email = request.args.get("email", "")
    conn = psycopg2.connect(**DB_CONFIG)
    cursor = conn.cursor()

    # INTENTIONAL LAB VULNERABILITY (baseline demonstration only):
    # Direct string concatenation without parameterization + raw error leakage.
    query = "SELECT customer_id, first_name, last_name, email FROM public.customers WHERE email = '" + email + "'"
    try:
        cursor.execute(query)
        results = cursor.fetchall()
        conn.close()
        if not results:
            return f"<h3>No customer found for: {email}</h3>"
        output = "<h3>Customer Results:</h3><ul>"
        for row in results:
            output += f"<li>ID: {row[0]} | Name: {row[1]} {row[2]} | Email: {row[3]}</li>"
        output += "</ul>"
        return output
    except Exception as exc:
        conn.close()
        return f"<h3 style='color:red;'>Database Error:</h3><p>{exc}</p>"


if __name__ == "__main__":
    app.run(host="127.0.0.1", debug=False, port=5000)
