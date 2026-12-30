-- MONEY DECIMALS REHEARSAL (generated from supabase/rehearsal/rehearsal_money_decimals.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230100300_money_decimals_refused.sql, makes a person and a trip inside the transaction, writes amounts, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230100300_money_decimals_refused.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

CREATE FUNCTION pg_temp.rh_try(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN 'refused ' || SQLERRM;
END
$f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid(); v_trip uuid := gen_random_uuid(); b uuid := gen_random_uuid(); r text;
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (o, 'rehearsal-' || o::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal trip', 'Nowhere', o, current_date + 30, current_date + 33);
  r := pg_temp.rh_try(format('INSERT INTO public.bookings (id, trip_id, title, booked_by, amount, currency) VALUES (%L, %L, %L, %L, 12.5, %L)', b, v_trip, 'x', o, 'GBP'));
  INSERT INTO _rehearsal VALUES ('ordinary.saves_as_before', r = 'ok' AND (SELECT amount::text FROM public.bookings WHERE id = b) = '12.50', r);
  r := pg_temp.rh_try(format('UPDATE public.bookings SET amount = 12.505 WHERE id = %L', b));
  INSERT INTO _rehearsal VALUES ('third_decimal.refused', r LIKE 'refused GBP amounts can be saved with at most 2%', r);
  r := pg_temp.rh_try(format('UPDATE public.bookings SET amount = 12.5, currency = %L WHERE id = %L', 'JPY', b));
  INSERT INTO _rehearsal VALUES ('yen_fraction.refused', r LIKE 'refused JPY amounts have no decimal places%', r);
  r := pg_temp.rh_try(format('UPDATE public.bookings SET amount = 100000000 WHERE id = %L', b));
  INSERT INTO _rehearsal VALUES ('too_large.refused', r LIKE 'refused That amount is too large%', r);
  r := pg_temp.rh_try(format('UPDATE public.trips SET estimated_accommodation_cost = 10.005 WHERE id = %L', v_trip));
  INSERT INTO _rehearsal VALUES ('rough_cost.third_decimal.refused', r LIKE 'refused GBP amounts%', r);
  r := pg_temp.rh_try(format('UPDATE public.trips SET name = %L WHERE id = %L', 'Renamed', v_trip));
  INSERT INTO _rehearsal VALUES ('other_columns.save', r = 'ok', r);
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail)) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all > 0 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
