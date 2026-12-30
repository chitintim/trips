-- DATA RIGHTS REHEARSAL (generated from supabase/rehearsal/rehearsal_data_rights.template.sql + the migration by scripts/build-rehearsal-data-rights.mjs; do not edit by hand).
-- ONE batch that applies 20261223120000_data_rights.sql, then deletes temporary accounts and ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- The migration puts nothing on the sign-in tables. This file only reads their catalogue and, inside the rolled-back transaction, imitates what Auth's soft delete writes.
-- It holds brief locks on every public table (one trigger each): run it at a quiet hour.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". The people are created inside the transaction (auth.users -> handle_new_user). Only the test trip 17c173d4-... is touched.
-- No email is sent and no name or id is printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _before ON COMMIT DROP AS
SELECT (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass) AS auth_triggers,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass) AS fk;

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223120000_data_rights.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  v_exp uuid;
  v_base text;
  v_before text;
  v_after text;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_ok boolean;
  v_fail boolean := false;
  v_msg text;
  p uuid;
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.trips WHERE id = v_trip) THEN
      RAISE EXCEPTION 'test trip not found';
    END IF;
    SELECT base_currency INTO v_base FROM public.trips WHERE id = v_trip;
    v_out := v_out || jsonb_build_object(
      'sign_in_key_unchanged', (SELECT fk FROM _before) = (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass),
      'nothing_added_to_sign_in_table', (SELECT auth_triggers FROM _before) = (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass),
      'every_table_guarded', NOT EXISTS (SELECT 1 FROM pg_class k WHERE k.relnamespace = 'public'::regnamespace AND k.relkind IN ('r', 'p') AND NOT k.relispartition
                                          AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = k.oid AND g.tgname = 'aa_refuse_deleted_account')));

    FOREACH p IN ARRAY ARRAY[a, b, c] LOOP
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
    END LOOP;
    INSERT INTO public.trip_participants (trip_id, user_id, role, active) VALUES (v_trip, a, 'participant', true), (v_trip, b, 'participant', true);
    INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, b, 20, v_base, 'rehearsal') RETURNING id INTO v_exp;
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_exp, a, 10), (v_exp, b, 10);

    v_r := public.begin_account_deletion(a, a);
    v_out := v_out || jsonb_build_object('refused_while_owing', (v_r ->> 'ok') = 'false' AND v_r -> 'blockers' @> '[{"kind":"balance"}]',
      'refusal_records_nothing', NOT EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a));
    INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at) VALUES (v_trip, a, b, 10, v_base, 'confirmed', a, now());
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_before FROM public.trip_ledger_minor(v_trip) l;
    v_r := public.begin_account_deletion(a, a);
    v_out := v_out || jsonb_build_object('recorded_before_anything', (v_r ->> 'ok') = 'true' AND EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND data_removed_at IS NULL));
    v_r := public.delete_account(a, a);
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_after FROM public.trip_ledger_minor(v_trip) l;
    v_out := v_out || jsonb_build_object('deleted', (v_r ->> 'ok') = 'true', 'balances_unchanged', v_before <> '[]' AND v_before = v_after,
      'anonymous', EXISTS (SELECT 1 FROM public.users WHERE id = a AND full_name = 'Deleted member' AND deleted_at IS NOT NULL),
      'data_step_recorded', EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND data_removed_at IS NOT NULL AND finished_at IS NULL));

    -- what Auth's soft delete writes: the row stays, the address is replaced, deleted_at is set
    UPDATE auth.users SET email = 'rehearsal-hash-' || a::text, deleted_at = now() WHERE id = a;
    v_out := v_out || jsonb_build_object('soft_delete_leaves_profile_alone',
      EXISTS (SELECT 1 FROM public.users WHERE id = a AND email = 'deleted-' || a::text || '@deleted.invalid')
      AND EXISTS (SELECT 1 FROM public.expense_splits WHERE expense_id = v_exp AND user_id = a));
    PERFORM public.note_account_deletion(a, 'sign_in', true);
    v_out := v_out || jsonb_build_object('record_closed', EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND finished_at IS NOT NULL));

    FOREACH p IN ARRAY ARRAY[a, b] LOOP
      v_ok := false;
      BEGIN
        DELETE FROM auth.users WHERE id = p;
      EXCEPTION WHEN foreign_key_violation THEN
        v_ok := EXISTS (SELECT 1 FROM public.users WHERE id = p) AND EXISTS (SELECT 1 FROM public.expenses WHERE id = v_exp);
      END;
      v_out := v_out || jsonb_build_object(CASE WHEN p = a THEN 'hard_delete_of_deleted_refused' ELSE 'hard_delete_of_payer_refused' END, v_ok);
    END LOOP;

    v_ok := false;
    BEGIN
      INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, a, 5, v_base, 'rehearsal 2');
    EXCEPTION WHEN OTHERS THEN
      v_ok := SQLERRM LIKE '%deleted their account%';
    END;
    v_out := v_out || jsonb_build_object('deleted_cannot_be_charged', v_ok);

    -- the deleted account's old token
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', a::text, true);
    v_ok := false;
    BEGIN
      SET LOCAL ROLE authenticated;
      UPDATE public.users SET full_name = 'Back' WHERE id = a;
    EXCEPTION WHEN insufficient_privilege THEN
      v_ok := true;
    END;
    RESET ROLE;
    v_out := v_out || jsonb_build_object('old_token_cannot_write', v_ok);

    -- a signed-in person whose profile is missing cannot make one (let alone an admin one)
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    DELETE FROM public.users WHERE id = c;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', c::text, true);
    v_ok := false;
    BEGIN
      SET LOCAL ROLE authenticated;
      INSERT INTO public.users (id, email, role) VALUES (c, 'rehearsal-probe@example.invalid', 'admin');
    EXCEPTION WHEN insufficient_privilege THEN
      v_ok := true;
    END;
    RESET ROLE;
    v_out := v_out || jsonb_build_object('no_client_profile_insert', v_ok AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = c));
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLSTATE || ' ' || left(SQLERRM, 200);
    v_out := v_out || jsonb_build_object('error', v_msg);
  END;
  -- every recorded check must be exactly true (a NULL is a failure), and all 17 must have run; the words in an error message are never searched
  v_fail := v_msg IS NOT NULL
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) o, jsonb_each(o.value) kv WHERE kv.value IS DISTINCT FROM 'true'::jsonb)
    OR (SELECT count(*) FROM jsonb_array_elements(v_out) o, jsonb_each(o.value)) <> 17;
  RAISE EXCEPTION 'REHEARSAL % %', CASE WHEN v_fail THEN 'FAIL' ELSE 'PASS' END, v_out::text;
END
$rh$;

ROLLBACK;
