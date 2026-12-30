-- MONEY LOCKDOWN REHEARSAL (generated from supabase/rehearsal/rehearsal_money_lockdown.template.sql by scripts/build-rehearsal-money-lockdown.mjs; do not edit by hand).
-- ONE batch that applies part A (and, in the part B file, part B with its release gate switched off for this transaction only), exercises every money flow on the private
-- planning test trip as an organiser, a payer, a bystander, a declined person, a removed person and an outsider, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". The people are EXISTING users chosen by query when it runs and added inside the transaction; no name or id is printed.
-- No email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL money_lockdown.rehearsal = 'on';

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
CREATE TEMP TABLE _rh_ctx (k text PRIMARY KEY, v text);
CREATE FUNCTION pg_temp.rh_rec(p_step text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO _rehearsal VALUES (p_step, coalesce(p_ok, false), left(p_detail, 160))
$f$;
CREATE FUNCTION pg_temp.u(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v::uuid FROM _rh_ctx WHERE k = p_k $f$;
-- one statement as a person (role authenticated) or the service role (p_uid NULL, p_role service_role). Never raises: {"ok","r"} or {"ok":false,"code","hint","msg"}
CREATE FUNCTION pg_temp.rh_call(p_uid uuid, p_sql text, p_role text DEFAULT 'authenticated') RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
  v_r jsonb; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN json_build_object('role', p_role)::text ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', p_role, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF p_sql ~* '^\s*select' THEN EXECUTE p_sql INTO v_r; ELSE EXECUTE p_sql; END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', '', true);
    RETURN jsonb_build_object('ok', true, 'r', v_r);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', '', true);
    RETURN jsonb_build_object('ok', false, 'code', SQLSTATE, 'hint', v_hint, 'msg', left(SQLERRM, 100));
  END;
END
$f$;
-- expect success / expect a refusal with this hint
CREATE FUNCTION pg_temp.good(p_step text, p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN PERFORM pg_temp.rh_rec(p_step, (p ->> 'ok')::boolean, p::text); RETURN p -> 'r'; END $f$;
CREATE FUNCTION pg_temp.bad(p_step text, p jsonb, p_hint text) RETURNS void LANGUAGE sql AS $f$
  SELECT pg_temp.rh_rec(p_step, NOT (p ->> 'ok')::boolean AND CASE WHEN p_hint IS NULL THEN p ->> 'code' = '42501' ELSE p ->> 'hint' = p_hint END, p::text)
$f$;
CREATE FUNCTION pg_temp.stamp(p_id uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $f$ SELECT updated_at FROM public.expenses WHERE id = p_id $f$;

-- ===== BEGIN MIGRATION A (verbatim copy of supabase/migrations/20261223150000_money_rpcs.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Money lockdown, PART A (work package T7 / W3-C): the server functions every money change goes through. NOTHING IS REVOKED HERE: the second-release front end keeps
-- writing the tables directly and keeps working. Apply this BEFORE the front end that calls these functions. Part B (20261223160000_money_lockdown.sql) comes later.
--
--   create_itemised_expense(p_expense, p_lines, p_code, p_client_id)     an itemised receipt: expense + items + claim link, all or nothing; the total is the sum of the items
--   ensure_claim_link(p_expense_id, p_code)                              the receipt's claim link (the existing one, or a new one with this code)
--   convert_to_plain_expense(p_expense_id, p_expense, p_splits, p_expected_updated_at)   itemised -> plain split; refused once anybody has claimed
--   delete_expense(p_expense_id)                                         the payer, an organiser or a site admin (as before); undo stays restore_expense
--   set_payment_status(p_settlement_id, p_from, p_to, p_details)         mark paid / confirm / take back (the lifecycle guard still decides who)
--   dispute_payment(p_settlement_id)                                     the receiver says it has not arrived
--   add_settlement_carryover(p_trip_id, p_source_trip_id, p_from_user_id, p_to_user_id, p_amount, p_currency)   an organiser folds in an old debt
--
--   save_expense          REPLACED (wave-1 body + the owner's rule): only the payer, the creator or an organiser may change amount, currency, exchange rate or payer;
--                         an itemised total cannot be changed on its own.
--   _receipt_begin, reitemize_expense, respond_to_receipt, _receipt_token_lookup   REPLACED (live bodies + one check): a person taken off the trip can no longer act.
--   reitemize_expense     also takes p_expected_updated_at (default NULL): when given and somebody else changed the expense since, it refuses with hint stale, like save_expense. Left out, as by
--                         a tab open on today's front end, it behaves as before. The 4-argument signature is dropped (one function only: PostgREST chooses by argument names). A real (not preview)
--                         answer now carries the new updated_at.
--   _touch_expense_version + triggers on expense_item_claims, expense_line_items, expense_claim_responses, expense_splits: anything that changes what people owe on an expense moves
--                         expenses.updated_at in the same transaction (claims, "That's everything" answers, shared or cleared leftovers ...), so the version check sees it.
--   DELETED ACCOUNTS are not this file's job: 20261223120000_data_rights guards the money tables themselves (users.deleted_at), so every function here and every direct write is covered. Without
--                         that file no account can be deleted.
--   record_payment        REPLACED (live body + one argument, p_ask_duplicate, default false; it and add_settlement_carryover refuse a three-decimal trip currency,
--                         hint three_decimal_base): when true and the same payment was recorded in the last 10 minutes it writes NOTHING and refuses
--                         with hint possible_duplicate (the screen then asks). Left out, as by a tab open on today's front end, it behaves as before. The 9-argument signature is dropped.
--   client_direct_writes  now also counts direct writes to expenses, expense_allocation_links, settlements and settlement_carryovers (part B's gate reads it).
--
-- RE-RUNNABLE: CREATE OR REPLACE / DROP TRIGGER IF EXISTS / idempotent grants. ROLLBACK: supabase/rehearsal/20261223150000_money_rpcs_rollback.sql.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY[
      'public.save_expense(jsonb,jsonb,uuid,timestamptz)', 'public.restore_expense(uuid)',
      'public._receipt_begin(uuid,boolean)', 'public.respond_to_receipt(uuid,text)', 'public._receipt_token_lookup(text)',
      'public._reitemize_num(jsonb,text,integer,numeric)', 'public._expense_may_change_payer(uuid,uuid)', 'public._expense_creator(uuid)', 'public._trip_frozen_raw(uuid)',
      'public._settlement_can_manage(uuid,uuid)', 'public.is_trip_participant(uuid,uuid)', 'public.is_trip_organizer(uuid,uuid)', 'public.can_view_trip(uuid,uuid)',
      'public.currency_exponent(text)', 'public.count_client_direct_write()', 'public.guard_settlement_party_update()', 'public._bump_row_version()']) AS s WHERE to_regprocedure(s) IS NULL;
  -- reitemize_expense: the live 4-argument one on a first run, this file's 5-argument one when it is run again
  IF to_regprocedure('public.reitemize_expense(uuid,jsonb,jsonb,boolean)') IS NULL
     AND to_regprocedure('public.reitemize_expense(uuid,jsonb,jsonb,boolean,timestamptz)') IS NULL THEN
    v_missing := concat_ws(', ', v_missing, 'public.reitemize_expense');
  END IF;
  -- record_payment: the 9-argument one of 20261222180000 on a first run, this file's 10-argument one when it is run again
  IF to_regprocedure('public.record_payment(uuid,uuid,numeric,text,uuid,uuid,text,date,boolean)') IS NULL
     AND to_regprocedure('public.record_payment(uuid,uuid,numeric,text,uuid,uuid,text,date,boolean,boolean)') IS NULL THEN
    v_missing := concat_ws(', ', v_missing, 'public.record_payment');
  END IF;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'money rpcs migration: these functions are missing (apply the wave-1 and second-release migrations first): %', v_missing;
  END IF;
  IF to_regclass('public.settlement_carryovers') IS NULL OR to_regclass('public.client_direct_writes') IS NULL OR to_regclass('public.expense_history') IS NULL THEN
    RAISE EXCEPTION 'money rpcs migration: settlement_carryovers / client_direct_writes / expense_history are missing';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Helper: taken off the trip (a site admin never counts as removed)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._removed_from_trip(p_trip_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_uid AND tp.active IS FALSE)
     AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Replaced functions
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_expense(p_expense jsonb, p_splits jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['trip_id', 'paid_by', 'amount', 'currency', 'description', 'category', 'vendor_name', 'location', 'payment_date', 'receipt_url', 'receipt_date',
                                     'place_id', 'option_id', 'booking_id', 'participant_ids', 'fx_rate', 'fx_rate_date', 'base_currency_amount', 'rate_source'];
  -- what a frozen trip still lets people fix: wording, category, receipt, date, links (never money, people or splits)
  v_cosmetic constant text[] := ARRAY['description', 'category', 'vendor_name', 'location', 'receipt_url', 'receipt_date', 'payment_date', 'place_id', 'option_id', 'booking_id'];
  v_unknown text;
  v_old public.expenses%ROWTYPE;
  v_new public.expenses%ROWTYPE;
  v_exists boolean := false;
  v_trip uuid;
  v_base text;
  v_exp integer;
  v_is_admin boolean;
  v_n integer;
  v_sum numeric;
  v_item jsonb;
  v_norm jsonb := '[]'::jsonb;
  v_before jsonb;
  v_user uuid;
  v_amt numeric;
  v_type text;
  v_have_splits boolean := false;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_changed_money boolean;
  v_in_amount numeric;    -- the amount / rate / base amount exactly as sent: jsonb_populate_record squeezes them into the columns' numeric(10,2) / (10,6) and would hide an overflow or a lost decimal
  v_in_fx numeric;
  v_in_base numeric;
  v_may_money boolean;    -- the payer, the person who added the expense, an organiser or a site admin
BEGIN
  -- ---- who / what
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save an expense.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'This expense has no id. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF p_expense IS NULL OR jsonb_typeof(p_expense) <> 'object' THEN
    RAISE EXCEPTION 'That expense could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) <> 'array' THEN
    RAISE EXCEPTION 'The split could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_expense) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That expense has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_is_admin := EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin');

  -- ---- the numbers as sent, checked against what the live columns can hold (numeric(10,2): under 100,000,000; fx_rate numeric(10,6): under 10,000) BEFORE they are squeezed into a row
  BEGIN
    IF jsonb_typeof(p_expense -> 'amount') IN ('number', 'string') THEN v_in_amount := (p_expense ->> 'amount')::numeric; END IF;
    IF jsonb_typeof(p_expense -> 'fx_rate') IN ('number', 'string') THEN v_in_fx := (p_expense ->> 'fx_rate')::numeric; END IF;
    IF jsonb_typeof(p_expense -> 'base_currency_amount') IN ('number', 'string') THEN v_in_base := (p_expense ->> 'base_currency_amount')::numeric; END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END;
  IF v_in_amount IS NOT NULL AND (v_in_amount <= 0 OR v_in_amount >= 100000000) THEN
    RAISE EXCEPTION 'Enter an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF v_in_fx IS NOT NULL AND (v_in_fx <= 0 OR v_in_fx >= 10000) THEN
    RAISE EXCEPTION 'The exchange rate must be greater than 0 and under 10,000.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;
  IF v_in_base IS NOT NULL AND (v_in_base < 0 OR v_in_base >= 100000000) THEN
    RAISE EXCEPTION 'That amount in the trip''s currency is out of range. Check the amount and the exchange rate.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;

  -- ---- replay: the expense exists and no edit stamp was sent = the same create sent again (a retry or a double tap)
  SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id;
  v_exists := FOUND;
  IF v_exists AND p_expected_updated_at IS NULL THEN
    IF public._expense_creator(p_client_id) = v_uid AND (NOT (p_expense ? 'trip_id') OR (p_expense ->> 'trip_id') = v_old.trip_id::text) THEN
      RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at);
    END IF;
    RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
  END IF;

  IF v_exists THEN
    -- ---- UPDATE: lock the row, then work on the locked copy
    SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id FOR UPDATE;
    v_trip := v_old.trip_id;
    IF p_expense ? 'trip_id' AND (p_expense ->> 'trip_id') IS DISTINCT FROM v_trip::text THEN
      RAISE EXCEPTION 'An expense cannot be moved to another trip.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
    IF NOT (public.is_trip_participant(v_trip, v_uid) OR v_is_admin) THEN
      RAISE EXCEPTION 'You are not on this trip, so you cannot change its expenses.' USING ERRCODE = '42501', HINT = 'not_member';
    END IF;
    IF v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Someone else changed this expense while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
    END IF;
    BEGIN
      v_new := jsonb_populate_record(v_old, p_expense - 'trip_id');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END;
    v_new.id := v_old.id; v_new.trip_id := v_old.trip_id;
  ELSE
    -- ---- CREATE
    BEGIN
      v_trip := (p_expense ->> 'trip_id')::uuid;
      v_new := jsonb_populate_record(NULL::public.expenses, p_expense);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END;
    IF v_trip IS NULL THEN
      RAISE EXCEPTION 'That expense is not linked to a trip. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
    IF NOT public.is_trip_participant(v_trip, v_uid) THEN
      RAISE EXCEPTION 'You are not on this trip, so you cannot add expenses to it.' USING ERRCODE = '42501', HINT = 'not_member';
    END IF;
    v_new.id := p_client_id; v_new.trip_id := v_trip;
    v_new.category := coalesce(v_new.category, 'other');
    IF v_new.paid_by IS NULL OR v_new.payment_date IS NULL OR v_new.currency IS NULL OR v_new.amount IS NULL OR v_new.description IS NULL THEN
      RAISE EXCEPTION 'An expense needs an amount, a currency, a description, a date and who paid.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
  END IF;

  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_trip;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;

  -- ---- values (a missing or blank value is a plain message with a hint, never a raw database error)
  IF v_new.description IS NULL OR btrim(v_new.description) = '' THEN
    RAISE EXCEPTION 'Say what the expense was for, in 500 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF v_new.currency IS NULL OR btrim(v_new.currency) = '' OR v_new.paid_by IS NULL OR v_new.payment_date IS NULL OR v_new.category IS NULL THEN
    RAISE EXCEPTION 'An expense needs an amount, a currency, a description, a date and who paid.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_new.description := btrim(v_new.description);
  IF char_length(v_new.description) > 500 THEN
    RAISE EXCEPTION 'Say what the expense was for, in 500 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF char_length(coalesce(v_new.vendor_name, '')) > 200 OR char_length(coalesce(v_new.location, '')) > 200 THEN
    RAISE EXCEPTION 'The shop name or the place is too long (200 characters at most).' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF v_new.currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_exp := public.currency_exponent(v_new.currency);
  IF v_new.amount IS NULL OR v_new.amount <= 0 OR v_new.amount >= 100000000 THEN
    RAISE EXCEPTION 'Enter an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  -- the decimals that can be kept: the currency's own, but never more than the column holds (numeric(10,2): two)
  IF scale(coalesce(v_in_amount, v_new.amount)) > least(v_exp, 2) AND coalesce(v_in_amount, v_new.amount) <> round(coalesce(v_in_amount, v_new.amount), least(v_exp, 2)) THEN
    RAISE EXCEPTION '% amounts can be saved with at most % decimal places, so that amount cannot be saved as it is.', v_new.currency, least(v_exp, 2) USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF v_new.fx_rate IS NOT NULL AND (v_new.fx_rate <= 0 OR v_new.fx_rate >= 10000) THEN
    RAISE EXCEPTION 'The exchange rate must be greater than 0 and under 10,000.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;
  IF v_new.base_currency_amount IS NOT NULL AND (v_new.base_currency_amount < 0 OR v_new.base_currency_amount >= 100000000) THEN
    RAISE EXCEPTION 'That amount in the trip''s currency is out of range. Check the amount and the exchange rate.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;

  -- ---- money (owner decision): anyone on the trip may fix the words, category, split and receipt; only the payer, the person who added the expense or an
  --      organiser may change the amount, the currency or the exchange rate (who paid has its own rule below)
  IF v_exists THEN
    v_may_money := public._expense_may_change_payer(v_old.id, v_uid);
    IF NOT v_may_money THEN
      IF v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency
         OR (v_new.fx_rate IS DISTINCT FROM v_old.fx_rate AND v_new.rate_source IS NOT DISTINCT FROM 'manual') THEN
        RAISE EXCEPTION 'Only the person who paid, the person who added the expense or an organiser can change the amount or the currency.' USING ERRCODE = '42501', HINT = 'money_locked';
      END IF;
      -- a looked-up rate that came along with a new date: the rate already on the expense stays
      v_new.fx_rate := v_old.fx_rate; v_new.fx_rate_date := v_old.fx_rate_date; v_new.base_currency_amount := v_old.base_currency_amount; v_new.rate_source := v_old.rate_source;
    END IF;
    -- an itemised receipt's total is the sum of its items: it changes by editing the items (reitemize_expense), never on its own
    IF coalesce(v_old.ai_parsed, false) AND (v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency)
       AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = v_old.id) THEN
      RAISE EXCEPTION 'The total of an itemised receipt comes from its items. Change the items instead.' USING ERRCODE = '22023', HINT = 'itemised_total';
    END IF;
  END IF;

  -- ---- the exchange rate: never blanked, and a new foreign currency must bring its own rate
  IF v_exists AND v_new.currency <> v_base AND v_new.fx_rate IS NULL AND (v_old.fx_rate IS NOT NULL OR v_new.currency <> v_old.currency) THEN
    RAISE EXCEPTION 'Couldn''t get the exchange rate. Check your connection or enter the rate yourself.' USING ERRCODE = '22023', HINT = 'fx_rate_required';
  END IF;
  IF v_exists AND v_new.currency <> v_old.currency AND v_new.currency <> v_base AND NOT (p_expense ? 'fx_rate') THEN
    RAISE EXCEPTION 'Couldn''t get the exchange rate. Check your connection or enter the rate yourself.' USING ERRCODE = '22023', HINT = 'fx_rate_required';
  END IF;

  -- ---- frozen trip: create refused; an edit may change only the details columns, and never the splits
  IF public._trip_frozen_for_write(v_trip) THEN
    IF NOT v_exists THEN
      RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    IF p_splits IS NOT NULL OR (to_jsonb(v_new) - v_cosmetic - 'updated_at') IS DISTINCT FROM (to_jsonb(v_old) - v_cosmetic - 'updated_at') THEN
      RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
  END IF;

  -- ---- closed receipt: the money, payer, people and rate are final until the payer reopens it
  IF v_exists AND v_old.claims_closed_at IS NOT NULL THEN
    v_changed_money := v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency OR v_new.paid_by IS DISTINCT FROM v_old.paid_by
                       OR v_new.participant_ids IS DISTINCT FROM v_old.participant_ids OR v_new.fx_rate IS DISTINCT FROM v_old.fx_rate
                       OR v_new.base_currency_amount IS DISTINCT FROM v_old.base_currency_amount OR p_splits IS NOT NULL;
    IF v_changed_money THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
  END IF;

  -- ---- payer
  IF v_exists AND v_new.paid_by IS DISTINCT FROM v_old.paid_by AND NOT (public._expense_may_change_payer(v_old.id, v_uid)) THEN
    RAISE EXCEPTION 'Only the person who paid, the person who added the expense or an organiser can change who paid.' USING ERRCODE = '42501', HINT = 'payer_locked';
  END IF;
  IF (NOT v_exists OR v_new.paid_by IS DISTINCT FROM v_old.paid_by)
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_new.paid_by AND coalesce(tp.active, true)) THEN
    RAISE EXCEPTION 'The person who paid must be someone on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
  END IF;

  -- ---- splits: normalise, check people, check the sum in minor units
  IF p_splits IS NOT NULL THEN
    v_have_splits := true;
    IF jsonb_array_length(p_splits) = 0 OR jsonb_array_length(p_splits) > 200 THEN
      RAISE EXCEPTION 'Pick at least one person to split the expense between.' USING ERRCODE = '22023', HINT = 'bad_splits';
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_splits) LOOP
      BEGIN
        v_user := (v_item ->> 'user_id')::uuid;
        v_amt := (v_item ->> 'amount')::numeric;
        v_type := coalesce(nullif(v_item ->> 'split_type', ''), 'equal');
        PERFORM v_type::public.split_type;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'The split could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END;
      IF v_user IS NULL OR v_amt IS NULL OR v_amt <= 0 OR v_amt >= 100000000 THEN
        RAISE EXCEPTION 'Everyone in a split needs an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END IF;
      IF v_user = ANY (v_seen) THEN
        RAISE EXCEPTION 'The same person is in the split twice.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END IF;
      v_seen := v_seen || v_user;
      IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_user AND coalesce(tp.active, true))
         AND NOT (v_exists AND EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = v_old.id AND s.user_id = v_user)) THEN
        RAISE EXCEPTION 'Everyone in the split must be someone on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
      END IF;
      v_norm := v_norm || jsonb_build_array(jsonb_build_object('user_id', v_user, 'amount', v_amt, 'split_type', v_type,
                                                                'percentage', nullif(v_item ->> 'percentage', '')::numeric, 'shares', nullif(v_item ->> 'shares', '')::numeric,
                                                                'base_currency_amount', nullif(v_item ->> 'base_currency_amount', '')::numeric));
    END LOOP;
    SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'user_id'), '[]'::jsonb), coalesce(sum((x ->> 'amount')::numeric), 0), count(*)
      INTO v_norm, v_sum, v_n FROM jsonb_array_elements(v_norm) x;
  ELSIF v_exists AND NOT coalesce(v_new.ai_parsed, false) AND (v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency) THEN
    -- the amount of a plain expense moved but no new split came with it: the old split would no longer add up
    RAISE EXCEPTION 'The amount changed, so the split has to be sent with it. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
  ELSIF NOT v_exists AND NOT coalesce(v_new.ai_parsed, false) THEN
    RAISE EXCEPTION 'Pick at least one person to split the expense between.' USING ERRCODE = '22023', HINT = 'bad_splits';
  END IF;
  IF v_have_splits AND abs(v_sum - v_new.amount) > 0.5 * power(10::numeric, -v_exp) * v_n THEN
    RAISE EXCEPTION 'The split adds up to % but the expense is %. Adjust the split so it matches.', v_sum, v_new.amount USING ERRCODE = '22023', HINT = 'splits_dont_add_up';
  END IF;

  -- ---- hand the old / new splits to the history trigger (only when they really changed)
  IF v_have_splits THEN
    IF v_exists THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'amount', s.amount, 'split_type', s.split_type::text, 'percentage', s.percentage, 'shares', s.shares,
                                                   'base_currency_amount', s.base_currency_amount) ORDER BY s.user_id::text), '[]'::jsonb)
        INTO v_before FROM public.expense_splits s WHERE s.expense_id = v_old.id;
    ELSE
      v_before := '[]'::jsonb;
    END IF;
    IF v_before IS DISTINCT FROM v_norm THEN
      PERFORM set_config('app.save_expense_splits', jsonb_build_object('before', v_before, 'after', v_norm)::text, true);
    END IF;
  END IF;

  -- ---- write
  IF NOT v_exists THEN
    INSERT INTO public.expenses (id, trip_id, paid_by, amount, currency, description, category, vendor_name, location, payment_date, receipt_url, receipt_date, place_id, option_id,
                                 booking_id, participant_ids, fx_rate, fx_rate_date, base_currency_amount, rate_source)
    VALUES (v_new.id, v_new.trip_id, v_new.paid_by, v_new.amount, v_new.currency, v_new.description, v_new.category, v_new.vendor_name, v_new.location, v_new.payment_date, v_new.receipt_url,
            v_new.receipt_date, v_new.place_id, v_new.option_id, v_new.booking_id, v_new.participant_ids, v_new.fx_rate, v_new.fx_rate_date, v_new.base_currency_amount, v_new.rate_source)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN
      -- a parallel call with the same id won the race: this is the replay
      PERFORM set_config('app.save_expense_splits', '', true);
      SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id;
      IF FOUND AND v_old.trip_id = v_trip AND public._expense_creator(p_client_id) = v_uid THEN
        RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at);
      END IF;
      RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
    END IF;
  ELSE
    UPDATE public.expenses e SET
      paid_by = v_new.paid_by, amount = v_new.amount, currency = v_new.currency, description = v_new.description, category = v_new.category, vendor_name = v_new.vendor_name,
      location = v_new.location, payment_date = v_new.payment_date, receipt_url = v_new.receipt_url, receipt_date = v_new.receipt_date, place_id = v_new.place_id,
      option_id = v_new.option_id, booking_id = v_new.booking_id, participant_ids = v_new.participant_ids, fx_rate = v_new.fx_rate, fx_rate_date = v_new.fx_rate_date,
      base_currency_amount = v_new.base_currency_amount, rate_source = v_new.rate_source
    WHERE e.id = v_old.id;
  END IF;

  IF v_have_splits THEN
    DELETE FROM public.expense_splits s WHERE s.expense_id = v_new.id AND NOT (s.user_id = ANY (v_seen));
    INSERT INTO public.expense_splits (expense_id, user_id, amount, split_type, percentage, shares, base_currency_amount)
    SELECT v_new.id, (x ->> 'user_id')::uuid, (x ->> 'amount')::numeric, (x ->> 'split_type')::public.split_type, nullif(x ->> 'percentage', '')::numeric,
           nullif(x ->> 'shares', '')::numeric, nullif(x ->> 'base_currency_amount', '')::numeric
      FROM jsonb_array_elements(v_norm) x
    ON CONFLICT (expense_id, user_id) DO UPDATE SET amount = EXCLUDED.amount, split_type = EXCLUDED.split_type, percentage = EXCLUDED.percentage, shares = EXCLUDED.shares,
                                                    base_currency_amount = EXCLUDED.base_currency_amount;
  END IF;

  -- the trigger carries the split change when the expense row itself changed; if it did not (a split-only edit), record it here
  -- (a failure here is only a lost history row: it is reported as a warning and the save still goes through, like the trigger's)
  IF nullif(current_setting('app.save_expense_splits', true), '') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after)
      VALUES (v_new.id, v_trip, v_uid, 'update', jsonb_build_object('splits', (current_setting('app.save_expense_splits', true)::jsonb) -> 'before'),
              jsonb_build_object('splits', (current_setting('app.save_expense_splits', true)::jsonb) -> 'after'));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'expense_history not written (split-only edit, expense %, trip %): % [%]; the save was NOT blocked', v_new.id, v_trip, SQLERRM, SQLSTATE;
    END;
    PERFORM set_config('app.save_expense_splits', '', true);
  END IF;

  SELECT e.updated_at INTO v_new.updated_at FROM public.expenses e WHERE e.id = v_new.id;
  RETURN jsonb_build_object('id', v_new.id, 'created', NOT v_exists, 'replayed', false, 'updated_at', v_new.updated_at);
END
$$;

CREATE OR REPLACE FUNCTION public._receipt_begin(p_expense_id uuid, p_manager_only boolean)
 RETURNS expenses
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_frozen boolean;
  v_service boolean := false;
BEGIN
  -- The future deadline job runs as the service role (no user): only for the manager-only RPC (share_receipt_leftovers).
  IF v_uid IS NULL AND p_manager_only AND coalesce(auth.role(), '') = 'service_role' THEN
    v_service := true;
  END IF;
  IF v_uid IS NULL AND NOT v_service THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;

  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF NOT v_service AND public._removed_from_trip(v_exp.trip_id, v_uid) THEN
    RAISE EXCEPTION 'You are no longer on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NOT v_service AND NOT (v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid)) THEN
    -- Not the payer or a manager: only set_receipt_claims lets a tagged person in (p_manager_only = false), and it
    -- then restricts what they may do (see there).
    IF p_manager_only OR NOT (v_uid = ANY (public._receipt_tagged(p_expense_id))) THEN
      RAISE EXCEPTION 'Only the person who paid, or a trip organizer, can do this; people on the receipt can share their own items'
        USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
  END IF;

  -- Same lock freeze_settlements takes, then a per-expense lock (released at commit/rollback).
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));

  -- Re-read after the locks: another session may have changed the row, or frozen the trip, while we waited.
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF coalesce(v_frozen, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.'
      USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  -- PHASE 2 (the only change to this phase-1 body): a CLOSED receipt (the leftovers were applied) is final for claim edits. set_receipt_claims (p_manager_only = false)
  -- refuses for everyone, managers included; a manager reopens it first (reopen_receipt_claims). The manager-only callers (share, send, extend, apply, reopen) are unaffected.
  IF NOT p_manager_only AND v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF NOT (coalesce(v_exp.ai_parsed, false) AND v_exp.status IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id)) THEN
    RAISE EXCEPTION 'This expense isn''t itemised' USING ERRCODE = '22023', HINT = 'not_itemised';
  END IF;
  -- amount_owed is numeric(10,2): a currency with 3 decimals (KWD, BHD ...) could not be split exactly, so it is refused rather than rounded.
  IF public.currency_exponent(v_exp.currency) > 2 THEN
    RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_exp.currency USING ERRCODE = '22023', HINT = 'currency_unsupported';
  END IF;
  RETURN v_exp;
END
$function$;

DROP FUNCTION IF EXISTS public.reitemize_expense(uuid, jsonb, jsonb, boolean);
CREATE OR REPLACE FUNCTION public.reitemize_expense(p_expense_id uuid, p_header jsonb, p_lines jsonb, p_preview boolean DEFAULT false, p_expected_updated_at timestamptz DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_hdr jsonb := CASE WHEN p_header IS NULL OR jsonb_typeof(p_header) = 'null' THEN '{}'::jsonb ELSE p_header END;
  v_frozen boolean;
  v_was_itemised boolean;
  v_cur text;
  v_digits integer;
  v_pw numeric;
  v_n integer;
  i integer;
  v_el jsonb;
  v_id uuid;
  v_old public.expense_line_items;
  v_name text;
  v_qty numeric; v_up numeric; v_sub numeric; v_tax numeric; v_svc numeric; v_disc numeric; v_tot numeric;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_pos_id uuid[] := ARRAY[]::uuid[];
  v_pos_changed boolean[] := ARRAY[]::boolean[];
  v_pos_totchg boolean[] := ARRAY[]::boolean[];
  v_line_ids uuid[] := ARRAY[]::uuid[];
  v_amount numeric := 0;
  v_description text; v_vendor text; v_category public.expense_category; v_pdate date; v_paid_by uuid; v_pids uuid[]; v_receipt text;
  v_fx numeric; v_fxdate date; v_rsrc text;
  v_x uuid;
  v_removed uuid[];
  v_changed_ids uuid[] := ARRAY[]::uuid[];
  v_kept_unch uuid[] := ARRAY[]::uuid[];
  v_any_change boolean := false;
  v_line_change boolean := false;
  v_who_changed boolean := false;
  v_base text;
  v_reconfirm uuid[];
  v_needs_link boolean;
  v_old_skip text;
  v_has_leftover boolean;
  v_leftovers_cleared boolean := false;
  v_kept_claims integer;
  v_cleared_claims integer;
  v_cleared_users uuid[];
  v_status text;
  v_result jsonb;
  v_ids uuid[]; v_qs bigint[]; v_sumq bigint; v_bigq bigint; v_bigt bigint; v_target bigint; v_floor bigint[]; v_rem numeric[]; v_left bigint; v_best integer; v_bestrem numeric; k integer;
  v_picked boolean[];
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF public._removed_from_trip(v_exp.trip_id, v_uid) OR NOT (v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid)) THEN
    RAISE EXCEPTION 'Only the person who paid, or a trip organizer, can do this' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF jsonb_typeof(v_hdr) <> 'object' OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'Header must be an object and lines a list' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  -- the version check: the two locks above queue every claim, answer and line change; the row lock also queues save_expense, which takes neither
  IF p_expected_updated_at IS NOT NULL THEN
    SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id FOR NO KEY UPDATE;
    IF NOT FOUND OR v_exp.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Someone else changed this expense while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
    END IF;
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF coalesce(v_frozen, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared; it can no longer be re-itemised' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  v_was_itemised := coalesce(v_exp.ai_parsed, false) AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id);

  -- ---- header validation -------------------------------------------------------------------------------------------------------------
  BEGIN
    v_cur := CASE WHEN v_hdr ? 'currency' AND jsonb_typeof(v_hdr -> 'currency') = 'string' THEN upper(btrim(v_hdr ->> 'currency')) ELSE v_exp.currency END;
    IF v_cur !~ '^[A-Z]{3}$' THEN
      RAISE EXCEPTION 'currency must be a 3-letter code' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    IF public.currency_exponent(v_cur) > 2 THEN
      RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_cur USING ERRCODE = '22023', HINT = 'currency_unsupported';
    END IF;
    v_description := CASE WHEN v_hdr ? 'description' THEN btrim(coalesce(v_hdr ->> 'description', '')) ELSE v_exp.description END;
    IF v_description = '' THEN
      RAISE EXCEPTION 'description is required' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    v_vendor := CASE WHEN v_hdr ? 'vendor_name' THEN nullif(btrim(coalesce(v_hdr ->> 'vendor_name', '')), '') ELSE v_exp.vendor_name END;
    v_category := CASE WHEN v_hdr ? 'category' AND jsonb_typeof(v_hdr -> 'category') = 'string' THEN (v_hdr ->> 'category')::public.expense_category ELSE v_exp.category END;
    v_pdate := CASE WHEN v_hdr ? 'payment_date' AND jsonb_typeof(v_hdr -> 'payment_date') = 'string' THEN (v_hdr ->> 'payment_date')::date ELSE v_exp.payment_date END;
    v_paid_by := CASE WHEN v_hdr ? 'paid_by' AND jsonb_typeof(v_hdr -> 'paid_by') = 'string' THEN (v_hdr ->> 'paid_by')::uuid ELSE v_exp.paid_by END;
    IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_exp.trip_id AND tp.user_id = v_paid_by) THEN
      RAISE EXCEPTION 'The payer must be on this trip' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    IF v_paid_by <> v_exp.paid_by AND public._removed_from_trip(v_exp.trip_id, v_paid_by) THEN
      RAISE EXCEPTION 'The payer must be on this trip' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    IF v_hdr ? 'participant_ids' THEN
      IF jsonb_typeof(v_hdr -> 'participant_ids') = 'null' THEN
        v_pids := NULL;
      ELSIF jsonb_typeof(v_hdr -> 'participant_ids') = 'array' THEN
        SELECT coalesce(array_agg(DISTINCT x::uuid), ARRAY[]::uuid[]) INTO v_pids FROM jsonb_array_elements_text(v_hdr -> 'participant_ids') AS t(x);
        IF cardinality(v_pids) = 0 THEN
          v_pids := NULL;
        END IF;
        FOREACH v_x IN ARRAY coalesce(v_pids, ARRAY[]::uuid[]) LOOP
          IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_exp.trip_id AND tp.user_id = v_x) THEN
            RAISE EXCEPTION 'Everyone on the receipt must be on this trip' USING ERRCODE = '22023', HINT = 'bad_header';
          END IF;
        END LOOP;
      ELSE
        RAISE EXCEPTION 'participant_ids must be a list or null' USING ERRCODE = '22023', HINT = 'bad_header';
      END IF;
    ELSE
      v_pids := v_exp.participant_ids;
    END IF;
    v_receipt := CASE WHEN v_hdr ? 'receipt_url' THEN nullif(btrim(coalesce(v_hdr ->> 'receipt_url', '')), '') ELSE v_exp.receipt_url END;
    v_rsrc := CASE WHEN v_hdr ? 'rate_source' THEN nullif(btrim(coalesce(v_hdr ->> 'rate_source', '')), '') ELSE v_exp.rate_source END;
    v_fxdate := CASE WHEN v_hdr ? 'fx_rate_date' THEN (v_hdr ->> 'fx_rate_date')::date ELSE v_exp.fx_rate_date END;
    IF v_hdr ? 'fx_rate' THEN
      v_fx := round((v_hdr ->> 'fx_rate')::numeric, 6);
      IF v_fx IS NOT NULL AND (v_fx <= 0 OR v_fx >= 10000) THEN
        RAISE EXCEPTION 'fx_rate must be above zero' USING ERRCODE = '22023', HINT = 'bad_header';
      END IF;
    ELSE
      v_fx := v_exp.fx_rate;
    END IF;
    -- A currency change must not keep the OLD rate: the new currency needs its own rate (none needed when it is the trip's base currency).
    IF v_cur <> v_exp.currency THEN
      SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_exp.trip_id;
      IF NOT (v_hdr ? 'fx_rate') OR v_fx IS NULL THEN
        IF v_cur = coalesce(v_base, v_cur) THEN
          v_fx := NULL;
        ELSE
          RAISE EXCEPTION 'A new currency needs an exchange rate' USING ERRCODE = '22023', HINT = 'bad_header';
        END IF;
      END IF;
      IF NOT (v_hdr ? 'fx_rate_date') THEN v_fxdate := NULL; END IF;
      IF NOT (v_hdr ? 'rate_source') THEN v_rsrc := NULL; END IF;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'A header value is not valid' USING ERRCODE = '22023', HINT = 'bad_header';
  END;
  v_digits := public.currency_exponent(v_cur);
  IF v_digits > 2 THEN
    RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_cur USING ERRCODE = '22023', HINT = 'currency_unsupported';
  END IF;
  v_pw := power(10::numeric, v_digits);

  -- ---- lines validation + classification ---------------------------------------------------------------------------------------------
  v_n := jsonb_array_length(p_lines);
  IF v_n = 0 OR v_n > 500 THEN
    RAISE EXCEPTION 'A receipt needs between 1 and 500 lines' USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;
  FOR i IN 1..v_n LOOP
    v_el := p_lines -> (i - 1);
    IF jsonb_typeof(v_el) <> 'object' THEN
      RAISE EXCEPTION 'Each line must be an object' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    BEGIN
      v_id := CASE WHEN jsonb_typeof(v_el -> 'id') = 'string' THEN (v_el ->> 'id')::uuid ELSE NULL END;
      v_name := btrim(coalesce(v_el ->> 'name_original', ''));
      IF v_name = '' THEN
        RAISE EXCEPTION 'Each line needs a name' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      IF jsonb_typeof(v_el -> 'quantity') NOT IN ('number', 'string') THEN
        RAISE EXCEPTION 'Each line needs a quantity' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_qty := round((v_el ->> 'quantity')::numeric, 2);
      IF v_qty <= 0 OR v_qty >= 100000000 THEN
        RAISE EXCEPTION 'A quantity must be above zero' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_up := public._reitemize_num(v_el, 'unit_price', 2, NULL);
      v_sub := public._reitemize_num(v_el, 'subtotal', v_digits, NULL);
      v_tax := public._reitemize_num(v_el, 'tax_amount', v_digits, 0);
      v_svc := public._reitemize_num(v_el, 'service_amount', v_digits, 0);
      v_disc := public._reitemize_num(v_el, 'line_discount_amount', v_digits, 0);
      v_tot := public._reitemize_num(v_el, 'total_amount', v_digits, NULL);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A line value is not valid' USING ERRCODE = '22023', HINT = 'bad_line';
    END;
    v_amount := v_amount + v_tot;
    IF v_id IS NOT NULL THEN
      IF v_id = ANY (v_seen) THEN
        RAISE EXCEPTION 'A line is listed twice' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_seen := v_seen || v_id;
      SELECT * INTO v_old FROM public.expense_line_items li WHERE li.id = v_id AND li.expense_id = p_expense_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'A line doesn''t belong to this expense' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_pos_id := v_pos_id || v_id;
      v_pos_changed := v_pos_changed || (NOT (v_cur = v_exp.currency AND btrim(v_old.name_original) = v_name
                                              AND round(v_old.quantity * 100) = round(v_qty * 100)
                                              AND round(v_old.subtotal * v_pw) = round(v_sub * v_pw)));
      v_pos_totchg := v_pos_totchg || (round(v_old.total_amount * v_pw) <> round(v_tot * v_pw));
    ELSE
      v_pos_id := v_pos_id || NULL::uuid;
      v_pos_changed := v_pos_changed || true;
      v_pos_totchg := v_pos_totchg || true;
    END IF;
  END LOOP;
  IF v_amount >= 100000000 THEN
    RAISE EXCEPTION 'The total is too large' USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;

  SELECT coalesce(array_agg(li.id), ARRAY[]::uuid[]) INTO v_removed FROM public.expense_line_items li WHERE li.expense_id = p_expense_id AND NOT (li.id = ANY (v_seen));
  FOR i IN 1..v_n LOOP
    IF v_pos_id[i] IS NOT NULL THEN
      IF v_pos_changed[i] THEN
        v_changed_ids := v_changed_ids || v_pos_id[i];
      ELSE
        v_kept_unch := v_kept_unch || v_pos_id[i];
      END IF;
    END IF;
    IF v_pos_changed[i] OR v_pos_totchg[i] THEN
      v_any_change := true;
    END IF;
  END LOOP;
  IF cardinality(v_removed) > 0 THEN
    v_any_change := true;
  END IF;
  -- adding, changing, removing a line or changing any total: everyone's "That's everything" no longer stands
  v_line_change := v_any_change;
  -- who is on the receipt changed (payer or explicit list): leftovers and table-item splits were computed over the OLD set
  v_who_changed := v_paid_by <> v_exp.paid_by
    OR (CASE WHEN v_pids IS NULL THEN NULL ELSE ARRAY(SELECT x FROM unnest(v_pids) AS x ORDER BY x) END)
       IS DISTINCT FROM (CASE WHEN v_exp.participant_ids IS NULL THEN NULL ELSE ARRAY(SELECT x FROM unnest(v_exp.participant_ids) AS x ORDER BY x) END);
  IF v_who_changed THEN
    v_any_change := true;
  END IF;

  -- counts and people BEFORE writing (the same code answers preview and real; they count OWN claim rows only)
  SELECT count(*) FILTER (WHERE cl.line_item_id = ANY (v_kept_unch)),
         count(*) FILTER (WHERE cl.line_item_id = ANY (v_changed_ids) OR cl.line_item_id = ANY (v_removed)),
         coalesce(array_agg(DISTINCT cl.user_id) FILTER (WHERE cl.line_item_id = ANY (v_changed_ids) OR cl.line_item_id = ANY (v_removed)), ARRAY[]::uuid[])
    INTO v_kept_claims, v_cleared_claims, v_cleared_users
  FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND cl.quantity_claimed - cl.leftover_quantity > 0;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::uuid[]) INTO v_cleared_users FROM unnest(v_cleared_users) AS x;
  SELECT EXISTS (SELECT 1 FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND (cl.leftover_quantity > 0 OR cl.leftover_amount > 0)) INTO v_has_leftover;
  v_leftovers_cleared := v_has_leftover AND v_any_change;

  -- ---- the writes (a preview runs them for real inside a sub-transaction that is rolled back) ----------------------------------------------
  BEGIN
    v_old_skip := current_setting('receipt.skip_done_clear', true);
    PERFORM set_config('receipt.skip_done_clear', 'on', true);   -- the answers are handled explicitly below
    -- 1. leftover parts are derived: take them out when anything changes
    IF v_leftovers_cleared THEN
      PERFORM public._receipt_strip_leftovers(p_expense_id);
      UPDATE public.expenses SET leftover_mode = NULL, leftover_user_id = NULL WHERE id = p_expense_id;
    END IF;
    -- 2. claims on changed lines, then the removed lines
    DELETE FROM public.expense_item_claims WHERE expense_id = p_expense_id AND (line_item_id = ANY (v_changed_ids) OR line_item_id = ANY (v_removed));
    DELETE FROM public.expense_line_items WHERE expense_id = p_expense_id AND id = ANY (v_removed);
    -- 3. get the kept rows out of the way of the final numbering
    UPDATE public.expense_line_items SET line_number = line_number + 100000 WHERE expense_id = p_expense_id;
    -- 4 + 5. kept rows in place, new rows inserted, in p_lines order
    FOR i IN 1..v_n LOOP
      v_el := p_lines -> (i - 1);
      v_name := btrim(v_el ->> 'name_original');
      v_qty := round((v_el ->> 'quantity')::numeric, 2);
      v_up := coalesce((v_el ->> 'unit_price')::numeric, 0);
      v_sub := (v_el ->> 'subtotal')::numeric;
      v_tax := coalesce((v_el ->> 'tax_amount')::numeric, 0);
      v_svc := coalesce((v_el ->> 'service_amount')::numeric, 0);
      v_disc := coalesce((v_el ->> 'line_discount_amount')::numeric, 0);
      v_tot := (v_el ->> 'total_amount')::numeric;
      IF v_pos_id[i] IS NOT NULL THEN
        UPDATE public.expense_line_items
           SET name_original = v_name, name_english = nullif(btrim(coalesce(v_el ->> 'name_english', '')), ''), quantity = v_qty, unit_price = v_up, subtotal = v_sub,
               tax_amount = v_tax, service_amount = v_svc, line_discount_amount = v_disc, total_amount = v_tot, line_number = i,
               line_discount_percent = CASE WHEN v_pos_changed[i] THEN 0 ELSE line_discount_percent END,
               shared_by_all = CASE WHEN v_pos_changed[i] THEN false ELSE shared_by_all END
         WHERE id = v_pos_id[i];
        v_line_ids := v_line_ids || v_pos_id[i];
      ELSE
        INSERT INTO public.expense_line_items (expense_id, line_number, name_original, name_english, quantity, unit_price, subtotal, tax_amount, service_amount, line_discount_amount, total_amount)
        VALUES (p_expense_id, i, v_name, nullif(btrim(coalesce(v_el ->> 'name_english', '')), ''), v_qty, v_up, v_sub, v_tax, v_svc, v_disc, v_tot)
        RETURNING id INTO v_id;
        v_line_ids := v_line_ids || v_id;
      END IF;
    END LOOP;
    -- 6. header (an itemised expense owns its split through lines and claims, not expense_splits)
    DELETE FROM public.expense_splits WHERE expense_id = p_expense_id;
    UPDATE public.expenses
       SET description = v_description, vendor_name = v_vendor, category = v_category, payment_date = v_pdate, paid_by = v_paid_by, participant_ids = v_pids,
           receipt_url = v_receipt, currency = v_cur, fx_rate = v_fx, fx_rate_date = v_fxdate, rate_source = v_rsrc,
           amount = v_amount, base_currency_amount = CASE WHEN v_fx IS NULL THEN NULL ELSE round(v_amount * v_fx, 2) END,
           ai_parsed = true, status = CASE WHEN v_was_itemised THEN coalesce(status, 'unallocated'::public.expense_status) ELSE 'unallocated'::public.expense_status END
     WHERE id = p_expense_id;
    -- 7. money on unchanged lines whose total changed follows the new total (penny rule)
    FOR r IN
      SELECT li.id AS lid, li.quantity AS lq, round(li.total_amount * v_pw)::bigint AS t
      FROM public.expense_line_items li
      WHERE li.id = ANY (v_kept_unch) AND li.id = ANY (SELECT v_pos_id[g] FROM generate_subscripts(v_pos_id, 1) AS g WHERE v_pos_totchg[g])
      ORDER BY li.line_number
    LOOP
      SELECT array_agg(c.id ORDER BY c.user_id), array_agg(round(c.quantity_claimed * 100)::bigint ORDER BY c.user_id)
        INTO v_ids, v_qs FROM public.expense_item_claims c WHERE c.line_item_id = r.lid;
      CONTINUE WHEN v_ids IS NULL;
      SELECT sum(q) INTO v_sumq FROM unnest(v_qs) AS q;
      v_bigq := round(r.lq * 100)::bigint;
      v_bigt := r.t;
      v_target := CASE WHEN v_sumq >= v_bigq - 1 THEN v_bigt ELSE round(v_bigt::numeric * v_sumq / v_bigq)::bigint END;
      v_floor := ARRAY[]::bigint[];
      v_rem := ARRAY[]::numeric[];
      v_left := v_target;
      FOR k IN 1..cardinality(v_ids) LOOP
        v_floor := v_floor || floor(v_target::numeric * v_qs[k] / v_sumq)::bigint;
        v_rem := v_rem || (v_target::numeric * v_qs[k] - floor(v_target::numeric * v_qs[k] / v_sumq) * v_sumq);
        v_left := v_left - v_floor[k];
      END LOOP;
      v_picked := array_fill(false, ARRAY[cardinality(v_ids)]);
      WHILE v_left > 0 LOOP
        v_best := 0;
        v_bestrem := -1;
        FOR k IN 1..cardinality(v_ids) LOOP
          IF NOT v_picked[k] AND v_rem[k] > v_bestrem THEN
            v_best := k;
            v_bestrem := v_rem[k];
          END IF;
        END LOOP;
        EXIT WHEN v_best = 0;
        v_floor[v_best] := v_floor[v_best] + 1;
        v_picked[v_best] := true;
        v_left := v_left - 1;
      END LOOP;
      FOR k IN 1..cardinality(v_ids) LOOP
        UPDATE public.expense_item_claims SET amount_owed = v_floor[k]::numeric / v_pw WHERE id = v_ids[k];
      END LOOP;
    END LOOP;
    -- table items kept as they were are re-split over whoever is on the receipt NOW (a changed payer or list, or a changed total)
    IF v_any_change THEN
      PERFORM public._receipt_resplit_table_items(p_expense_id);
    END IF;
    -- answers: any line change means everybody must look again (their "That's everything" is deleted and they are returned in reconfirm_user_ids);
    -- a header-only change that moved the payer clears a stale "I wasn't there" of the new payer
    v_reconfirm := ARRAY[]::uuid[];
    IF v_line_change THEN
      SELECT coalesce(array_agg(rs.user_id ORDER BY rs.user_id), ARRAY[]::uuid[]) INTO v_reconfirm
      FROM public.expense_claim_responses rs WHERE rs.expense_id = p_expense_id AND rs.response = 'done';
      DELETE FROM public.expense_claim_responses WHERE ctid IN (SELECT rsp.ctid FROM public.expense_claim_responses rsp
        WHERE rsp.expense_id = p_expense_id AND rsp.response = 'done' FOR UPDATE SKIP LOCKED);   -- never wait on a row somebody is answering right now (deadlock)
    END IF;
    DELETE FROM public.expense_claim_responses WHERE expense_id = p_expense_id AND response = 'not_there' AND user_id = v_paid_by;
    PERFORM set_config('receipt.skip_done_clear', coalesce(v_old_skip, ''), true);
    v_needs_link := NOT EXISTS (SELECT 1 FROM public.expense_allocation_links l WHERE l.expense_id = p_expense_id);
    -- 8. LAST: the dust-tolerant status, after the live AFTER trigger fired for every claim write above
    v_status := public._receipt_refresh_status(p_expense_id);
    v_result := jsonb_build_object(
      'expense_id', p_expense_id, 'kept_claims', v_kept_claims, 'cleared_claims', v_cleared_claims, 'cleared_user_ids', to_jsonb(v_cleared_users),
      'leftovers_cleared', v_leftovers_cleared, 'line_ids', to_jsonb(v_line_ids), 'status', v_status, 'amount', v_amount, 'preview', coalesce(p_preview, false),
      'reconfirm_user_ids', to_jsonb(v_reconfirm), 'needs_link', v_needs_link);
    IF coalesce(p_preview, false) THEN
      RAISE EXCEPTION 'preview rollback' USING ERRCODE = 'RB001';
    END IF;
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_exp.trip_id, v_uid, 'expense_reitemised',
            jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_description),
            jsonb_build_object('kept_claims', v_kept_claims, 'cleared_claims', v_cleared_claims, 'cleared_user_ids', to_jsonb(v_cleared_users),
                               'leftovers_cleared', v_leftovers_cleared, 'lines', v_n, 'was_itemised', v_was_itemised));
  EXCEPTION
    WHEN SQLSTATE 'RB001' THEN
      NULL;   -- preview: everything above is rolled back; v_result already holds the answer
    WHEN check_violation THEN
      RAISE EXCEPTION 'A line value breaks a rule of the receipt table (too long, or out of range)' USING ERRCODE = '22023', HINT = 'bad_line';
    WHEN numeric_value_out_of_range THEN
      RAISE EXCEPTION 'An amount is too large' USING ERRCODE = '22023', HINT = 'bad_input';
  END;
  IF NOT coalesce(p_preview, false) THEN
    v_result := v_result || jsonb_build_object('updated_at', (SELECT e.updated_at FROM public.expenses e WHERE e.id = p_expense_id));
  END IF;
  RETURN v_result;
END
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_receipt(p_expense_id uuid, p_response text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_state jsonb;
  v_resp text := lower(btrim(coalesce(p_response, '')));
  v_cur text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF v_resp NOT IN ('done', 'not_there', 'undo') THEN
    RAISE EXCEPTION 'Unknown answer' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF public._removed_from_trip(v_trip, v_uid) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  v_state := public._receipt_response_state(p_expense_id, v_uid);
  IF v_state IS NULL THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF coalesce((v_state ->> 'frozen')::boolean, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF coalesce((v_state ->> 'closed')::boolean, false) THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF coalesce((v_state ->> 'deadline_passed')::boolean, false) THEN
    RAISE EXCEPTION 'The deadline for this receipt has passed' USING ERRCODE = 'P0001', HINT = 'deadline_passed';
  END IF;
  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = v_uid;
  IF v_resp = 'undo' THEN
    DELETE FROM public.expense_claim_responses WHERE expense_id = p_expense_id AND user_id = v_uid;
  ELSE
    INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (p_expense_id, v_uid, v_resp)
    ON CONFLICT (expense_id, user_id) DO UPDATE SET response = excluded.response, responded_at = now();
  END IF;
  RETURN jsonb_build_object('expense_id', p_expense_id, 'response', CASE WHEN v_resp = 'undo' THEN NULL ELSE v_resp END, 'previous', v_cur, 'changed', v_cur IS DISTINCT FROM CASE WHEN v_resp = 'undo' THEN NULL ELSE v_resp END);
END
$function$;

CREATE OR REPLACE FUNCTION public._receipt_token_lookup(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  tok public.receipt_claim_tokens;
BEGIN
  IF p_hash IS NULL OR p_hash = '' THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  SELECT * INTO tok FROM public.receipt_claim_tokens t WHERE t.token_hash = p_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  RETURN jsonb_build_object(
    'result', CASE WHEN tok.used_at IS NOT NULL THEN 'revoked'
                   WHEN EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = tok.expense_id AND public._removed_from_trip(e.trip_id, tok.user_id)) THEN 'revoked'   -- taken off the trip
                   WHEN NOT EXISTS (SELECT 1 FROM public.expenses e JOIN public.trip_participants tp ON tp.trip_id = e.trip_id AND tp.user_id = tok.user_id
                                    WHERE e.id = tok.expense_id
                                      AND ((coalesce(tp.active, true) AND coalesce(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled'))
                                           OR tok.user_id = ANY (coalesce(e.participant_ids, ARRAY[]::uuid[])))) THEN 'revoked'   -- an explicit list wins
                   WHEN tok.expires_at <= now() THEN 'expired' ELSE 'ok' END,
    'expense_id', tok.expense_id, 'user_id', tok.user_id);
END
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- create_itemised_expense
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_itemised_expense(p_expense jsonb, p_lines jsonb, p_code text, p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['trip_id', 'description', 'amount', 'currency', 'category', 'vendor_name', 'payment_date', 'paid_by', 'participant_ids', 'receipt_url',
                                     'ai_parsed', 'status', 'fx_rate', 'fx_rate_date', 'base_currency_amount', 'rate_source'];
  v_unknown text;
  v_trip uuid;
  v_new public.expenses%ROWTYPE;
  v_old public.expenses%ROWTYPE;
  v_base text;
  v_digits integer;
  v_n integer;
  i integer;
  v_el jsonb;
  v_name text;
  v_qty numeric; v_up numeric; v_sub numeric; v_tax numeric; v_svc numeric; v_disc numeric; v_tot numeric;
  v_amount numeric := 0;
  v_rows jsonb := '[]'::jsonb;
  v_code text;
  v_x uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save an expense.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL OR p_expense IS NULL OR jsonb_typeof(p_expense) <> 'object' OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'That receipt could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_expense) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That receipt has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[A-Za-z0-9_-]{8}$' THEN
    RAISE EXCEPTION 'The share link could not be made. Try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;

  -- the same create sent again (a retry, a double tap)
  SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id;
  IF FOUND THEN
    IF public._expense_creator(p_client_id) = v_uid AND (p_expense ->> 'trip_id') = v_old.trip_id::text THEN
      SELECT l.code INTO v_code FROM public.expense_allocation_links l WHERE l.expense_id = p_client_id ORDER BY l.created_at, l.id LIMIT 1;
      RETURN jsonb_build_object('id', v_old.id, 'code', v_code, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at, 'description', v_old.description);
    END IF;
    RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
  END IF;

  BEGIN
    v_trip := (p_expense ->> 'trip_id')::uuid;
    v_new := jsonb_populate_record(NULL::public.expenses, p_expense - 'amount' - 'base_currency_amount' - 'status' - 'ai_parsed');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END;
  IF v_trip IS NULL OR NOT public.is_trip_participant(v_trip, v_uid) THEN
    RAISE EXCEPTION 'You are not on this trip, so you cannot add expenses to it.' USING ERRCODE = '42501', HINT = 'not_member';
  END IF;
  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_trip;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  IF public._trip_frozen_raw(v_trip) THEN
    RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;

  v_new.description := btrim(coalesce(v_new.description, ''));
  IF v_new.description = '' OR char_length(v_new.description) > 500 OR v_new.paid_by IS NULL OR v_new.payment_date IS NULL THEN
    RAISE EXCEPTION 'An expense needs a description, a date and who paid.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF char_length(coalesce(v_new.vendor_name, '')) > 200 THEN
    RAISE EXCEPTION 'The shop name is too long (200 characters at most).' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF v_new.currency IS NULL OR v_new.currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_digits := public.currency_exponent(v_new.currency);
  IF v_digits > 2 THEN
    RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_new.currency USING ERRCODE = '22023', HINT = 'currency_unsupported';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_new.paid_by AND coalesce(tp.active, true)) THEN
    RAISE EXCEPTION 'The person who paid must be someone on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
  END IF;
  IF cardinality(v_new.participant_ids) = 0 THEN
    v_new.participant_ids := NULL;
  END IF;
  FOREACH v_x IN ARRAY coalesce(v_new.participant_ids, ARRAY[]::uuid[]) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_x AND coalesce(tp.active, true)) THEN
      RAISE EXCEPTION 'Everyone on the receipt must be on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
    END IF;
  END LOOP;
  IF v_new.fx_rate IS NOT NULL AND (v_new.fx_rate <= 0 OR v_new.fx_rate >= 10000) THEN
    RAISE EXCEPTION 'The exchange rate must be greater than 0 and under 10,000.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;
  IF v_new.currency <> v_base AND v_new.fx_rate IS NULL THEN
    RAISE EXCEPTION 'Couldn''t get the exchange rate. Check your connection or enter the rate yourself.' USING ERRCODE = '22023', HINT = 'fx_rate_required';
  END IF;

  v_n := jsonb_array_length(p_lines);
  IF v_n = 0 OR v_n > 500 THEN
    RAISE EXCEPTION 'A receipt needs between 1 and 500 lines' USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;
  FOR i IN 1..v_n LOOP
    v_el := p_lines -> (i - 1);
    IF jsonb_typeof(v_el) <> 'object' OR jsonb_typeof(v_el -> 'quantity') NOT IN ('number', 'string') THEN
      RAISE EXCEPTION 'Each line needs a name and a quantity' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    BEGIN
      v_name := btrim(coalesce(v_el ->> 'name_original', ''));
      v_qty := round((v_el ->> 'quantity')::numeric, 2);
      v_up := public._reitemize_num(v_el, 'unit_price', 2, 0);
      v_sub := public._reitemize_num(v_el, 'subtotal', v_digits, NULL);
      v_tax := public._reitemize_num(v_el, 'tax_amount', v_digits, 0);
      v_svc := public._reitemize_num(v_el, 'service_amount', v_digits, 0);
      v_disc := public._reitemize_num(v_el, 'line_discount_amount', v_digits, 0);
      v_tot := public._reitemize_num(v_el, 'total_amount', v_digits, NULL);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A line value is not valid' USING ERRCODE = '22023', HINT = 'bad_line';
    END;
    IF v_name = '' OR char_length(v_name) > 200 OR char_length(coalesce(v_el ->> 'name_english', '')) > 200 OR v_qty <= 0 OR v_qty >= 100000000 THEN
      RAISE EXCEPTION 'Each line needs a name and a quantity above zero' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    v_amount := v_amount + v_tot;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('line_number', i, 'name_original', v_name, 'name_english', nullif(btrim(coalesce(v_el ->> 'name_english', '')), ''),
      'quantity', v_qty, 'unit_price', v_up, 'subtotal', v_sub, 'tax_amount', v_tax, 'service_amount', v_svc, 'line_discount_amount', v_disc, 'total_amount', v_tot));
  END LOOP;
  IF v_amount <= 0 OR v_amount >= 100000000 THEN
    RAISE EXCEPTION 'Enter an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;

  INSERT INTO public.expenses (id, trip_id, paid_by, amount, currency, description, category, vendor_name, payment_date, receipt_url, participant_ids, fx_rate, fx_rate_date,
                               base_currency_amount, rate_source, ai_parsed, status)
  VALUES (p_client_id, v_trip, v_new.paid_by, v_amount, v_new.currency, v_new.description, coalesce(v_new.category, 'other'), v_new.vendor_name, v_new.payment_date, v_new.receipt_url,
          v_new.participant_ids, v_new.fx_rate, v_new.fx_rate_date, CASE WHEN v_new.fx_rate IS NULL THEN NULL ELSE round(v_amount * v_new.fx_rate, 2) END, v_new.rate_source, true, 'unallocated')
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
  END IF;
  INSERT INTO public.expense_line_items (expense_id, line_number, name_original, name_english, quantity, unit_price, subtotal, tax_amount, service_amount, line_discount_amount, total_amount)
  SELECT p_client_id, r.line_number, r.name_original, r.name_english, r.quantity, r.unit_price, r.subtotal, r.tax_amount, r.service_amount, r.line_discount_amount, r.total_amount
    FROM jsonb_populate_recordset(NULL::public.expense_line_items, v_rows) r;
  BEGIN
    INSERT INTO public.expense_allocation_links (expense_id, trip_id, code, expires_at, created_by) VALUES (p_client_id, v_trip, p_code, NULL, v_uid);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The share link could not be made. Try again.' USING ERRCODE = 'P0001', HINT = 'code_taken';
  END;
  SELECT e.updated_at INTO v_old.updated_at FROM public.expenses e WHERE e.id = p_client_id;
  RETURN jsonb_build_object('id', p_client_id, 'code', p_code, 'created', true, 'replayed', false, 'updated_at', v_old.updated_at, 'description', v_new.description);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- ensure_claim_link: the payer, the person who added the expense, an organiser or a site admin
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_claim_link(p_expense_id uuid, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_code text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF public._removed_from_trip(v_exp.trip_id, v_uid)
     OR NOT (v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid) OR public._expense_creator(p_expense_id) IS NOT DISTINCT FROM v_uid) THEN
    RAISE EXCEPTION 'Only the person who paid, or a trip organiser, can do this' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id) THEN
    RAISE EXCEPTION 'This expense isn''t itemised' USING ERRCODE = '22023', HINT = 'not_itemised';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  SELECT l.code INTO v_code FROM public.expense_allocation_links l WHERE l.expense_id = p_expense_id ORDER BY l.created_at, l.id LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('code', v_code, 'created', false);
  END IF;
  IF p_code IS NULL OR p_code !~ '^[A-Za-z0-9_-]{8}$' THEN
    RAISE EXCEPTION 'The share link could not be made. Try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  BEGIN
    INSERT INTO public.expense_allocation_links (expense_id, trip_id, code, expires_at, created_by) VALUES (p_expense_id, v_exp.trip_id, p_code, NULL, v_uid);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The share link could not be made. Try again.' USING ERRCODE = 'P0001', HINT = 'code_taken';
  END;
  RETURN jsonb_build_object('code', p_code, 'created', true);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- convert_to_plain_expense: drop the items and the link, then save the plain expense and its split through save_expense (all one transaction)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_to_plain_expense(p_expense_id uuid, p_expense jsonb, p_splits jsonb, p_expected_updated_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_stamp timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save an expense.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That expense no longer exists.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF public._removed_from_trip(v_exp.trip_id, v_uid) OR NOT coalesce(public._expense_may_change_payer(p_expense_id, v_uid), false) THEN
    RAISE EXCEPTION 'Only the person who paid, the person who added the expense or an organiser can stop itemising it.' USING ERRCODE = '42501', HINT = 'money_locked';
  END IF;
  IF p_expected_updated_at IS NULL OR v_exp.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Someone else changed this expense while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
  END IF;
  IF public._trip_frozen_raw(v_exp.trip_id) THEN
    RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = p_expense_id) THEN
    RAISE EXCEPTION 'Items on this expense have already been claimed. Remove those claims before switching off itemised split.' USING ERRCODE = 'P0001', HINT = 'has_claims';
  END IF;
  IF p_splits IS NULL THEN
    RAISE EXCEPTION 'Pick at least one person to split the expense between.' USING ERRCODE = '22023', HINT = 'bad_splits';
  END IF;
  DELETE FROM public.expense_allocation_links WHERE expense_id = p_expense_id;
  DELETE FROM public.expense_line_items WHERE expense_id = p_expense_id;
  DELETE FROM public.expense_claim_responses WHERE expense_id = p_expense_id;
  UPDATE public.expenses SET ai_parsed = false, status = NULL, leftover_mode = NULL, leftover_user_id = NULL WHERE id = p_expense_id;
  SELECT e.updated_at INTO v_stamp FROM public.expenses e WHERE e.id = p_expense_id;
  RETURN public.save_expense(p_expense, p_splits, p_expense_id, v_stamp);   -- every expense rule (split sum, people, payer) applies; a refusal undoes the lot
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- delete_expense: the payer, an organiser or a site admin, on an unfrozen trip. trg_log_expense_delete keeps the whole expense for restore_expense.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_expense(p_expense_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to delete an expense.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('deleted', false, 'already', true);
  END IF;
  IF NOT (EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin')
          OR (public.is_trip_participant(v_exp.trip_id, v_uid) AND (v_exp.paid_by = v_uid OR public.is_trip_organizer(v_exp.trip_id, v_uid)))) THEN
    RAISE EXCEPTION 'Only the person who paid or an organiser can delete this expense.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  IF public._trip_frozen_raw(v_exp.trip_id) THEN
    RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  DELETE FROM public.expenses WHERE id = p_expense_id;
  RETURN jsonb_build_object('deleted', true, 'already', false);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- set_payment_status / dispute_payment. Who may do which transition stays with guard_settlement_party_update (and guard_recorded_payment), which read auth.uid().
-- p_from is the status the person was looking at; p_details may carry payment_method, notes, settled_at.
-- ---------------------------------------------------------------------------------------------------------------------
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
  IF NOT (public.is_trip_participant(v_row.trip_id, v_uid)
          AND (v_row.from_user_id = v_uid OR v_row.to_user_id = v_uid OR public.is_trip_organizer(v_row.trip_id, v_uid)
               OR (v_row.created_by = v_uid AND v_row.created_at > now() - interval '24 hours'))) THEN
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

CREATE OR REPLACE FUNCTION public.dispute_payment(p_settlement_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.settlements%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to do that.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment no longer exists. Reload to see the latest.' USING ERRCODE = 'P0002', HINT = 'payment_changed';
  END IF;
  IF NOT (public.is_trip_participant(v_row.trip_id, v_uid) AND (v_row.to_user_id = v_uid OR public.is_trip_organizer(v_row.trip_id, v_uid))) THEN
    RAISE EXCEPTION 'Only the person receiving this payment can say it has not arrived.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF v_row.status = 'marked_paid' AND v_row.receipt_disputed_at IS NOT NULL THEN
    RETURN jsonb_build_object('payment', to_jsonb(v_row), 'changed', false);
  END IF;
  IF v_row.status IS DISTINCT FROM 'marked_paid' THEN
    RAISE EXCEPTION 'This payment has changed. Reload to see where it stands.' USING ERRCODE = 'P0001', HINT = 'payment_changed';
  END IF;
  UPDATE public.settlements SET receipt_disputed_at = now() WHERE id = p_settlement_id RETURNING * INTO v_row;
  RETURN jsonb_build_object('payment', to_jsonb(v_row), 'changed', true);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- add_settlement_carryover: the old insert policy (an organiser who can see the other trip), plus an amount the ledger can hold. The freeze trigger still applies.
-- It cannot fold the same debt in twice: live has a unique index on (source_trip_id, from_user_id, to_user_id). A repeated (or simultaneous) identical call answers with the row that is there;
-- the same debt with another amount, or into another trip, is refused in words.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_settlement_carryover(p_trip_id uuid, p_source_trip_id uuid, p_from_user_id uuid, p_to_user_id uuid, p_amount numeric, p_currency text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to do that.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF NOT (coalesce(public.is_trip_organizer(p_trip_id, v_uid), false) AND coalesce(public.can_view_trip(p_source_trip_id, v_uid), false)) THEN
    RAISE EXCEPTION 'Only an organiser of this trip can bring a balance over from another trip.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND public.currency_exponent(t.base_currency) > 2) THEN
    RAISE EXCEPTION 'A balance can''t be brought into a trip whose currency has three decimals: payments are kept with two.' USING ERRCODE = '22023', HINT = 'three_decimal_base';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 100000000 OR round(p_amount, 2) <> p_amount OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'That amount is not valid.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  INSERT INTO public.settlement_carryovers (trip_id, source_trip_id, from_user_id, to_user_id, amount, currency, created_by)
  VALUES (p_trip_id, p_source_trip_id, p_from_user_id, p_to_user_id, p_amount, p_currency, v_uid)
  ON CONFLICT (source_trip_id, from_user_id, to_user_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.settlement_carryovers c
     WHERE c.source_trip_id = p_source_trip_id AND c.from_user_id = p_from_user_id AND c.to_user_id = p_to_user_id
       AND c.trip_id = p_trip_id AND c.amount = p_amount AND c.currency = p_currency;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'That balance has already been brought over. Remove it first to bring it over differently.' USING ERRCODE = 'P0001', HINT = 'already_carried';
    END IF;
  END IF;
  RETURN v_id;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- record_payment: the live body (20261222180000) plus p_ask_duplicate, "detect before write". One function only (PostgREST chooses by argument names, so two would be ambiguous):
-- the old signature is dropped and a caller that leaves the new argument out gets today's behaviour.
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean);
CREATE OR REPLACE FUNCTION public.record_payment(
  p_trip_id uuid, p_to_user uuid, p_amount numeric, p_note text, p_client_id uuid,
  p_from_user uuid DEFAULT NULL, p_method text DEFAULT NULL, p_paid_on date DEFAULT NULL, p_confirm_over boolean DEFAULT false, p_ask_duplicate boolean DEFAULT false)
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
  v_dup jsonb;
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
  -- settlements.amount keeps two decimals, so a currency with three would be stored other than shown (20261224140000 keeps trips out of those currencies)
  IF v_exp > 2 THEN
    RAISE EXCEPTION 'Payments can''t be written down on a trip in %: it has three decimals and payments are kept with two. Change the trip''s currency first.', v_base USING ERRCODE = '22023', HINT = 'three_decimal_base';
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

  -- THE SAME PAYMENT TWICE (both phones, the screen and the assistant): when the caller asks, look BEFORE writing. The lock above puts callers for this trip in a queue, so the second of two
  -- simultaneous ones sees the first. A likely duplicate = same payer, receiver, amount and currency on this trip, recorded (by either of them, the caller included) in the last 10 minutes.
  -- The refusal writes nothing: no row, no activity line; the caller sends no email. "Record anyway" calls again with the flag false and a new client id.
  IF coalesce(p_ask_duplicate, false) THEN
    SELECT jsonb_build_object('id', s.id, 'status', s.status, 'recorded_by', s.created_by, 'recorded_by_name', coalesce(u.full_name, u.first_name, 'Someone'), 'recorded_at', s.created_at)
      INTO v_dup
      FROM public.settlements s LEFT JOIN public.users u ON u.id = s.created_by
     WHERE s.trip_id = p_trip_id AND s.from_user_id = v_from AND s.to_user_id = v_to AND s.amount = p_amount AND coalesce(s.currency, v_base) = v_base
       AND s.status IN ('marked_paid', 'confirmed') AND s.created_at > now() - interval '10 minutes'
     ORDER BY s.created_at DESC, s.id LIMIT 1;
    IF v_dup IS NOT NULL THEN
      RAISE EXCEPTION 'This payment is already recorded' USING ERRCODE = 'P0001', HINT = 'possible_duplicate', DETAIL = v_dup::text;
    END IF;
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
-- The expense's version (updated_at) moves with everything that changes what people owe on it. Once per statement; zz_row_version keeps it strictly increasing. An UPDATE that changes
-- nothing but a time stamp (the same answer given again) does not count. Runs as the owner: it is not a client's write to expenses, and the freeze guards on expenses let it through.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._touch_expense_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stamps constant text[] := ARRAY['updated_at', 'claimed_at', 'responded_at', 'created_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.expenses e SET updated_at = now() WHERE e.id IN (SELECT n.expense_id FROM new_rows n);
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.expenses e SET updated_at = now() WHERE e.id IN (SELECT o.expense_id FROM old_rows o);
  ELSE
    UPDATE public.expenses e SET updated_at = now() WHERE e.id IN (
      SELECT d.expense_id FROM (SELECT n.expense_id, to_jsonb(n) - v_stamps FROM new_rows n EXCEPT SELECT o.expense_id, to_jsonb(o) - v_stamps FROM old_rows o) d);
  END IF;
  RETURN NULL;
END
$$;
DO $$
DECLARE
  v_tab text;
BEGIN
  FOREACH v_tab IN ARRAY ARRAY['expense_item_claims', 'expense_line_items', 'expense_claim_responses', 'expense_splits'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_expense_ins ON public.%I', v_tab);
    EXECUTE format('CREATE TRIGGER trg_touch_expense_ins AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public._touch_expense_version()', v_tab);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_expense_upd ON public.%I', v_tab);
    EXECUTE format('CREATE TRIGGER trg_touch_expense_upd AFTER UPDATE ON public.%I REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public._touch_expense_version()', v_tab);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_expense_del ON public.%I', v_tab);
    EXECUTE format('CREATE TRIGGER trg_touch_expense_del AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public._touch_expense_version()', v_tab);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Count the direct writes to the other four money tables (the three receipt/split tables have been counted since 20261128100000)
-- ---------------------------------------------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_count_direct_expenses ON public.expenses;
CREATE TRIGGER trg_count_direct_expenses AFTER INSERT OR UPDATE OR DELETE ON public.expenses FOR EACH STATEMENT EXECUTE FUNCTION public.count_client_direct_write();
DROP TRIGGER IF EXISTS trg_count_direct_claim_links ON public.expense_allocation_links;
CREATE TRIGGER trg_count_direct_claim_links AFTER INSERT OR UPDATE OR DELETE ON public.expense_allocation_links FOR EACH STATEMENT EXECUTE FUNCTION public.count_client_direct_write();
DROP TRIGGER IF EXISTS trg_count_direct_settlements ON public.settlements;
CREATE TRIGGER trg_count_direct_settlements AFTER INSERT OR UPDATE OR DELETE ON public.settlements FOR EACH STATEMENT EXECUTE FUNCTION public.count_client_direct_write();
DROP TRIGGER IF EXISTS trg_count_direct_carryovers ON public.settlement_carryovers;
CREATE TRIGGER trg_count_direct_carryovers AFTER INSERT OR UPDATE OR DELETE ON public.settlement_carryovers FOR EACH STATEMENT EXECUTE FUNCTION public.count_client_direct_write();

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._removed_from_trip(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._removed_from_trip(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public._touch_expense_version() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reitemize_expense(uuid, jsonb, jsonb, boolean, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reitemize_expense(uuid, jsonb, jsonb, boolean, timestamptz) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.save_expense(jsonb, jsonb, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_expense(jsonb, jsonb, uuid, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.create_itemised_expense(jsonb, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_itemised_expense(jsonb, jsonb, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.ensure_claim_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_claim_link(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.convert_to_plain_expense(uuid, jsonb, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_to_plain_expense(uuid, jsonb, jsonb, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.delete_expense(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_expense(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_payment_status(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payment_status(uuid, text, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.dispute_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispute_payment(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payment(uuid, uuid, numeric, text, uuid, uuid, text, date, boolean, boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.add_settlement_carryover(uuid, uuid, uuid, uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_settlement_carryover(uuid, uuid, uuid, uuid, numeric, text) TO authenticated;

-- Part B's gate reads the day this file went in (kept when the file is run again).
DO $$
BEGIN
  IF coalesce(obj_description('public.delete_expense(uuid)'::regprocedure, 'pg_proc'), '') !~ 'money rpcs since ' THEN
    EXECUTE format('COMMENT ON FUNCTION public.delete_expense(uuid) IS %L', 'money rpcs since ' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION A =====
-- ===== BEGIN MIGRATION B (part B file: verbatim copy of supabase/migrations/20261223160000_money_lockdown.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Money lockdown, PART B (work package T7 / W3-C). APPLY LATE: only after part A (20261223150000_money_rpcs.sql) is live, the front end that calls its functions is live, and
-- client_direct_writes has been quiet for current builds (release rule: at least 7 days after the front end; the guard below refuses under 24 hours).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   1. Signed-in people (and anon) can no longer insert, update or delete expenses, expense_splits, expense_line_items, expense_item_claims, expense_allocation_links, settlements
--      or settlement_carryovers directly. Money changes only through the database's functions. An old browser tab gets "This copy of the app is out of date. Reload the page,
--      then try again." (hint 'reload', which the second-release app already shows). Reading is unchanged.
--      Two layers: the write policies are dropped, and a statement trigger refuses with that message (the table grants stay, so the message is ours and not "permission denied").
--      The service role, the database's own functions and cascades (deleting a trip) are not affected.
--   2. A person taken off a trip loses the rest of it too: comments, options, questions, choices, their own votes and reactions, and receipt files.
--
-- RELEASE GATE ("quiet"; the full check with the front end's own go-live time is in supabase/rehearsal/20261223160000_money_lockdown_preflight.sql): refuses to apply when
--   * part A is less than 7 days old; or
--   * any direct money write since part A came from a build that is not on the old-build list below (an empty build counts; the setting money_lockdown.old_builds, comma separated, adds OLD builds
--     only); or
--   * ANY build wrote directly in the last 72 hours (an old tab still in use: ask that person to reload). From 14 days after part A this one rule may be waived for the session with
--     SET money_lockdown.accept_old_tabs = 'on'; those tabs are then told to reload and lose only that one save.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261223160000_money_lockdown_rollback.sql (puts the direct writes and the old policies back).

DO $$
DECLARE
  v_missing text;
  v_since timestamptz;
  v_seen text;
  -- builds that still write directly: everything before the front end of part A. Never add the build that ships with part A or a later one.
  v_old text[] := ARRAY['trips-web/c877b364b374', 'trips-web/e8e8330d2b76', 'trips-web/d04d2b1f0ce9', 'trips-web/832f352f8604', 'trips-web/ee1cf9c57e59',
                        'trips-web/534f6aab9384', 'trips-web/6de02ad9e219', 'trips-web/b0063db60f7b', 'trips-web/6aa1038a0ace', 'trips-web/31026939564d', 'trips-web/13fb64af9125', 'trips-web/f755f5bc4588','trips-web/17efa9b0006d',
                        'trips-web/3727a7eb6bfd', 'trips-web/dd9532594d82', 'trips-web/e51d40361a7a']
                  || coalesce(string_to_array(replace(nullif(current_setting('money_lockdown.old_builds', true), ''), ' ', ''), ','), ARRAY[]::text[]);
BEGIN
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY[
      'public.create_itemised_expense(jsonb,jsonb,text,uuid)', 'public.ensure_claim_link(uuid,text)', 'public.convert_to_plain_expense(uuid,jsonb,jsonb,timestamptz)',
      'public.delete_expense(uuid)', 'public.set_payment_status(uuid,text,text,jsonb)', 'public.dispute_payment(uuid)',
      'public.add_settlement_carryover(uuid,uuid,uuid,uuid,numeric,text)', 'public._removed_from_trip(uuid,uuid)']) AS s WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL
     OR (SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_count_direct_expenses', 'trg_count_direct_claim_links', 'trg_count_direct_settlements', 'trg_count_direct_carryovers') AND NOT tgisinternal) <> 4 THEN
    RAISE EXCEPTION 'money lockdown: apply 20261223150000_money_rpcs.sql first (and release the front end that uses it). Missing: %', coalesce(v_missing, 'the direct-write counting triggers');
  END IF;

  IF coalesce(current_setting('money_lockdown.rehearsal', true), '') <> 'on' THEN
    v_since := (substring(obj_description('public.delete_expense(uuid)'::regprocedure, 'pg_proc') FROM 'money rpcs since (\S+)'))::timestamptz;
    IF v_since IS NULL OR v_since > now() - interval '7 days' THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Part A has been live since % (UTC); wait until it, and the front end that uses it, have been live for at least 7 days.', coalesce(v_since::text, 'unknown');
    END IF;
    SELECT string_agg(format('%s %s %s x%s (last %s)', coalesce(w.build, '(no build)'), w.tbl, w.op, w.n, to_char(w.last AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')), '; ')
      INTO v_seen
      FROM (SELECT c.build, c.tbl, c.op, count(*) AS n, max(c.at) AS last FROM public.client_direct_writes c
             WHERE c.at > v_since AND coalesce(c.build, '') <> ALL (v_old)
             GROUP BY 1, 2, 3 ORDER BY 5 DESC LIMIT 20) w;
    IF v_seen IS NOT NULL THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Direct money writes since part A from builds that are not on the old-build list: %. Find what wrote them; only if it is an OLD build, add it to money_lockdown.old_builds.', v_seen;
    END IF;
    IF EXISTS (SELECT 1 FROM public.client_direct_writes c WHERE c.at > now() - interval '72 hours')
       AND NOT (coalesce(current_setting('money_lockdown.accept_old_tabs', true), '') = 'on' AND v_since <= now() - interval '14 days') THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. An old tab wrote money directly in the last 72 hours. Ask that person to reload and wait; from 14 days after part A you may SET money_lockdown.accept_old_tabs = ''on''.';
    END IF;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. No direct money writes
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refuse_direct_money_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- INVOKER on purpose: inside a definer function, a cascade or the service role current_user is not a client role
  IF current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'This copy of the app is out of date. Reload the page, then try again.' USING ERRCODE = 'P0001', HINT = 'reload';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.refuse_direct_money_write() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  t text;
  p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'settlement_carryovers'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS a_money_lockdown ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_money_lockdown BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_direct_money_write()', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND cmd <> 'SELECT' LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM anon, authenticated', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon', t);
  END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION B =====

-- ===== the people =====
DO $rh$
DECLARE
  v_trip constant uuid := '7e577e57-0000-4000-8000-000000000001';
  v_src constant uuid := '7e577e57-0000-4000-8000-000000000002';
  v_ids uuid[]; i integer;
BEGIN
  SELECT array_agg(x.id) INTO v_ids FROM (SELECT u.id FROM public.users u WHERE u.role::text <> 'admin'
      AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id IN (v_trip, v_src) AND tp.user_id = u.id) ORDER BY u.id LIMIT 6) x;
  IF coalesce(cardinality(v_ids), 0) < 6 THEN
    RAISE EXCEPTION 'REHEARSAL FAIL [setup: need 6 users who are on neither test trip]';
  END IF;
  INSERT INTO _rh_ctx VALUES ('trip', v_trip::text), ('src', v_src::text), ('o', v_ids[1]::text), ('p', v_ids[2]::text), ('b', v_ids[3]::text), ('d', v_ids[4]::text), ('r', v_ids[5]::text), ('x', v_ids[6]::text);
  UPDATE public.trips SET settlement_snapshot = NULL, settlement_snapshot_at = NULL, settlement_snapshot_by = NULL WHERE id = v_trip;
  FOR i IN 1..5 LOOP
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_ids[i], (CASE WHEN i = 1 THEN 'organizer' ELSE 'participant' END)::public.participant_role);
  END LOOP;
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_src, v_ids[1], 'organizer'), (v_src, v_ids[2], 'participant'), (v_src, v_ids[3], 'participant');
  -- a balance is brought over only when it is really owed (20261224140000, whoever brings it): b owes p four pounds on the source trip
  INSERT INTO public.expenses (id, trip_id, paid_by, amount, currency, description, payment_date) VALUES ('0e0e0e0e-0000-4000-8000-00000000ca44', v_src, v_ids[2], 4, 'GBP', 'Rehearsal owed', '2026-12-20');
  INSERT INTO public.expense_splits (expense_id, user_id, amount, base_currency_amount) VALUES ('0e0e0e0e-0000-4000-8000-00000000ca44', v_ids[3], 4, 4);
  UPDATE public.trip_participants SET confirmation_status = 'declined' WHERE trip_id = v_trip AND user_id = v_ids[4];
  UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = v_ids[5];
  PERFORM pg_temp.rh_rec('setup', true);
END
$rh$;

-- ===== plain expenses, itemised receipts, claims, delete/undo =====
DO $rh$
DECLARE
  t uuid := pg_temp.u('trip'); o uuid := pg_temp.u('o'); p uuid := pg_temp.u('p'); b uuid := pg_temp.u('b'); d uuid := pg_temp.u('d'); r uuid := pg_temp.u('r'); x uuid := pg_temp.u('x');
  e1 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid();
  j jsonb; v_exp jsonb; v_split jsonb; v_lines jsonb; v_beer uuid; v_pizza uuid; v_seen timestamptz;
BEGIN
  v_exp := jsonb_build_object('trip_id', t, 'paid_by', p, 'amount', 30, 'currency', 'GBP', 'description', 'Rehearsal dinner', 'payment_date', '2026-12-20');
  v_split := jsonb_build_array(jsonb_build_object('user_id', p, 'amount', 10, 'split_type', 'equal'), jsonb_build_object('user_id', b, 'amount', 10, 'split_type', 'equal'), jsonb_build_object('user_id', d, 'amount', 10, 'split_type', 'equal'));
  PERFORM pg_temp.good('plain.create', pg_temp.rh_call(p, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid)', v_exp, v_split, e1)));
  PERFORM pg_temp.good('plain.bystander_words_split', pg_temp.rh_call(b, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid, %L::timestamptz)', '{"description":"Harbour dinner","category":"food"}',
    jsonb_build_array(jsonb_build_object('user_id', p, 'amount', 15, 'split_type', 'custom'), jsonb_build_object('user_id', b, 'amount', 15, 'split_type', 'custom')), e1, pg_temp.stamp(e1))));
  PERFORM pg_temp.bad('plain.bystander_amount', pg_temp.rh_call(b, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid, %L::timestamptz)', '{"amount":40}',
    jsonb_build_array(jsonb_build_object('user_id', p, 'amount', 40, 'split_type', 'custom')), e1, pg_temp.stamp(e1))), 'money_locked');
  PERFORM pg_temp.bad('plain.split_sum', pg_temp.rh_call(p, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid, %L::timestamptz)', '{"amount":40}', v_split, e1, pg_temp.stamp(e1))), 'splits_dont_add_up');
  PERFORM pg_temp.bad('plain.outsider', pg_temp.rh_call(x, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid)', v_exp, v_split, gen_random_uuid())), 'not_member');
  PERFORM pg_temp.bad('plain.removed', pg_temp.rh_call(r, format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid)', v_exp, v_split, gen_random_uuid())), 'not_member');

  v_lines := '[{"name_original":"Beer","quantity":3,"unit_price":3.33,"subtotal":10,"total_amount":10},{"name_original":"Pizza","quantity":1,"unit_price":12,"subtotal":12,"total_amount":12}]';
  v_exp := jsonb_build_object('trip_id', t, 'paid_by', p, 'currency', 'GBP', 'description', 'Rehearsal bistro', 'payment_date', '2026-12-20', 'participant_ids', jsonb_build_array(p, b, d), 'ai_parsed', true);
  PERFORM pg_temp.good('items.create', pg_temp.rh_call(b, format('select public.create_itemised_expense(%L::jsonb, %L::jsonb, %L, %L::uuid)', v_exp, v_lines, 'RH' || upper(substr(md5(e2::text), 1, 6)), e2)));
  j := pg_temp.good('items.replay', pg_temp.rh_call(b, format('select public.create_itemised_expense(%L::jsonb, %L::jsonb, %L, %L::uuid)', v_exp, v_lines, 'RHOTHER1', e2)));
  PERFORM pg_temp.rh_rec('items.total_from_lines', (SELECT amount = 22 AND ai_parsed FROM public.expenses WHERE id = e2) AND (j ->> 'replayed')::boolean);
  SELECT id INTO v_beer FROM public.expense_line_items WHERE expense_id = e2 AND name_original = 'Beer';
  SELECT id INTO v_pizza FROM public.expense_line_items WHERE expense_id = e2 AND name_original = 'Pizza';
  PERFORM pg_temp.good('claims.units', pg_temp.rh_call(b, format('select public.set_my_receipt_claims(%L::uuid, %L::jsonb)', e2, jsonb_build_array(jsonb_build_object('line_item_id', v_beer, 'quantity', 2, 'amount_owed', 0.01)))));
  PERFORM pg_temp.rh_rec('claims.server_amount', (SELECT amount_owed = 6.67 FROM public.expense_item_claims WHERE line_item_id = v_beer AND user_id = b));
  PERFORM pg_temp.good('claims.shares', pg_temp.rh_call(p, format('select public.set_receipt_claims(%L::uuid, %L::jsonb)', e2, jsonb_build_array(jsonb_build_object('line_item_id', v_pizza, 'user_ids', jsonb_build_array(p, b))))));
  PERFORM pg_temp.good('claims.done', pg_temp.rh_call(b, format('select public.respond_to_receipt(%L::uuid, %L)', e2, 'done')));
  PERFORM pg_temp.good('claims.not_there', pg_temp.rh_call(d, format('select public.respond_to_receipt(%L::uuid, %L)', e2, 'not_there')));
  PERFORM pg_temp.bad('claims.removed', pg_temp.rh_call(r, format('select public.respond_to_receipt(%L::uuid, %L)', e2, 'done')), 'forbidden');
  PERFORM pg_temp.good('receipt.send', pg_temp.rh_call(p, format('select public.send_receipt_to_table(%L::uuid, NULL)', e2)));
  UPDATE public.expenses SET claims_sent_at = now() - interval '2 days', claim_deadline = now() - interval '1 hour' WHERE id = e2;
  j := pg_temp.good('receipt.deadline', pg_temp.rh_call(NULL, format('select public.apply_receipt_deadline(%L::uuid)', e2), 'service_role'));
  PERFORM pg_temp.rh_rec('receipt.deadline_applied', (j ->> 'applied')::boolean, j::text);
  PERFORM pg_temp.good('receipt.reopen', pg_temp.rh_call(p, format('select public.reopen_receipt_claims(%L::uuid, NULL)', e2)));
  -- the expense's version: each change to what people owe moves it, and a re-itemise that carries the old one is refused and writes nothing
  v_seen := pg_temp.stamp(e2);
  PERFORM pg_temp.good('version.claim', pg_temp.rh_call(b, format('select public.set_my_receipt_claims(%L::uuid, %L::jsonb)', e2, jsonb_build_array(jsonb_build_object('line_item_id', v_beer, 'quantity', 1)))));
  PERFORM pg_temp.rh_rec('version.claim_moved', pg_temp.stamp(e2) > v_seen);
  PERFORM pg_temp.bad('version.stale_after_claim', pg_temp.rh_call(p, format('select public.reitemize_expense(%L::uuid, %L::jsonb, %L::jsonb, false, %L::timestamptz)', e2, '{}', jsonb_set(v_lines, '{0,id}', to_jsonb(v_beer)), v_seen)), 'stale');
  PERFORM pg_temp.rh_rec('version.stale_wrote_nothing', (SELECT count(*) = 2 AND count(*) FILTER (WHERE id IN (v_beer, v_pizza)) = 2 FROM public.expense_line_items WHERE expense_id = e2)
    AND (SELECT quantity_claimed = 1 FROM public.expense_item_claims WHERE line_item_id = v_beer AND user_id = b));
  PERFORM pg_temp.good('version.undo', pg_temp.rh_call(b, format('select public.respond_to_receipt(%L::uuid, %L)', e2, 'undo')));
  v_seen := pg_temp.stamp(e2);
  PERFORM pg_temp.good('version.done', pg_temp.rh_call(b, format('select public.respond_to_receipt(%L::uuid, %L)', e2, 'done')));
  PERFORM pg_temp.rh_rec('version.answer_moved', pg_temp.stamp(e2) > v_seen);
  PERFORM pg_temp.bad('version.stale_after_answer', pg_temp.rh_call(p, format('select public.reitemize_expense(%L::uuid, %L::jsonb, %L::jsonb, true, %L::timestamptz)', e2, '{}', v_lines, v_seen)), 'stale');
  v_seen := pg_temp.stamp(e2);
  PERFORM pg_temp.good('version.leftovers', pg_temp.rh_call(p, format('select public.share_receipt_leftovers(%L::uuid, %L)', e2, 'payer')));
  PERFORM pg_temp.rh_rec('version.leftovers_moved', pg_temp.stamp(e2) > v_seen);
  v_seen := pg_temp.stamp(e2);
  j := pg_temp.good('version.fresh', pg_temp.rh_call(p, format('select public.reitemize_expense(%L::uuid, %L::jsonb, %L::jsonb, false, %L::timestamptz)', e2, '{}', jsonb_set(jsonb_set(v_lines, '{0,id}', to_jsonb(v_beer)), '{1,id}', to_jsonb(v_pizza)), v_seen)));
  PERFORM pg_temp.rh_rec('version.fresh_answers_new_stamp', (j ->> 'updated_at')::timestamptz = pg_temp.stamp(e2) AND pg_temp.stamp(e2) > v_seen, j::text);
  PERFORM pg_temp.rh_rec('version.one_signature', (SELECT count(*) = 1 FROM pg_proc WHERE proname = 'reitemize_expense' AND pronamespace = 'public'::regnamespace)
    AND NOT has_function_privilege('anon', 'public.reitemize_expense(uuid,jsonb,jsonb,boolean,timestamptz)', 'EXECUTE'));
  PERFORM pg_temp.good('receipt.reitemise', pg_temp.rh_call(p, format('select public.reitemize_expense(%L::uuid, %L::jsonb, %L::jsonb, false)', e2, '{}', jsonb_set(v_lines, '{0,id}', to_jsonb(v_beer)))));
  PERFORM pg_temp.bad('convert.claimed', pg_temp.rh_call(p, format('select public.convert_to_plain_expense(%L::uuid, %L::jsonb, %L::jsonb, %L::timestamptz)', e2, '{"amount":22}', v_split, pg_temp.stamp(e2))), 'has_claims');
  DELETE FROM public.expense_item_claims WHERE expense_id = e2;
  PERFORM pg_temp.good('convert.plain', pg_temp.rh_call(p, format('select public.convert_to_plain_expense(%L::uuid, %L::jsonb, %L::jsonb, %L::timestamptz)', e2, '{"amount":30}', v_split, pg_temp.stamp(e2))));
  PERFORM pg_temp.good('convert.back', pg_temp.rh_call(p, format('select public.reitemize_expense(%L::uuid, %L::jsonb, %L::jsonb, false)', e2, '{}', v_lines)));
  j := pg_temp.good('link.ensure', pg_temp.rh_call(p, format('select public.ensure_claim_link(%L::uuid, %L)', e2, 'RH' || upper(substr(md5(e1::text), 1, 6)))));
  PERFORM pg_temp.bad('delete.bystander', pg_temp.rh_call(b, format('select public.delete_expense(%L::uuid)', e2)), 'not_allowed');
  PERFORM pg_temp.good('delete.payer', pg_temp.rh_call(p, format('select public.delete_expense(%L::uuid)', e2)));
  PERFORM pg_temp.good('delete.undo', pg_temp.rh_call(p, format('select public.restore_expense(%L::uuid)', e2)));
  PERFORM pg_temp.rh_rec('history.written', (SELECT count(*) >= 4 FROM public.expense_history WHERE expense_id = e2));
  INSERT INTO _rh_ctx VALUES ('e1', e1::text), ('e2', e2::text);
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.rh_rec('expenses', false, SQLSTATE || ' ' || SQLERRM);
END
$rh$;

-- ===== booking, payments, carried-over balance, frozen trip, reading =====
DO $rh$
DECLARE
  t uuid := pg_temp.u('trip'); o uuid := pg_temp.u('o'); p uuid := pg_temp.u('p'); b uuid := pg_temp.u('b'); d uuid := pg_temp.u('d'); r uuid := pg_temp.u('r'); e1 uuid := pg_temp.u('e1');
  j jsonb; v_pay uuid;
BEGIN
  PERFORM pg_temp.good('booking.with_expense', pg_temp.rh_call(o, format('select public.save_booking(%L::jsonb, NULL, %L::jsonb, %L::uuid)',
    jsonb_build_object('trip_id', t, 'title', 'Rehearsal hotel', 'status', 'paid', 'amount', 40, 'currency', 'GBP'),
    jsonb_build_object('id', gen_random_uuid(), 'expense', jsonb_build_object('paid_by', p, 'amount', 40, 'currency', 'GBP', 'description', 'Rehearsal hotel', 'payment_date', '2026-12-20', 'category', 'accommodation'),
      'splits', jsonb_build_array(jsonb_build_object('user_id', p, 'amount', 20, 'split_type', 'equal'), jsonb_build_object('user_id', b, 'amount', 20, 'split_type', 'equal'))), gen_random_uuid())));
  j := pg_temp.good('pay.record', pg_temp.rh_call(b, format('select public.record_payment(%L::uuid, %L::uuid, 5, NULL, %L::uuid)', t, p, gen_random_uuid())));
  v_pay := (j ->> 'id')::uuid;
  PERFORM pg_temp.good('pay.dispute', pg_temp.rh_call(p, format('select public.dispute_payment(%L::uuid)', v_pay)));
  j := pg_temp.rh_call(b, format('select public.set_payment_status(%L::uuid, %L, %L)', v_pay, 'marked_paid', 'confirmed'));
  PERFORM pg_temp.rh_rec('pay.payer_cannot_confirm', NOT (j ->> 'ok')::boolean AND (j ->> 'hint' = 'not_allowed' OR (j ->> 'code' = 'P0001' AND starts_with(j ->> 'msg', 'Payer may only mark')))   -- the words of 20261230140200, or the older ones
    AND (SELECT status::text = 'marked_paid' FROM public.settlements WHERE id = v_pay), j::text);
  PERFORM pg_temp.good('pay.confirm', pg_temp.rh_call(p, format('select public.set_payment_status(%L::uuid, %L, %L)', v_pay, 'marked_paid', 'confirmed')));
  -- the same payment again: a screen that asks first is refused and nothing is written; a tab open on today's front end (nine named arguments) is not asked and writes, as today
  PERFORM pg_temp.bad('pay.asked_first', pg_temp.rh_call(b, format('select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 5, p_note => NULL, p_client_id => %L::uuid, p_from_user => %L::uuid, p_method => %L, p_paid_on => NULL, p_confirm_over => true, p_ask_duplicate => true)', t, p, gen_random_uuid(), b, 'Cash')), 'possible_duplicate');
  PERFORM pg_temp.rh_rec('pay.asked_first_wrote_nothing', (SELECT count(*) = 1 FROM public.settlements WHERE trip_id = t AND from_user_id = b AND to_user_id = p AND amount = 5));
  PERFORM pg_temp.good('pay.old_client_from_payer', pg_temp.rh_call(b, format('select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 5, p_note => NULL, p_client_id => %L::uuid, p_from_user => %L::uuid, p_method => %L, p_paid_on => NULL, p_confirm_over => true)', t, p, gen_random_uuid(), b, 'Cash')));
  PERFORM pg_temp.good('pay.old_client_from_receiver', pg_temp.rh_call(p, format('select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 5, p_note => NULL, p_client_id => %L::uuid, p_from_user => %L::uuid, p_method => %L, p_paid_on => NULL, p_confirm_over => true)', t, p, gen_random_uuid(), b, 'Cash')));
  PERFORM pg_temp.rh_rec('pay.old_client_both_written', (SELECT count(*) = 3 FROM public.settlements WHERE trip_id = t AND from_user_id = b AND to_user_id = p AND amount = 5));
  PERFORM pg_temp.rh_rec('pay.one_signature', (SELECT count(*) = 1 FROM pg_proc WHERE proname = 'record_payment' AND pronamespace = 'public'::regnamespace));
  PERFORM pg_temp.rh_rec('pay.anon_cannot', NOT has_function_privilege('anon', 'public.record_payment(uuid,uuid,numeric,text,uuid,uuid,text,date,boolean,boolean)', 'EXECUTE'));
  PERFORM pg_temp.good('carry.add', pg_temp.rh_call(o, format('select to_jsonb(public.add_settlement_carryover(%L::uuid, %L::uuid, %L::uuid, %L::uuid, 4, %L))', t, pg_temp.u('src'), b, p, 'GBP')));
  UPDATE public.trips SET settlement_snapshot = '{}'::jsonb WHERE id = t;
  PERFORM pg_temp.bad('frozen.delete', pg_temp.rh_call(p, format('select public.delete_expense(%L::uuid)', e1)), 'frozen');
  PERFORM pg_temp.bad('frozen.carry', pg_temp.rh_call(o, format('select to_jsonb(public.add_settlement_carryover(%L::uuid, %L::uuid, %L::uuid, %L::uuid, 1, %L))', t, pg_temp.u('src'), d, p, 'GBP')), 'frozen');
  PERFORM pg_temp.good('frozen.words', pg_temp.rh_call(b, format('select public.save_expense(%L::jsonb, NULL, %L::uuid, %L::timestamptz)', '{"description":"Frozen fix"}', e1, pg_temp.stamp(e1))));
  UPDATE public.trips SET settlement_snapshot = NULL WHERE id = t;
  j := pg_temp.good('read.declined', pg_temp.rh_call(d, format('select to_jsonb(count(*)) from public.expenses where trip_id = %L', t)));
  PERFORM pg_temp.rh_rec('read.declined_sees', (j #>> '{}')::int > 0);
  j := pg_temp.good('read.removed', pg_temp.rh_call(r, format('select to_jsonb(count(*)) from public.expenses where trip_id = %L', t)));
  PERFORM pg_temp.rh_rec('read.removed_sees_none', (j #>> '{}')::int = 0);
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.rh_rec('payments', false, SQLSTATE || ' ' || SQLERRM);
END
$rh$;

-- ===== direct writes: refused after part B; still allowed (and counted) after part A alone =====
DO $rh$
DECLARE
  t uuid := pg_temp.u('trip'); o uuid := pg_temp.u('o'); b uuid := pg_temp.u('b'); d uuid := pg_temp.u('d'); r uuid := pg_temp.u('r');
  v_locked boolean := to_regprocedure('public.refuse_direct_money_write()') IS NOT NULL;
  v_tab text; v_u uuid; v_n bigint;
BEGIN
  IF NOT v_locked THEN
    SELECT count(*) INTO v_n FROM public.client_direct_writes;
    PERFORM pg_temp.good('partA.old_tab_still_writes', pg_temp.rh_call(b, format('update public.expenses set description = %L where id = %L', 'Old tab', pg_temp.u('e1'))));
    PERFORM pg_temp.rh_rec('partA.counted', (SELECT count(*) > v_n FROM public.client_direct_writes)
      AND (SELECT description FROM public.expenses WHERE id = pg_temp.u('e1')) = 'Old tab');
    RETURN;
  END IF;
  FOREACH v_tab IN ARRAY ARRAY['expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'settlement_carryovers'] LOOP
    FOREACH v_u IN ARRAY ARRAY[o, b] LOOP
      PERFORM pg_temp.bad('lock.insert.' || v_tab, pg_temp.rh_call(v_u, format('insert into public.%I default values', v_tab)), 'reload');
      PERFORM pg_temp.bad('lock.update.' || v_tab, pg_temp.rh_call(v_u, format('update public.%I set id = id', v_tab)), 'reload');
      PERFORM pg_temp.bad('lock.delete.' || v_tab, pg_temp.rh_call(v_u, format('delete from public.%I', v_tab)), 'reload');
    END LOOP;
    PERFORM pg_temp.rh_rec('lock.nopolicy.' || v_tab, NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tab AND cmd <> 'SELECT'));
  END LOOP;
  PERFORM pg_temp.good('lock.service_role_writes', pg_temp.rh_call(NULL, format('update public.expenses set description = description where trip_id = %L', t), 'service_role'));
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.rh_rec('lockdown', false, SQLSTATE || ' ' || SQLERRM);
END
$rh$;

DO $rh$
DECLARE
  v_n integer; v_bad integer; v_text text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT ok) INTO v_n, v_bad FROM _rehearsal;
  SELECT string_agg(step || ': ' || coalesce(detail, ''), ' | ') INTO v_text FROM (SELECT step, detail FROM _rehearsal WHERE NOT ok LIMIT 20) f;
  RAISE EXCEPTION 'REHEARSAL % [% steps, % failed]%', CASE WHEN v_bad = 0 AND v_n >= 106 THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$rh$;
ROLLBACK;
