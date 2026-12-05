from flask import Flask, request
import psycopg2

app = Flask(__name__)

DB_CONFIG = {
    "dbname": "bank_secure",
    "user": "postgres", 
    "password": "    ", # <--- CHANGE THIS LINE
    "host": "localhost",
    "port": "5432"
}

@app.route('/search')
def search():
    email = request.args.get('email', '')
    
    # 1. Input Validation
    if not email or len(email) > 100:
        return "Invalid input", 400

    conn = psycopg2.connect(**DB_CONFIG)
    cursor = conn.cursor()
    cursor.execute("SET ROLE api_staff;")
    
    # 2. DEFENSE: Parameterized Query (Prepared Statement)
    # The email is passed strictly as DATA, never as SQL code.
    query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = %s"
    
    try:
        cursor.execute(query, (email,))
        results = cursor.fetchall()
        conn.close()
        
        if not results:
            return "<h3>No customer found.</h3>" # Generic message
            
        output = "<h3>Customer Results:</h3><ul>"
        for row in results:
            output += f"<li>ID: {row[0]} | Name: {row[1]} {row[2]} | Email: {row[3]}</li>"
        output += "</ul>"
        return output
        
    except Exception:
        conn.close()
        # 3. DEFENSE: Generic error message. We don't leak the DB error to the user.
        return "<h3 style='color:red;'>An internal error occurred.</h3>", 500

if __name__ == '__main__':
    app.run(debug=True, port=5001) # Runs on port 5001