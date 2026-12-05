-- 02_seed_data.sql
BEGIN;

-- 1. Insert Employees
INSERT INTO bank.employees (full_name, email, job_role, department) VALUES
('Alice Smith', 'alice.smith@bank.com', 'teller', 'Retail'),
('Bob Jones', 'bob.jones@bank.com', 'customer_service', 'Support'),
('Charlie Brown', 'charlie.brown@bank.com', 'auditor', 'Compliance'),
('Diana Prince', 'diana.prince@bank.com', 'dba', 'IT');

-- 2. Insert Customers
INSERT INTO bank.customers (first_name, last_name, email, phone) VALUES
('John', 'Doe', 'john.doe@example.com', '+1234567890'),
('Jane', 'Smith', 'jane.smith@example.com', '+0987654321'),
('Ahmed', 'Ali', 'ahmed.ali@example.com', '+213555123456');

-- 3. Insert Customer PII (Encrypted with pgcrypto)
-- We set the lab key for this session
SET LOCAL app.pii_key = 'lab_secret_key_123';

INSERT INTO bank.customer_pii (customer_id, national_id_enc, national_id_hash, date_of_birth) VALUES
(1, pgp_sym_encrypt('1234567890123456', current_setting('app.pii_key')), hmac('1234567890123456', current_setting('app.pii_key'), 'sha256'), '1985-05-15'),
(2, pgp_sym_encrypt('9876543210987654', current_setting('app.pii_key')), hmac('9876543210987654', current_setting('app.pii_key'), 'sha256'), '1990-08-22'),
(3, pgp_sym_encrypt('1111222233334444', current_setting('app.pii_key')), hmac('1111222233334444', current_setting('app.pii_key'), 'sha256'), '1978-11-30');

-- 4. Insert Credentials (Passwords hashed with bcrypt)
INSERT INTO bank.customer_credentials (customer_id, password_hash, mfa_secret_enc) VALUES
(1, crypt('Password123!', gen_salt('bf', 12)), pgp_sym_encrypt('MFA_SECRET_1', current_setting('app.pii_key'))),
(2, crypt('SecurePass456!', gen_salt('bf', 12)), pgp_sym_encrypt('MFA_SECRET_2', current_setting('app.pii_key'))),
(3, crypt('AhmedPass789!', gen_salt('bf', 12)), pgp_sym_encrypt('MFA_SECRET_3', current_setting('app.pii_key')));

-- 5. Insert Accounts (Must be exactly 20 digits)
INSERT INTO bank.accounts (customer_id, account_number, account_type, balance, status) VALUES
(1, '10000000000000000001', 'checking', 5000.00, 'active'),
(1, '10000000000000000002', 'savings', 15000.00, 'active'),
(2, '20000000000000000001', 'checking', 2500.00, 'active'),
(3, '30000000000000000001', 'checking', 75000.00, 'active');

-- 6. Insert Transactions (Hash chain and balance_after are handled by DB triggers)
-- Note: amount must be > 0, tx_type dictates the direction.
INSERT INTO bank.transactions (account_id, counterpart_account_id, processed_by, idempotency_key, tx_type, amount, balance_after) VALUES
(1, NULL, 1, gen_random_uuid(), 'withdrawal', 100.00, 4900.00),
(3, NULL, 1, gen_random_uuid(), 'deposit', 500.00, 3000.00),
(4, NULL, 2, gen_random_uuid(), 'withdrawal', 750.00, 74250.00);

-- 7. Login Events (Simulating brute-force and success)
INSERT INTO bank.login_events (actor_type, actor_id, channel, success, reason, client_ip) VALUES
('customer', 1, 'mobile', false, 'wrong_password', '192.168.1.50'),
('customer', 1, 'mobile', false, 'wrong_password', '192.168.1.50'),
('customer', 1, 'mobile', false, 'wrong_password', '192.168.1.50'),
('customer', 1, 'mobile', true, NULL, '192.168.1.50'),
('employee', 2, 'desktop', true, NULL, '10.0.0.15');

COMMIT;

-- Verify seed data
SELECT 'Customers' as tbl, count(*) FROM bank.customers UNION ALL
SELECT 'Accounts', count(*) FROM bank.accounts UNION ALL
SELECT 'Transactions', count(*) FROM bank.transactions UNION ALL
SELECT 'Login Events', count(*) FROM bank.login_events;