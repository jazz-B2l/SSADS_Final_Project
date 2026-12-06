-- =====================================================================
-- Data protection helpers.
-- Sensitive values are sealed with pgcrypto. The key is the
-- transaction-local setting app.pii_key, supplied by the provisioning
-- script or the API. It is not written into a table.
-- =====================================================================

DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
                'pgp_sym_encrypt',
                'pgp_sym_decrypt',
                'pgp_sym_encrypt_bytea',
                'pgp_sym_decrypt_bytea',
                'pgp_pub_encrypt',
                'pgp_pub_decrypt',
                'hmac'
           )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION bank.seal_text(p_plain text)
RETURNS bytea
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT public.pgp_sym_encrypt(p_plain, current_setting('app.pii_key'))
$$;

CREATE OR REPLACE FUNCTION bank.hmac_text(p_plain text)
RETURNS bytea
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT public.hmac(p_plain, current_setting('app.pii_key'), 'sha256')
$$;

REVOKE ALL ON FUNCTION bank.seal_text(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.hmac_text(text) FROM PUBLIC;
