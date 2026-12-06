import html
import os

from flask import Flask, request
import psycopg2

app = Flask(__name__)

DB_CONFIG = {
    "dbname": os.environ.get("PGDATABASE", "bank_secure"),
    "user": os.environ.get("PGUSER", "postgres"),
    "password": os.environ.get("PGPASSWORD", ""),
    "host": os.environ.get("PGHOST", "localhost"),
    "port": os.environ.get("PGPORT", "5432"),
}


@app.route('/search')
def search():
    email = request.args.get('email', '').strip()

    # 1. Input Validation
    if not email or len(email) > 100:
        return "Invalid input", 400

    conn = None
    try:
        conn = psycopg2.connect(**DB_CONFIG)
        cursor = conn.cursor()
        cursor.execute("SET ROLE api_staff;")

        # 2. DEFENSE: Parameterized Query (Prepared Statement)
        # The email is passed strictly as DATA, never as SQL code.
        query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = %s"
        cursor.execute(query, (email,))
        results = cursor.fetchall()

        if not results:
            return "<h3>No customer found.</h3>"  # Generic message

        output = "<h3>Customer Results:</h3><ul>"
        for row in results:
            safe_first = html.escape(str(row[1]))
            safe_last = html.escape(str(row[2]))
            safe_email = html.escape(str(row[3]))
            output += f"<li>ID: {int(row[0])} | Name: {safe_first} {safe_last} | Email: {safe_email}</li>"
        output += "</ul>"
        return output

    except Exception:
        # 3. DEFENSE: Generic error message. We don't leak the DB error to the user.
        return "<h3 style='color:red;'>An internal error occurred.</h3>", 500
    finally:
        if conn is not None:
            conn.close()


if __name__ == '__main__':
    app.run(host='127.0.0.1', debug=False, port=5001)  # Runs on port 5001