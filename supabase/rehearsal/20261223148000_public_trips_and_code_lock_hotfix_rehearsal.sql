-- PUBLIC TRIPS AND CODE LOCK HOTFIX REHEARSAL (generated from supabase/rehearsal/rehearsal_public_hotfix.template.sql by scripts/build-rehearsal-public-hotfix.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223148000_public_trips_and_code_lock_hotfix.sql, makes six people and three trips inside the transaction, tries both attacks,
-- does what members, non-members and invitees must still be able to do, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS (n steps, 0 failed)" or "REHEARSAL FAIL (...)". No real person or trip is read or written; no email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223148000_public_trips_and_code_lock_hotfix.sql) =====
-- Security hotfix, two holes. Applies on top of 20261223147000; changes no data.
--
-- 1. PUBLIC TRIPS. "is_public" let ANY signed-in account read a trip's row, roster, bookings (references, amounts, notes), places, notes, activity and
--    to-dos, write a note on it, and carry a balance out of it. From here a public trip is, to somebody who is not on it, ONLY the card the dashboard
--    draws: id, name, location, start_date, end_date, status, time_zone, confirmation_enabled, confirmation_deadline, is_public, and two head
--    counts (going, participant_count), for trips that have not started yet. They read no table of it and write nothing. Members are unaffected.
--
-- 2. INVITE CODE LOCK. More than 30 failed tries AT A CODE in 15 minutes locked that code for everybody, and anybody (signed out) could make the
--    failures. From here the lock is on the CALLER: more than 30 failed tries in 15 minutes FROM ONE NETWORK ADDRESS (the address Cloudflare
--    reports; with no such header there is no lock, and the codes' 80 random bits are what stops guessing). log_invitation_attempt, which nothing
--    calls and which wrote "failures" on request, is closed to clients.
--    The invite-signup edge function has its own per-code bucket; that is a separate function deploy.
SET LOCAL lock_timeout = '5s';

-- only replace what this was written from
DO $pre$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.can_view_trip(uuid,uuid)', 'c8a5ce71d06d0bcbe2e32861761b2558', 'public-trips:20261223148000'),
    ('public.my_dashboard()', '67412c9d721dedd3b51d931650559fb7', 'public-trip-cards:20261223148000'),
    ('public.invitation_code_locked_out(text)', '00cd229f992e77b106e36ac1bb037a56', 'caller-lock:20261223148000'),
    ('public.log_invitation_probe(text,boolean,text)', 'ad153544e830ffceb703f2119beb67d0', 'caller-lock:20261223148000')
  ) AS x(f, m, marker)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure(r.f) AND (md5(p.prosrc) = r.m OR position(r.marker IN p.prosrc) > 0)) THEN
      RAISE EXCEPTION 'public and code lock hotfix: % is not the version this was written from; inspect it before applying. Nothing was changed.', r.f;
    END IF;
  END LOOP;
END
$pre$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. public trips
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  -- public-trips:20261223148000: "public" no longer opens a trip. See _public_trip_cards().
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is trip creator
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id
  ) OR EXISTS (
    -- User is an active trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id AND active
  );
$$;

-- The roster rule had its own "is public" branch. The site admin is asked through is_admin() (not by reading users here), so that the later users
-- column lockdown, which rewrites the rules that read users and knows the old text of this one, leaves it alone.
ALTER POLICY "View trip participants" ON public.trip_participants
  USING (public.is_admin((SELECT auth.uid())) OR user_id = auth.uid() OR public.is_trip_participant(trip_id, auth.uid()));

-- What the dashboard's "Other public trips" card shows, and nothing else. In my_dashboard()'s own element shape. Only the signed-in caller's own view:
-- it takes no argument.
CREATE OR REPLACE FUNCTION public._public_trip_cards()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'trip', jsonb_build_object('id', t.id, 'name', t.name, 'location', t.location, 'start_date', t.start_date, 'end_date', t.end_date, 'status', t.status,
          'time_zone', t.time_zone, 'confirmation_enabled', t.confirmation_enabled, 'confirmation_deadline', t.confirmation_deadline, 'is_public', true),
        'is_member', false, 'my_role', NULL, 'hidden', false,
        'going', c.going, 'invited', 0, 'participant_count', c.participant_count, 'capacity', NULL, 'attention', 0
      ) ORDER BY t.start_date DESC, t.id), '[]'::jsonb)
  FROM public.trips t
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS participant_count, (count(*) FILTER (WHERE tp.confirmation_status::text = 'confirmed'))::int AS going
    FROM public.trip_participants tp WHERE tp.trip_id = t.id AND tp.active
  ) c
  WHERE t.is_public
    AND public.is_active_user()
    AND t.start_date >= (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date
    AND NOT public.can_view_trip(t.id, auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.trip_participants x WHERE x.trip_id = t.id AND x.user_id = auth.uid() AND NOT x.active AND x.left_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public._public_trip_cards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._public_trip_cards() TO authenticated, service_role;

-- my_dashboard() as 20261223110000 left it, plus the cards: its own reads now see only the trips the caller is on.
CREATE OR REPLACE FUNCTION public.my_dashboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS (
    SELECT auth.uid() AS uid
  ),
  vis AS (
    SELECT t.id, (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date AS today
    FROM public.trips t
  ),
  cnt AS (
    SELECT tp.trip_id,
           count(*)::int AS participant_count,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'confirmed'))::int AS going,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'pending'))::int AS invited
    FROM public.trip_participants tp
    JOIN vis ON vis.id = tp.trip_id
    WHERE tp.active
    GROUP BY tp.trip_id
  ),
  mine AS (
    SELECT tp.trip_id, tp.role::text AS role, tp.confirmation_status::text AS cs, tp.hidden_at
    FROM public.trip_participants tp
    JOIN me ON tp.user_id = me.uid
    WHERE tp.active
  ),
  a_rsvp AS (
    SELECT t.id AS trip_id, 1 AS n
    FROM public.trips t
    JOIN mine m ON m.trip_id = t.id
    WHERE t.archived_at IS NULL
      AND t.confirmation_enabled IS TRUE
      AND (m.cs = 'pending' OR (m.cs = 'interested' AND t.confirmation_deadline IS NOT NULL))
      AND t.status::text NOT IN ('booked_awaiting_departure', 'trip_ongoing', 'trip_completed')
  ),
  b_questions AS (
    SELECT s.trip_id, count(*)::int AS n
    FROM public.planning_sections s
    JOIN public.trips t ON t.id = s.trip_id
    JOIN mine m ON m.trip_id = s.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND coalesce(s.metadata ->> 'ideas_bucket', '') <> 'true'
      AND s.status::text <> 'completed'
      AND t.status::text <> 'trip_completed'
      AND coalesce(m.cs, '') NOT IN ('declined', 'cancelled')
      AND (s.vote_deadline IS NULL OR s.vote_deadline > now())
      AND EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text <> 'cancelled')
      AND (coalesce(s.metadata ->> 'decision_shape', 'vote') = 'personal'
           OR NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text = 'booked'))
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.selections x ON x.option_id = o.id WHERE o.section_id = s.id AND x.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.option_votes v ON v.option_id = o.id WHERE o.section_id = s.id AND v.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = s.id AND qp.user_id = me.uid)
    GROUP BY s.trip_id
  ),
  c_payments AS (
    SELECT st.trip_id, count(*)::int AS n
    FROM public.settlements st
    JOIN public.trips t ON t.id = st.trip_id AND t.settlement_snapshot IS NOT NULL
    JOIN mine m ON m.trip_id = st.trip_id
    CROSS JOIN me
    WHERE (st.from_user_id = me.uid AND st.status = 'suggested' AND t.archived_at IS NULL)
       OR (st.to_user_id = me.uid AND st.status = 'marked_paid')
    GROUP BY st.trip_id
  ),
  d_receipts AS (
    SELECT e.trip_id, count(*)::int AS n
    FROM public.expenses e
    JOIN mine m ON m.trip_id = e.trip_id
    JOIN public.trips t ON t.id = e.trip_id AND t.archived_at IS NULL
    CROSS JOIN me
    WHERE e.ai_parsed IS TRUE
      AND e.status IS NOT NULL
      AND e.status::text <> 'allocated'
      AND e.claims_sent_at IS NOT NULL
      AND e.claims_closed_at IS NULL
      AND (e.claim_deadline IS NULL OR e.claim_deadline > now())
      AND e.paid_by <> me.uid
      AND (e.participant_ids IS NULL OR cardinality(e.participant_ids) = 0 OR me.uid = ANY (e.participant_ids))
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = e.id AND c.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = e.id AND r.user_id = me.uid)
    GROUP BY e.trip_id
  ),
  e_todos AS (
    SELECT a.trip_id, count(*)::int AS n
    FROM public.trip_actions a
    JOIN public.trips t ON t.id = a.trip_id
    JOIN vis ON vis.id = a.trip_id
    JOIN mine m ON m.trip_id = a.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND a.assigned_to = me.uid
      AND a.completed_at IS NULL
      AND CASE WHEN a.deadline_kind = 'before_trip' THEN t.start_date < vis.today ELSE a.due_date < vis.today END
    GROUP BY a.trip_id
  ),
  attn AS (
    SELECT trip_id, sum(n)::int AS n
    FROM (
      SELECT trip_id, n FROM a_rsvp
      UNION ALL SELECT trip_id, n FROM b_questions
      UNION ALL SELECT trip_id, n FROM c_payments
      UNION ALL SELECT trip_id, n FROM d_receipts
      UNION ALL SELECT trip_id, n FROM e_todos
    ) u
    GROUP BY trip_id
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'trip', to_jsonb(t),
        'is_member', (m.trip_id IS NOT NULL),
        'my_role', m.role,
        'hidden', (m.hidden_at IS NOT NULL),
        'going', coalesce(c.going, 0),
        'invited', coalesce(c.invited, 0),
        'participant_count', coalesce(c.participant_count, 0),
        'capacity', t.capacity_limit,
        'attention', CASE WHEN m.trip_id IS NULL OR m.hidden_at IS NOT NULL THEN 0 ELSE coalesce(attn.n, 0) END
      )
      ORDER BY t.start_date DESC, t.id
    ),
    '[]'::jsonb
  ) || public._public_trip_cards()   -- public-trip-cards:20261223148000 (public trips I am not on: the card only)
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
  -- a trip I left is gone from my list even when I made it (the creator can still open the row); a site admin keeps seeing every trip
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants x, me WHERE x.trip_id = t.id AND x.user_id = me.uid AND NOT x.active AND x.left_at IS NOT NULL AND NOT coalesce(public.is_admin(me.uid), false))
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. the invite code lock is on the caller, not on the code
-- ---------------------------------------------------------------------------------------------------------------------
-- The caller's network address as the edge in front of the API reports it. Only cf-connecting-ip, which that edge sets itself: a header the caller can
-- write (x-forwarded-for) would let a stranger lock somebody else's address. NULL for the service role (its address is one shared server).
CREATE OR REPLACE FUNCTION public._request_ip()
RETURNS inet
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN NULL;
  END IF;
  RETURN nullif(btrim(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip'), '')::inet;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public._request_ip() FROM PUBLIC, anon, authenticated;

-- Same name and signature, so every caller (preview, validate, both join functions, invite-signup) follows. The code is no longer looked at.
CREATE OR REPLACE FUNCTION public.invitation_code_locked_out(p_code text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  -- caller-lock:20261223148000
  SELECT count(*) > 30
  FROM public.invitation_attempts
  WHERE ip_address = public._request_ip()
    AND success = false
    AND created_at > now() - interval '15 minutes';
$$;
COMMENT ON FUNCTION public.invitation_code_locked_out(text) IS 'True when THIS CALLER (network address) has more than 30 failed code lookups in 15 minutes. The argument is ignored: a lock on a code let a stranger disable it.';

CREATE OR REPLACE FUNCTION public.log_invitation_probe(p_code text, p_success boolean, p_source text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  -- caller-lock:20261223148000 (purge_old_logs removes these rows after 7 days)
  INSERT INTO public.invitation_attempts (code_attempted, success, user_agent, ip_address)
  VALUES (left(p_code, 64), p_success, left('[server:' || p_source || ']', 512), public._request_ip());
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.log_invitation_attempt(text, boolean, text) FROM PUBLIC, anon, authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.log_invitation_attempt(text,boolean,text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.log_invitation_attempt(text,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._public_trip_cards()', 'EXECUTE') OR has_function_privilege('authenticated', 'public._request_ip()', 'EXECUTE') THEN
    RAISE EXCEPTION 'public and code lock hotfix: a client role can still execute a function it must not';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_public') THEN
    RAISE EXCEPTION 'public and code lock hotfix: a row rule still reads is_public';
  END IF;
END
$post$;

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

-- one statement as p_who ('anon' = signed out; 'service' = the storage server's own role, no row security) with row security on; returns the rows touched
-- or returned, or the refusal. p_undo rolls the statement back again (the storage server's permission probe).
CREATE FUNCTION pg_temp.run(p_who text, p_sql text, p_undo boolean DEFAULT false, p_ip text DEFAULT NULL, OUT n integer, OUT state text, OUT hint text, OUT msg text) LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_who = 'anon' THEN '{"role":"anon"}' WHEN p_who = 'service' THEN '{"role":"service_role"}' ELSE json_build_object('sub', p_who, 'role', 'authenticated')::text END, true);
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN p_who IN ('anon', 'service') THEN '' ELSE p_who END, true);
  PERFORM set_config('request.jwt.claim.role', CASE WHEN p_who = 'anon' THEN 'anon' WHEN p_who = 'service' THEN 'service_role' ELSE 'authenticated' END, true);
  PERFORM set_config('request.headers', CASE WHEN p_ip IS NULL THEN '' ELSE json_build_object('cf-connecting-ip', p_ip)::text END, true);
  BEGIN
    IF p_who = 'anon' THEN SET LOCAL ROLE anon; ELSIF p_who = 'service' THEN SET LOCAL ROLE service_role; ELSE SET LOCAL ROLE authenticated; END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF p_undo THEN RAISE EXCEPTION USING ERRCODE = 'RHUND'; END IF;
    RESET ROLE;
  EXCEPTION WHEN SQLSTATE 'RHUND' THEN
    RESET ROLE;
  WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS hint = PG_EXCEPTION_HINT;
    state := SQLSTATE; msg := left(SQLERRM, 120);
    RESET ROLE;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.headers', '', true);
END
$f$;
-- the statement must succeed and touch or return exactly p_rows
CREATE FUNCTION pg_temp.does(p_step text, p_who text, p_rows integer, p_sql text, p_ip text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who, p_sql, false, p_ip);
  INSERT INTO _rehearsal VALUES (p_step, r.state IS NULL AND r.n IS NOT DISTINCT FROM p_rows, coalesce(r.state || ' ' || r.msg, 'rows ' || r.n));
END
$f$;
-- the statement must be refused with exactly this SQLSTATE and hint / message
CREATE FUNCTION pg_temp.refused(p_step text, p_who text, p_state text, p_like text, p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who, p_sql);
  INSERT INTO _rehearsal VALUES (p_step, r.state IS NOT DISTINCT FROM p_state AND (coalesce(r.hint, '') = p_like OR coalesce(r.msg, '') LIKE p_like),
    coalesce(r.state || ' ' || r.msg, 'it was allowed, rows ' || r.n));
END
$f$;
CREATE FUNCTION pg_temp.chk(p_step text, p_ok boolean) RETURNS void LANGUAGE sql AS $f$ INSERT INTO _rehearsal VALUES (p_step, p_ok IS TRUE, NULL) $f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid();   -- organises the public trip
  m uuid := gen_random_uuid();   -- on it
  s uuid := gen_random_uuid();   -- a stranger: any account
  j uuid := gen_random_uuid();   -- joins by link
  k uuid := gen_random_uuid();   -- redeems a single-use code
  t uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); ts uuid := gen_random_uuid();
  q uuid := gen_random_uuid(); opt uuid := gen_random_uuid(); act uuid := gen_random_uuid();
  u uuid; i integer; tab text; v_link text;
  single text := upper(substr(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 1, 20));
  loose text := upper(substr(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 1, 20));
  attacker text := '203.0.113.9'; invitee text := '198.51.100.7';
  mk text := 'select public.create_trip_v2(%L::jsonb, null, %L::uuid)';
  trip jsonb := jsonb_build_object('name', 'rehearsal public', 'location', 'rehearsal place', 'start_date', current_date + 30, 'end_date', current_date + 33, 'is_public', true);
  card jsonb;
BEGIN
  FOREACH u IN ARRAY ARRAY[o, m, s, j, k] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u, 'rehearsal-' || u::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;

  PERFORM pg_temp.does('setup.public_trip', o::text, 1, format(mk, trip, t));
  INSERT INTO public.trip_participants (trip_id, user_id, role, confirmation_status) VALUES (t, m, 'participant', 'confirmed');
  UPDATE public.trips SET confirmation_message = 'SECRET-MESSAGE', full_cost_link = 'https://example.invalid/SECRET', estimated_accommodation_cost = 1234, accommodation_cost_currency = 'GBP' WHERE id = t;
  PERFORM pg_temp.does('setup.booking', o::text, 1, format('insert into public.bookings(trip_id,title,booked_by,confirmation_ref) values (%L,''x'',%L,''SECRET-REF'')', t, o));
  PERFORM pg_temp.does('setup.note', o::text, 1, format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''SECRET-NOTE'')', t, o));
  PERFORM pg_temp.does('setup.place', o::text, 1, format('insert into public.places(trip_id,name) values (%L,''x'')', t));
  PERFORM pg_temp.does('setup.plan', o::text, 1, format('insert into public.trip_timeline_events(trip_id,event_date,title,created_by) values (%L,current_date+30,''x'',%L)', t, o));
  PERFORM pg_temp.does('setup.question', o::text, 1, format('insert into public.planning_sections(id,trip_id,section_type,title) values (%L,%L,''activities'',''x'')', q, t));
  PERFORM pg_temp.does('setup.option', o::text, 1, format('insert into public.options(id,section_id,title) values (%L,%L,''x'')', opt, q));
  PERFORM pg_temp.does('setup.todo', o::text, 1, format('insert into public.trip_actions(id,trip_id,title,created_by) values (%L,%L,''x'',%L)', act, t, o));
  PERFORM pg_temp.does('setup.expense', o::text, 1, format('insert into public.expenses(trip_id,paid_by,amount,currency,description) values (%L,%L,10,''GBP'',''x'')', t, o));

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata) VALUES (t, o, 'probe', '{}', '{}');

  -- ===== hole 1: a stranger and the public trip =====
  FOREACH tab IN ARRAY ARRAY['trips', 'trip_participants', 'bookings', 'places', 'trip_notes', 'activity_feed', 'trip_actions', 'trip_timeline_events', 'planning_sections', 'expenses'] LOOP
    PERFORM pg_temp.does('stranger.reads_nothing.' || tab, s::text, 0, format('select 1 from public.%I where %I = %L', tab, CASE WHEN tab = 'trips' THEN 'id' ELSE 'trip_id' END, t));
    PERFORM pg_temp.does('member.reads.' || tab, m::text, CASE tab WHEN 'trip_participants' THEN 2 ELSE 1 END, format('select 1 from public.%I where %I = %L', tab, CASE WHEN tab = 'trips' THEN 'id' ELSE 'trip_id' END, t) || CASE WHEN tab = 'activity_feed' THEN ' limit 1' ELSE '' END);
  END LOOP;
  PERFORM pg_temp.refused('stranger.note', s::text, '42501', '%row-level security%', format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''spam'')', t, s));
  PERFORM pg_temp.refused('stranger.todo', s::text, '42501', '%row-level security%', format('insert into public.trip_actions(trip_id,title,created_by) values (%L,''x'',%L)', t, s));
  PERFORM pg_temp.refused('stranger.vote', s::text, '42501', '%row-level security%', format('insert into public.option_votes(option_id,user_id) values (%L,%L)', opt, s));
  PERFORM pg_temp.does('setup.strangers_own_trip', s::text, 1, format(mk, trip || '{"is_public":false}', ts));
  PERFORM pg_temp.refused('stranger.carry_out_of_it', s::text, '42501', '%row-level security%', format('insert into public.settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values (%L,%L,%L,%L,999,''GBP'',%L)', ts, t, m, s, s));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', s::text, true);
  SET LOCAL ROLE authenticated;
  SELECT x INTO card FROM jsonb_array_elements(public.my_dashboard()) x WHERE x -> 'trip' ->> 'id' = t::text;
  RESET ROLE;
  PERFORM pg_temp.chk('stranger.card.listed', card IS NOT NULL AND card -> 'trip' ->> 'name' = 'rehearsal public' AND card -> 'trip' ->> 'location' = 'rehearsal place' AND (card -> 'trip' ->> 'is_public')::boolean
    AND (card ->> 'is_member')::boolean = false AND (card ->> 'participant_count')::int = 2 AND (card ->> 'going')::int >= 1);
  PERFORM pg_temp.chk('stranger.card.only_the_card_columns', (SELECT string_agg(kk, ',' ORDER BY kk) FROM jsonb_object_keys(card -> 'trip') kk) = 'confirmation_deadline,confirmation_enabled,end_date,id,is_public,location,name,start_date,status,time_zone');
  PERFORM pg_temp.chk('stranger.card.no_secret', card::text NOT LIKE '%SECRET%' AND card::text NOT LIKE '%1234%');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', m::text, true);
  SET LOCAL ROLE authenticated;
  SELECT x INTO card FROM jsonb_array_elements(public.my_dashboard()) x WHERE x -> 'trip' ->> 'id' = t::text;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM pg_temp.chk('member.dashboard.whole_trip', (card ->> 'is_member')::boolean AND card -> 'trip' ->> 'confirmation_message' = 'SECRET-MESSAGE');

  PERFORM pg_temp.does('member.writes.note', m::text, 1, format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''mine'')', t, m));
  PERFORM pg_temp.does('member.writes.todo', m::text, 1, format('insert into public.trip_actions(trip_id,title,created_by) values (%L,''y'',%L)', t, m));
  PERFORM pg_temp.does('member.writes.vote', m::text, 1, format('insert into public.option_votes(option_id,user_id) values (%L,%L)', opt, m));
  PERFORM pg_temp.does('member.writes.expense', m::text, 1, format('insert into public.expenses(trip_id,paid_by,amount,currency,description) values (%L,%L,1,''GBP'',''y'')', t, m));
  PERFORM pg_temp.does('member.writes.reply', m::text, 1, format('update public.trip_participants set confirmation_status = ''interested'' where trip_id = %L and user_id = %L', t, m));

  -- ===== hole 2: the lock =====
  INSERT INTO public.invitations (code, created_by) VALUES (loose, o);   -- a personal code with no trip: the preview calls it "not found" and logs that
  PERFORM pg_temp.does('invite.make_link', o::text, 1, format('select * from public.create_trip_invitation(%L)', t));
  SELECT code INTO v_link FROM public.invitations WHERE trip_id = t ORDER BY created_at DESC LIMIT 1;
  PERFORM pg_temp.refused('lock.write_a_failure.signed_out', 'anon', '42501', 'permission denied for function log_invitation_attempt', format('select public.log_invitation_attempt(%L, false, ''x'')', v_link));
  PERFORM pg_temp.refused('lock.write_a_failure.signed_in', s::text, '42501', 'permission denied for function log_invitation_attempt', format('select public.log_invitation_attempt(%L, false, ''x'')', v_link));
  FOR i IN 1..40 LOOP
    PERFORM pg_temp.run('anon', format('select * from public.get_invitation_preview(%L)', loose), false, attacker);
  END LOOP;
  PERFORM pg_temp.chk('lock.failures_carry_the_address_and_stop_at_31', (SELECT count(*) FROM public.invitation_attempts WHERE host(ip_address) = attacker) = 31);
  PERFORM pg_temp.does('lock.invitee_still_validates', 'anon', 1, format('select 1 from public.validate_invitation_code(%L) where is_valid', loose), invitee);
  PERFORM pg_temp.does('lock.invitee_still_previews', 'anon', 1, format('select * from public.get_invitation_preview(%L)', v_link), invitee);
  PERFORM pg_temp.does('lock.the_attackers_own_address_is_locked', 'anon', 0, format('select * from public.get_invitation_preview(%L)', v_link), attacker);
  PERFORM pg_temp.does('lock.no_address_header_no_lock', 'anon', 1, format('select * from public.get_invitation_preview(%L)', v_link));
  -- what the sign-up function asks, as the server
  PERFORM pg_temp.does('signup.check.not_locked', 'service', 1, format('select 1 where not public.invitation_code_locked_out(%L)', v_link), attacker);
  PERFORM pg_temp.does('signup.check.reads_the_code', 'service', 1, format('select * from public.invitations where code = %L', v_link));
  PERFORM pg_temp.does('signup.check.logs_a_wrong_code', 'service', 1, 'select public.log_invitation_probe(''NOSUCHCODE'', false, ''invite-signup'')', attacker);
  PERFORM pg_temp.chk('signup.check.the_server_address_is_not_recorded', EXISTS (SELECT 1 FROM public.invitation_attempts WHERE code_attempted = 'NOSUCHCODE' AND ip_address IS NULL));
  -- sign-up makes the account (auth.users, as above); the app then accepts the invitation with these two calls
  PERFORM pg_temp.does('join.by_link', j::text, 1, format('select public.join_trip_via_link(%L)', v_link), invitee);
  PERFORM pg_temp.does('join.by_link.reads_the_trip', j::text, 1, format('select 1 from public.bookings where trip_id = %L', t));
  PERFORM pg_temp.does('create_trip.second', o::text, 1, format(mk, trip || '{"is_public":false}', t2));
  INSERT INTO public.invitations (trip_id, created_by, code) VALUES (t2, o, single);
  PERFORM pg_temp.does('join.by_single_use_code', k::text, 1, format('select public.redeem_invitation(%L)', single), invitee);
  PERFORM pg_temp.chk('join.by_single_use_code.stored', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = t2 AND user_id = k AND active));

  -- ===== grants =====
  PERFORM pg_temp.chk('grants.cards_signed_in_only', has_function_privilege('authenticated', 'public._public_trip_cards()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._public_trip_cards()', 'EXECUTE'));
  PERFORM pg_temp.chk('grants.request_ip_is_internal', NOT has_function_privilege('authenticated', 'public._request_ip()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._request_ip()', 'EXECUTE'));
  PERFORM pg_temp.chk('rules.none_reads_is_public', NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_public'));
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail) ORDER BY ok) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all = 63 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
