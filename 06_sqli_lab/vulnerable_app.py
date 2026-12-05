from flask import Flask, request
import psycopg2

app = Flask(__name__)

# We connect using the low-privilege 'api_staff' role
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
    
    conn = psycopg2.connect(**DB_CONFIG)
    cursor = conn.cursor()
    
    # Switch to the restricted staff role for this transaction
    cursor.execute("SET ROLE api_staff;")
    
    # VULNERABILITY: String concatenation!
    query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = '" + email + "'"
    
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
        
    except Exception as e:
        conn.close()
        # VULNERABILITY: Leaking database error messages!
        return f"<h3 style='color:red;'>Database Error:</h3><p>{e}</p>"

if __name__ == '__main__':
    app.run(debug=True, port=5000)