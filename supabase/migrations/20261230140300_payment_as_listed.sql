SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- "Mark everything as settled" writes only what its list showed.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   set_payment_status accepts, inside p_details, "listed": { amount, disputed }, sent by "Mark everything as settled" for each row on its list. Under the row's lock the
--   payment must still have that amount and that "hasn't arrived" answer, and the balances must still be frozen (that list is only offered then). Otherwise it is refused
--   with hint payment_changed and nothing is written. The status was already checked (p_from). Calls without "listed" behave as before: the deployed front end sends none.
--   Who may be asked to pay (held, on hold) is the app's pay gate and is not repeated here.
--
-- THE MONEY LOCKDOWN (20261223160000): not needed, and it does not replace this function. NOTE: if 20261230140200 is run again (after a lockdown rollback), run this after it.
--
-- DEPENDS ON: 20261230140200 (the body this extends) and _trip_frozen_raw.
-- ROLLBACK: supabase/rehearsal/20261230140300_payment_as_listed_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF to_regprocedure('public.set_payment_status(uuid,text,text,jsonb)') IS NULL OR to_regprocedure('public._trip_frozen_raw(uuid)') IS NULL
     OR to_regprocedure('public.is_admin(uuid)') IS NULL THEN
    RAISE EXCEPTION 'listed payment migration: set_payment_status(), _trip_frozen_raw() or is_admin() is missing; apply 20261230140200 first';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.set_payment_status(p_settlement_id uuid, p_from text, p_to text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.settlements%ROWTYPE;
  v_d jsonb := coalesce(p_details, '{}'::jsonb);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to record a payment.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_to IS NULL OR p_to NOT IN ('suggested', 'marked_paid', 'confirmed') OR p_from IS NULL OR p_from = p_to OR jsonb_typeof(v_d) <> 'object' THEN
    RAISE EXCEPTION 'That change could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_payment';
  END IF;
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment no longer exists. Reload to see the latest.' USING ERRCODE = 'P0002', HINT = 'payment_changed';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_row.trip_id::text, 0));
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment no longer exists. Reload to see the latest.' USING ERRCODE = 'P0002', HINT = 'payment_changed';
  END IF;
  -- the two sides and the organisers, on the trip now; a site admin from anywhere (to confirm for a receiver who does not). Who wrote the row counts for nothing.
  IF NOT coalesce(public.is_admin(v_uid)
          OR (public.is_trip_participant(v_row.trip_id, v_uid)
              AND (v_row.from_user_id = v_uid OR v_row.to_user_id = v_uid OR public.is_trip_organizer(v_row.trip_id, v_uid))), false) THEN
    RAISE EXCEPTION 'You cannot change this payment. Ask an organiser.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF v_row.status IS DISTINCT FROM p_from THEN
    IF v_row.status = p_to THEN
      RETURN jsonb_build_object('payment', to_jsonb(v_row), 'changed', false);   -- done already (a double tap, another screen)
    END IF;
    RAISE EXCEPTION 'This payment has changed. Reload to see where it stands.' USING ERRCODE = 'P0001', HINT = 'payment_changed';
  END IF;
  -- "listed": what a list showed the person before they agreed to record all of it. Anything different, and nothing is written for this row. (jsonb compares numbers by value.)
  IF v_d ? 'listed' AND (to_jsonb(v_row.amount) IS DISTINCT FROM (v_d #> '{listed,amount}')
                        OR to_jsonb(v_row.receipt_disputed_at IS NOT NULL) IS DISTINCT FROM (v_d #> '{listed,disputed}')
                        OR NOT public._trip_frozen_raw(v_row.trip_id)) THEN
    RAISE EXCEPTION 'This payment has changed. Reload to see where it stands.' USING ERRCODE = 'P0001', HINT = 'payment_changed';
  END IF;
  BEGIN
    UPDATE public.settlements s SET
      status = p_to,
      payment_method = CASE WHEN v_d ? 'payment_method' THEN left(v_d ->> 'payment_method', 100) ELSE s.payment_method END,
      notes = CASE WHEN v_d ? 'notes' THEN left(v_d ->> 'notes', 500) ELSE s.notes END,
      settled_at = CASE WHEN nullif(v_d ->> 'settled_at', '') IS NOT NULL THEN (v_d ->> 'settled_at')::timestamptz ELSE s.settled_at END
    WHERE s.id = p_settlement_id
    RETURNING * INTO v_row;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'That date could not be read.' USING ERRCODE = '22023', HINT = 'bad_payment';
  END;
  RETURN jsonb_build_object('payment', to_jsonb(v_row), 'changed', true);
END
$$;
REVOKE ALL ON FUNCTION public.set_payment_status(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payment_status(uuid, text, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
