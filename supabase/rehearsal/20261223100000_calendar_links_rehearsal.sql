-- CALENDAR LINKS REHEARSAL (generated from supabase/rehearsal/rehearsal_calendar_links.template.sql + the migration by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223100000_calendar_links.sql, makes two temporary people and one temporary trip, makes a link as a signed-in person, reads the feed as the service role does,
-- switches the link off, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". Nobody is emailed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223100000_calendar_links.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- PERSONAL CALENDAR LINKS (package T2): a private address a calendar app can subscribe to, read by the public function trip-calendar.
--   1. public.calendar_feed_links: one row per link. Only the SHA-256 of the link's secret is stored. RLS on, no policy, no client privilege.
--   2. calendar_link_create(trip or NULL) / calendar_link_revoke(id) / calendar_links_list(): signed-in people, their own links only. One live link per person per trip, and one for "all my trips".
--   3. calendar_feed(hash): the service role only. ONE call returns everything the feed needs, and only what that person can already see. It never selects a cost, an email address,
--      a confirmation reference, or anyone else's travel. Writes nothing except a "last fetched" stamp at most once an hour.
--   4. public.trip_actions gets updated_at (+ trigger), so a changed to-do is seen as changed by calendar apps.
-- ADDITIVE AND RE-RUNNABLE. Depends on 20261221110000 (trips.time_zone), 20261222090000 (_bump_row_version) and 20261222120000 (bookings.end_date). Old front ends and functions are not affected.
-- Rollback: supabase/rehearsal/20261223100000_calendar_links_rollback.sql

DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.trip_actions') IS NULL OR to_regclass('public.trip_action_completions') IS NULL OR to_regclass('public.planning_sections') IS NULL OR to_regclass('public.places') IS NULL THEN
    RAISE EXCEPTION 'calendar links: expected tables are missing';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing
  FROM (VALUES ('trips', 'time_zone'), ('trips', 'confirmation_enabled'), ('trips', 'confirmation_deadline'), ('trips', 'updated_at'),
    ('trip_participants', 'active'), ('trip_participants', 'confirmation_status'), ('bookings', 'end_date'), ('bookings', 'timeline_event_id'),
    ('trip_timeline_events', 'participant_ids'), ('trip_timeline_events', 'metadata'), ('planning_sections', 'vote_deadline'), ('planning_sections', 'status'),
    ('trip_actions', 'due_date'), ('trip_actions', 'deadline_kind'), ('trip_actions', 'who_mode'), ('places', 'address')
  ) x(t, c)
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'calendar links: expected columns are missing: %', v_missing;
  END IF;
  IF to_regprocedure('public._bump_row_version()') IS NULL THEN
    RAISE EXCEPTION 'calendar links: _bump_row_version() is missing (apply 20261222090000 first)';
  END IF;
  IF to_regclass('public.calendar_feed_links') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_feed_links' AND column_name = 'token_hash') THEN
    RAISE EXCEPTION 'calendar links: public.calendar_feed_links already exists with a different shape';
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.calendar_feed_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  trip_id uuid NULL REFERENCES public.trips(id) ON DELETE CASCADE,   -- NULL = all my trips
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  last_fetched_at timestamptz NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS calendar_feed_links_one_per_trip ON public.calendar_feed_links (user_id, trip_id) WHERE revoked_at IS NULL AND trip_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS calendar_feed_links_one_all ON public.calendar_feed_links (user_id) WHERE revoked_at IS NULL AND trip_id IS NULL;
CREATE INDEX IF NOT EXISTS calendar_feed_links_user_idx ON public.calendar_feed_links (user_id);
CREATE INDEX IF NOT EXISTS calendar_feed_links_trip_idx ON public.calendar_feed_links (trip_id);
ALTER TABLE public.calendar_feed_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calendar_feed_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.calendar_feed_links TO service_role;
COMMENT ON TABLE public.calendar_feed_links IS 'Private calendar-subscribe links (function trip-calendar). Only the SHA-256 of each link secret is kept. No client access; see calendar_link_create / calendar_link_revoke / calendar_links_list.';

ALTER TABLE public.trip_actions ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
DROP TRIGGER IF EXISTS zz_row_version ON public.trip_actions;
CREATE TRIGGER zz_row_version BEFORE UPDATE ON public.trip_actions FOR EACH ROW EXECUTE FUNCTION public._bump_row_version();

CREATE OR REPLACE FUNCTION public.calendar_link_create(p_trip_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_token text;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_trip_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid AND tp.active) THEN
    RAISE EXCEPTION 'You are not on this trip.' USING ERRCODE = '42501', HINT = 'not_participant';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('calendar_link:' || v_uid::text, 0));
  DELETE FROM public.calendar_feed_links WHERE user_id = v_uid AND revoked_at < now() - interval '30 days';
  IF (SELECT count(*) FROM public.calendar_feed_links WHERE user_id = v_uid AND created_at > now() - interval '1 day') >= 30 THEN
    RAISE EXCEPTION 'You have made a lot of calendar links today. Try again tomorrow.' USING ERRCODE = '54000', HINT = 'too_many';
  END IF;
  UPDATE public.calendar_feed_links SET revoked_at = now() WHERE user_id = v_uid AND trip_id IS NOT DISTINCT FROM p_trip_id AND revoked_at IS NULL;
  -- two random UUIDs: 244 bits from the database's secure random source, 64 hex characters
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.calendar_feed_links (user_id, trip_id, token_hash)
  VALUES (v_uid, p_trip_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'token', v_token);
END
$$;

CREATE OR REPLACE FUNCTION public.calendar_link_revoke(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  UPDATE public.calendar_feed_links SET revoked_at = now() WHERE id = p_id AND user_id = v_uid AND revoked_at IS NULL;
  RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION public.calendar_links_list()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'trip_id', l.trip_id, 'created_at', l.created_at, 'last_fetched_at', l.last_fetched_at) ORDER BY l.created_at DESC), '[]'::jsonb)
  FROM public.calendar_feed_links l
  WHERE l.user_id = auth.uid() AND l.revoked_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.calendar_feed(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_link public.calendar_feed_links%ROWTYPE;
  v_trips jsonb;
BEGIN
  SELECT * INTO v_link FROM public.calendar_feed_links WHERE token_hash = p_token_hash AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- a link for one trip stops working when the person is no longer on it
  IF v_link.trip_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_link.trip_id AND tp.user_id = v_link.user_id AND tp.active) THEN
    RETURN NULL;
  END IF;

  WITH mine AS (
    SELECT t.id, t.name, t.location, t.start_date, t.end_date, t.time_zone, t.updated_at, t.confirmation_enabled, t.confirmation_deadline,
           coalesce(tp.confirmation_status::text, 'pending') AS my_status
    FROM public.trip_participants tp
    JOIN public.trips t ON t.id = tp.trip_id
    WHERE tp.user_id = v_link.user_id AND tp.active
      AND CASE WHEN v_link.trip_id IS NOT NULL THEN t.id = v_link.trip_id
               -- "all my trips": not ones I said no to, not long finished, not archived (archived_at may not exist)
               ELSE coalesce(tp.confirmation_status::text, 'pending') NOT IN ('declined', 'cancelled')
                    AND t.end_date >= current_date - 90 AND (to_jsonb(t) ->> 'archived_at') IS NULL END
    ORDER BY t.start_date DESC, t.id
    LIMIT 40
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'name', m.name, 'location', m.location, 'start_date', m.start_date, 'end_date', m.end_date, 'time_zone', m.time_zone, 'updated_at', m.updated_at,
    'confirmation_enabled', m.confirmation_enabled, 'confirmation_deadline', m.confirmation_deadline, 'my_status', m.my_status,
    'events', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time, 'end_time', e.end_time, 'all_day', e.all_day, 'category', e.category,
        'location', e.location, 'place_name', p.name, 'place_address', p.address, 'updated_at', coalesce(e.updated_at, e.created_at), 'participant_ids', e.participant_ids,
        -- only the travel keys: the rest of metadata can hold costs
        'metadata', (SELECT coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(e.metadata) = 'object' THEN e.metadata ELSE '{}'::jsonb END) k
                     WHERE k.key IN ('travel_details', 'direction', 'leg', 'flight_ref', 'airport_code', 'set_off_date', 'set_off_time', 'home_date', 'home_time'))
      ) ORDER BY e.event_date, e.start_time, e.id), '[]'::jsonb)
      FROM public.trip_timeline_events e LEFT JOIN public.places p ON p.id = e.place_id
      WHERE e.trip_id = m.id
        -- for everyone, or for me; a travel row only when it is mine
        AND (CASE WHEN (e.metadata ->> 'travel_details') = 'true' THEN v_link.user_id = ANY (coalesce(e.participant_ids, ARRAY[]::uuid[]))
                  ELSE coalesce(cardinality(e.participant_ids), 0) = 0 OR v_link.user_id = ANY (e.participant_ids) END)
    ),
    'bookings', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'title', b.title, 'vendor', b.vendor, 'notes', b.notes,   -- notes only decide whether it is a stay (the same rule as the Plan screen); the feed never prints them
        'booking_date', b.booking_date, 'end_date', b.end_date, 'status', b.status, 'timeline_event_id', b.timeline_event_id,
        'place_name', p.name, 'place_address', p.address, 'updated_at', b.updated_at
      ) ORDER BY b.booking_date, b.id), '[]'::jsonb)
      FROM public.bookings b LEFT JOIN public.places p ON p.id = b.place_id
      WHERE b.trip_id = m.id AND b.booking_date IS NOT NULL
    ),
    'questions', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'vote_deadline', s.vote_deadline, 'updated_at', s.updated_at) ORDER BY s.vote_deadline, s.id), '[]'::jsonb)
      FROM public.planning_sections s
      WHERE s.trip_id = m.id AND s.vote_deadline IS NOT NULL AND s.status::text <> 'completed' AND m.my_status NOT IN ('declined', 'cancelled')
    ),
    'todos', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'due_date', a.due_date, 'deadline_kind', a.deadline_kind, 'updated_at', a.updated_at) ORDER BY a.due_date, a.id), '[]'::jsonb)
      FROM public.trip_actions a
      WHERE a.trip_id = m.id AND a.completed_at IS NULL AND m.my_status NOT IN ('declined', 'cancelled')
        AND (a.due_date IS NOT NULL OR a.deadline_kind = 'before_trip')
        AND (a.assigned_to = v_link.user_id OR (a.assigned_to IS NULL AND a.who_mode IS DISTINCT FROM 'anyone'))
        AND NOT EXISTS (SELECT 1 FROM public.trip_action_completions c WHERE c.action_id = a.id AND c.user_id = v_link.user_id)
    )
  ) ORDER BY m.start_date, m.id), '[]'::jsonb) INTO v_trips
  FROM mine m;

  UPDATE public.calendar_feed_links SET last_fetched_at = now() WHERE id = v_link.id AND (last_fetched_at IS NULL OR last_fetched_at < now() - interval '1 hour');

  RETURN jsonb_build_object('user_id', v_link.user_id, 'scope', CASE WHEN v_link.trip_id IS NULL THEN 'all' ELSE 'trip' END, 'trips', v_trips);
END
$$;

REVOKE ALL ON FUNCTION public.calendar_link_create(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_link_revoke(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_links_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_feed(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_link_create(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.calendar_link_revoke(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.calendar_links_list() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.calendar_feed(text) TO service_role;

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_trip uuid := gen_random_uuid();
  v_link jsonb; v_feed jsonb; v_hash text;
BEGIN
  BEGIN
    -- the sign-up trigger makes the public.users row (email is NOT NULL there, so it is never inserted by hand on a real database)
    IF to_regclass('auth.users') IS NOT NULL THEN
      INSERT INTO auth.users (id, email) VALUES (v_a, 'rehearsal-cal-a@invalid.example'), (v_b, 'rehearsal-cal-b@invalid.example');
    ELSE
      INSERT INTO public.users (id, full_name) VALUES (v_a, 'Rehearsal A'), (v_b, 'Rehearsal B');
    END IF;
    UPDATE public.users SET full_name = 'Rehearsal' WHERE id IN (v_a, v_b);
    INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal calendar', 'Nowhere', v_a, current_date + 10, current_date + 12);
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_a, 'organizer') ON CONFLICT DO NOTHING;
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_b, 'participant') ON CONFLICT DO NOTHING;
    INSERT INTO public.trip_timeline_events (trip_id, event_date, start_time, title, participant_ids, metadata, created_by) VALUES
      (v_trip, current_date + 10, '10:00', 'Everyone', NULL, '{"cost": 4200}', v_a),
      (v_trip, current_date + 10, '11:00', 'Someone else', ARRAY[v_b], '{}', v_a);
    INSERT INTO public.trip_actions (trip_id, title, created_by, assigned_to, due_date) VALUES (v_trip, 'Mine', v_a, v_a, current_date + 5);

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
    v_link := public.calendar_link_create(v_trip);
    INSERT INTO _rehearsal VALUES ('create', length(v_link ->> 'token') = 64, 'a 64 character secret; only its fingerprint is stored');
    v_hash := encode(sha256(convert_to(v_link ->> 'token', 'UTF8')), 'hex');
    INSERT INTO _rehearsal VALUES ('stored.hashed', EXISTS (SELECT 1 FROM public.calendar_feed_links WHERE token_hash = v_hash) AND NOT EXISTS (SELECT 1 FROM public.calendar_feed_links WHERE token_hash = v_link ->> 'token'), 'fingerprint stored, secret not');
    v_feed := public.calendar_feed(v_hash);
    INSERT INTO _rehearsal VALUES ('feed.entries', (SELECT string_agg(e ->> 'title', ',') FROM jsonb_array_elements(v_feed -> 'trips' -> 0 -> 'events') e) = 'Everyone', 'only what this person sees');
    INSERT INTO _rehearsal VALUES ('feed.todo', jsonb_array_length(v_feed -> 'trips' -> 0 -> 'todos') = 1, 'own to-do');
    INSERT INTO _rehearsal VALUES ('feed.no_cost', jsonb_array_length(v_feed -> 'trips' -> 0 -> 'events') > 0 AND NOT jsonb_path_exists(v_feed, '$.**.cost') AND NOT jsonb_path_exists(v_feed, '$.** ? (@ == 4200 || @ == "4200")'), 'no cost key, and no value that is the cost');
    INSERT INTO _rehearsal VALUES ('list', jsonb_array_length(public.calendar_links_list()) = 1, 'one link listed');
    INSERT INTO _rehearsal VALUES ('revoke', public.calendar_link_revoke((v_link ->> 'id')::uuid) AND public.calendar_feed(v_hash) IS NULL, 'switched off means nothing');
    INSERT INTO _rehearsal VALUES ('grants', NOT has_function_privilege('anon', 'public.calendar_link_create(uuid)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.calendar_links_list()', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.calendar_feed(text)', 'EXECUTE') AND has_function_privilege('service_role', 'public.calendar_feed(text)', 'EXECUTE')
      AND NOT has_table_privilege('authenticated', 'public.calendar_feed_links', 'SELECT'), 'nobody signed out; the feed read is the service role only; no table access');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _rehearsal VALUES ('error', false, SQLSTATE || ' ' || left(SQLERRM, 200));
  END;
END
$rh$;

DO $rh$
DECLARE v_fail int; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE NOT coalesce(ok, false)) + CASE WHEN count(*) >= 8 THEN 0 ELSE 1 END, json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail))::text INTO v_fail, v_json FROM _rehearsal;
  RAISE EXCEPTION '%', 'REHEARSAL ' || CASE WHEN v_fail = 0 THEN 'PASS' ELSE 'FAIL' END || ' [' || v_json || ']';
END
$rh$;
ROLLBACK;
