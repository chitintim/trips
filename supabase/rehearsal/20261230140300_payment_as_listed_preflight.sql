-- PRE-FLIGHT for 20261230140300_payment_as_listed.sql. READ-ONLY (SELECTs only). Run before applying, after 20261230140200; every query has a "Safe if" line.

-- 1. The body is the one of 20261230140200, or already the new one. Safe if: one row, known = true.
SELECT md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('b28136f5100f503b06bc70d0d2649965', '871702ae361e5034f7dee5149d074b90') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'set_payment_status';
