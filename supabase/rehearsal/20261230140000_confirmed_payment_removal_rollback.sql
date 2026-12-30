-- ROLLBACK of 20261230140000_confirmed_payment_removal: the body of 20261222180000 again (whoever recorded a confirmed payment may remove it for 24 hours; the receiver only
-- if they recorded it). No data is involved: a payment removed in between stays removed, with its activity line.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- GUARD, before anything is changed: run only while what this file undoes is what is there (or the file has already been run). Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF coalesce((SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.delete_recorded_payment(uuid)')), '') NOT IN ('eca9e8c7cb7ac10dda1b4fc4fc01dc02', '4f44cd14302b8646d7ca47261b436851') THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: public.delete_recorded_payment is not the version this file undoes (md5 %). Something later replaced it, or it was changed by hand: look before going on.', (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.delete_recorded_payment(uuid)'));
  END IF;
END
$guard$;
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
          OR (v_row.status = 'marked_paid' AND (v_row.from_user_id = v_uid OR v_row.created_by = v_uid))
          OR (v_row.status = 'confirmed' AND v_row.created_by = v_uid AND v_row.created_at > now() - interval '24 hours'), false) THEN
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
NOTIFY pgrst, 'reload schema';
COMMIT;
