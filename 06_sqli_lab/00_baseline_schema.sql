-- Intentionally weak schema for the local "before security" demonstration.
-- Synthetic data only. This script refuses to run outside ssads_baseline.
-- It has no RLS, no encryption, no audit triggers, and no append-only ledger.

DO $$
BEGIN
    IF current_database() <> 'ssads_baseline' THEN
        RAISE EXCEPTION 'baseline scripts may only run in ssads_baseline (current: %)', current_database();
    END IF;
END $$;

DROP TABLE IF EXISTS public.login_events CASCADE;
DROP TABLE IF EXISTS public.transactions CASCADE;
DROP TABLE IF EXISTS public.accounts CASCADE;
DROP TABLE IF EXISTS public.customer_credentials CASCADE;
DROP TABLE IF EXISTS public.customers CASCADE;
DROP TABLE IF EXISTS public.employees CASCADE;

CREATE TABLE public.employees (
    employee_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name   text NOT NULL,
    email       text NOT NULL UNIQUE,
    job_role    text NOT NULL,
    department  text NOT NULL,
    is_active   boolean NOT NULL DEFAULT true,
    password_text text NOT NULL
);

CREATE TABLE public.customers (
    customer_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    first_name  text NOT NULL,
    last_name   text NOT NULL,
    email       text NOT NULL UNIQUE,
    phone       text,
    national_id text NOT NULL,
    address     text,
    status      text NOT NULL DEFAULT 'active'
);

CREATE TABLE public.customer_credentials (
    customer_id   bigint PRIMARY KEY REFERENCES public.customers (customer_id),
    password_text text NOT NULL
);

CREATE TABLE public.accounts (
    account_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id    bigint NOT NULL REFERENCES public.customers (customer_id),
    account_number text NOT NULL UNIQUE,
    account_type   text NOT NULL,
    currency       char(3) NOT NULL DEFAULT 'DZD',
    balance        numeric(15,2) NOT NULL DEFAULT 0,
    status         text NOT NULL DEFAULT 'active'
);

CREATE TABLE public.transactions (
    transaction_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id     bigint NOT NULL REFERENCES public.accounts (account_id),
    tx_type        text NOT NULL,
    amount         numeric(15,2) NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.login_events (
    event_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_time timestamptz NOT NULL DEFAULT now(),
    email      text,
    success    boolean NOT NULL
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baseline_app') THEN
        CREATE ROLE baseline_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
    END IF;
END $$;

GRANT USAGE, CREATE ON SCHEMA public TO baseline_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO baseline_app;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO baseline_app;
