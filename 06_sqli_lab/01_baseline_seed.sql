-- Synthetic baseline rows. Passwords and national IDs are intentionally plaintext.
-- Same people and account numbers as the secure demo so the comparison is direct.

INSERT INTO public.customers (first_name, last_name, email, phone, national_id, address)
VALUES
    ('Amira', 'Benali', 'amira.benali@example.com', '+213555000001', '100000000000000001', '1 Rue des Oliviers, Alger'),
    ('Yanis', 'Haddad', 'yanis.haddad@example.com', '+213555000002', '100000000000000002', '8 Cite des Pins, Oran'),
    ('Leila', 'Messaoudi', 'leila.messaoudi@example.com', '+213555000003', '100000000000000003', '12 Lotissement Est, Constantine');

INSERT INTO public.customer_credentials (customer_id, password_text)
SELECT customer_id, 'LabCustomer#2026' FROM public.customers;

INSERT INTO public.accounts (customer_id, account_number, account_type, balance)
SELECT c.customer_id, v.account_number, v.account_type, v.balance
  FROM public.customers c
  JOIN (VALUES
        ('amira.benali@example.com', '00000000000000000001', 'checking', 50000.00),
        ('amira.benali@example.com', '00000000000000000002', 'savings', 10000.00),
        ('yanis.haddad@example.com', '00000000000000000003', 'checking', 25000.00),
        ('leila.messaoudi@example.com', '00000000000000000004', 'checking', 1000.00)
  ) AS v(email, account_number, account_type, balance)
    ON c.email = v.email;

INSERT INTO public.transactions (account_id, tx_type, amount)
SELECT account_id, 'deposit', balance FROM public.accounts;

INSERT INTO public.employees (full_name, email, job_role, department, password_text)
VALUES
    ('Sarah Khelifi', 'sarah.khelifi@example.com', 'customer_service', 'Retail', 'LabEmployee#2026'),
    ('Karim Bensalem', 'karim.bensalem@example.com', 'teller', 'Branch', 'LabEmployee#2026'),
    ('Nora Cherif', 'nora.cherif@example.com', 'manager', 'Branch', 'LabEmployee#2026'),
    ('Adam Ouali', 'adam.ouali@example.com', 'auditor', 'Security', 'LabEmployee#2026');
