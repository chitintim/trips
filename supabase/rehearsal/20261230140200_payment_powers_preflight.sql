-- PRE-FLIGHT for 20261230140200_payment_powers.sql. READ-ONLY (SELECTs only). Run before applying, after 20261230140100; every query has a "Safe if" line.

-- 1. The three bodies are the ones the migration was written against, or already the new ones. Safe if: three rows, each known = true.
SELECT 'guard_settlement_party_update' AS function, md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('f762dc87445e5c324ddc16ad00e00881', 'a86731b21782b5701bfaa86007418096') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'guard_settlement_party_update'
UNION ALL SELECT 'guard_settlement_insert' AS function, md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('2e16c4102133355c537cbbcefc4ca971', '1ab028015135aedbc917ed1e26b8508b') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'guard_settlement_insert'
UNION ALL SELECT 'set_payment_status' AS function, md5(p.prosrc) AS body_md5, md5(p.prosrc) IN ('8c62a5fa56d178d3854fd4ef4fc03a35', 'b28136f5100f503b06bc70d0d2649965') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'set_payment_status';

-- 2. The direct-write rules that are altered. Safe if: any answer. Two rows before the money lockdown, none after it.
SELECT policyname, cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = 'settlements' AND cmd IN ('UPDATE', 'DELETE');

-- 3. For information: payments waiting on a trip with one organiser who is
--    the payer (they will need the receiver, or a site admin). Safe if: any answer.
SELECT count(*) AS waiting_from_a_sole_organiser
FROM public.settlements s
WHERE s.status = 'marked_paid'
  AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = s.trip_id AND o.user_id = s.from_user_id AND o.role::text = 'organizer' AND o.active)
  AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = s.trip_id AND o.user_id <> s.from_user_id AND o.role::text = 'organizer' AND o.active);
