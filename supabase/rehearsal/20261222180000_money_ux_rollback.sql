-- ROLLBACK of 20261222180000_money_ux.sql. Puts back the two function bodies it replaced (guard_settlement_insert: the live body of 2026-12-21 from the baseline dump;
-- log_expense_change: the save-expense migration's body) and removes the new triggers and functions. Paste as ONE batch. The front end of the same release must be rolled back too.
--
-- DATA IS NOT TOUCHED. The two columns settlements.recorded_adhoc and settlements.client_id and the index settlements_trip_client_id_key stay: they are harmless to everything
-- that existed before (a default-false flag and a nullable id), and dropping them would erase which payments were recorded by hand. Payments already recorded by hand stay as
-- ordinary marked-paid / confirmed payments; with the guard trigger gone they can be taken back to "suggested" like any other. Expense history rows written since keep their
-- extra keys (line_items, claims) and are simply ignored. To remove the columns as well (only if nothing needs the record), run the commented lines at the end.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- GUARD (round 4), before anything is changed: round 4 redefines something this file puts back. It refuses while that later definition is in place; run the round-4
-- rollbacks first, newest first. Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_insert()')) = '1ab028015135aedbc917ed1e26b8508b' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230140200_payment_powers is still applied on top of this one (public.guard_settlement_insert). Run 20261230140200_payment_powers_rollback.sql first.';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.delete_recorded_payment(uuid)')) = 'eca9e8c7cb7ac10dda1b4fc4fc01dc02' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230140000_confirmed_payment_removal is still applied on top of this one (public.delete_recorded_payment). Run 20261230140000_confirmed_payment_removal_rollback.sql first.';
  END IF;
END
$guard$;

DROP TRIGGER IF EXISTS trigger_guard_recorded_payment ON public.settlements;
DROP FUNCTION IF EXISTS public.guard_recorded_payment();
DROP FUNCTION IF EXISTS public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean);
DROP FUNCTION IF EXISTS public.delete_recorded_payment(uuid);
DROP FUNCTION IF EXISTS public.restore_expense(uuid);

-- guard_settlement_insert: the live body (no transaction-local door for record_payment)
CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000) THEN
    RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
  END IF;
  IF v_uid IS NULL OR public._settlement_can_manage(NEW.trip_id, v_uid) THEN
    RETURN NEW; -- service role / maintenance, or someone who can manage the trip
  END IF;
  RAISE EXCEPTION 'Only organizers can record a payment directly' USING ERRCODE = '42501';
END $function$;

-- log_expense_change: the save-expense migration's body (fails open; the delete branch keeps splits only)
CREATE OR REPLACE FUNCTION public.log_expense_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_skip text[] := ARRAY['updated_at', 'status', 'ai_parsed_data'];
  v_old jsonb;
  v_new jsonb;
  v_before jsonb;
  v_after jsonb;
  v_splits jsonb;
  v_raw text;
BEGIN
  -- THE WHOLE LOGGING BODY FAILS OPEN: whatever goes wrong in here is reported as a warning and the person's write goes ahead (see the header).
  BEGIN
    v_raw := nullif(current_setting('app.save_expense_splits', true), '');
    -- save_expense hands the old / new splits over in a transaction-local setting; the first row written for that expense in this transaction carries them
    v_splits := CASE WHEN v_raw IS NULL THEN NULL ELSE v_raw::jsonb END;

    IF TG_OP = 'INSERT' THEN
      v_after := to_jsonb(NEW) - 'ai_parsed_data';
      IF v_splits IS NOT NULL THEN
        v_after := v_after || jsonb_build_object('splits', v_splits -> 'after');
        PERFORM set_config('app.save_expense_splits', '', true);
      END IF;
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (NEW.id, NEW.trip_id, auth.uid(), 'create', NULL, v_after);
    ELSIF TG_OP = 'UPDATE' THEN
      v_old := to_jsonb(OLD) - v_skip;
      v_new := to_jsonb(NEW) - v_skip;
      SELECT jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) INTO v_before, v_after
        FROM jsonb_object_keys(v_new) AS k WHERE (v_old -> k) IS DISTINCT FROM (v_new -> k);
      IF v_before IS NULL AND v_splits IS NULL THEN
        RETURN NEW;   -- only updated_at / status moved (a claim changed the receipt status): nothing worth a history row
      END IF;
      IF v_splits IS NOT NULL THEN
        v_before := coalesce(v_before, '{}'::jsonb) || jsonb_build_object('splits', v_splits -> 'before');
        v_after := coalesce(v_after, '{}'::jsonb) || jsonb_build_object('splits', v_splits -> 'after');
        PERFORM set_config('app.save_expense_splits', '', true);
      END IF;
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (NEW.id, NEW.trip_id, auth.uid(), 'update', v_before, v_after);
    ELSE
      -- BEFORE DELETE, so the splits are still there. A trip that is being deleted (its row is already gone, this is the cascade) writes nothing; so does a user deleted with their expenses
      -- only when the trip itself is gone. Otherwise a 'delete' row is written (actor NULL when no person is signed in).
      IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'amount', s.amount, 'split_type', s.split_type, 'percentage', s.percentage, 'shares', s.shares) ORDER BY s.user_id), '[]'::jsonb)
          INTO v_splits FROM public.expense_splits s WHERE s.expense_id = OLD.id;
        v_before := (to_jsonb(OLD) - 'ai_parsed_data') || jsonb_build_object('splits', v_splits);
        INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (OLD.id, OLD.trip_id, auth.uid(), 'delete', v_before, NULL);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'expense_history not written (% on expenses, expense %, trip %): % [%]; the expense write was NOT blocked',
      TG_OP, CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END, CASE WHEN TG_OP = 'DELETE' THEN OLD.trip_id ELSE NEW.trip_id END, SQLERRM, SQLSTATE;
    PERFORM set_config('app.save_expense_splits', '', true);
  END;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

-- _expense_may_change_payer: the save-expense migration's body, and its grants and _expense_creator's as they were
CREATE OR REPLACE FUNCTION public._expense_may_change_payer(p_expense_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = p_expense_id
       AND (e.paid_by = p_uid
            OR public._expense_creator(e.id) = p_uid
            OR public.is_trip_organizer(e.trip_id, p_uid)
            OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')))
$$;
GRANT EXECUTE ON FUNCTION public._expense_creator(uuid) TO authenticated, service_role;

-- grants restated (CREATE OR REPLACE keeps ACLs, but say it)
REVOKE ALL ON FUNCTION public.guard_settlement_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_expense_change() FROM PUBLIC, anon, authenticated;

COMMIT;

-- OPTIONAL, only if the record of hand-recorded payments is not wanted (this loses it):
-- ALTER TABLE public.settlements DROP COLUMN IF EXISTS recorded_adhoc;
-- ALTER TABLE public.settlements DROP COLUMN IF EXISTS client_id;   -- also drops settlements_trip_client_id_key
