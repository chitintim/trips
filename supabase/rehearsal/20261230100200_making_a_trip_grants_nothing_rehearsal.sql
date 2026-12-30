-- MAKER GRANTS NOTHING REHEARSAL (generated from supabase/rehearsal/rehearsal_maker_grants_nothing.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230100200_making_a_trip_grants_nothing.sql, makes three people and a trip inside the transaction, has the trip's maker step down and then taken off, tries reads and writes,
-- then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230100200_making_a_trip_grants_nothing.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Having made a trip grants no power on it and no sight of it. Power comes from being an active organiser on the trip now, or a site admin.
--
-- WHAT WAS WRONG
--   Older rules also let in whoever made the trip (trips.created_by), whether or not they were still on it. A maker who left or was removed could still read the trip (frozen
--   balances included), bookings, notes, to-dos and activity, and rename it, delete a question, mark an option booked, reset everybody's reply, unfreeze balances and tick
--   other people's to-dos. The app tells people who leave or are removed that they can no longer see the trip.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   A maker who stepped down is an ordinary participant. A maker who left or was removed reads and writes nothing, like anybody else who is off the trip. Questions and
--   options are changed by an active organiser or a site admin. The two update rules on the trip row become one.
--   Deleting a trip still needs the maker AND an organiser (_trip_delete_rule): there the column narrows a power, so it stays.
--   Not here: the payment rules on a row's writer (20261230140200) and my_dashboard (20261230130200).
--
-- RUNS ALONE: before the new site; it needs no other file of this batch and neither lockdown. The live site keeps working for everybody who has access; a stepped-down
--   maker is offered buttons the database now refuses, in words, until the new site is out. RE-RUNNABLE.
-- ROLLBACK: supabase/rehearsal/20261230100200_making_a_trip_grants_nothing_rollback.sql.

DO $$
DECLARE
  v_bad text;
BEGIN
  IF to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'maker grants nothing: _can_manage_trip is not here, so this is not the expected database';
  END IF;
  SELECT string_agg(x.f, ', ') INTO v_bad
    FROM (VALUES
      ('public.can_view_trip(uuid,uuid)', 'ba6173c453c4a870f41e261ecfadae9a', 'a23d447c85904559fb4b0d09bc74e55b'),
      ('public._can_edit_plan(uuid,uuid)', '78ef581455c8c71cc42111f48dac94f9', '3446aa6976530f179a34b6c75460858d'),
      ('public._caller_related_to_trip(uuid)', '4d90e9f7c11f04bf7f2de3fec0e75ce6', 'd584d6530061ae070fc18ac603d8a426'),
      ('public._settlement_can_manage(uuid,uuid)', '146b9b421ed1e007fb12a897e0c13d18', '9efb0024047e0245faba27bf0359e2ae'),
      ('public.settlement_assert_can_manage(uuid,uuid)', '2adc1d2b8c913763a5742024e856db92', 'f78aa36ab6410cf566e987f9365be2e0'),
      ('public.assert_can_manage_trip(uuid,uuid)', '6d9f185c5a2b1af2534464b86799f349', 'f63c363921fdf6e42beaad8520e0a974'),
      ('public.claim_todo(text,uuid,text)', 'e528b6643fcfb7cd53799afd9cb2b3c2', 'f557ab04ec42f2a2e989d1d8c5452b71'),
      ('public.delete_question(uuid)', '24f0715dfc602d814730019307e9fbc9', '7b03275f263cce74fe0738cf4ae05e71'),
      ('public.reset_trip_confirmations(uuid,boolean)', 'e0059b8c1c3337177f900a22f106de4c', '821e3713994e67de0659f56b21ae9099'),
      ('public.guard_todo_update()', '0cb1899377498b151526bc21477935ad', 'e928941ba2fbc3162eb3770f88f0e1de')
    ) AS x(f, was, now_)
   WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure(x.f) AND md5(replace(p.prosrc, E'\r', '')) IN (x.was, x.now_));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'maker grants nothing: not the version this file replaces: %. Inspect before applying.', v_bad;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- public-trips:20261223148000: "public" no longer opens a trip. See _public_trip_cards().
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is an active trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id AND active
  );
$function$;

CREATE OR REPLACE FUNCTION public._can_edit_plan(p_trip_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public._can_manage_trip(p_trip_id, p_uid)
$function$;

CREATE OR REPLACE FUNCTION public._caller_related_to_trip(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NULL
      OR EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = auth.uid())
      OR public.is_admin(auth.uid())
$function$;

CREATE OR REPLACE FUNCTION public._settlement_can_manage(p_trip_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_uid IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role = 'admin')
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
  )
$function$;

CREATE OR REPLACE FUNCTION public.settlement_assert_can_manage(p_trip_id uuid, p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role = 'admin')
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can manage settlements'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assert_can_manage_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.is_admin(p_user_id)
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_user_id
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can do this'
      USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_todo(p_source text, p_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_assigned uuid;
  v_done boolean;
  v_done_by uuid;
  v_who text;
  v_active boolean;
  v_privileged boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('claim', 'give_back', 'tick', 'untick') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = 'P0001';
  END IF;

  -- Lock the row so two simultaneous claims resolve cleanly: the second sees the first's result.
  IF p_source = 'action' THEN
    SELECT a.trip_id, a.assigned_to, (a.completed_at IS NOT NULL), a.completed_by, a.who_mode
      INTO v_trip, v_assigned, v_done, v_done_by, v_who
      FROM public.trip_actions a WHERE a.id = p_id FOR UPDATE;
  ELSIF p_source = 'checklist' THEN
    SELECT c.trip_id, c.assigned_to, c.done, c.done_by, NULL::text
      INTO v_trip, v_assigned, v_done, v_done_by, v_who
      FROM public.trip_checklists c WHERE c.id = p_id FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Unknown to-do type' USING ERRCODE = 'P0001';
  END IF;

  IF v_trip IS NULL THEN
    RAISE EXCEPTION 'This to-do no longer exists' USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants tp
    WHERE tp.trip_id = v_trip AND tp.user_id = v_uid AND tp.active
  ) INTO v_active;

  v_privileged := public.is_admin(v_uid)
    OR EXISTS (
      SELECT 1 FROM public.trip_participants tp
      WHERE tp.trip_id = v_trip AND tp.user_id = v_uid AND tp.active AND tp.role = 'organizer'
    );

  IF NOT v_active AND NOT v_privileged THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501';
  END IF;

  IF p_source = 'action' AND v_who IS DISTINCT FROM 'anyone' THEN
    RAISE EXCEPTION 'This to-do is not up for grabs' USING ERRCODE = 'P0001';
  END IF;

  IF p_action = 'claim' THEN
    IF NOT v_active THEN
      RAISE EXCEPTION 'Only people on the trip can take this one' USING ERRCODE = '42501';
    END IF;
    IF v_assigned IS NOT NULL AND v_assigned = v_uid THEN
      -- Already yours (double tap, retry): succeed with the current state.
      RETURN jsonb_build_object('ok', true, 'assigned_to', v_assigned, 'done', v_done);
    END IF;
    IF v_assigned IS NOT NULL THEN
      RAISE EXCEPTION 'Someone else just took this one' USING ERRCODE = 'P0001';
    END IF;
    IF v_done THEN
      RAISE EXCEPTION 'This one is already done' USING ERRCODE = 'P0001';
    END IF;
    v_assigned := v_uid;

  ELSIF p_action = 'give_back' THEN
    IF v_assigned IS NULL THEN
      RAISE EXCEPTION 'Nobody has taken this one' USING ERRCODE = 'P0001';
    END IF;
    IF v_assigned <> v_uid AND NOT v_privileged THEN
      RAISE EXCEPTION 'Only the person who took this can give it back' USING ERRCODE = '42501';
    END IF;
    IF v_done THEN
      RAISE EXCEPTION 'This one is already done' USING ERRCODE = 'P0001';
    END IF;
    v_assigned := NULL;

  ELSIF p_action = 'tick' THEN
    IF v_assigned IS NULL THEN
      RAISE EXCEPTION 'Take this one first' USING ERRCODE = 'P0001';
    END IF;
    IF v_assigned <> v_uid AND NOT v_privileged THEN
      RAISE EXCEPTION 'Only the person who took this can tick it off' USING ERRCODE = '42501';
    END IF;
    v_done := true;
    v_done_by := v_uid;

  ELSE -- untick
    IF NOT (
      v_privileged
      OR (v_assigned IS NOT NULL AND v_assigned = v_uid)
      OR (v_done_by IS NOT NULL AND v_done_by = v_uid)
    ) THEN
      RAISE EXCEPTION 'Only the person who ticked this off can undo it' USING ERRCODE = '42501';
    END IF;
    v_done := false;
    v_done_by := NULL;
  END IF;

  IF p_source = 'action' THEN
    UPDATE public.trip_actions a
       SET assigned_to  = v_assigned,
           completed_at = CASE WHEN v_done THEN COALESCE(a.completed_at, now()) ELSE NULL END,
           completed_by = v_done_by
     WHERE a.id = p_id;
  ELSE
    UPDATE public.trip_checklists c
       SET assigned_to = v_assigned,
           done        = v_done,
           done_at     = CASE WHEN v_done THEN COALESCE(c.done_at, now()) ELSE NULL END,
           done_by     = v_done_by
     WHERE c.id = p_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'assigned_to', v_assigned, 'done', v_done);
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_question(p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_trip_id      uuid;
  v_title        text;
  v_option_ids   uuid[];
  v_options      integer := 0;
  v_votes        integer := 0;
  v_selections   integer := 0;
  v_passes       integer := 0;
  v_todo_ids     uuid[];
  v_todos_del    integer := 0;
  v_todos_kept   integer := 0;
  v_bookings     integer := 0;
  v_events       integer := 0;
  v_expenses     integer := 0;
  v_comment_ids  uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Find and lock the question.
  SELECT ps.trip_id, ps.title
    INTO v_trip_id, v_title
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (
    public.is_admin(v_uid)
    -- Inline (not is_trip_organizer(), which has no active filter) so that
    -- removed/inactive organisers are excluded.
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = v_trip_id AND o.user_id = v_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can delete a question'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(o.id), '{}'::uuid[]) INTO v_option_ids
    FROM public.options o WHERE o.section_id = p_section_id;
  v_options := COALESCE(array_length(v_option_ids, 1), 0);

  -- Let the selections guard allow deleting answers of this one question.
  PERFORM set_config('app.deleting_question', p_section_id::text, true);

  -- Counts of what is kept / removed (before anything changes).
  SELECT count(*) INTO v_votes FROM public.option_votes WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_selections FROM public.selections WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_bookings FROM public.bookings WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_events FROM public.trip_timeline_events WHERE source_option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_expenses FROM public.expenses WHERE option_id = ANY (v_option_ids);
  IF to_regclass('public.question_passes') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.question_passes WHERE section_id = $1'
      INTO v_passes USING p_section_id;
  END IF;

  -- 1. "Answer this question" to-dos: every to-do linked to the section (see
  --    header). Completions and reminders go first (explicit, FK-agnostic).
  SELECT COALESCE(array_agg(a.id), '{}'::uuid[]) INTO v_todo_ids
    FROM public.trip_actions a WHERE a.section_id = p_section_id;
  v_todos_del := COALESCE(array_length(v_todo_ids, 1), 0);
  DELETE FROM public.trip_action_completions WHERE action_id = ANY (v_todo_ids);
  DELETE FROM public.trip_action_reminders WHERE action_id = ANY (v_todo_ids);
  DELETE FROM public.trip_actions WHERE id = ANY (v_todo_ids);
  -- Defensive: nothing should be left, but never leave a dangling link.
  UPDATE public.trip_actions SET section_id = NULL WHERE section_id = p_section_id;
  GET DIAGNOSTICS v_todos_kept = ROW_COUNT;

  -- 2. Things that are KEPT lose their link to the options (never deleted).
  UPDATE public.bookings SET option_id = NULL WHERE option_id = ANY (v_option_ids);
  UPDATE public.trip_timeline_events SET source_option_id = NULL WHERE source_option_id = ANY (v_option_ids);
  UPDATE public.expenses SET option_id = NULL WHERE option_id = ANY (v_option_ids);

  -- 3. Comments and reactions on the question or its options (reactions on
  --    those comments first).
  SELECT COALESCE(array_agg(c.id), '{}'::uuid[]) INTO v_comment_ids
    FROM public.comments c
   WHERE c.section_id = p_section_id OR c.option_id = ANY (v_option_ids);
  DELETE FROM public.reactions
   WHERE option_id = ANY (v_option_ids) OR comment_id = ANY (v_comment_ids);
  DELETE FROM public.comments WHERE id = ANY (v_comment_ids);

  -- 4. Answers. Selections first, while the options still exist (the flag
  --    above lets the guard through). Then the options: option_votes cascade
  --    from them, and their guard allows it because the option is gone.
  DELETE FROM public.selections WHERE option_id = ANY (v_option_ids);
  DELETE FROM public.options WHERE section_id = p_section_id;

  -- 5. The question. question_passes cascade from it (guard allows: section gone).
  DELETE FROM public.planning_sections WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id,
    v_uid,
    'question_deleted',
    jsonb_build_object('type', 'question', 'label', v_title),
    jsonb_build_object(
      'title', v_title,
      'options', v_options,
      'votes', v_votes,
      'selections', v_selections,
      'passes', v_passes,
      'todos_deleted', v_todos_del,
      'todos_kept', v_todos_kept,
      'bookings_kept', v_bookings,
      'events_kept', v_events,
      'expenses_kept', v_expenses
    )
  );

  RETURN jsonb_build_object(
    'title', v_title,
    'options', v_options,
    'votes', v_votes,
    'selections', v_selections,
    'passes', v_passes,
    'todos_deleted', v_todos_del,
    'todos_kept', v_todos_kept,
    'bookings_kept', v_bookings,
    'events_kept', v_events,
    'expenses_kept', v_expenses
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_trip_confirmations(p_trip_id uuid, p_include_declined boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_statuses public.confirmation_status[] := ARRAY[
    'confirmed', 'interested', 'conditional', 'waitlist'
  ]::public.confirmation_status[];
  v_cleared integer;
  v_notifications_cleared integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_admin(v_uid)
    -- Inline (not is_trip_organizer(), whose live body is unverified) so that
    -- removed/inactive organisers are excluded.
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = v_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can reset confirmations'
      USING ERRCODE = '42501';
  END IF;

  IF p_include_declined THEN
    v_statuses := v_statuses || 'declined'::public.confirmation_status;
  END IF;

  UPDATE public.trip_participants
  SET confirmation_status = 'pending',
      confirmation_note = NULL,
      confirmed_at = NULL,
      conditional_type = 'none',
      conditional_date = NULL,
      conditional_user_ids = NULL,
      waitlist_offer_expires_at = NULL,
      updated_at = now()
  WHERE trip_id = p_trip_id
    AND active
    AND confirmation_status = ANY (v_statuses);
  GET DIAGNOSTICS v_cleared = ROW_COUNT;

  DELETE FROM public.notifications
  WHERE trip_id = p_trip_id
    AND kind IN ('pending_rsvp', 'conditional_date_arrived', 'waitlist_offer')
    -- Keep today's (UTC) rows: auto-chase's one-digest-per-user-per-day cap
    -- counts them, so wiping them would let a second run today email again.
    -- (notifications.sent_at is NOT NULL timestamptz, so no NULL handling.)
    AND sent_at < (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  GET DIAGNOSTICS v_notifications_cleared = ROW_COUNT;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    p_trip_id,
    v_uid,
    'confirmations_reset',
    jsonb_build_object(
      'type', 'confirmation',
      'label', v_cleared || CASE WHEN v_cleared = 1 THEN ' confirmation' ELSE ' confirmations' END
    ),
    jsonb_build_object(
      'cleared', v_cleared,
      'include_declined', p_include_declined,
      'reminder_history_cleared', v_notifications_cleared
    )
  );

  RETURN jsonb_build_object(
    'cleared', v_cleared,
    'reminder_history_cleared', v_notifications_cleared
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_todo_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'A to-do cannot be moved or re-owned' USING ERRCODE = '42501';
  END IF;

  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     AND NEW.assigned_to IS NOT NULL
     AND NEW.assigned_to <> v_uid
     AND OLD.created_by IS DISTINCT FROM v_uid
     AND NOT public.is_admin(v_uid)
     AND NOT EXISTS (
       SELECT 1 FROM public.trip_participants tp
       WHERE tp.trip_id = OLD.trip_id AND tp.user_id = v_uid AND tp.active AND tp.role = 'organizer'
     ) THEN
    RAISE EXCEPTION 'Only the creator or an organizer can assign this to someone else' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

-- The trip row: one update rule. It does not read users itself, so 20261224190000 has nothing to rewrite in it.
DROP POLICY IF EXISTS "Organizers can update confirmation settings" ON public.trips;
DROP POLICY IF EXISTS "Trip creators can update their trips" ON public.trips;
DROP POLICY IF EXISTS "Organisers and site admins update the trip" ON public.trips;
CREATE POLICY "Organisers and site admins update the trip" ON public.trips FOR UPDATE TO authenticated
  USING (public._can_manage_trip(trips.id, auth.uid()));

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

-- runs one statement as a person, as a client does; 'ok <rows>' or 'refused <why>'
CREATE FUNCTION pg_temp.rh_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer; v_out text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_out := 'ok ' || v_n;
  EXCEPTION WHEN OTHERS THEN
    v_out := 'refused ' || SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_out;
END
$f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  v_trip uuid := gen_random_uuid(); v_sec uuid := gen_random_uuid(); v_opt uuid := gen_random_uuid();
  p uuid; r text;
BEGIN
  FOREACH p IN ARRAY ARRAY[o, c] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal trip', 'Nowhere', c, current_date + 30, current_date + 33);
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, o, 'organizer'), (v_trip, c, 'participant')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  INSERT INTO public.planning_sections (id, trip_id, section_type, title) VALUES (v_sec, v_trip, 'activities', 'Where');
  INSERT INTO public.options (id, section_id, title) VALUES (v_opt, v_sec, 'There');

  r := pg_temp.rh_as(c, format('SELECT 1 FROM public.trips WHERE id = %L', v_trip));
  INSERT INTO _rehearsal VALUES ('stepped_down.still_reads', r = 'ok 1', r);
  r := pg_temp.rh_as(c, format('UPDATE public.trips SET name = %L WHERE id = %L', 'By the maker', v_trip));
  INSERT INTO _rehearsal VALUES ('stepped_down.changes_no_trip', r = 'ok 0', r);
  r := pg_temp.rh_as(c, format('SELECT public.mark_booked(%L, NULL)', v_opt));
  INSERT INTO _rehearsal VALUES ('stepped_down.marks_nothing_booked', r LIKE 'refused Only trip organizers%', r);
  r := pg_temp.rh_as(c, format('SELECT public.delete_question(%L)', v_sec));
  INSERT INTO _rehearsal VALUES ('stepped_down.deletes_no_question', r LIKE 'refused Only trip organizers%', r);
  UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = c;
  r := pg_temp.rh_as(c, format('SELECT 1 FROM public.trips WHERE id = %L', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.reads_no_trip', r = 'ok 0', r);
  r := pg_temp.rh_as(c, format('SELECT public.unfreeze_settlements(%L)', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.unfreezes_nothing', r LIKE 'refused Only trip organizers and admins%', r);
  r := pg_temp.rh_as(c, format('SELECT public.reset_trip_confirmations(%L)', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.resets_no_reply', r LIKE 'refused Only trip organizers%', r);
  r := pg_temp.rh_as(o, format('UPDATE public.trips SET name = %L WHERE id = %L', 'By the organiser', v_trip));
  INSERT INTO _rehearsal VALUES ('organiser.changes_the_trip', r = 'ok 1', r);
  r := pg_temp.rh_as(o, format('SELECT public.mark_booked(%L, NULL)', v_opt));
  INSERT INTO _rehearsal VALUES ('organiser.marks_booked', r = 'ok 1', r);
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail)) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all > 0 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
