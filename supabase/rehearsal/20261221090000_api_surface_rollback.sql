BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
-- GUARD (round 4), before anything is changed: round 4 redefines something this file puts back. It refuses while that later definition is in place; run the round-4
-- rollbacks first, newest first. Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_party_update()')) = '6bc3e4615b0b81f83cf5661923472bf3' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230140200_payment_powers is still applied on top of this one (public.guard_settlement_party_update). Run 20261230140200_payment_powers_rollback.sql first.';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_settlement_party_update()')) = 'f762dc87445e5c324ddc16ad00e00881' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230140100_confirmed_payment_reopen is still applied on top of this one (public.guard_settlement_party_update). Run 20261230140100_confirmed_payment_reopen_rollback.sql first.';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.can_view_trip(uuid,uuid)')) = 'a23d447c85904559fb4b0d09bc74e55b' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230090000_making_a_trip_grants_nothing is still applied on top of this one (public.can_view_trip). Run 20261230090000_making_a_trip_grants_nothing_rollback.sql first.';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public._caller_related_to_trip(uuid)')) = 'd584d6530061ae070fc18ac603d8a426' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230090000_making_a_trip_grants_nothing is still applied on top of this one (public._caller_related_to_trip). Run 20261230090000_making_a_trip_grants_nothing_rollback.sql first.';
  END IF;
END
$guard$;

-- ROLLBACK of 20261221090000_api_surface_hardening.sql: puts back the previous function bodies, policies and grants exactly as they were on 2026-12-21 (from the live dump).
-- Run it only if the migration has to be undone. It is re-runnable. What it does NOT do: it does not restore rows (the migration deleted none), and it leaves the new index on client_errors.
-- ORDER MATTERS INSIDE THIS FILE: bodies first (so nothing calls a function that is about to be dropped), then the new objects are dropped, then policies, then grants.
-- After it, the old behaviour is back in full: anon can call the invitation functions and every other function again, removed people keep access, a client can insert fx rates.

-- 1. the previous bodies
CREATE OR REPLACE FUNCTION public.is_trip_participant(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 
    FROM public.trip_participants 
    WHERE trip_id = p_trip_id 
    AND user_id = p_user_id
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_organizer(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 
    FROM public.trip_participants 
    WHERE trip_id = p_trip_id 
    AND user_id = p_user_id
    AND role = 'organizer'
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is trip creator
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id
  ) OR EXISTS (
    -- User is trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id
  ) OR EXISTS (
    -- Trip is public (any authenticated user can view)
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND is_public = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants mine
    JOIN public.trip_participants theirs
      ON theirs.trip_id = mine.trip_id
    WHERE mine.user_id = auth.uid()
      AND theirs.user_id = p_other_user
  );
$function$;

CREATE OR REPLACE FUNCTION public.question_pass_trip_id(p_section_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ps.trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id
$function$;

CREATE OR REPLACE FUNCTION public._trip_frozen_for_write(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_frozen boolean;
BEGIN
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = p_trip_id FOR SHARE;
  RETURN coalesce(v_frozen, false);
END
$function$;

CREATE OR REPLACE FUNCTION public._expense_frozen_for_write(p_expense_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip uuid;
BEGIN
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_trip IS NULL THEN
    RETURN false;
  END IF;
  RETURN public._trip_frozen_for_write(v_trip);
END
$function$;

CREATE OR REPLACE FUNCTION public.mark_invitation_used(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Update the invitation
  UPDATE invitations
  SET 
    used_by = p_user_id,
    used_at = NOW(),
    current_uses = current_uses + 1,
    status = 'pending_verification'::invitation_status
  WHERE id = p_invitation_id
    AND (used_by IS NULL OR used_by = p_user_id) -- Allow same user to retry
    AND (max_uses IS NULL OR current_uses < max_uses)
    AND (expires_at IS NULL OR expires_at > NOW());
  
  -- Return true if a row was updated
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_user_to_trip(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_trip_id UUID;
BEGIN
  -- Get the trip_id from the invitation
  SELECT trip_id INTO v_trip_id
  FROM invitations
  WHERE id = p_invitation_id
    AND used_by = p_user_id;
  
  -- If invitation has a trip_id, add user as participant
  IF v_trip_id IS NOT NULL THEN
    INSERT INTO trip_participants (trip_id, user_id, role)
    VALUES (v_trip_id, p_user_id, 'participant')
    ON CONFLICT (trip_id, user_id) DO NOTHING;
    
    RETURN TRUE;
  END IF;
  
  RETURN FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_invitation_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  new_code text;
  code_exists boolean;
BEGIN
  LOOP
    -- Generate 20-character code using uppercase letters and numbers
    new_code := upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 10) || 
                  substring(md5(random()::text || clock_timestamp()::text) from 1 for 10));
    
    -- Check if code already exists (using new_code to avoid ambiguity)
    SELECT EXISTS(
      SELECT 1 FROM public.invitations WHERE invitations.code = new_code
    ) INTO code_exists;
    
    -- Exit loop if unique
    EXIT WHEN NOT code_exists;
  END LOOP;
  
  RETURN new_code;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_invitation_preview(p_code text)
 RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.name                                   AS trip_name,
    t.location                               AS location,
    t.start_date                             AS start_date,
    t.end_date                               AS end_date,
    t.id::text                               AS accent_seed,
    t.estimated_accommodation_cost::numeric  AS estimated_cost,
    t.accommodation_cost_currency            AS cost_currency,
    (
      SELECT count(*)::int
      FROM public.trip_participants tp
      WHERE tp.trip_id = t.id
        AND tp.confirmation_status = 'confirmed'
    )                                        AS confirmed_count,
    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)) AS organizer_first_name
  FROM public.invitations i
  JOIN public.trips t ON t.id = i.trip_id
  LEFT JOIN public.users u ON u.id = t.created_by
  WHERE i.code = upper(p_code)
    AND i.used_by IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND i.trip_id IS NOT NULL;

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_participant_removal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_net numeric;
  v_unconv int;
BEGIN
  IF NOT (OLD.active IS TRUE AND NEW.active IS NOT TRUE) THEN
    RETURN NEW;
  END IF;
  -- System callers (service role, SQL editor, cron) are not blocked.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.settlements st
    WHERE st.trip_id = OLD.trip_id
      AND (st.from_user_id = OLD.user_id OR st.to_user_id = OLD.user_id)
      AND coalesce(st.status, 'confirmed') <> 'confirmed'
  ) THEN
    RAISE EXCEPTION 'Cannot remove this person: a payment involving them is still in progress (suggested or marked paid). Let it finish first, or, if it is only an out-of-date suggestion, ask an organizer to unfreeze balances on the Settle up tab (and freeze again) to refresh the suggestions.'
      USING ERRCODE = '23514';
  END IF;

  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv
  FROM public.trip_participant_balance_minor(OLD.trip_id, OLD.user_id) b;

  IF v_unconv > 0 THEN
    RAISE EXCEPTION 'Cannot remove this person: % expense(s) involving them have no exchange rate yet, so their balance is unknown.', v_unconv
      USING ERRCODE = '23514';
  END IF;

  IF abs(v_net) > 1 THEN
    RAISE EXCEPTION 'Cannot remove this person: they still have an open balance. Settle up first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_immutable_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN
      RAISE EXCEPTION 'expenses.trip_id is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'expense_splits' THEN
    IF NEW.expense_id IS DISTINCT FROM OLD.expense_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'expense_splits keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'settlements' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.from_user_id IS DISTINCT FROM OLD.from_user_id
       OR NEW.to_user_id IS DISTINCT FROM OLD.to_user_id THEN
      RAISE EXCEPTION 'settlements keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trips' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'trips.created_by is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trip_participants' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'trip_participants keys are immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.log_client_error(p_message text, p_stack text DEFAULT NULL::text, p_context text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text, p_app_version text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.client_errors (
    message, stack, context, url, user_id, user_agent, app_version
  )
  VALUES (
    left(coalesce(p_message, ''), 4000),
    left(p_stack, 4000),
    left(p_context, 200),
    left(split_part(p_url, '?', 1), 500),
    auth.uid(),
    left(p_user_agent, 500),
    left(p_app_version, 100)
  );
EXCEPTION WHEN OTHERS THEN
  -- An error reporter that itself raises is worse than one that silently
  -- no-ops -- reportError.ts already never throws on the client side, and
  -- this mirrors that guarantee at the DB layer so a schema hiccup here
  -- can never surface as a new failure mode for callers.
  NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_booked(p_option_id uuid, p_booking jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_section_id   uuid;
  v_trip_id      uuid;
  v_meta         jsonb;
  v_opt_title    text;
  v_opt_status   public.option_status;
  v_opt_cur      text;
  v_opt_place    uuid;
  v_base_cur     text;
  v_booking_id   uuid;
  v_created      boolean := false;
  v_action_id    uuid;
  v_followup     text;
  v_status       text;
  v_amount       numeric;
  v_booking_date date;
  v_cancel_dl    timestamptz;
  v_refundable   boolean;
  v_event_id     uuid;
  v_expense_id   uuid;
  v_place_id     uuid;
  v_title        text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT o.section_id, ps.trip_id, ps.metadata, o.title, o.status, o.currency, o.place_id
    INTO v_section_id, v_trip_id, v_meta, v_opt_title, v_opt_status, v_opt_cur, v_opt_place
    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
   WHERE o.id = p_option_id
   FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  IF v_opt_status = 'cancelled' THEN
    RAISE EXCEPTION 'That option was cancelled, so it cannot be marked booked'
      USING ERRCODE = 'P0001', HINT = 'invalid_option';
  END IF;

  UPDATE public.options SET status = 'booked' WHERE id = p_option_id AND status <> 'booked';

  IF p_booking IS NOT NULL AND jsonb_typeof(p_booking) = 'object' THEN
    SELECT t.base_currency INTO v_base_cur FROM public.trips t WHERE t.id = v_trip_id;

    BEGIN
      v_status := NULLIF(btrim(COALESCE(p_booking ->> 'status', '')), '');
      v_amount := NULLIF(btrim(COALESCE(p_booking ->> 'amount', '')), '')::numeric;
      v_booking_date := NULLIF(btrim(COALESCE(p_booking ->> 'booking_date', '')), '')::date;
      v_cancel_dl := NULLIF(btrim(COALESCE(p_booking ->> 'cancellation_deadline', '')), '')::timestamptz;
      v_refundable := (p_booking ->> 'refundable')::boolean;
      v_event_id := NULLIF(btrim(COALESCE(p_booking ->> 'timeline_event_id', '')), '')::uuid;
      v_expense_id := NULLIF(btrim(COALESCE(p_booking ->> 'expense_id', '')), '')::uuid;
      v_place_id := NULLIF(btrim(COALESCE(p_booking ->> 'place_id', '')), '')::uuid;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Some of the booking details are not valid' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END;

    IF v_status IS NOT NULL AND v_status NOT IN ('reserved', 'paid') THEN
      RAISE EXCEPTION 'A booking is reserved or paid; use unmark_booked to cancel it'
        USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_amount IS NOT NULL AND v_amount < 0 THEN
      RAISE EXCEPTION 'The amount cannot be negative' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_event_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_timeline_events e WHERE e.id = v_event_id AND e.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That plan item is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_expense_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.expenses x WHERE x.id = v_expense_id AND x.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That expense is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;

    SELECT b.id INTO v_booking_id FROM public.bookings b
     WHERE b.option_id = p_option_id AND b.trip_id = v_trip_id AND b.status <> 'cancelled'
     ORDER BY b.created_at DESC LIMIT 1;

    IF FOUND THEN
      UPDATE public.bookings b SET
        title = CASE WHEN p_booking ? 'title' THEN COALESCE(left(NULLIF(btrim(p_booking ->> 'title'), ''), 200), b.title) ELSE b.title END,
        vendor = CASE WHEN p_booking ? 'vendor' THEN NULLIF(btrim(p_booking ->> 'vendor'), '') ELSE b.vendor END,
        confirmation_ref = CASE WHEN p_booking ? 'confirmation_ref' THEN NULLIF(btrim(p_booking ->> 'confirmation_ref'), '') ELSE b.confirmation_ref END,
        amount = CASE WHEN p_booking ? 'amount' THEN v_amount ELSE b.amount END,
        currency = CASE WHEN p_booking ? 'currency' THEN COALESCE(NULLIF(btrim(p_booking ->> 'currency'), ''), b.currency) ELSE b.currency END,
        booking_date = CASE WHEN p_booking ? 'booking_date' THEN v_booking_date ELSE b.booking_date END,
        cancellation_deadline = CASE WHEN p_booking ? 'cancellation_deadline' THEN v_cancel_dl ELSE b.cancellation_deadline END,
        refundable = CASE WHEN p_booking ? 'refundable' THEN COALESCE(v_refundable, b.refundable) ELSE b.refundable END,
        status = COALESCE(v_status, b.status),
        document_url = CASE WHEN p_booking ? 'document_url' THEN NULLIF(btrim(p_booking ->> 'document_url'), '') ELSE b.document_url END,
        notes = CASE WHEN p_booking ? 'notes' THEN NULLIF(btrim(p_booking ->> 'notes'), '') ELSE b.notes END,
        place_id = CASE WHEN p_booking ? 'place_id' THEN v_place_id ELSE b.place_id END,
        timeline_event_id = CASE WHEN p_booking ? 'timeline_event_id' THEN v_event_id ELSE b.timeline_event_id END,
        expense_id = CASE WHEN p_booking ? 'expense_id' THEN v_expense_id ELSE b.expense_id END,
        updated_at = now()
      WHERE b.id = v_booking_id;
    ELSE
      v_title := left(COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'title', '')), ''), v_opt_title), 200);
      IF v_event_id IS NULL AND NOT (p_booking ? 'timeline_event_id') THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;
      END IF;
      INSERT INTO public.bookings
        (trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date,
         cancellation_deadline, refundable, status, document_url, expense_id, timeline_event_id, place_id, notes)
      VALUES
        (v_trip_id, p_option_id, v_title,
         NULLIF(btrim(COALESCE(p_booking ->> 'vendor', '')), ''),
         NULLIF(btrim(COALESCE(p_booking ->> 'confirmation_ref', '')), ''),
         v_uid, v_amount,
         COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'currency', '')), ''), v_opt_cur, v_base_cur),
         v_booking_date, v_cancel_dl, COALESCE(v_refundable, false),
         COALESCE(v_status, 'reserved'),
         NULLIF(btrim(COALESCE(p_booking ->> 'document_url', '')), ''),
         v_expense_id, v_event_id,
         COALESCE(v_place_id, v_opt_place),
         NULLIF(btrim(COALESCE(p_booking ->> 'notes', '')), ''))
      RETURNING id INTO v_booking_id;
      v_created := true;
    END IF;
  END IF;

  -- Complete the "Book:" to-do made by decide_question (only for the decided option).
  IF jsonb_typeof(v_meta) = 'object' THEN
    v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
    IF v_followup IS NOT NULL AND (v_meta ->> 'decided_option_id') = p_option_id::text THEN
      UPDATE public.trip_actions a
         SET completed_at = now(), completed_by = v_uid
       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.completed_at IS NULL
      RETURNING a.id INTO v_action_id;

      -- A to-do for Everyone (no assignee) is done per person: record the caller's tick.
      IF v_action_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_actions a WHERE a.id = v_action_id AND a.assigned_to IS NULL) THEN
        INSERT INTO public.trip_action_completions (action_id, user_id, trip_id)
        VALUES (v_action_id, v_uid, v_trip_id)
        ON CONFLICT (action_id, user_id) DO NOTHING;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid,
    CASE WHEN v_booking_id IS NOT NULL AND NOT v_created THEN 'booking_updated' ELSE 'booking_added' END,
    jsonb_build_object('type', 'option', 'id', p_option_id, 'label', v_opt_title),
    jsonb_build_object('booking_id', v_booking_id, 'booking_created', v_created, 'todo_completed', v_action_id));

  RETURN jsonb_build_object(
    'option_id', p_option_id, 'section_id', v_section_id, 'booking_id', v_booking_id,
    'booking_created', v_created, 'action_id', v_action_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.receipt_claim_act(p_token_hash text, p_action text, p_payload jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_t jsonb;
  v_eid uuid;
  v_uid uuid;
  v_exp public.expenses;
  v_trip uuid;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_reason text;
  v_cur text;
  v_changed boolean := false;
  v_line uuid;
  v_on boolean;
  v_existing uuid[];
  v_users uuid[];
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_hint text;
  v_msg text;
  v_state text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  v_t := public._receipt_token_lookup(p_token_hash);
  IF v_t ->> 'result' <> 'ok' THEN
    RETURN jsonb_build_object('result', v_t ->> 'result');
  END IF;
  v_eid := (v_t ->> 'expense_id')::uuid;
  v_uid := (v_t ->> 'user_id')::uuid;
  IF v_action NOT IN ('done', 'not_there', 'undo_done', 'toggle') THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_action', 'message', 'Unknown action', 'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  -- same lock order as the other writers: the trip's freeze lock, the expense lock, then rows
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_eid::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;

  v_reason := public._receipt_claim_view(v_eid, v_uid) ->> 'closed_reason';
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', v_reason,
      'message', CASE v_reason
        WHEN 'frozen' THEN 'Balances are frozen for this trip'
        WHEN 'claims_closed' THEN 'The leftovers on this receipt have already been shared'
        WHEN 'deadline_passed' THEN 'The deadline for this receipt has passed'
        WHEN 'not_itemised' THEN 'This expense isn''t itemised'
        ELSE 'This receipt isn''t open for claims' END,
      'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = v_eid AND r.user_id = v_uid;

  IF v_action = 'done' THEN
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'done' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'done')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'done', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'not_there' THEN
    IF v_exp.paid_by = v_uid THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'payer', 'message', 'The person who paid is always on the receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF coalesce((public._receipt_response_state(v_eid, v_uid) ->> 'holds_chosen_leftover')::boolean, false) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_leftovers', 'message', 'The person who paid gave the rest of this receipt to you; ask them to change that first', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF EXISTS (SELECT 1 FROM public.expense_item_claims cl JOIN public.expense_line_items li ON li.id = cl.line_item_id AND NOT li.shared_by_all
               WHERE cl.expense_id = v_eid AND cl.user_id = v_uid AND cl.quantity_claimed - cl.leftover_quantity > 0) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_claims', 'message', 'Take yourself off your items first, then say you weren''t there', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS NULL THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'not_there' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'not_there')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'not_there', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'undo_done' THEN
    IF v_cur IS NOT NULL THEN
      DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
      v_changed := true;
    END IF;

  ELSE  -- toggle
    IF jsonb_typeof(v_payload) <> 'object' OR NOT (v_payload ? 'line_item_id') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is required', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    BEGIN
      v_line := (v_payload ->> 'line_item_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is not valid', 'state', public._receipt_claim_view(v_eid, v_uid));
    END;
    IF jsonb_typeof(v_payload -> 'on') IS NOT NULL AND jsonb_typeof(v_payload -> 'on') NOT IN ('boolean', 'null') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'on must be true or false', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.id = v_line AND li.expense_id = v_eid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_line', 'message', 'That item isn''t on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT public._receipt_can_toggle(v_line, v_uid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'forbidden',
        'message', 'You can''t change this item yourself. Ask the person who paid.', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing
    FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;
    v_on := coalesce((v_payload ->> 'on')::boolean, NOT (v_uid = ANY (v_existing)));
    IF v_on = (v_uid = ANY (v_existing)) THEN
      NULL;   -- already in the requested state: nothing to do
    ELSE
      IF v_on THEN
        v_users := v_existing || v_uid;
      ELSE
        v_users := ARRAY(SELECT x FROM unnest(v_existing) AS x WHERE x <> v_uid);
      END IF;
      v_old_sub := current_setting('request.jwt.claim.sub', true);
      v_old_claims := current_setting('request.jwt.claims', true);
      v_old_role := current_setting('request.jwt.claim.role', true);
      BEGIN
        IF v_cur = 'not_there' AND v_on THEN
          DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
        END IF;
        -- Run set_receipt_claims AS THE LINK'S PERSON (exactly how confirm_payment_by_token acts as the receiver): its own rules for an ordinary
        -- tagged person then apply. Only this service_role-only function sets these settings; PostgREST sets them from the verified JWT, so a
        -- client cannot. They are transaction-local and restored below (and rolled back with the sub-transaction on any error).
        PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
        PERFORM public.set_receipt_claims(v_eid, jsonb_build_array(jsonb_build_object('line_item_id', v_line, 'user_ids', to_jsonb(v_users))));
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        -- If the payer already shared the leftovers by hand, the line just re-split lost its leftover parts: share again the same way.
        IF v_exp.leftover_mode IS NOT NULL THEN
          PERFORM public.share_receipt_leftovers(v_eid, public._receipt_reshare_mode(v_eid));
        END IF;
        v_changed := true;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        RETURN jsonb_build_object('result', 'refused',
          'reason', CASE WHEN v_hint IN ('frozen', 'forbidden', 'too_many_sharers', 'not_tagged', 'overclaimed') THEN v_hint ELSE 'error' END,
          'message', v_msg, 'state', public._receipt_claim_view(v_eid, v_uid));
      END;
    END IF;
  END IF;

  IF v_changed AND v_action <> 'toggle' THEN
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip, v_uid,
            CASE v_action WHEN 'done' THEN 'receipt_claims_done' WHEN 'not_there' THEN 'receipt_claims_not_there' ELSE 'receipt_claims_undone' END,
            jsonb_build_object('type', 'expense', 'id', v_eid, 'label', v_exp.description),
            jsonb_build_object('via', 'email_link'));
  END IF;
  RETURN jsonb_build_object('result', 'ok', 'action', v_action, 'changed', v_changed, 'state', public._receipt_claim_view(v_eid, v_uid));
END
$function$;

-- 2. drop what the migration added
DROP TRIGGER IF EXISTS guard_participant_self_update ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_participant_delete ON public.trip_participants;
DROP TRIGGER IF EXISTS trigger_guard_immutable_keys ON public.ai_proposals;
DROP FUNCTION IF EXISTS public.guard_participant_self_update();
DROP FUNCTION IF EXISTS public.guard_participant_delete();
DROP FUNCTION IF EXISTS public._assert_participant_removable(uuid, uuid);
DROP FUNCTION IF EXISTS public._trip_frozen_raw(uuid);
DROP FUNCTION IF EXISTS public._caller_related_to_trip(uuid);
DROP FUNCTION IF EXISTS public.purge_old_logs();
DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND to_regprocedure('cron.unschedule(text)') IS NOT NULL AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-logs') THEN
    PERFORM cron.unschedule('purge-logs');
  END IF;
END
$$;
ALTER TABLE public.fx_rates DROP CONSTRAINT IF EXISTS fx_rates_rate_sane;

-- 3. the previous policies
ALTER POLICY "Participants can write their own activity" ON public.activity_feed
  WITH CHECK ((is_trip_participant(trip_id, auth.uid()) AND ((actor IS NULL) OR (actor = auth.uid()))));
ALTER POLICY "Participants can update their own vote" ON public.option_votes
  WITH CHECK ((auth.uid() = user_id));
ALTER POLICY "Creator, organizer or admin can delete settlement" ON public.settlements
  USING ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR (is_trip_organizer(trip_id, auth.uid()) AND (status = 'suggested'::text)) OR (EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))));
ALTER POLICY "Users can view expenses for their trips" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid())))));
ALTER POLICY "Participants can create expenses" ON public.expenses
  WITH CHECK ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))));
ALTER POLICY "Organizers can update trip expenses" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Organizers can delete trip expenses" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Users can view expense splits for their trips" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_splits.expense_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Participants can create splits for trip expenses" ON public.expense_splits
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid())))));
ALTER POLICY "Organizers can update trip expense splits" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Organizers can delete trip expense splits" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Trip participants can view line items" ON public.expense_line_items
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Trip participants can create line items" ON public.expense_line_items
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Trip participants can view claims" ON public.expense_item_claims
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Users can create their own claims" ON public.expense_item_claims
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid()))))));
ALTER POLICY "Trip participants can view allocation links" ON public.expense_allocation_links
  USING ((EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Trip participants can create allocation links" ON public.expense_allocation_links
  WITH CHECK (((auth.uid() = created_by) AND (EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid()))))));
ALTER POLICY "Participants can view settlements" ON public.settlements
  USING ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))));
ALTER POLICY "Participants can create settlements" ON public.settlements
  WITH CHECK (((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))) AND (created_by = auth.uid())));
ALTER POLICY "Users can delete their own expenses" ON public.expenses
  USING ((auth.uid() = paid_by));
ALTER POLICY "Users can update their own expenses" ON public.expenses
  USING ((auth.uid() = paid_by));
DROP POLICY IF EXISTS "Authenticated users can insert fx rates" ON public.fx_rates;
CREATE POLICY "Authenticated users can insert fx rates" ON public.fx_rates FOR INSERT TO authenticated WITH CHECK (true);
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.fx_rates TO anon, authenticated;

-- 4. the previous function grants (name, PUBLIC, anon, authenticated, service_role), read from the live ACLs. Grants first, then revokes, so nothing is ever without access in between.
DO $rb$
DECLARE
  r record;
  v_old CONSTANT jsonb := '[
    ["_chat_action_json", false, false, false, true],
    ["_chat_action_own", false, false, false, true],
    ["_chat_admin_json", false, false, false, true],
    ["_chat_availability_json", false, false, false, true],
    ["_chat_effective", false, false, false, true],
    ["_chat_is_site_admin", false, false, false, true],
    ["_chat_trip_upcoming", false, false, false, true],
    ["_expense_frozen_for_write", false, false, true, true],
    ["_expense_trip_member", false, false, false, true],
    ["_log_client_direct_write", false, false, true, true],
    ["_own_clean", false, false, false, true],
    ["_own_ctrl", false, false, false, true],
    ["_own_is_travel", false, false, false, true],
    ["_own_travel_date", false, false, false, true],
    ["_payment_token_check", false, false, false, true],
    ["_payment_token_name", false, false, false, true],
    ["_payment_token_summary", false, false, false, true],
    ["_receipt_after_tagged_change", false, false, false, true],
    ["_receipt_begin", false, false, false, true],
    ["_receipt_can_toggle", false, false, false, true],
    ["_receipt_claim_view", false, false, false, true],
    ["_receipt_default_deadline", false, false, false, true],
    ["_receipt_even_split", false, false, false, true],
    ["_receipt_leftover_confirmed", false, false, false, true],
    ["_receipt_leftover_distribute", false, false, false, true],
    ["_receipt_leftover_place", false, false, false, true],
    ["_receipt_leftover_plan", false, false, false, true],
    ["_receipt_lines", false, false, false, true],
    ["_receipt_refresh_status", false, false, false, true],
    ["_receipt_reshare_mode", false, false, false, true],
    ["_receipt_resplit_table_items", false, false, false, true],
    ["_receipt_response_state", false, false, true, true],
    ["_receipt_strip_leftovers", false, false, false, true],
    ["_receipt_sync_token_expiry", false, false, false, true],
    ["_receipt_tagged", false, false, false, true],
    ["_receipt_token_lookup", false, false, false, true],
    ["_receipt_token_name", false, false, false, true],
    ["_reitemize_num", false, false, false, true],
    ["_settlement_can_manage", false, false, false, true],
    ["_trip_frozen_for_write", false, false, true, true],
    ["_trip_overclaimed_receipts", false, false, false, true],
    ["_trip_unclaimed_receipts", false, false, false, true],
    ["admin_ai_usage_summary", false, false, true, true],
    ["admin_get_chat_settings", false, false, true, true],
    ["admin_set_chat_settings", false, false, true, true],
    ["after_claim_response", false, false, false, false],
    ["apply_receipt_deadline", false, false, true, true],
    ["assert_can_manage_trip", false, false, false, true],
    ["assign_user_to_trip", true, false, true, true],
    ["auto_decide_question", false, false, false, true],
    ["auto_update_expense_status", true, true, true, true],
    ["begin_chat_action", false, false, true, true],
    ["can_view_trip", true, true, true, true],
    ["chat_actions_expire_stale", false, false, false, true],
    ["check_all_items_claimed", true, false, true, true],
    ["check_conditions_met", true, true, true, true],
    ["claim_todo", false, false, true, true],
    ["cleanup_expired_invitations", true, false, true, true],
    ["clear_confirmed_timestamp", true, true, true, true],
    ["clear_done_on_claim_change", false, false, false, false],
    ["clear_receipt_dispute", false, false, false, true],
    ["confirm_payment_by_token", false, false, false, true],
    ["consume_rate_limit", true, false, true, true],
    ["count_client_direct_write", false, false, false, false],
    ["create_invitation", true, false, true, true],
    ["create_trip_with_participant", true, false, true, true],
    ["currency_exponent", false, false, false, true],
    ["decide_question", false, false, true, true],
    ["delete_question", false, false, true, true],
    ["dismiss_chat_action", false, false, true, true],
    ["dispute_payment_by_token", false, false, false, true],
    ["enforce_capacity_limit", true, true, true, true],
    ["extend_receipt_deadline", false, false, true, true],
    ["finish_chat_action", false, false, true, true],
    ["freeze_settlements", false, false, true, true],
    ["generate_invitation_code", true, true, true, true],
    ["get_chat_availability", false, false, true, true],
    ["get_confirmation_summary", true, false, true, true],
    ["get_confirmed_count", true, false, true, true],
    ["get_invitation_admin_details", false, true, true, true],
    ["get_invitation_preview", true, true, true, true],
    ["get_recent_failed_attempts", true, false, true, true],
    ["guard_chat_action_update", false, false, false, false],
    ["guard_chat_site_settings_delete", false, false, false, false],
    ["guard_claim_closed", false, false, false, false],
    ["guard_claim_overclaim", false, false, false, false],
    ["guard_claim_provenance", false, false, false, false],
    ["guard_claim_response", false, false, false, false],
    ["guard_expense_claim_state", false, false, false, false],
    ["guard_expense_leftover_mode", false, false, false, false],
    ["guard_frozen_expense", false, false, false, false],
    ["guard_frozen_expense_child", false, false, false, false],
    ["guard_immutable_keys", true, true, true, true],
    ["guard_line_items_closed", false, false, false, false],
    ["guard_option_votes_closed_question", false, false, false, true],
    ["guard_participant_removal", false, false, false, true],
    ["guard_participant_role_change", true, true, true, true],
    ["guard_question_passes_closed_question", false, false, false, true],
    ["guard_selections_closed_question", false, false, false, true],
    ["guard_settlement_insert", false, false, false, true],
    ["guard_settlement_party_update", false, false, false, true],
    ["guard_todo_update", false, false, false, true],
    ["guard_trip_settlement_columns", false, false, false, false],
    ["guard_user_role_change", true, true, true, true],
    ["handle_new_user", true, true, true, true],
    ["handle_updated_at", true, true, true, true],
    ["handle_user_email_changed", true, true, true, true],
    ["handle_user_email_confirmed", true, true, true, true],
    ["invitation_code_locked_out", true, false, false, true],
    ["is_admin", true, false, true, true],
    ["is_trip_organizer", true, true, true, true],
    ["is_trip_participant", true, true, true, true],
    ["issue_payment_confirm_token", false, false, false, true],
    ["issue_receipt_claim_token", false, false, false, true],
    ["log_client_error", true, true, true, true],
    ["log_invitation_attempt", true, true, true, true],
    ["log_invitation_probe", true, false, false, true],
    ["mark_booked", false, false, true, true],
    ["mark_chat_action_edited", false, false, true, true],
    ["mark_chat_action_undone", false, false, true, true],
    ["mark_chat_seen", false, false, true, true],
    ["mark_invitation_used", true, false, true, true],
    ["new_chat", false, false, true, true],
    ["notify_conditional_users", true, true, true, true],
    ["payment_confirm_rate_hit", false, false, false, true],
    ["question_pass_trip_id", false, false, true, true],
    ["question_vote_tally", false, false, false, true],
    ["receipt_claim_act", false, false, false, true],
    ["receipt_claim_peek", false, false, false, true],
    ["receipt_claim_rate_hit", false, false, false, true],
    ["refund_rate_limit", false, false, false, true],
    ["reitemize_expense", false, false, true, true],
    ["remove_duplicate_settlement", false, false, true, true],
    ["reopen_receipt_claims", false, false, true, true],
    ["reset_action_reminders_on_action_due_change", false, false, false, true],
    ["reset_action_reminders_on_trip_start_change", false, false, false, true],
    ["reset_trip_confirmations", false, false, true, true],
    ["respond_to_receipt", false, false, true, true],
    ["restore_receipt_dispute", false, false, false, true],
    ["save_my_plan_item", false, false, true, true],
    ["send_receipt_to_table", false, false, true, true],
    ["set_my_receipt_claims", false, false, true, true],
    ["set_my_travel", false, false, true, true],
    ["set_receipt_claims", false, false, true, true],
    ["set_trip_chat_settings", false, false, true, true],
    ["settlement_assert_can_manage", false, false, false, true],
    ["share_receipt_leftovers", false, false, true, true],
    ["shares_trip_with", true, false, true, true],
    ["suggest_option", false, false, true, true],
    ["supersede_payment_tokens_on_status_change", false, false, false, true],
    ["trip_participant_balance_minor", false, false, false, true],
    ["unfreeze_settlements", false, false, true, true],
    ["unmark_booked", false, false, true, true],
    ["update_invitation_on_confirm", true, true, true, true],
    ["update_invitation_status_on_email_verify", true, true, true, true],
    ["update_trip_participants_updated_at", true, true, true, true],
    ["validate_invitation_code", true, true, true, true],
    ["withdraw_suggestion", false, false, true, true]
  ]'::jsonb;
  e jsonb;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(v_old) LOOP
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = e ->> 0 AND p.prokind = 'f' LOOP
      IF (e ->> 1)::boolean THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', r.sig); END IF;
      IF (e ->> 2)::boolean THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', r.sig); END IF;
      IF (e ->> 3)::boolean THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); END IF;
      IF (e ->> 4)::boolean THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
      IF NOT (e ->> 1)::boolean THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.sig); END IF;
      IF NOT (e ->> 2)::boolean THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon', r.sig); END IF;
      IF NOT (e ->> 3)::boolean THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', r.sig); END IF;
      IF NOT (e ->> 4)::boolean THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM service_role', r.sig); END IF;
    END LOOP;
  END LOOP;
END
$rb$;

COMMIT;
