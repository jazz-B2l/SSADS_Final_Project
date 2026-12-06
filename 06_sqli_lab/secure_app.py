import html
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

app = Flask(__name__)

DB_CONFIG = {
    "dbname": os.environ.get("PGDATABASE", "ssads_secure"),
    "user": os.environ.get("PGUSER", "api_login"),
    "password": os.environ.get("API_DB_PASSWORD", os.environ.get("PGPASSWORD", "")),
    "host": os.environ.get("PGHOST", "127.0.0.1"),
    "port": os.environ.get("PGPORT", "5432"),
}


@app.route("/search")
def search():
    email = request.args.get("email", "").strip()

    # 1. Input Validation
    if len(email) < 2 or len(email) > 80:
        return "Invalid input (expected 2-80 chars)", 400

    conn = None
    try:
        conn = psycopg2.connect(**DB_CONFIG)
        cursor = conn.cursor()
        actor_id = os.environ.get("SSADS_LAB_STAFF_ACTOR_ID", "2")
        cursor.execute("SELECT set_config('app.actor_type', 'employee', true);")
        cursor.execute("SELECT set_config('app.actor_id', %s, true);", (actor_id,))
        cursor.execute("SET LOCAL ROLE api_staff;")

        # 2. DEFENSE: Masked SECURITY DEFINER call with strictly bound parameters.
        cursor.execute(
            "SELECT customer_id, display_name, email FROM bank.staff_search_customers(%s, 20, 0);",
            (email,),
        )
        results = cursor.fetchall()
        conn.commit()

        if not results:
            return "<h3>No customer found.</h3>"

        output = "<h3>Customer Results (Masked):</h3><ul>"
        for row in results:
            safe_name = html.escape(str(row[1]))
            safe_email = html.escape(str(row[2]))
            output += f"<li>ID: {int(row[0])} | Name: {safe_name} | Email: {safe_email}</li>"
        output += "</ul>"
        return output

    except Exception:
        if conn is not None:
            conn.rollback()
        return "<h3 style='color:red;'>An internal error occurred.</h3>", 500
    finally:
        if conn is not None:
            conn.close()


if __name__ == "__main__":
    app.run(host="127.0.0.1", debug=False, port=5001)
