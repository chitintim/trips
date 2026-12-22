SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Money UX additions (work package W5-B): record a payment any time, undo a deleted expense.
--
-- WHAT THIS MIGRATION DOES
--   * settlements.recorded_adhoc, settlements.client_id     NEW columns. A payment that someone recorded by hand ("I paid Sam 40") rather than one of the
--                                    suggested payments made by a freeze. client_id makes recording it twice (a double tap, a retry) make ONE row.
--   * record_payment(...)           NEW RPC. The payer (or the payee) records a payment in the trip currency, before or without any freeze.
--        payer records:  the row starts as 'marked_paid' and the receiver confirms it exactly as they confirm any other payment (no change to that flow).
--        payee records:  "Sam paid me 40": the row starts as 'confirmed' (it can only reduce what the payee is owed, so it needs nobody else's yes).
--        Refused while the trip is frozen (hint 'frozen': the payments are the listed ones then, mark those). A payment above what the payer owes plus 10% is
--        refused with hint 'over_debt' unless the caller says "record it anyway" (p_confirm_over): the warning, not a wall.
--   * delete_recorded_payment(id)   NEW RPC. Takes back a payment that was recorded by hand (a hand-recorded payment has no "suggested" state to go back to).
--   * guard_recorded_payment        NEW trigger: a hand-recorded payment cannot be turned back into a suggestion, and nobody can edit its two new columns.
--   * guard_settlement_insert       REPLACED (live body + one transaction-local door for record_payment, same style as app.save_expense_splits). Nothing else changes.
--   * log_expense_change            REPLACED (W1-E body + the delete branch now also keeps the receipt's line items, claims and every split column).
--   * restore_expense(id)           NEW RPC. Puts a deleted expense back from its expense_history row ("Undo"), with its splits, and for an itemised receipt its items
--                                    and claims, the answers people gave on the claim page and the booking's link back to it (claim LINKS and their tokens are credentials and are not put
--                                    back: send the receipt again). Same people as deletion (the payer, an organiser, a site admin; also whoever deleted it); every check is null-safe
--                                    and denies by default (a delete made by the system records no person). Up to 30 days after the delete. Refused while the trip is frozen
--                                    (hint 'frozen'), and when the payer, anyone in the split or anyone with a claim is no longer on the trip (hint 'person_gone'): restoring would put
--                                    debt on somebody who can neither see nor settle it.
--   * _expense_creator(uuid)        no longer callable by signed-in people (it handed out an expense's creator to anyone holding the id); only definer functions call it.
--   * _expense_may_change_payer(uuid, uuid)  REPLACED: a signed-in caller can only ask about themselves (asking about others answered the same question).
--
-- DESIGN CHOICES (the plan said soft delete with expenses.deleted_at): NOT done. A soft delete would have to be filtered out of every read (the ledger function, the
--   freeze, the assistant tools, the exports, five client queries): one missed place counts a deleted expense in somebody's balance. expense_history already keeps every deleted
--   expense with its splits, so restoring from it changes nothing about what the ledger counts while the expense is deleted. Money that is deleted stays deleted everywhere.
--
-- HOW A RECORDED PAYMENT MEETS THE FREEZE (nothing in freeze_settlements changes)
--   * balances count a payment only once it is confirmed (ledger rule 5); freezing counts the ones still waiting as sent, so the suggestions already subtract them.
--     That is the existing rule for any marked-paid payment: a recorded payment is just that row. No double counting.
--   * freeze_settlements deletes only 'suggested' rows, so recorded payments survive a freeze and an unfreeze.
--   * the existing "recorded twice" rule applies to them too (same pair, amount, within 24 hours): record twice by mistake and the freeze says so.
--
-- BACKWARD COMPATIBLE: two nullable/defaulted columns, new functions, one new trigger. Old clients read settlements as before (an old retract of a recorded payment is refused
--   with a plain message). Apply order on live: after the wave-1 migrations (it needs expense_history from 20261221120000 and the freeze helpers from 20261221090000).
-- ROLLBACK: supabase/rehearsal/20261222180000_money_ux_rollback.sql.
-- RE-RUNNABLE: IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS, idempotent REVOKE / GRANT.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.settlements') IS NULL OR to_regclass('public.expenses') IS NULL OR to_regclass('public.expense_splits') IS NULL
     OR to_regclass('public.expense_line_items') IS NULL OR to_regclass('public.expense_item_claims') IS NULL
     OR to_regclass('public.expense_history') IS NULL OR to_regclass('public.activity_feed') IS NULL OR to_regclass('public.trip_participants') IS NULL THEN
    RAISE EXCEPTION 'money ux migration: settlements / expenses / expense_splits / expense_line_items / expense_item_claims / expense_history / activity_feed / trip_participants are missing; apply the wave-1 migrations first';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('settlements', 'trip_id'), ('settlements', 'from_user_id'), ('settlements', 'to_user_id'), ('settlements', 'amount'), ('settlements', 'currency'),
      ('settlements', 'status'), ('settlements', 'payment_method'), ('settlements', 'notes'), ('settlements', 'settled_at'), ('settlements', 'created_by'), ('settlements', 'created_at'),
      ('expense_history', 'expense_id'), ('expense_history', 'trip_id'), ('expense_history', 'actor'), ('expense_history', 'action'), ('expense_history', 'before'), ('expense_history', 'at'), ('expense_history', 'seq'),
      ('expenses', 'claims_closed_at'), ('expenses', 'ai_parsed'), ('expense_line_items', 'line_number'), ('expense_item_claims', 'line_item_id'),
      ('activity_feed', 'verb'), ('activity_feed', 'entity'), ('activity_feed', 'metadata')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'money ux migration: expected columns are missing: %', v_missing;
  END IF;
  IF to_regprocedure('public.trip_ledger_minor(uuid)') IS NULL OR to_regprocedure('public._trip_frozen_raw(uuid)') IS NULL
     OR to_regprocedure('public.currency_exponent(text)') IS NULL OR to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NULL
     OR to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL OR to_regprocedure('public._settlement_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.log_expense_change()') IS NULL OR to_regprocedure('public.guard_settlement_insert()') IS NULL
     OR to_regprocedure('public._expense_creator(uuid)') IS NULL OR to_regprocedure('public._expense_may_change_payer(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'money ux migration: trip_ledger_minor / _trip_frozen_raw / currency_exponent / is_trip_participant / is_trip_organizer / _settlement_can_manage / log_expense_change / guard_settlement_insert are missing (apply the wave-1 migrations first)';
  END IF;
  -- the names this migration creates must be free or ours
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_payment'
               AND pg_get_function_identity_arguments(p.oid) <> 'p_trip_id uuid, p_to_user uuid, p_amount numeric, p_note text, p_client_id uuid, p_from_user uuid, p_method text, p_paid_on date, p_confirm_over boolean')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'delete_recorded_payment' AND pg_get_function_identity_arguments(p.oid) <> 'p_settlement_id uuid')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'restore_expense' AND pg_get_function_identity_arguments(p.oid) <> 'p_expense_id uuid') THEN
    RAISE EXCEPTION 'money ux migration: record_payment / delete_recorded_payment / restore_expense already exist with another signature; inspect them before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.settlements ADD COLUMN IF NOT EXISTS recorded_adhoc boolean NOT NULL DEFAULT false;
ALTER TABLE public.settlements ADD COLUMN IF NOT EXISTS client_id uuid;
COMMENT ON COLUMN public.settlements.recorded_adhoc IS 'true = recorded by hand with record_payment (not one of the suggested payments a freeze makes). Such a row is removed, never taken back to "suggested".';
COMMENT ON COLUMN public.settlements.client_id IS 'The id the app chose when it recorded the payment, so the same request sent twice makes one row (unique per trip).';
CREATE UNIQUE INDEX IF NOT EXISTS settlements_trip_client_id_key ON public.settlements (trip_id, client_id) WHERE client_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. guard_settlement_insert: the live body, plus one transaction-local door that only record_payment opens
-- ---------------------------------------------------------------------------------------------------------------------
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
  -- record_payment checked who the caller is and sets this for its own insert only (transaction-local, cleared right after)
  IF coalesce(NEW.recorded_adhoc, false) AND current_setting('app.record_payment', true) = NEW.trip_id::text THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Only organizers can record a payment directly' USING ERRCODE = '42501';
END $function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A hand-recorded payment: never back to "suggested", and its two new columns are not the client's to edit
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_recorded_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.recorded_adhoc IS DISTINCT FROM OLD.recorded_adhoc OR NEW.client_id IS DISTINCT FROM OLD.client_id THEN
    RAISE EXCEPTION 'That part of a payment cannot be changed' USING ERRCODE = '42501', HINT = 'recorded_payment';
  END IF;
  IF OLD.recorded_adhoc AND NEW.status = 'suggested' THEN
    RAISE EXCEPTION 'This payment was recorded by hand, so there is no suggestion to go back to. Remove it instead.' USING ERRCODE = '42501', HINT = 'recorded_payment';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trigger_guard_recorded_payment ON public.settlements;
CREATE TRIGGER trigger_guard_recorded_payment BEFORE UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.guard_recorded_payment();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. record_payment
--    p_to_user    the person who received the money
--    p_from_user  the person who paid; NULL = the caller. The caller must be the payer or the payee.
--    p_paid_on    the day it was paid (default today); not more than a day ahead
--    p_confirm_over  true = "record it anyway" after an 'over_debt' warning
--    Returns { id, status, amount, from_user_id, to_user_id, replayed, owes_minor }.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_payment(
  p_trip_id uuid, p_to_user uuid, p_amount numeric, p_note text, p_client_id uuid,
  p_from_user uuid DEFAULT NULL, p_method text DEFAULT NULL, p_paid_on date DEFAULT NULL, p_confirm_over boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_base text;
  v_exp integer;
  v_from uuid;
  v_to uuid := p_to_user;
  v_amt_minor numeric;
  v_status text;
  v_row public.settlements%ROWTYPE;
  v_net numeric;
  v_pending numeric;
  v_owes numeric;
  v_cap numeric;
  v_settled timestamptz;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_method text := nullif(btrim(coalesce(p_method, '')), '');
  v_fname text;
  v_tname text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_trip_id IS NULL OR p_to_user IS NULL OR p_client_id IS NULL THEN
    RAISE EXCEPTION 'A payment needs a trip, a person and an id' USING ERRCODE = '22023';
  END IF;
  v_from := coalesce(p_from_user, v_uid);
  IF v_from = v_to THEN
    RAISE EXCEPTION 'A payment needs two different people' USING ERRCODE = '22023';
  END IF;
  IF v_uid <> v_from AND v_uid <> v_to THEN
    RAISE EXCEPTION 'You can only record a payment you made or one you received' USING ERRCODE = '42501', HINT = 'not_party';
  END IF;

  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF v_base IS NULL THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002';
  END IF;
  v_exp := public.currency_exponent(v_base);

  IF NOT coalesce(public.is_trip_participant(p_trip_id, v_uid), false) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'not_member';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = CASE WHEN v_uid = v_from THEN v_to ELSE v_from END) THEN
    RAISE EXCEPTION 'That person is not on this trip' USING ERRCODE = '22023', HINT = 'not_member';
  END IF;

  IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0 OR p_amount >= 1e9 THEN
    RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023', HINT = 'amount';
  END IF;
  IF p_amount <> round(p_amount, v_exp) THEN
    RAISE EXCEPTION '% has % decimal place(s); the amount has more', v_base, v_exp USING ERRCODE = '22023', HINT = 'amount';
  END IF;
  -- settlements.amount is numeric(10,2) on live: anything it cannot hold exactly is refused here, never rounded silently (a 3-decimal currency) or failed with a wrong message
  IF p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'A recorded payment can have at most 2 decimal places' USING ERRCODE = '22023', HINT = 'amount';
  END IF;
  IF p_amount > 99999999.99 THEN
    RAISE EXCEPTION 'That amount is too large to record. The most is 99,999,999.99.' USING ERRCODE = '22023', HINT = 'amount';
  END IF;
  v_amt_minor := round(p_amount * power(10::numeric, v_exp));

  IF p_paid_on IS NOT NULL AND p_paid_on > (now() AT TIME ZONE 'UTC')::date + 1 THEN
    RAISE EXCEPTION 'A payment cannot be dated in the future' USING ERRCODE = '22023', HINT = 'date';
  END IF;
  v_settled := CASE WHEN p_paid_on IS NULL THEN now() ELSE (p_paid_on::timestamp + interval '12 hours') AT TIME ZONE 'UTC' END;

  -- one freeze / removal / record per trip at a time (the same lock freeze_settlements takes)
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || p_trip_id::text, 0));

  -- the same request sent twice answers with the first row
  SELECT * INTO v_row FROM public.settlements s WHERE s.trip_id = p_trip_id AND s.client_id = p_client_id;
  IF FOUND THEN
    IF v_row.created_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'That payment id is already used' USING ERRCODE = '23505', HINT = 'client_id_taken';
    END IF;
    RETURN jsonb_build_object('id', v_row.id, 'status', v_row.status, 'amount', v_row.amount, 'from_user_id', v_row.from_user_id, 'to_user_id', v_row.to_user_id, 'replayed', true, 'owes_minor', NULL);
  END IF;

  IF public._trip_frozen_raw(p_trip_id) THEN
    RAISE EXCEPTION 'Balances are frozen, so the payments are the ones listed in Settle up. Mark one of those as paid, or ask an organiser to unfreeze.'
      USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;

  -- what the payer owes right now: the ledger (it counts confirmed payments) less payments already sent and waiting for confirmation
  SELECT coalesce(sum(l.net_minor), 0) INTO v_net FROM public.trip_ledger_minor(p_trip_id) l WHERE l.user_id = v_from;
  SELECT coalesce(sum(CASE WHEN s.from_user_id = v_from THEN round(s.amount * power(10::numeric, v_exp)) ELSE -round(s.amount * power(10::numeric, v_exp)) END), 0) INTO v_pending
    FROM public.settlements s
   WHERE s.trip_id = p_trip_id AND s.status = 'marked_paid' AND coalesce(s.currency, v_base) = v_base AND (s.from_user_id = v_from OR s.to_user_id = v_from);
  v_owes := greatest(0, -(v_net + v_pending));
  v_cap := v_owes + ceil(v_owes / 10);
  IF v_amt_minor > v_cap AND NOT coalesce(p_confirm_over, false) THEN
    RAISE EXCEPTION 'That is more than % (and 10%% on top). Record it anyway if it is right.', CASE WHEN v_uid = v_from THEN 'you owe' ELSE 'they owe' END
      USING ERRCODE = 'P0001', HINT = 'over_debt', DETAIL = jsonb_build_object('owes_minor', v_owes, 'amount_minor', v_amt_minor)::text;
  END IF;

  -- the payer's record waits for the receiver; the receiver's own record needs nobody else (it only lowers what they are owed)
  v_status := CASE WHEN v_uid = v_from THEN 'marked_paid' ELSE 'confirmed' END;

  PERFORM set_config('app.record_payment', p_trip_id::text, true);
  INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, payment_method, notes, settled_at, created_by, recorded_adhoc, client_id)
  VALUES (p_trip_id, v_from, v_to, p_amount, v_base, v_status, left(v_method, 100), left(v_note, 500), v_settled, v_uid, true, p_client_id)
  RETURNING * INTO v_row;
  PERFORM set_config('app.record_payment', '', true);

  SELECT coalesce(u.full_name, u.first_name, 'Someone') INTO v_fname FROM public.users u WHERE u.id = v_from;
  SELECT coalesce(u.full_name, u.first_name, 'Someone') INTO v_tname FROM public.users u WHERE u.id = v_to;
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, CASE WHEN v_status = 'confirmed' THEN 'settlement_confirmed' ELSE 'settlement_marked_paid' END,
          jsonb_build_object('type', 'settlement', 'id', v_row.id, 'label', v_fname || ' → ' || v_tname),
          jsonb_build_object('recorded_by_hand', true, 'amount', p_amount, 'currency', v_base));

  RETURN jsonb_build_object('id', v_row.id, 'status', v_row.status, 'amount', v_row.amount, 'from_user_id', v_row.from_user_id, 'to_user_id', v_row.to_user_id, 'replayed', false, 'owes_minor', v_owes);
END
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. delete_recorded_payment: take back a payment that was recorded by hand
--    waiting for confirmation: the payer, whoever recorded it, an organiser, a site admin
--    confirmed:                whoever recorded it within 24 hours, an organiser, a site admin
--    never while the trip is frozen (the snapshot already counts it)
-- ---------------------------------------------------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. log_expense_change: the wave-1 body (fails OPEN: a logging problem never blocks the person's write; rows ordered by seq); the DELETE branch now also keeps
--    the receipt's items and claims and every split column, so restore_expense can put it all back.
-- ---------------------------------------------------------------------------------------------------------------------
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
  v_items jsonb;
  v_claims jsonb;
  v_responses jsonb;
  v_bookings jsonb;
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
      -- BEFORE DELETE, so the splits (and an itemised receipt's items and claims) are still there. A trip that is being deleted (its row is already gone, this is the
      -- cascade) writes nothing. Otherwise a 'delete' row is written (actor NULL when no person is signed in); restore_expense reads it back.
      IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'amount', s.amount, 'split_type', s.split_type, 'percentage', s.percentage, 'shares', s.shares,
                                                     'base_currency_amount', s.base_currency_amount) ORDER BY s.user_id), '[]'::jsonb)
          INTO v_splits FROM public.expense_splits s WHERE s.expense_id = OLD.id;
        SELECT coalesce(jsonb_agg(to_jsonb(li) ORDER BY li.line_number, li.id), '[]'::jsonb) INTO v_items FROM public.expense_line_items li WHERE li.expense_id = OLD.id;
        SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.line_item_id, c.user_id, c.id), '[]'::jsonb) INTO v_claims FROM public.expense_item_claims c WHERE c.expense_id = OLD.id;
        v_responses := '[]'::jsonb;
        v_bookings := '[]'::jsonb;
        IF to_regclass('public.expense_claim_responses') IS NOT NULL THEN
          SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.user_id), '[]'::jsonb) INTO v_responses FROM public.expense_claim_responses r WHERE r.expense_id = OLD.id;
        END IF;
        -- BEFORE DELETE: the ON DELETE SET NULL on bookings.expense_id has not happened yet
        IF to_regclass('public.bookings') IS NOT NULL THEN
          SELECT coalesce(jsonb_agg(b.id ORDER BY b.id), '[]'::jsonb) INTO v_bookings FROM public.bookings b WHERE b.expense_id = OLD.id;
        END IF;
        v_before := (to_jsonb(OLD) - 'ai_parsed_data') || jsonb_build_object('splits', v_splits, 'line_items', v_items, 'claims', v_claims, 'responses', v_responses, 'booking_ids', v_bookings);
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. restore_expense
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_expense(p_expense_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  h public.expense_history%ROWTYPE;
  v_before jsonb;
  v_trip uuid;
  v_label text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO h FROM public.expense_history x WHERE x.expense_id = p_expense_id AND x.action = 'delete' ORDER BY x.seq DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is nothing to restore for this expense' USING ERRCODE = 'P0002', HINT = 'nothing_to_restore';
  END IF;
  v_before := h.before;
  v_trip := h.trip_id;

  -- the same people who could delete it (its payer, an organiser, a site admin), and whoever did delete it
  -- h.actor is NULL when the system deleted it (the SQL editor, the service role): NULL must never read as "yes"
  IF NOT (coalesce(h.actor = v_uid, false) OR coalesce((v_before ->> 'paid_by')::uuid = v_uid, false) OR coalesce(public.is_trip_organizer(v_trip, v_uid), false)
          OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin')) THEN
    RAISE EXCEPTION 'You cannot restore this expense. Ask the person who paid, or an organiser.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  -- someone taken off the trip can no longer change its money, whatever they paid or deleted before
  IF NOT (coalesce(public.is_trip_participant(v_trip, v_uid), false) OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin')) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));

  IF EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = p_expense_id) THEN
    RETURN jsonb_build_object('restored', true, 'already', true, 'id', p_expense_id);   -- done already (a second tap, another tab)
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_trip) THEN
    RAISE EXCEPTION 'The trip is gone' USING ERRCODE = 'P0002', HINT = 'nothing_to_restore';
  END IF;
  IF h.at < now() - interval '30 days' THEN
    RAISE EXCEPTION 'This expense was deleted more than 30 days ago, so it can no longer be restored' USING ERRCODE = 'P0001', HINT = 'expired';
  END IF;
  IF public._trip_frozen_raw(v_trip) THEN
    RAISE EXCEPTION 'Balances are frozen while people settle up, so the expense cannot be put back. An organiser can unfreeze them in Settle up.'
      USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF coalesce((v_before ->> 'ai_parsed')::boolean, false) AND NOT (v_before ? 'line_items') THEN
    RAISE EXCEPTION 'This receipt was deleted before undo existed, so its items were not kept and it cannot be restored' USING ERRCODE = 'P0001', HINT = 'too_old';
  END IF;

  -- Never put money back on somebody who has left: the payer, everyone in the split and everyone with a claim must still be on the trip and active.
  -- (Deleting the expense may be exactly what let an organiser remove them.) Refuse, and say what to do.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT v_before ->> 'paid_by' AS uid
      UNION SELECT x ->> 'user_id' FROM jsonb_array_elements(coalesce(v_before -> 'splits', '[]'::jsonb)) x
      UNION SELECT x ->> 'user_id' FROM jsonb_array_elements(coalesce(v_before -> 'claims', '[]'::jsonb)) x
    ) who
    WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id::text = who.uid AND tp.active)
  ) THEN
    RAISE EXCEPTION 'Someone on this expense is no longer on the trip, so it cannot be put back. An organiser can add them again first, or you can enter the expense again without them.'
      USING ERRCODE = 'P0001', HINT = 'person_gone';
  END IF;

  -- things the expense pointed at that have been deleted since: restored without the link rather than refused
  IF v_before ->> 'option_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.options o WHERE o.id = (v_before ->> 'option_id')::uuid) THEN v_before := v_before - 'option_id'; END IF;
  END IF;
  IF v_before ->> 'booking_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = (v_before ->> 'booking_id')::uuid) THEN v_before := v_before - 'booking_id'; END IF;
  END IF;
  IF v_before ->> 'place_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.places p WHERE p.id = (v_before ->> 'place_id')::uuid) THEN v_before := v_before - 'place_id'; END IF;
  END IF;

  BEGIN
    INSERT INTO public.expenses SELECT (jsonb_populate_record(NULL::public.expenses, v_before - 'splits' - 'line_items' - 'claims' - 'responses' - 'booking_ids')).*;
    INSERT INTO public.expense_splits (expense_id, user_id, amount, split_type, percentage, shares, base_currency_amount)
      SELECT p_expense_id, s.user_id, s.amount, coalesce(s.split_type, 'equal'::public.split_type), s.percentage, s.shares, s.base_currency_amount
        FROM jsonb_populate_recordset(NULL::public.expense_splits, coalesce(v_before -> 'splits', '[]'::jsonb)) s;
    INSERT INTO public.expense_line_items SELECT (jsonb_populate_record(NULL::public.expense_line_items, i)).* FROM jsonb_array_elements(coalesce(v_before -> 'line_items', '[]'::jsonb)) i;
    INSERT INTO public.expense_item_claims SELECT (jsonb_populate_record(NULL::public.expense_item_claims, c)).* FROM jsonb_array_elements(coalesce(v_before -> 'claims', '[]'::jsonb)) c;
    -- after the claims (a claim written for someone else clears their "done"), and in ONE statement so the receipt is recalculated once, with every answer present
    IF jsonb_array_length(coalesce(v_before -> 'responses', '[]'::jsonb)) > 0 THEN
      INSERT INTO public.expense_claim_responses SELECT (jsonb_populate_record(NULL::public.expense_claim_responses, r)).* FROM jsonb_array_elements(v_before -> 'responses') r;
    END IF;
    IF jsonb_array_length(coalesce(v_before -> 'booking_ids', '[]'::jsonb)) > 0 THEN
      UPDATE public.bookings b SET expense_id = p_expense_id
       WHERE b.trip_id = v_trip AND b.expense_id IS NULL AND b.id::text IN (SELECT jsonb_array_elements_text(v_before -> 'booking_ids'));
    END IF;
  EXCEPTION WHEN foreign_key_violation THEN
    -- the people were checked above and the optional links were dropped, so this is a record that no longer exists (an account, or who added a claim)
    RAISE EXCEPTION 'Something this expense referred to no longer exists, so it cannot be restored' USING ERRCODE = 'P0001', HINT = 'person_gone';
  END;

  v_label := v_before ->> 'description';
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_trip, v_uid, 'expense_added', jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_label), jsonb_build_object('restored', true));
  RETURN jsonb_build_object('restored', true, 'already', false, 'id', p_expense_id);
END
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who added an expense is not for anyone who merely holds its id (wave-1 helpers, narrowed)
-- ---------------------------------------------------------------------------------------------------------------------
-- May p_uid change who paid? Same answer as before, but a signed-in caller can only ask about themselves (the trigger and save_expense always do).
CREATE OR REPLACE FUNCTION public._expense_may_change_payer(p_expense_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_uid IS NOT NULL AND (auth.uid() IS NULL OR p_uid = auth.uid()) AND EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = p_expense_id
       AND (e.paid_by = p_uid
            OR public._expense_creator(e.id) = p_uid
            OR public.is_trip_organizer(e.trip_id, p_uid)
            OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.delete_recorded_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_recorded_payment(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.restore_expense(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_expense(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_recorded_payment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_settlement_insert() FROM PUBLIC, anon, authenticated;
-- called only from inside definer functions (save_expense, _expense_may_change_payer), which run as their owner; no client or edge function calls it
REVOKE ALL ON FUNCTION public._expense_creator(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._expense_creator(uuid) TO service_role;
REVOKE ALL ON FUNCTION public._expense_may_change_payer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._expense_may_change_payer(uuid, uuid) TO authenticated, service_role;
