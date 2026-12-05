-- =====================================================================
-- 00_reset.sql: wipes the bank and audit schemas so 01_schema.sql can be
-- run again from scratch. LAB USE ONLY: it deletes all data in them.
-- Run it on the SAME database (for example bank_secure), then run 01_schema.sql.
-- =====================================================================
DROP SCHEMA IF EXISTS bank  CASCADE;
DROP SCHEMA IF EXISTS audit CASCADE;
