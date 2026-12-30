-- PRE-FLIGHT for 20261230140000_confirmed_payment_removal.sql. READ-ONLY (SELECTs only). Run before applying; every query has a "Safe if" line.

-- 1. The function is there, once, with the signature the migration keeps. Safe if: exactly one row, args = p_settlement_id uuid.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'delete_recorded_payment';

-- 2. Its body is the one the migration was written against (20261222180000), or already the new one. Safe if: known = true. Otherwise it drifted: read it before it is overwritten.
SELECT md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('4f44cd14302b8646d7ca47261b436851', 'eca9e8c7cb7ac10dda1b4fc4fc01dc02') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'delete_recorded_payment';

-- 3. Confirmed hand-recorded payments whose payer could still remove them today and will not afterwards. Safe if: any answer; information.
SELECT count(*) AS payer_loses_the_button
FROM public.settlements s
WHERE s.recorded_adhoc AND s.status = 'confirmed' AND s.created_by = s.from_user_id AND s.created_at > now() - interval '24 hours';
