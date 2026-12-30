SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A confirmed payment is no longer removed by the payer alone (ruling 181/2).
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   delete_recorded_payment (a payment recorded by hand) used to let whoever recorded it remove it for 24 hours, even after the receiver had said the money arrived.
--   From now on:
--     waiting    the payer, an organiser, a site admin. No longer whoever recorded it, where that is not the payer: who wrote a row grants nothing (ruling 182)
--     confirmed  the RECEIVER, an organiser, a site admin, with no time limit. Not the payer (unless they also organise the trip).
--     frozen or archived trip   nobody (as before)
--   Nothing else in the function changes: the same signature, lock, answers and activity line. The refusal keeps the hint not_allowed, which pages already open word as
--   "You can't remove this payment. Ask an organiser."
--
-- THE MONEY LOCKDOWN (20261223160000): not needed, and nothing here changes when it goes on. It refuses direct table writes by the roles authenticated / anon; this function
--   is SECURITY DEFINER, so its delete runs as the owner.
--
-- DEPENDS ON: 20261222180000 (the function and settlements.recorded_adhoc). NOT on either lockdown.
-- ROLLBACK: supabase/rehearsal/20261230140000_confirmed_payment_removal_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF to_regprocedure('public.delete_recorded_payment(uuid)') IS NULL OR to_regprocedure('public._trip_frozen_raw(uuid)') IS NULL THEN
    RAISE EXCEPTION 'confirmed payment removal migration: delete_recorded_payment() or _trip_frozen_raw() is missing; apply 20261222180000 first';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.delete_recorded_payment(p_settlement_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.settlements%ROWTYPE;
  v_admin boolean;
  v_org boolean;
  v_fname text;
  v_tname text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('removed', false, 'already', true);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_row.trip_id::text, 0));
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('removed', false, 'already', true);
  END IF;
  IF NOT v_row.recorded_adhoc THEN
    RAISE EXCEPTION 'This payment came from the suggested list, so it cannot be removed here' USING ERRCODE = '42501', HINT = 'not_recorded';
  END IF;

  -- every test is null-safe and the answer is "no" unless something says "yes"
  v_admin := EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin');
  v_org := coalesce(public.is_trip_organizer(v_row.trip_id, v_uid), false);
  IF NOT (v_admin OR coalesce(public.is_trip_participant(v_row.trip_id, v_uid), false)) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF NOT coalesce(v_admin OR v_org
          OR (v_row.status = 'marked_paid' AND v_row.from_user_id = v_uid)
          OR (v_row.status = 'confirmed' AND v_row.to_user_id = v_uid), false) THEN
    RAISE EXCEPTION 'You cannot remove this payment. Ask an organiser.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF public._trip_frozen_raw(v_row.trip_id) THEN
    RAISE EXCEPTION 'Balances are frozen, so this payment is part of what people are settling. An organiser can unfreeze them in Settle up first.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;

  DELETE FROM public.settlements WHERE id = v_row.id;

  SELECT coalesce(u.full_name, u.first_name, 'Someone') INTO v_fname FROM public.users u WHERE u.id = v_row.from_user_id;
  SELECT coalesce(u.full_name, u.first_name, 'Someone') INTO v_tname FROM public.users u WHERE u.id = v_row.to_user_id;
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_row.trip_id, v_uid, 'settlement_retracted',
          jsonb_build_object('type', 'settlement', 'id', v_row.id, 'label', v_fname || ' → ' || v_tname),
          jsonb_build_object('removed_recorded_payment', true, 'amount', v_row.amount, 'currency', v_row.currency, 'was_status', v_row.status));
  RETURN jsonb_build_object('removed', true, 'already', false, 'was_status', v_row.status);
END
$fn$;
REVOKE ALL ON FUNCTION public.delete_recorded_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_recorded_payment(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
