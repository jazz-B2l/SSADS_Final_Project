-- psql only. The Python setup script sets the password with format(%L)
-- and does not need this file. Docker init calls it with:
--   psql -v api_login_password="$API_DB_PASSWORD" -f 99_api_login_password.sql
ALTER ROLE api_login WITH LOGIN PASSWORD :'api_login_password';
