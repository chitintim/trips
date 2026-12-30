-- ROLLBACK of 20261230140100_confirmed_payment_reopen: the body of 20261221090000 again (a payer who made the trip can set a confirmed payment back for 24 hours). No data is involved.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- GUARD, before anything is changed: run only while what this file undoes is what is there (or the file has already been run). Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_party_update()')) = '6bc3e4615b0b81f83cf5661923472bf3' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230140200_payment_powers is still applied on top of this one. Run 20261230140200_payment_powers_rollback.sql first.';
  END IF;
  IF coalesce((SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_party_update()')), '') NOT IN ('f762dc87445e5c324ddc16ad00e00881', 'e72f35c9e7c8603ac9f098b2522dad29') THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: public.guard_settlement_party_update is not the version this file undoes (md5 %). Something later replaced it, or it was changed by hand: look before going on.', (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_party_update()'));
  END IF;
END
$guard$;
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
  is_privileged := (OLD.created_by = v_uid AND OLD.created_at > now() - interval '24 hours'
                      AND public._settlement_can_manage(OLD.trip_id, v_uid))
                    OR public.is_trip_organizer(OLD.trip_id, v_uid);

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

  IF is_privileged THEN
    -- An organizer may edit a payment, but never into NaN / Infinity / zero / negative / absurd.
    IF NEW.amount IS DISTINCT FROM OLD.amount
       AND (NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000)) THEN
      RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    -- A payment the receiver has confirmed is a record: its amount and currency can no longer be changed (only a site admin can correct it).
    IF OLD.status = 'confirmed'
       AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency)
       AND NOT public.is_admin(v_uid) THEN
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
COMMIT;
