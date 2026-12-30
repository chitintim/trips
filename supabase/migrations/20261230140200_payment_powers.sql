SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Payments: who wrote a row and who made the trip grant nothing, and nobody confirms a payment they paid (ruling 182, rows 13 to 18).
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. Nobody can move their OWN payment (they are the payer) to "confirmed", or write it down as confirmed: not an organiser, not a site admin. The receiver confirms
--      it, or another organiser or a site admin does so for them. Refused with hint not_allowed and a sentence saying who can.
--   2. The organiser's rules on a payment apply to an organiser on the trip now and to a site admin, who has exactly an organiser's payment powers, on the trip or not,
--      also where they are a side of it. No longer to "whoever wrote the row in the last 24 hours and can manage the trip".
--   2a. A CONFIRMED payment is set back by the receiver, an organiser or a site admin; never by an ordinary payer alone. An organiser or a site admin who is the payer
--      may: undoing only makes their own debt show again (ruling 181/2). Confirming is different (point 1).
--   2b. While balances are FROZEN nobody sets a confirmed payment back (hint frozen): an organiser unfreezes first. (Archived trips are refused by the archive guard.)
--   3. set_payment_status lets through the two sides and the organisers on the trip, and now a site admin too (so that one can confirm for a receiver who never does).
--      No longer the writer of the row.
--   4. The direct update and delete rules on settlements lose their "I wrote the row" part, and follow the same line for a site admin as for an organiser: the update rule
--      lets a site admin in, and the delete rule lets an organiser or a site admin delete a suggested payment only (a site admin could delete any row before).
--   5. Nobody changes the amount or currency of a CONFIRMED payment by a direct update. A site admin could until now; an organiser never could.
--   Kept: the payer removes their own WAITING record (delete_recorded_payment).
--   NOT here (another migration, 20261230090000): settlement_assert_can_manage (freeze, unfreeze, duplicate removal) and _settlement_can_manage.
--
-- THE MONEY LOCKDOWN (20261223160000): not needed. Applied first, it has dropped the two rules of point 4, which are then left dropped. Its ROLLBACK creates them again
--   with their old text: run this file again after that, and 20261230140300 after it.
--
-- DEPENDS ON: 20261223150000 (set_payment_status), 20261222180000 (the insert guard). Written on the guard of 20261230140100 and includes it.
-- ROLLBACK: supabase/rehearsal/20261230140200_payment_powers_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF to_regprocedure('public.set_payment_status(uuid,text,text,jsonb)') IS NULL OR to_regprocedure('public.guard_settlement_party_update()') IS NULL
     OR to_regprocedure('public.guard_settlement_insert()') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL OR to_regprocedure('public._trip_frozen_raw(uuid)') IS NULL THEN
    RAISE EXCEPTION 'payment powers migration: set_payment_status(), a settlement guard or is_admin() is missing; apply 20261223150000 and 20261230140100 first';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.guard_settlement_party_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  is_privileged boolean;
  v_uid uuid := auth.uid();
  v_rest_same boolean;
BEGIN
  -- NOBODY CONFIRMS A PAYMENT THEY ARE THE PAYER OF, whatever their role (ruling 182). Also not by putting themselves in as the payer of a confirmed one.
  IF NEW.status = 'confirmed'
     AND ((v_uid = OLD.from_user_id AND OLD.status IS DISTINCT FROM 'confirmed')
          OR (v_uid = NEW.from_user_id AND (OLD.status IS DISTINCT FROM 'confirmed' OR OLD.from_user_id IS DISTINCT FROM NEW.from_user_id))) THEN
    RAISE EXCEPTION 'You made this payment, so somebody else has to confirm it: the person who received it, or another organiser.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;

  -- The organiser's rules: an organiser on the trip now, or a site admin, who has exactly an organiser's payment powers, on the trip or not. Who wrote the row, and who
  -- made the trip, count for nothing.
  is_privileged := coalesce(public.is_trip_organizer(OLD.trip_id, v_uid), false) OR coalesce(public.is_admin(v_uid), false);

  -- Nobody sets last_retracted_at directly: whatever the client sent is discarded, then the guard itself stamps it
  -- when (and only when) the payment goes back from marked_paid to suggested.
  NEW.last_retracted_at := OLD.last_retracted_at;
  IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
    NEW.last_retracted_at := now();
  END IF;

  -- The flag only exists while the payment is marked paid.
  IF NEW.status IS DISTINCT FROM 'marked_paid' THEN
    NEW.receipt_disputed_at := NULL;
  END IF;

  -- A CONFIRMED PAYMENT is set back only by the person who received it (on the trip now), an organiser or a site admin. Never by an ordinary payer alone, and never by
  -- the creator columns (who recorded the row, or who made the trip). An organiser or a site admin who is also the PAYER may: ruling 181/2 allows it, because setting a
  -- payment back only makes their own debt show again (confirming it, which would wipe the debt, is refused above to every payer). coalesce: anything unknown is a "no".
  IF OLD.status = 'confirmed' AND NEW.status IS DISTINCT FROM 'confirmed' THEN
    -- the receiver: back to "waiting" and nothing else. Organisers and site admins go on to the rules for organisers below.
    IF NOT is_privileged AND NOT coalesce(public.is_trip_participant(OLD.trip_id, v_uid) AND OLD.to_user_id = v_uid
         AND NEW.status = 'marked_paid'
         AND (to_jsonb(NEW) - 'status' - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'receipt_disputed_at' - 'updated_at'), false) THEN
      RAISE EXCEPTION 'Only the person who received this payment or an organiser can set it back.' USING ERRCODE = '42501', HINT = 'not_allowed';
    END IF;
    -- not while balances are frozen, whoever asks: the payment is part of what people are settling
    IF public._trip_frozen_raw(OLD.trip_id) THEN
      RAISE EXCEPTION 'Balances are frozen, so a confirmed payment cannot be set back. To change it, an organiser first unfreezes balances in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    IF NOT is_privileged THEN
      RETURN NEW;
    END IF;
  END IF;

  IF is_privileged THEN
    -- An organizer may edit a payment, but never into NaN / Infinity / zero / negative / absurd.
    IF NEW.amount IS DISTINCT FROM OLD.amount
       AND (NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000)) THEN
      RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    -- A payment the receiver has confirmed is a record: its amount and currency can no longer be changed by anybody, a site admin included (ruling 182: a site admin has
    -- an organiser's powers over payments, no more). Otherwise an admin who is the payer could raise what the receiver confirmed.
    IF OLD.status = 'confirmed'
       AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency) THEN
      RAISE EXCEPTION 'A confirmed payment can no longer be changed' USING ERRCODE = '42501', HINT = 'confirmed';
    END IF;
    IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- Taking a payment back: the mark-paid details no longer apply. Only fields the organizer did NOT
      -- explicitly change in this same update are reset (a value they set on purpose is kept).
      IF NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method THEN NEW.payment_method := NULL; END IF;
      IF NEW.notes IS NOT DISTINCT FROM OLD.notes THEN NEW.notes := NULL; END IF;
      IF NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN NEW.settled_at := COALESCE(OLD.created_at, now()); END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'May not change who created this settlement or when';
  END IF;

  IF v_uid = OLD.from_user_id THEN
    IF OLD.status = 'suggested' AND NEW.status = 'marked_paid' THEN
      IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency THEN
        RAISE EXCEPTION 'Payer may not change the settlement amount or currency';
      END IF;
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "I've sent it - ask again": clear the receiver's "not received", nothing else. SERVER ONLY: a payer must not
      -- be able to erase the receiver's "no" with a direct client update. clear_receipt_dispute() (service role only,
      -- after payment-notice's own checks and caps) sets auth.role() = 'service_role' with auth.uid() = the payer.
      IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'A not-received flag can only be cleared by asking the receiver again from the app';
      END IF;
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NULL OR NEW.receipt_disputed_at IS NOT NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- "I haven't paid yet": retract. Only the mark-paid details, the flag and the guard-stamped boundary may differ.
      v_rest_same := (to_jsonb(NEW) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at')
                     IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at');
      IF NOT v_rest_same THEN
        RAISE EXCEPTION 'Taking a payment back may not change the amount, currency or people';
      END IF;
      NEW.payment_method := NULL;
      NEW.notes := NULL;
      NEW.settled_at := COALESCE(OLD.created_at, now());
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
  ELSIF v_uid = OLD.to_user_id THEN
    IF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "It hasn't arrived": set the flag, nothing else.
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NOT NULL OR NEW.receipt_disputed_at IS NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid, or say it has not arrived';
      END IF;
      NEW.receipt_disputed_at := now();
      RETURN NEW;
    END IF;
    IF OLD.status IS DISTINCT FROM 'marked_paid' OR NEW.status IS DISTINCT FROM 'confirmed' THEN
      RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid';
    END IF;
    IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.settled_at IS DISTINCT FROM OLD.settled_at THEN
      RAISE EXCEPTION 'Confirming may not change the payer''s recorded payment details';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Not permitted to update this settlement'; -- fail closed
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_settlement_party_update() FROM PUBLIC, anon, authenticated;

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
  -- nobody writes down a payment of their own as already confirmed (ruling 182)
  IF NEW.status = 'confirmed' AND v_uid = NEW.from_user_id THEN
    RAISE EXCEPTION 'You made this payment, so somebody else has to confirm it: the person who received it, or another organiser.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF v_uid IS NULL OR coalesce(public.is_trip_organizer(NEW.trip_id, v_uid), false) OR coalesce(public.is_admin(v_uid), false) THEN
    RETURN NEW; -- service role / maintenance, an organiser on the trip now, or a site admin
  END IF;
  -- record_payment checked who the caller is and sets this for its own insert only (transaction-local, cleared right after)
  IF coalesce(NEW.recorded_adhoc, false) AND current_setting('app.record_payment', true) = NEW.trip_id::text THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Only organizers can record a payment directly' USING ERRCODE = '42501';
END $function$;
REVOKE ALL ON FUNCTION public.guard_settlement_insert() FROM PUBLIC, anon, authenticated;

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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'settlements' AND policyname = 'Creator, organizer, payer or payee can update settlement') THEN
    ALTER POLICY "Creator, organizer, payer or payee can update settlement" ON public.settlements
      USING (public.is_trip_organizer(trip_id, auth.uid()) OR public.is_admin(auth.uid()) OR from_user_id = auth.uid() OR to_user_id = auth.uid())
      WITH CHECK (public.is_trip_organizer(trip_id, auth.uid()) OR public.is_admin(auth.uid()) OR from_user_id = auth.uid() OR to_user_id = auth.uid());
  END IF;
  -- through is_admin(), not by reading users here, so that the users column lockdown leaves this rule alone
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'settlements' AND policyname = 'Creator, organizer or admin can delete settlement') THEN
    ALTER POLICY "Creator, organizer or admin can delete settlement" ON public.settlements
      USING ((public.is_trip_organizer(trip_id, auth.uid()) OR public.is_admin(auth.uid())) AND status = 'suggested');
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
