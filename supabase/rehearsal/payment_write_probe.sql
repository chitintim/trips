-- PAYMENT WRITE PROBE: every payment write the site that is live before round 4 (43c61163) makes, as that site calls it (same function, same arguments, same role).
-- Run it with third_release_write_probe.sql (SQL editor, not the read-only CLI) BEFORE the first round-4 migration and AFTER each one. It ENDS WITH AN ERROR so that
-- EVERYTHING ROLLS BACK: nothing is kept, nothing is sent. PASS is "PROBE PASS (n steps, 0 failed)", with the same n every time.
--
-- WHAT EACH STEP EXPECTS follows the database it runs on, read from the functions themselves (not from a list of migrations):
--   090000 the creator column grants nothing; 140000 the payer no longer removes a confirmed payment; 140100 and 140200 who may set one back, and nobody confirms their
--   own payment, a site admin has an organiser's powers over it (on the trip or not), and nothing confirmed is set back while balances are frozen. A call still allowed must
--   succeed and leave the payment as asked. A refused call must be refused with the exact sentence given here, and change nothing.
-- WHAT THE OLD PAGE SHOWS for a refusal: the database's sentence, except (a) removing a payment: hint not_allowed, the page says "You can't remove this payment. Ask an
--   organiser."; (b) removing a duplicate: code 42501 with no hint, the page says "You don't have permission to do that. Ask an organiser if you think you should."
-- Steps named rule.* are calls no screen of that site makes; they pin the rule itself. rule.amount.* are direct table updates of an amount (no screen changes one): a site
-- admin has an organiser's powers and no more, so from 140200 nobody changes a confirmed amount. After the money lockdown every direct write is refused.
--
-- NEEDS 20261223150000 (the money functions that site calls), which live has.
-- It uses a trip of its own, a site admin (who is on it as an ordinary participant) and four other users. No names or ids are printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _probe (n int GENERATED ALWAYS AS IDENTITY, step text, ok boolean, detail text) ON COMMIT DROP;
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v FROM _ids WHERE k = p_k $f$;

-- one call, as the person p_as ('adm' the site admin, 'org', 'pay', 'rec', 'maker'; 'svc' the service role; all signed in with row security on).
-- p_says NULL = must succeed. Otherwise: refused with exactly this sentence, and with p_hint when given.
CREATE FUNCTION pg_temp.p(p_step text, p_as text, p_sql text, p_says text DEFAULT NULL, p_hint text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_uid uuid := pg_temp.id(p_as);
  v_role text := CASE WHEN p_as = 'svc' THEN 'service_role' ELSE 'authenticated' END;
  v_hint text; v_err text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_strip_nulls(json_build_object('sub', v_uid, 'role', v_role))::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', v_role, true);
  BEGIN
    IF p_as = 'svc' THEN SET LOCAL ROLE service_role; ELSE SET LOCAL ROLE authenticated; END IF;
    EXECUTE p_sql;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    v_err := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  INSERT INTO _probe (step, ok, detail) VALUES (p_step,
    CASE WHEN p_says IS NULL THEN v_err IS NULL ELSE coalesce(v_err = p_says AND (p_hint IS NULL OR v_hint = p_hint), false) END,
    CASE WHEN p_says IS NULL THEN coalesce(left(v_err, 120), '') ELSE 'said: ' || coalesce(left(v_err, 120), 'nothing, it was allowed') || coalesce(' [' || nullif(v_hint, '') || ']', '') END);
END
$f$;

-- a payment as it stands before a step (written by the owner, past row security); p_by wrote it, p_hand = with "Record a payment"
CREATE FUNCTION pg_temp.row(p_k text, p_from text, p_to text, p_status text, p_amount numeric, p_by text, p_hand boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.settlements (id, trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, recorded_adhoc)
  VALUES (v, pg_temp.id('trip'), pg_temp.id(p_from), pg_temp.id(p_to), p_amount, 'GBP', p_status, now(), pg_temp.id(p_by), p_hand);
  INSERT INTO _ids VALUES (p_k, v);
  RETURN v;
END
$f$;

-- what is left of a payment: its status ('gone' when there is no row)
CREATE FUNCTION pg_temp.left_as(p_step text, p_k text, p_status text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  SELECT coalesce((SELECT s.status::text FROM public.settlements s WHERE s.id = pg_temp.id(p_k)), 'gone') INTO v;
  INSERT INTO _probe (step, ok, detail) VALUES (p_step || '.left', v = p_status, CASE WHEN v = p_status THEN '' ELSE 'left as ' || v || ', expected ' || p_status END);
END
$f$;

-- set_payment_status exactly as that site calls it (four named arguments), and what must be left
CREATE FUNCTION pg_temp.st(p_step text, p_as text, p_k text, p_from text, p_to text, p_says text DEFAULT NULL, p_details jsonb DEFAULT '{}') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM pg_temp.p(p_step, p_as, format('select public.set_payment_status(p_settlement_id => %L::uuid, p_from => %L, p_to => %L, p_details => %L::jsonb)', pg_temp.id(p_k), p_from, p_to, p_details), p_says);
  PERFORM pg_temp.left_as(p_step, p_k, CASE WHEN p_says IS NULL THEN p_to ELSE p_from END);
END
$f$;

-- a direct table update of a payment's amount, as the client library sends it, and the amount left. p_left = what must be there afterwards: the new figure where the
-- write is taken, the old one where it is refused (p_says) or where row security lets it touch no row.
CREATE FUNCTION pg_temp.amt(p_step text, p_as text, p_k text, p_new numeric, p_left numeric, p_says text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v numeric;
BEGIN
  PERFORM pg_temp.p(p_step, p_as, format('update public.settlements set amount = %s where id = %L::uuid', p_new, pg_temp.id(p_k)), p_says);
  SELECT s.amount INTO v FROM public.settlements s WHERE s.id = pg_temp.id(p_k);
  INSERT INTO _probe (step, ok, detail) VALUES (p_step || '.left', v IS NOT DISTINCT FROM p_left, CASE WHEN v IS NOT DISTINCT FROM p_left THEN '' ELSE 'amount ' || coalesce(v::text, 'gone') || ', expected ' || p_left END);
END
$f$;

DO $$
DECLARE
  t uuid := gen_random_uuid();
  -- which rules are on this database
  v_maker boolean := position('created_by' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.settlement_assert_can_manage(uuid,uuid)'::regprocedure)) = 0;          -- 090000
  v_remove boolean := position('v_row.status = ''confirmed'' AND v_row.to_user_id = v_uid' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.delete_recorded_payment(uuid)'::regprocedure)) > 0;  -- 140000
  v_reopen boolean := position('can set it back' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.guard_settlement_party_update()'::regprocedure)) > 0;          -- 140100
  v_own boolean := position('somebody else has to confirm it' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.guard_settlement_party_update()'::regprocedure)) > 0;  -- 140200
  v_frozen boolean := position('a confirmed payment cannot be set back' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.guard_settlement_party_update()'::regprocedure)) > 0;  -- 140200
  v_locked boolean := EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.settlements'::regclass AND tgname = 'a_money_lockdown');          -- 223160000
  c_locked constant text := 'This copy of the app is out of date. Reload the page, then try again.';
  c_confirmed constant text := 'A confirmed payment can no longer be changed';
  c_flag constant text := 'A not-received flag can only be cleared by asking the receiver again from the app';
  c_frozen constant text := 'Balances are frozen, so a confirmed payment cannot be set back. To change it, an organiser first unfreezes balances in Settle up.';
  c_own constant text := 'You made this payment, so somebody else has to confirm it: the person who received it, or another organiser.';
  c_cannot constant text := 'You cannot change this payment. Ask an organiser.';
  c_payee constant text := 'Payee may only confirm a settlement already marked paid';
  c_payer constant text := 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
  c_back constant text := 'Only the person who received this payment or an organiser can set it back.';
  c_remove constant text := 'You cannot remove this payment. Ask an organiser.';
  -- the details the old site sends with "Mark paid"
  d_paid jsonb := jsonb_build_object('payment_method', 'Cash', 'notes', null, 'settled_at', now());
  rec10 text := 'select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => %s, p_note => null, p_client_id => %L::uuid, p_from_user => %L::uuid, p_method => ''Cash'', p_paid_on => current_date, p_confirm_over => true, p_ask_duplicate => true)';
  del text := 'select public.delete_recorded_payment(p_settlement_id => %L::uuid)';
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid();
  h1 text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  h2 text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  h3 text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  k text; u record; i int := 0;
BEGIN
  INSERT INTO _ids SELECT 'adm', id FROM public.users WHERE role::text = 'admin' ORDER BY id LIMIT 1;
  FOR u IN SELECT x.id FROM public.users x WHERE x.role::text <> 'admin' AND (to_jsonb(x) ->> 'deleted_at') IS NULL ORDER BY x.id LIMIT 4 LOOP
    i := i + 1;
    INSERT INTO _ids VALUES ((ARRAY['org', 'pay', 'rec', 'maker'])[i], u.id);
  END LOOP;
  IF pg_temp.id('adm') IS NULL OR i < 4 THEN
    RAISE EXCEPTION 'PROBE FAIL [setup: need a site admin and four other users]';
  END IF;
  INSERT INTO _ids VALUES ('trip', t);
  -- the maker made the trip and has since stepped down
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date, base_currency) VALUES (t, 'probe payments', 'x', pg_temp.id('maker'), current_date + 30, current_date + 31, 'GBP');
  FOREACH k IN ARRAY ARRAY['org', 'pay', 'rec', 'maker', 'adm'] LOOP
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (t, pg_temp.id(k), CASE WHEN k = 'org' THEN 'organizer' ELSE 'participant' END::public.participant_role)
      ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  END LOOP;

  -- ===== the two sides =====
  PERFORM pg_temp.row('a', 'pay', 'rec', 'suggested', 11, 'org');
  PERFORM pg_temp.st('old.payer.mark_paid', 'pay', 'a', 'suggested', 'marked_paid', NULL, d_paid);
  PERFORM pg_temp.p('old.receiver.not_arrived', 'rec', format('select public.dispute_payment(p_settlement_id => %L::uuid)', pg_temp.id('a')));
  PERFORM pg_temp.st('old.payer.take_back', 'pay', 'a', 'marked_paid', 'suggested');
  PERFORM pg_temp.st('old.payer.mark_paid_again', 'pay', 'a', 'suggested', 'marked_paid', NULL, d_paid);
  PERFORM pg_temp.st('old.receiver.confirm', 'rec', 'a', 'marked_paid', 'confirmed');
  -- set back to "waiting": no screen of the old site does it
  PERFORM pg_temp.st('rule.payer.set_back', 'pay', 'a', 'confirmed', 'marked_paid', CASE WHEN v_reopen THEN c_back ELSE c_payer END);
  PERFORM pg_temp.st('rule.receiver.set_back', 'rec', 'a', 'confirmed', 'marked_paid', CASE WHEN v_reopen THEN NULL ELSE c_payee END);

  -- ===== an organiser who is neither side, on their behalf =====
  PERFORM pg_temp.row('b', 'pay', 'rec', 'suggested', 12, 'org');
  PERFORM pg_temp.st('old.organiser.record_paid', 'org', 'b', 'suggested', 'marked_paid');
  PERFORM pg_temp.st('old.organiser.confirm_for_receiver', 'org', 'b', 'marked_paid', 'confirmed');
  PERFORM pg_temp.st('rule.organiser.set_back', 'org', 'b', 'confirmed', 'marked_paid');
  PERFORM pg_temp.row('c', 'pay', 'rec', 'suggested', 13, 'org');
  PERFORM pg_temp.st('old.organiser.paid_and_received', 'org', 'c', 'suggested', 'confirmed');

  -- ===== an organiser who is the payer: the old menu and "Mark everything as settled" offer to confirm their own =====
  PERFORM pg_temp.row('d', 'org', 'rec', 'suggested', 14, 'org');
  PERFORM pg_temp.st('old.organiser_payer.paid_and_received_own', 'org', 'd', 'suggested', 'confirmed', CASE WHEN v_own THEN c_own END);
  PERFORM pg_temp.row('e', 'org', 'rec', 'marked_paid', 15, 'org');
  PERFORM pg_temp.st('old.organiser_payer.confirm_own', 'org', 'e', 'marked_paid', 'confirmed', CASE WHEN v_own THEN c_own END);
  PERFORM pg_temp.row('f', 'org', 'rec', 'suggested', 16, 'org');
  PERFORM pg_temp.st('old.organiser_payer.mark_paid', 'org', 'f', 'suggested', 'marked_paid', NULL, d_paid);

  -- ===== "Mark everything as settled" (frozen balances; the old site sends no list figures) =====
  UPDATE public.trips SET settlement_snapshot = '{"transactions":[]}'::jsonb, settlement_snapshot_at = now() WHERE id = t;
  PERFORM pg_temp.row('s1', 'pay', 'rec', 'suggested', 17, 'org');
  PERFORM pg_temp.row('s2', 'pay', 'rec', 'marked_paid', 18, 'pay');
  PERFORM pg_temp.st('old.settle_all.to_pay', 'org', 's1', 'suggested', 'confirmed');
  PERFORM pg_temp.st('old.settle_all.waiting', 'org', 's2', 'marked_paid', 'confirmed');
  PERFORM pg_temp.st('old.settle_all.own', 'org', 'f', 'marked_paid', 'confirmed', CASE WHEN v_own THEN c_own END);
  -- while frozen, a confirmed payment is not set back, whoever asks
  PERFORM pg_temp.row('fz1', 'pay', 'rec', 'confirmed', 25, 'org');
  PERFORM pg_temp.st('rule.organiser.set_back_frozen', 'org', 'fz1', 'confirmed', 'marked_paid', CASE WHEN v_frozen THEN c_frozen END);
  PERFORM pg_temp.row('fz2', 'pay', 'rec', 'confirmed', 26, 'org');
  PERFORM pg_temp.st('rule.receiver.set_back_frozen', 'rec', 'fz2', 'confirmed', 'marked_paid', CASE WHEN v_frozen THEN c_frozen WHEN NOT v_reopen THEN c_payee END);
  -- the amount of a confirmed payment, while frozen, by the site admin who paid it
  PERFORM pg_temp.row('am0', 'adm', 'rec', 'confirmed', 40, 'org');
  PERFORM pg_temp.amt('rule.amount.admin_payer_confirmed_frozen', 'adm', 'am0', 400, 40, CASE WHEN v_locked THEN c_locked WHEN v_own THEN c_confirmed ELSE c_payer END);
  UPDATE public.trips SET settlement_snapshot = NULL, settlement_snapshot_at = NULL, settlement_snapshot_by = NULL WHERE id = t;

  -- ===== changing an amount by a direct update =====
  PERFORM pg_temp.row('am1', 'pay', 'rec', 'marked_paid', 41, 'pay');
  PERFORM pg_temp.amt('rule.amount.organiser_waiting', 'org', 'am1', 42, CASE WHEN v_locked THEN 41 ELSE 42 END, CASE WHEN v_locked THEN c_locked END);
  PERFORM pg_temp.row('am2', 'pay', 'rec', 'confirmed', 43, 'org');
  PERFORM pg_temp.amt('rule.amount.organiser_confirmed', 'org', 'am2', 430, 43, CASE WHEN v_locked THEN c_locked ELSE c_confirmed END);
  PERFORM pg_temp.amt('rule.amount.payer_confirmed', 'pay', 'am2', 430, 43, CASE WHEN v_locked THEN c_locked ELSE c_payer END);
  PERFORM pg_temp.amt('rule.amount.receiver_confirmed', 'rec', 'am2', 430, 43, CASE WHEN v_locked THEN c_locked ELSE c_payee END);
  -- before 140200 the direct-write rule does not let a site admin in, so the update touches no row
  PERFORM pg_temp.amt('rule.amount.admin_confirmed', 'adm', 'am2', 430, 43, CASE WHEN v_locked THEN c_locked WHEN v_own THEN c_confirmed END);
  PERFORM pg_temp.row('am3', 'org', 'rec', 'confirmed', 44, 'org');
  PERFORM pg_temp.amt('rule.amount.organiser_payer_confirmed', 'org', 'am3', 440, 44, CASE WHEN v_locked THEN c_locked ELSE c_confirmed END);
  PERFORM pg_temp.row('am4', 'adm', 'rec', 'confirmed', 45, 'org');
  PERFORM pg_temp.amt('rule.amount.admin_payer_confirmed', 'adm', 'am4', 450, 45, CASE WHEN v_locked THEN c_locked WHEN v_own THEN c_confirmed ELSE c_payer END);
  PERFORM pg_temp.row('am5', 'adm', 'rec', 'marked_paid', 46, 'org');
  PERFORM pg_temp.amt('rule.amount.admin_payer_waiting', 'adm', 'am5', 47, CASE WHEN v_own AND NOT v_locked THEN 47 ELSE 46 END, CASE WHEN v_locked THEN c_locked WHEN NOT v_own THEN c_flag END);

  -- ===== a site admin who is on the trip and does not organise it =====
  PERFORM pg_temp.row('g', 'pay', 'rec', 'marked_paid', 19, 'pay');
  PERFORM pg_temp.st('old.admin.confirm_for_receiver', 'adm', 'g', 'marked_paid', 'confirmed', CASE WHEN v_own THEN NULL ELSE c_cannot END);
  PERFORM pg_temp.row('h', 'adm', 'rec', 'marked_paid', 20, 'adm');
  PERFORM pg_temp.st('old.admin_payer.confirm_own', 'adm', 'h', 'marked_paid', 'confirmed', CASE WHEN v_own THEN c_own END);
  PERFORM pg_temp.row('i', 'pay', 'adm', 'suggested', 21, 'org');
  -- once a site admin has an organiser's powers, these two are allowed to one who is the receiver (each on a row of its own: the first moves it)
  PERFORM pg_temp.st('old.admin_receiver.record_paid', 'adm', 'i', 'suggested', 'marked_paid', CASE WHEN NOT v_own THEN c_payee END);
  PERFORM pg_temp.row('i2', 'pay', 'adm', 'suggested', 27, 'org');
  PERFORM pg_temp.st('old.admin_receiver.paid_and_received', 'adm', 'i2', 'suggested', 'confirmed', CASE WHEN NOT v_own THEN c_payee END);
  PERFORM pg_temp.row('j', 'pay', 'adm', 'marked_paid', 22, 'pay');
  PERFORM pg_temp.st('old.admin_receiver.confirm', 'adm', 'j', 'marked_paid', 'confirmed');

  -- ===== the maker who stepped down, on a payment they wrote in the last day (the old screen still offers it) =====
  PERFORM pg_temp.row('k', 'pay', 'rec', 'marked_paid', 23, 'maker');
  PERFORM pg_temp.st('old.maker.confirm_for_receiver', 'maker', 'k', 'marked_paid', 'confirmed',
    CASE WHEN v_own THEN c_cannot WHEN v_maker THEN 'Not permitted to update this settlement' END);
  PERFORM pg_temp.row('l', 'maker', 'rec', 'marked_paid', 24, 'maker');
  PERFORM pg_temp.st('old.maker.confirm_own', 'maker', 'l', 'marked_paid', 'confirmed', CASE WHEN v_own THEN c_own WHEN v_maker THEN c_payer END);

  -- ===== "Record a payment" =====
  PERFORM pg_temp.p('old.record.i_paid', 'pay', format(rec10, t, pg_temp.id('rec'), 31, c1, pg_temp.id('pay')));
  PERFORM pg_temp.p('old.record.paid_and_received', 'rec', format(rec10, t, pg_temp.id('rec'), 32, c2, pg_temp.id('pay')));
  INSERT INTO _ids SELECT 'r1', id FROM public.settlements WHERE client_id = c1;
  INSERT INTO _ids SELECT 'r2', id FROM public.settlements WHERE client_id = c2;
  PERFORM pg_temp.left_as('old.record.i_paid', 'r1', 'marked_paid');
  PERFORM pg_temp.left_as('old.record.paid_and_received', 'r2', 'confirmed');

  -- ===== removing one recorded by hand =====
  PERFORM pg_temp.p('old.remove.payer_waiting', 'pay', format(del, pg_temp.id('r1')));
  PERFORM pg_temp.left_as('old.remove.payer_waiting', 'r1', 'gone');
  PERFORM pg_temp.p('old.remove.receiver_who_recorded_it', 'rec', format(del, pg_temp.id('r2')));
  PERFORM pg_temp.left_as('old.remove.receiver_who_recorded_it', 'r2', 'gone');
  -- the old screen offers this to whoever wrote the row, for a day
  PERFORM pg_temp.row('m', 'pay', 'rec', 'confirmed', 33, 'pay', true);
  PERFORM pg_temp.p('old.remove.payer_confirmed', 'pay', format(del, pg_temp.id('m')), CASE WHEN v_remove THEN c_remove END, CASE WHEN v_remove THEN 'not_allowed' END);
  PERFORM pg_temp.left_as('old.remove.payer_confirmed', 'm', CASE WHEN v_remove THEN 'confirmed' ELSE 'gone' END);
  -- not offered by the old screen: the receiver removes one the payer recorded
  PERFORM pg_temp.row('n', 'pay', 'rec', 'confirmed', 34, 'pay', true);
  PERFORM pg_temp.p('rule.remove.receiver_confirmed', 'rec', format(del, pg_temp.id('n')), CASE WHEN v_remove THEN NULL ELSE c_remove END);
  PERFORM pg_temp.left_as('rule.remove.receiver_confirmed', 'n', CASE WHEN v_remove THEN 'gone' ELSE 'confirmed' END);
  PERFORM pg_temp.row('o', 'pay', 'rec', 'confirmed', 35, 'pay', true);
  PERFORM pg_temp.p('old.remove.organiser', 'org', format(del, pg_temp.id('o')));
  PERFORM pg_temp.left_as('old.remove.organiser', 'o', 'gone');
  PERFORM pg_temp.row('q', 'pay', 'rec', 'confirmed', 36, 'pay', true);
  PERFORM pg_temp.p('old.remove.admin', 'adm', format(del, pg_temp.id('q')));
  PERFORM pg_temp.left_as('old.remove.admin', 'q', 'gone');

  -- ===== removing a duplicate =====
  PERFORM pg_temp.row('u1', 'pay', 'rec', 'marked_paid', 37, 'pay');
  PERFORM pg_temp.row('u2', 'pay', 'rec', 'marked_paid', 37, 'pay');
  PERFORM pg_temp.row('u3', 'pay', 'rec', 'marked_paid', 37, 'pay');
  PERFORM pg_temp.p('old.duplicate.organiser', 'org', format('select public.remove_duplicate_settlement(p_settlement_id => %L::uuid)', pg_temp.id('u1')));
  PERFORM pg_temp.left_as('old.duplicate.organiser', 'u1', 'gone');
  PERFORM pg_temp.p('old.duplicate.maker', 'maker', format('select public.remove_duplicate_settlement(p_settlement_id => %L::uuid)', pg_temp.id('u2')),
    CASE WHEN v_maker THEN 'Only trip organizers and admins can manage settlements' END);
  PERFORM pg_temp.left_as('old.duplicate.maker', 'u2', CASE WHEN v_maker THEN 'marked_paid' ELSE 'gone' END);

  -- ===== the email link and "ask them again", which the old site reaches through its functions (service role) =====
  PERFORM pg_temp.row('v', 'pay', 'rec', 'marked_paid', 38, 'pay');
  PERFORM pg_temp.p('old.email.issue_link', 'svc', format('select public.issue_payment_confirm_token(%L::uuid, %L)', pg_temp.id('v'), h1));
  PERFORM pg_temp.p('old.email.not_arrived', 'svc', format('select public.dispute_payment_by_token(%L)', h1));
  PERFORM pg_temp.p('old.email.ask_again', 'svc', format('select public.clear_receipt_dispute(%L::uuid, %L)', pg_temp.id('v'), h2));
  PERFORM pg_temp.p('old.email.confirm', 'svc', format('select public.confirm_payment_by_token(%L)', h2));
  PERFORM pg_temp.left_as('old.email.confirm', 'v', 'confirmed');
  PERFORM pg_temp.row('w', 'org', 'rec', 'marked_paid', 39, 'org');
  PERFORM pg_temp.p('old.email.issue_link_organiser_payer', 'svc', format('select public.issue_payment_confirm_token(%L::uuid, %L)', pg_temp.id('w'), h3));
  PERFORM pg_temp.p('old.email.confirm_organiser_payer', 'svc', format('select public.confirm_payment_by_token(%L)', h3));
  PERFORM pg_temp.left_as('old.email.confirm_organiser_payer', 'w', 'confirmed');

  -- ===== a site admin who is not on the trip (last: the admin comes off it here) =====
  UPDATE public.trip_participants SET active = false WHERE trip_id = t AND user_id = pg_temp.id('adm');
  PERFORM pg_temp.row('x', 'pay', 'rec', 'confirmed', 28, 'org');
  PERFORM pg_temp.st('rule.admin_off_trip.set_back', 'adm', 'x', 'confirmed', 'marked_paid', CASE WHEN NOT v_own THEN c_cannot END);
  -- off the trip they read no payment row, so a filtered update touches nothing
  PERFORM pg_temp.row('am6', 'pay', 'rec', 'confirmed', 48, 'org');
  PERFORM pg_temp.amt('rule.amount.admin_off_trip_confirmed', 'adm', 'am6', 480, 48, CASE WHEN v_locked THEN c_locked END);
END
$$;

DO $$
DECLARE v_n int; v_bad int; v_text text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE ok IS NOT TRUE) INTO v_n, v_bad FROM _probe;
  SELECT string_agg(step || ': ' || detail, ' | ' ORDER BY n) INTO v_text FROM (SELECT n, step, detail FROM _probe WHERE NOT ok ORDER BY n LIMIT 25) f;
  RAISE EXCEPTION 'PROBE % (% steps, % failed)%', CASE WHEN v_bad = 0 AND v_n >= 101 THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$$;
ROLLBACK;
