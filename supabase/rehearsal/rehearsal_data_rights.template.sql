-- DATA RIGHTS REHEARSAL (generated from supabase/rehearsal/rehearsal_data_rights.template.sql + the migration by scripts/build-rehearsal-data-rights.mjs; do not edit by hand).
-- ONE batch that applies 20261223120000_data_rights.sql, then deletes temporary accounts and ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". The people are created inside the transaction (auth.users -> handle_new_user). Only the test trip 17c173d4-... is touched.
-- No email is sent and no name or id is printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223120000_data_rights.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  v_exp uuid;
  v_before text;
  v_after text;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_fail boolean := false;
  v_msg text;
  p uuid;
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.trips WHERE id = v_trip) THEN
      RAISE EXCEPTION 'test trip not found';
    END IF;
    FOREACH p IN ARRAY ARRAY[a, b] LOOP
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
      INSERT INTO public.trip_participants (trip_id, user_id, role, active) VALUES (v_trip, p, 'participant', true);
    END LOOP;
    INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, b, 20, (SELECT base_currency FROM public.trips WHERE id = v_trip), 'rehearsal') RETURNING id INTO v_exp;
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_exp, a, 10), (v_exp, b, 10);

    v_r := public.delete_account(a, a);
    v_out := v_out || jsonb_build_object('refused_while_owing', (v_r ->> 'ok') = 'false' AND v_r -> 'blockers' @> '[{"kind":"balance"}]');
    INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at) VALUES (v_trip, a, b, 10, (SELECT base_currency FROM public.trips WHERE id = v_trip), 'confirmed', a, now());
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_before FROM public.trip_ledger_minor(v_trip) l;
    v_r := public.delete_account(a, a);
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_after FROM public.trip_ledger_minor(v_trip) l;
    v_out := v_out || jsonb_build_object('deleted', (v_r ->> 'ok') = 'true', 'balances_unchanged', v_before = v_after,
      'anonymous', EXISTS (SELECT 1 FROM public.users WHERE id = a AND full_name = 'Former member' AND deleted_at IS NOT NULL));
    DELETE FROM auth.users WHERE id = a;
    v_out := v_out || jsonb_build_object('row_and_money_stay_after_login_deleted',
      EXISTS (SELECT 1 FROM public.users WHERE id = a) AND EXISTS (SELECT 1 FROM public.expense_splits WHERE expense_id = v_exp AND user_id = a));
    BEGIN
      DELETE FROM auth.users WHERE id = b;
      v_out := v_out || jsonb_build_object('payer_login_delete_refused', false);
    EXCEPTION WHEN foreign_key_violation THEN
      v_out := v_out || jsonb_build_object('payer_login_delete_refused', EXISTS (SELECT 1 FROM public.expenses WHERE id = v_exp));
    END;
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLSTATE || ' ' || left(SQLERRM, 200);
    v_out := v_out || jsonb_build_object('error', v_msg);
  END;
  v_fail := v_msg IS NOT NULL OR v_out::text LIKE '%false%';
  RAISE EXCEPTION 'REHEARSAL % %', CASE WHEN v_fail THEN 'FAIL' ELSE 'PASS' END, v_out::text;
END
$rh$;

ROLLBACK;
