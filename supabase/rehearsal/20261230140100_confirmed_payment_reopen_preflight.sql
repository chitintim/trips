-- PRE-FLIGHT for 20261230140100_confirmed_payment_reopen.sql. READ-ONLY (SELECTs only). Run before applying; every query has a "Safe if" line.

-- 1. The body is the one the migration was written against (20261221090000), or already the new one. Safe if: known = true. Otherwise it drifted: read it before it is overwritten.
SELECT md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('e72f35c9e7c8603ac9f098b2522dad29', 'f762dc87445e5c324ddc16ad00e00881') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'guard_settlement_party_update';

-- 2. The trigger that calls it is on settlements and enabled. Safe if: one row, enabled = O.
SELECT t.tgname, t.tgenabled AS enabled FROM pg_trigger t
WHERE t.tgrelid = 'public.settlements'::regclass AND t.tgfoid = 'public.guard_settlement_party_update()'::regprocedure;
