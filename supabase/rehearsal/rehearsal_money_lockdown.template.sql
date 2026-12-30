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
@@MIGRATION_A@@
-- ===== END MIGRATION A =====
-- ===== BEGIN MIGRATION B (part B file: verbatim copy of supabase/migrations/20261223160000_money_lockdown.sql) =====
@@MIGRATION_B@@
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
  RAISE EXCEPTION 'REHEARSAL % [% steps, % failed]%', CASE WHEN v_bad = 0 AND v_n >= @@MIN_STEPS@@ THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$rh$;
ROLLBACK;
