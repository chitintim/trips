-- ROUND 4 WRITE PROBE: what round 4 touches outside payments, as the site that is live before it (43c61163) does it: the same functions and table writes, the same
-- arguments, the same roles. Payments are payment_write_probe.sql; everything else that site's predecessors wrote is third_release_write_probe.sql.
-- Run all three (SQL editor, not the read-only CLI) BEFORE the first round-4 migration and AFTER each one. It ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK:
-- nothing is kept, nothing is sent. PASS is "PROBE PASS (n steps, 0 failed)", with the same n every time.
--
-- WHAT EACH STEP EXPECTS follows the database it runs on, read from the database itself (not from a list of migrations):
--   090000 the creator column grants nothing; 100000 site admins delete bookings too; 100300 an amount with more decimals than its currency has is refused, not rounded.
--   A call still allowed must succeed and leave what was asked. A refused call must be refused with the exact sentence given here (the old page shows it as it is),
--   and write nothing.
-- Steps named rule.* are about the rule itself and stand for no screen.
--
-- NEEDS 20261223150000 (the money functions that site calls), which live has.
-- It uses trips of its own, a site admin (on the main one as an ordinary participant) and three other users. No names or ids are printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _probe (n int GENERATED ALWAYS AS IDENTITY, step text, ok boolean, detail text) ON COMMIT DROP;
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v FROM _ids WHERE k = p_k $f$;

-- one statement, as the person p_as ('adm' the site admin, 'org', 'mem', 'maker'; 'svc' the service role; all with row security on).
-- p_says NULL = must succeed; otherwise refused with exactly this sentence. p_rows: how many rows it must touch or answer with.
CREATE FUNCTION pg_temp.p(p_step text, p_as text, p_sql text, p_says text DEFAULT NULL, p_rows int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_uid uuid := pg_temp.id(p_as);
  v_role text := CASE WHEN p_as = 'svc' THEN 'service_role' ELSE 'authenticated' END;
  v_err text; v_n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_strip_nulls(json_build_object('sub', v_uid, 'role', v_role))::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', v_role, true);
  BEGIN
    IF p_as = 'svc' THEN SET LOCAL ROLE service_role; ELSE SET LOCAL ROLE authenticated; END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    v_err := SQLERRM;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  INSERT INTO _probe (step, ok, detail) VALUES (p_step,
    CASE WHEN p_says IS NULL THEN v_err IS NULL AND (p_rows IS NULL OR v_n = p_rows) ELSE coalesce(v_err = p_says, false) END,
    CASE WHEN p_says IS NOT NULL THEN 'said: ' || coalesce(left(v_err, 160), 'nothing, it was allowed')
         ELSE coalesce(left(v_err, 160), CASE WHEN p_rows IS NOT NULL AND v_n <> p_rows THEN 'rows ' || v_n || ', expected ' || p_rows ELSE '' END) END);
END
$f$;

-- what a write left behind (looked at by the owner)
CREATE FUNCTION pg_temp.chk(p_step text, p_condition text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v boolean;
BEGIN
  EXECUTE 'select ' || p_condition INTO v;
  INSERT INTO _probe (step, ok, detail) VALUES (p_step, v IS TRUE, CASE WHEN v IS TRUE THEN '' ELSE 'the write did not leave what it should' END);
END
$f$;

DO $$
DECLARE
  -- which rules are on this database
  v_maker boolean := position('created_by' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.settlement_assert_can_manage(uuid,uuid)'::regprocedure)) = 0;          -- 090000
  v_del boolean := EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings' AND policyname = 'Trip managers can delete bookings');   -- 100000
  v_dec boolean := to_regprocedure('public.guard_booking_amount()') IS NOT NULL;                                                                                    -- 100300
  -- the sentences of 100300
  c_two constant text := 'GBP amounts can be saved with at most 2 decimal places, so that amount cannot be saved as it is.';
  c_yen constant text := 'JPY amounts have no decimal places, so that amount cannot be saved as it is.';
  t uuid := gen_random_uuid(); src uuid := gen_random_uuid(); gone uuid := gen_random_uuid(); d date := current_date + 30;
  org uuid; mem uuid; maker uuid; adm uuid;
  e uuid := gen_random_uuid(); u record; i int := 0; k text;
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); b3 uuid := gen_random_uuid(); b4 uuid := gen_random_uuid(); b5 uuid := gen_random_uuid(); b6 uuid := gen_random_uuid();
  ev uuid := gen_random_uuid(); x1 uuid := gen_random_uuid(); x2 uuid := gen_random_uuid();
  q uuid := gen_random_uuid(); qa uuid := gen_random_uuid(); o1 uuid; o2 uuid; o3 uuid := gen_random_uuid(); a1 uuid; a2 uuid;
  -- save_booking and mark_booked with the named arguments that site sends
  sb text := 'select public.save_booking(p_booking => %L::jsonb, p_event => %L::jsonb, p_expense => %L::jsonb, p_client_id => %L::uuid, p_expected_updated_at => %L::timestamptz, p_options => %L::jsonb)';
  mb text := 'select public.mark_booked(p_option_id => %L::uuid, p_booking => %L::jsonb)';
  stamp text := 'select updated_at from public.bookings where id = %L';
  v_at timestamptz; j jsonb;
BEGIN
  INSERT INTO _ids SELECT 'adm', id FROM public.users WHERE role::text = 'admin' ORDER BY id LIMIT 1;
  FOR u IN SELECT x.id FROM public.users x WHERE x.role::text <> 'admin' AND (to_jsonb(x) ->> 'deleted_at') IS NULL ORDER BY x.id LIMIT 3 LOOP
    i := i + 1;
    INSERT INTO _ids VALUES ((ARRAY['org', 'mem', 'maker'])[i], u.id);
  END LOOP;
  IF pg_temp.id('adm') IS NULL OR i < 3 THEN
    RAISE EXCEPTION 'PROBE FAIL [setup: need a site admin and three other users]';
  END IF;
  org := pg_temp.id('org'); mem := pg_temp.id('mem'); maker := pg_temp.id('maker'); adm := pg_temp.id('adm');

  -- the main trip: its maker has stepped down. A finished one where the member owes the organiser. One whose maker is no longer on it at all.
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date, base_currency) VALUES
    (t, 'probe round 4', 'x', maker, d, d + 1, 'GBP'), (src, 'probe owed', 'x', org, current_date - 10, current_date - 9, 'GBP'), (gone, 'probe left', 'x', maker, d, d + 1, 'GBP');
  FOREACH k IN ARRAY ARRAY['org', 'mem', 'maker', 'adm'] LOOP
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (t, pg_temp.id(k), CASE WHEN k = 'org' THEN 'organizer' ELSE 'participant' END::public.participant_role)
      ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  END LOOP;
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (src, org, 'organizer'), (src, mem, 'participant'), (gone, org, 'organizer')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  DELETE FROM public.trip_participants WHERE trip_id = gone AND user_id = maker;
  INSERT INTO public.expenses (id, trip_id, paid_by, amount, currency, description) VALUES (e, src, org, 5, 'GBP', 'probe');
  INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (e, mem, 5);

  -- ===== the booking sheet: a booking with its amount, plan entry and expense in one call =====
  PERFORM pg_temp.p('old.booking.add_with_amount_and_expense', 'org', format(sb,
    jsonb_build_object('trip_id', t, 'title', 'probe stay', 'vendor', null, 'confirmation_ref', null, 'amount', 120.5, 'currency', 'GBP', 'booking_date', d, 'cancellation_deadline', null, 'refundable', false, 'status', 'reserved', 'notes', null, 'place_id', null, 'option_id', null),
    jsonb_build_object('id', ev, 'title', 'probe stay', 'event_date', d, 'location', null, 'place_id', null, 'description', null),
    jsonb_build_object('id', x1, 'expense', jsonb_build_object('description', 'probe stay', 'amount', 120.5, 'currency', 'GBP', 'paid_by', org, 'payment_date', d, 'category', 'other', 'participant_ids', jsonb_build_array(org, mem), 'place_id', null, 'vendor_name', null),
      'splits', jsonb_build_array(jsonb_build_object('user_id', org, 'amount', 60.25, 'split_type', 'equal'), jsonb_build_object('user_id', mem, 'amount', 60.25, 'split_type', 'equal'))),
    b1, NULL, NULL));
  PERFORM pg_temp.chk('old.booking.add_with_amount_and_expense.stored', format('exists (select 1 from public.bookings b join public.expenses x on x.id = b.expense_id where b.id = %L and b.amount::text = ''120.50'' and x.id = %L and x.amount = 120.5 and b.timeline_event_id = %L)', b1, x1, ev));
  EXECUTE format(stamp, b1) INTO v_at;
  PERFORM pg_temp.p('old.booking.edit_amount', 'org', format(sb, jsonb_build_object('title', 'probe stay', 'amount', 130, 'currency', 'GBP'), NULL, NULL, b1, v_at, NULL));
  PERFORM pg_temp.chk('old.booking.edit_amount.stored', format('(select amount::text from public.bookings where id = %L) = ''130.00''', b1));

  PERFORM pg_temp.p('old.booking.add_amount_too_fine', 'org', format(sb, jsonb_build_object('trip_id', t, 'title', 'probe fine', 'amount', 12.505, 'currency', 'GBP', 'status', 'reserved'), NULL, NULL, b2, NULL, NULL),
    CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.booking.add_amount_too_fine.left', format('(select amount::text from public.bookings where id = %L) is not distinct from %L', b2, CASE WHEN v_dec THEN NULL ELSE '12.51' END));
  PERFORM pg_temp.p('old.booking.add_yen_with_a_fraction', 'org', format(sb, jsonb_build_object('trip_id', t, 'title', 'probe yen', 'amount', 1000.5, 'currency', 'JPY', 'status', 'reserved'), NULL, NULL, b3, NULL, NULL),
    CASE WHEN v_dec THEN c_yen END);
  PERFORM pg_temp.chk('old.booking.add_yen_with_a_fraction.left', format('(select amount::text from public.bookings where id = %L) is not distinct from %L', b3, CASE WHEN v_dec THEN NULL ELSE '1000.50' END));
  EXECUTE format(stamp, b1) INTO v_at;
  PERFORM pg_temp.p('old.booking.edit_amount_too_fine', 'org', format(sb, jsonb_build_object('title', 'probe stay', 'amount', 130.005, 'currency', 'GBP'), NULL, NULL, b1, v_at, NULL), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.booking.edit_amount_too_fine.left', format('(select amount::text from public.bookings where id = %L) = %L', b1, CASE WHEN v_dec THEN '130.00' ELSE '130.01' END));

  -- "Log as an expense" on a booking that has none, then cancelling it and taking the expense and the plan entry with it
  PERFORM pg_temp.p('old.booking.add_without_expense', 'org', format(sb, jsonb_build_object('trip_id', t, 'title', 'probe car', 'amount', 40, 'currency', 'GBP', 'status', 'paid'), NULL, NULL, b4, NULL, NULL));
  EXECUTE format(stamp, b4) INTO v_at;
  PERFORM pg_temp.p('old.booking.log_as_expense', 'org', format(sb, jsonb_build_object('title', 'probe car', 'amount', 40, 'currency', 'GBP'), NULL,
    jsonb_build_object('id', x2, 'expense', jsonb_build_object('description', 'probe car', 'amount', 40, 'currency', 'GBP', 'paid_by', org, 'payment_date', current_date, 'category', 'other', 'participant_ids', jsonb_build_array(org, mem), 'place_id', null, 'vendor_name', null),
      'splits', jsonb_build_array(jsonb_build_object('user_id', org, 'amount', 20, 'split_type', 'equal'), jsonb_build_object('user_id', mem, 'amount', 20, 'split_type', 'equal'))),
    b4, v_at, NULL));
  PERFORM pg_temp.chk('old.booking.log_as_expense.stored', format('(select expense_id from public.bookings where id = %L) = %L', b4, x2));
  EXECUTE format(stamp, b4) INTO v_at;
  PERFORM pg_temp.p('old.booking.cancel_and_remove_expense', 'org', format(sb, jsonb_build_object('title', 'probe car', 'status', 'cancelled'), NULL, NULL, b4, v_at, jsonb_build_object('remove_expense', true, 'remove_event', false)));
  PERFORM pg_temp.chk('old.booking.cancel_and_remove_expense.stored', format('(select status = ''cancelled'' and expense_id is null from public.bookings where id = %L) and not exists (select 1 from public.expenses where id = %L)', b4, x2));

  -- the assistant's booking suggestion is written straight into the table
  PERFORM pg_temp.p('old.booking.suggestion_with_amount', 'org', format('insert into public.bookings (id, trip_id, booked_by, option_id, title, vendor, confirmation_ref, amount, currency, booking_date, cancellation_deadline, status) values (%L, %L, %L, null, ''probe draft'', null, null, 55.25, ''GBP'', %L, null, ''reserved'') returning id', b5, t, org, d), NULL, 1);
  PERFORM pg_temp.p('old.booking.suggestion_amount_too_fine', 'org', format('insert into public.bookings (id, trip_id, booked_by, title, amount, currency, status) values (%L, %L, %L, ''probe draft 2'', 55.255, ''GBP'', ''reserved'') returning id', b6, t, org), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.booking.suggestion_amount_too_fine.left', format('(select count(*) from public.bookings where id = %L) = %s', b6, CASE WHEN v_dec THEN 0 ELSE 1 END));

  -- ===== "delete this booking": the only delete the old site has (an assistant suggestion, or its Undo). No row touched = it says the item is gone =====
  PERFORM pg_temp.p('old.booking.delete.participant', 'mem', format('delete from public.bookings where id = %L and trip_id = %L returning id', b5, t), NULL, 0);
  PERFORM pg_temp.p('old.booking.delete.maker', 'maker', format('delete from public.bookings where id = %L and trip_id = %L returning id', b5, t), NULL, 0);
  PERFORM pg_temp.p('old.booking.delete.site_admin', 'adm', format('delete from public.bookings where id = %L and trip_id = %L returning id', b5, t), NULL, CASE WHEN v_del THEN 1 ELSE 0 END);
  PERFORM pg_temp.p('old.booking.delete.organiser', 'org', format('delete from public.bookings where id = %L and trip_id = %L returning id', b1, t), NULL, 1);
  PERFORM pg_temp.chk('old.booking.delete.organiser.stored', format('not exists (select 1 from public.bookings where id = %L) and exists (select 1 from public.expenses where id = %L)', b1, x1));

  -- ===== a question, its options and their prices =====
  PERFORM pg_temp.p('old.question.add_with_price', 'org', format('select public.save_question(p_section => %L::jsonb, p_options => %L::jsonb, p_client_id => %L::uuid, p_expected_updated_at => null)',
    jsonb_build_object('trip_id', t, 'section_type', 'activities', 'title', 'probe where', 'status', 'not_started', 'voting_method', 'single', 'allow_multiple_selections', false),
    jsonb_build_array(jsonb_build_object('title', 'probe a', 'price', 25.5, 'currency', 'GBP', 'price_type', 'per_person_fixed', 'order_index', 0), jsonb_build_object('title', 'probe b', 'price', null, 'currency', null, 'price_type', 'per_person_fixed', 'order_index', 1)), q));
  SELECT id INTO o1 FROM public.options WHERE section_id = q AND title = 'probe a';
  SELECT id INTO o2 FROM public.options WHERE section_id = q AND title = 'probe b';
  PERFORM pg_temp.p('old.question.add_with_price_too_fine', 'org', format('select public.save_question(p_section => %L::jsonb, p_options => %L::jsonb, p_client_id => %L::uuid, p_expected_updated_at => null)',
    jsonb_build_object('trip_id', t, 'section_type', 'activities', 'title', 'probe fine', 'voting_method', 'single'),
    '[{"title":"probe c","price":9.999,"currency":"GBP","price_type":"per_person_fixed","order_index":0}]'::jsonb, qa), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.question.add_with_price_too_fine.left', format('(select count(*) from public.planning_sections where id = %L) = %s', qa, CASE WHEN v_dec THEN 0 ELSE 1 END));
  PERFORM pg_temp.p('old.option.add_with_price', 'org', format('insert into public.options (id, section_id, title, description, price, currency, price_type, metadata, order_index) values (%L, %L, ''probe d'', null, 30, ''GBP'', ''total_split'', ''{}'', 2) returning id', o3, q), NULL, 1);
  PERFORM pg_temp.p('old.option.price_too_fine', 'org', format('update public.options set title = ''probe d'', price = 30.005, currency = ''GBP'' where id = %L returning id', o3), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.option.price_too_fine.left', format('(select price::text from public.options where id = %L) = %L', o3, CASE WHEN v_dec THEN '30.00' ELSE '30.01' END));
  PERFORM pg_temp.p('old.option.price_change', 'org', format('update public.options set price = 31.5 where id = %L returning id', o3), NULL, 1);

  -- "Mark booked" on an option, with what was paid
  PERFORM pg_temp.p('old.mark_booked.amount_too_fine', 'org', format(mb, o3, jsonb_build_object('title', 'probe d', 'amount', 31.505, 'currency', 'GBP', 'status', 'paid')), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.mark_booked.amount_too_fine.left', format('(select count(*) from public.bookings where option_id = %L) = %s', o3, CASE WHEN v_dec THEN 0 ELSE 1 END));
  PERFORM pg_temp.p('old.mark_booked.with_amount', 'org', format(mb, o3, jsonb_build_object('title', 'probe d', 'vendor', 'probe', 'amount', 31.5, 'currency', 'GBP', 'booking_date', d, 'refundable', false, 'status', 'reserved')));
  PERFORM pg_temp.chk('old.mark_booked.with_amount.stored', format('(select count(*) from public.bookings where option_id = %L and amount = 31.5) = 1', o3));

  -- ===== the trip's rough cost, from the replies sheet and from the new-trip form =====
  PERFORM pg_temp.p('old.trip.rough_cost', 'org', format('update public.trips set confirmation_enabled = false, estimated_accommodation_cost = 450.75, accommodation_cost_currency = ''GBP'' where id = %L returning id', t), NULL, 1);
  PERFORM pg_temp.p('old.trip.rough_cost_too_fine', 'org', format('update public.trips set confirmation_enabled = false, estimated_accommodation_cost = 450.755, accommodation_cost_currency = ''GBP'' where id = %L returning id', t), CASE WHEN v_dec THEN c_two END);
  PERFORM pg_temp.chk('old.trip.rough_cost_too_fine.left', format('(select estimated_accommodation_cost::text from public.trips where id = %L) = %L', t, CASE WHEN v_dec THEN '450.75' ELSE '450.76' END));
  PERFORM pg_temp.p('old.trip.create_rough_cost_too_fine', 'org', format('select public.create_trip_v2(p_trip => %L::jsonb, p_date_poll => null, p_client_id => %L::uuid)',
    jsonb_build_object('name', 'probe new', 'location', 'x', 'start_date', d, 'end_date', d + 1, 'status', 'gathering_interest', 'is_public', false, 'estimated_accommodation_cost', 99.999, 'accommodation_cost_currency', 'GBP', 'time_zone', 'Europe/London'), b2 ), CASE WHEN v_dec THEN c_two END);

  -- ===== a balance brought over from the finished trip =====
  PERFORM pg_temp.p('old.carryover.add', 'org', format('select public.add_settlement_carryover(p_trip_id => %L::uuid, p_source_trip_id => %L::uuid, p_from_user_id => %L::uuid, p_to_user_id => %L::uuid, p_amount => 5, p_currency => ''GBP'')', t, src, mem, org));
  PERFORM pg_temp.p('old.carryover.again', 'org', format('select public.add_settlement_carryover(p_trip_id => %L::uuid, p_source_trip_id => %L::uuid, p_from_user_id => %L::uuid, p_to_user_id => %L::uuid, p_amount => 5, p_currency => ''GBP'')', t, src, mem, org));
  PERFORM pg_temp.chk('old.carryover.stored', format('(select count(*) from public.settlement_carryovers where trip_id = %L and source_trip_id = %L and amount = 5) = 1', t, src));

  -- ===== a question decided by hand, with the plan entry and the to-do =====
  PERFORM pg_temp.p('old.vote', 'mem', format('insert into public.option_votes (option_id, user_id) values (%L, %L) on conflict (option_id, user_id) do nothing', o1, mem));
  PERFORM pg_temp.p('old.decide.by_hand', 'org', format('select public.decide_question(p_section_id => %L::uuid, p_option_id => %L::uuid, p_put_on_plan => %L::jsonb, p_book_todo => %L::jsonb)', q, o1,
    jsonb_build_object('date', d, 'start_time', '10:00', 'end_time', '11:00', 'all_day', false), jsonb_build_object('title', 'Book: probe a', 'assigned_to', org, 'due_date', current_date + 7)));
  PERFORM pg_temp.chk('old.decide.by_hand.stored', format('(select status::text = ''completed'' and metadata ->> ''decided_option_id'' = %L from public.planning_sections where id = %L) and exists (select 1 from public.trip_timeline_events where source_option_id = %L)', o1, q, o1));

  -- ===== a question decided at its deadline by the scheduled job =====
  qa := gen_random_uuid();
  PERFORM pg_temp.p('old.question.add_for_the_job', 'org', format('select public.save_question(p_section => %L::jsonb, p_options => %L::jsonb, p_client_id => %L::uuid, p_expected_updated_at => null)',
    jsonb_build_object('trip_id', t, 'section_type', 'activities', 'title', 'probe when', 'status', 'not_started', 'voting_method', 'single'),
    '[{"title":"probe one","price_type":"per_person_fixed","order_index":0},{"title":"probe two","price_type":"per_person_fixed","order_index":1}]'::jsonb, qa));
  SELECT id INTO a1 FROM public.options WHERE section_id = qa AND title = 'probe one';
  FOREACH k IN ARRAY ARRAY['org', 'mem', 'maker', 'adm'] LOOP
    PERFORM pg_temp.p('old.vote.' || k, k, format('insert into public.option_votes (option_id, user_id) values (%L, %L) on conflict (option_id, user_id) do nothing', a1, pg_temp.id(k)));
  END LOOP;
  UPDATE public.planning_sections SET vote_deadline = now() - interval '1 minute' WHERE id = qa;
  UPDATE public.trips SET chase_settings = coalesce(chase_settings, '{}'::jsonb) || '{"auto_decide":true}' WHERE id = t;
  PERFORM set_config('app.r4_auto', '', true);
  PERFORM pg_temp.p('old.decide.by_the_job', 'svc', format('select set_config(''app.r4_auto'', public.auto_decide_question(p_section_id => %L::uuid)::text, true)', qa));
  PERFORM pg_temp.chk('old.decide.by_the_job.answer', format('nullif(current_setting(''app.r4_auto'', true), '''')::jsonb ->> ''option_id'' = %L', a1));
  PERFORM pg_temp.chk('old.decide.by_the_job.stored', format('(select status::text = ''completed'' and metadata ->> ''decided_option_id'' = %L from public.planning_sections where id = %L)', a1, qa));

  -- ===== the dashboard: what the old page reads from each card =====
  FOREACH k IN ARRAY ARRAY['org', 'mem', 'maker'] LOOP
    PERFORM set_config('app.r4_dash', '[]', true);
    PERFORM pg_temp.p('old.dashboard.' || k, k, 'select set_config(''app.r4_dash'', public.my_dashboard()::text, true)');
    SELECT x INTO j FROM jsonb_array_elements(current_setting('app.r4_dash')::jsonb) x WHERE x -> 'trip' ->> 'id' = t::text;
    INSERT INTO _probe (step, ok, detail) VALUES ('old.dashboard.' || k || '.card', coalesce(
      j -> 'trip' ->> 'name' = 'probe round 4' AND j -> 'trip' ->> 'start_date' = d::text AND (j ->> 'is_member')::boolean
      AND j ->> 'my_role' = CASE WHEN k = 'org' THEN 'organizer' ELSE 'participant' END AND (j ->> 'participant_count')::int = 4
      AND jsonb_typeof(j -> 'going') = 'number' AND jsonb_typeof(j -> 'invited') = 'number' AND jsonb_typeof(j -> 'attention') = 'number' AND j ? 'capacity', false),
      coalesce(left((j - 'trip' - 'attention_items')::text, 160), 'no card'));
  END LOOP;
  -- the maker of a private trip they are no longer on
  SELECT x INTO j FROM jsonb_array_elements(current_setting('app.r4_dash')::jsonb) x WHERE x -> 'trip' ->> 'id' = gone::text;
  INSERT INTO _probe (step, ok, detail) VALUES ('rule.dashboard.maker_off_the_trip', (j IS NULL) = v_maker, CASE WHEN (j IS NULL) = v_maker THEN '' WHEN j IS NULL THEN 'no card, expected one' ELSE 'card shown, expected none' END);
END
$$;

DO $$
DECLARE v_n int; v_bad int; v_text text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE ok IS NOT TRUE) INTO v_n, v_bad FROM _probe;
  SELECT string_agg(step || ': ' || detail, ' | ' ORDER BY n) INTO v_text FROM (SELECT n, step, detail FROM _probe WHERE NOT ok ORDER BY n LIMIT 25) f;
  RAISE EXCEPTION 'PROBE % (% steps, % failed)%', CASE WHEN v_bad = 0 AND v_n >= 59 THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$$;
ROLLBACK;
