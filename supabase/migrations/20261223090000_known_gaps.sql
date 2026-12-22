SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Known database gaps left by the second release (package T1).
--
-- WHAT THIS MIGRATION DOES
--   * put_on_plan(...)                REPLACED (same signature). If "Decide" puts the same option on the plan at the same moment, the loser now answers with the
--                                     existing entry instead of a raw duplicate-key error.
--   * decide_question(...)            REPLACED (same signature). The same, from the other side.
--   * notify_conditional_users()      REPLACED. Two people confirming at once, one waiting on the other, could deadlock. It now skips a row that is being changed.
--   * admin_health()                  REPLACED. "Money adds up" was red for ever because of 2-decimal equal splits made before save_expense: rounding-only
--                                     differences are now a green count; a real difference (or any difference on a newer expense) is red.
--   * purge_abandoned_signups(...)    NEW. Removes sign-ups that were never confirmed or used. Only the service role and the SQL editor may call it, it is a dry run
--                                     unless told otherwise, and NOTHING SCHEDULES IT (see supabase/rehearsal/20261223090000_known_gaps_purge_cutover.sql).
--
-- BACKWARD COMPATIBLE: same names, signatures, answers and grants; old browser tabs and functions keep working. No table, column, policy or row changes. Re-runnable.
-- DO NOT RE-RUN 20261222110000_questions_one_scope_rule.sql after this: it would put back the older decide_question (re-run this file if that happens).
-- ROLLBACK: supabase/rehearsal/20261223090000_known_gaps_rollback.sql.

DO $$
DECLARE
  v_bad text;
BEGIN
  -- the three functions replaced here must be exactly the ones this file was written from, or already this file's own
  SELECT string_agg(x.f, ', ') INTO v_bad
    FROM (VALUES ('put_on_plan', 'b2ebea7185b8e186c7cb749c53251c3b'), ('decide_question', 'c365386700e48b847907125b8a74080a'), ('notify_conditional_users', '183869f1e5abbf5d666ba74907c91300'), ('admin_health', 'bf81346fde0f5c8f881fc373b9a58b20')) AS x(f, m)
   WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = x.f AND (md5(p.prosrc) = x.m OR position('known_gaps' in p.prosrc) > 0));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'known gaps migration: these functions are missing or are not the version this file replaces: %. Apply the second release first, and compare the live body before going on.', v_bad;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'trip_timeline_events_source_option_uidx') THEN
    RAISE EXCEPTION 'known gaps migration: the one-plan-entry-per-option index is missing; apply 20261222120000_plan_apply.sql first';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_bad
    FROM (VALUES ('users', 'id'), ('users', 'email'), ('users', 'email_confirmed_at'), ('users', 'phone_confirmed_at'), ('users', 'confirmed_at'), ('users', 'last_sign_in_at'), ('users', 'invited_at'),
      ('users', 'created_at'), ('users', 'updated_at'), ('users', 'confirmation_sent_at'), ('users', 'recovery_sent_at'), ('users', 'email_change_sent_at'), ('users', 'deleted_at'), ('users', 'is_sso_user'),
      ('users', 'is_anonymous'), ('users', 'raw_app_meta_data'), ('sessions', 'user_id'), ('identities', 'user_id'), ('identities', 'provider'), ('mfa_factors', 'user_id')) AS x(t, c)
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'auth' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'known gaps migration: expected sign-in columns are missing: %', v_bad;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'purge_abandoned_signups' AND pg_get_function_identity_arguments(p.oid) <> 'p_dry_run boolean, p_older_than_days integer') THEN
    RAISE EXCEPTION 'known gaps migration: purge_abandoned_signups already exists with another signature';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. put_on_plan (body of 20261222090000 plus the lines marked known_gaps)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.put_on_plan(p_option_id uuid, p_event jsonb, p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event_allowed constant text[] := ARRAY['title', 'event_date', 'start_time', 'end_time', 'all_day', 'description', 'category', 'location', 'participant_ids', 'metadata', 'sort_order', 'place_id'];
  v_unknown text;
  v_trip uuid;
  v_ev public.trip_timeline_events%ROWTYPE;
  v_existing uuid;
  v_n integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to change the plan.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_option_id IS NULL OR p_client_id IS NULL OR p_event IS NULL OR jsonb_typeof(p_event) <> 'object' THEN
    RAISE EXCEPTION 'That plan entry could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_event) AS k WHERE k <> ALL (v_event_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That plan entry has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  SELECT s.trip_id INTO v_trip FROM public.options o JOIN public.planning_sections s ON s.id = o.section_id WHERE o.id = p_option_id;
  IF v_trip IS NULL THEN
    RAISE EXCEPTION 'That option is already gone. Reload the page.' USING ERRCODE = '22023', HINT = 'no_option';
  END IF;
  IF NOT public._can_manage_trip(v_trip, v_uid) THEN
    RAISE EXCEPTION 'Only an organiser can change the plan.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;

  -- serialise two people putting the same option on the plan
  PERFORM pg_advisory_xact_lock(hashtextextended('put_on_plan:' || p_option_id::text, 0));
  SELECT t.id INTO v_existing FROM public.trip_timeline_events t WHERE t.trip_id = v_trip AND t.source_option_id = p_option_id ORDER BY t.created_at, t.id LIMIT 1;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing, 'created', false, 'replayed', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.trip_timeline_events t WHERE t.id = p_client_id) THEN
    RAISE EXCEPTION 'That plan entry already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  BEGIN
    v_ev := jsonb_populate_record(NULL::public.trip_timeline_events, p_event);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that plan entry could not be read (a date or a time). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_event';
  END;
  IF v_ev.event_date IS NULL OR v_ev.title IS NULL OR btrim(v_ev.title) = '' THEN
    RAISE EXCEPTION 'A plan entry needs a title and a day.' USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  INSERT INTO public.trip_timeline_events (id, trip_id, event_date, start_time, end_time, all_day, title, description, category, location, participant_ids, metadata, sort_order, source_option_id, created_by, place_id)
  VALUES (p_client_id, v_trip, v_ev.event_date, v_ev.start_time, v_ev.end_time, coalesce(v_ev.all_day, v_ev.start_time IS NULL), btrim(v_ev.title), v_ev.description,
          coalesce(v_ev.category, 'other'::public.timeline_event_category), v_ev.location, v_ev.participant_ids, coalesce(v_ev.metadata, '{}'::jsonb), coalesce(v_ev.sort_order, 0), p_option_id, v_uid, v_ev.place_id)
  ON CONFLICT DO NOTHING;   -- known_gaps: either unique key: the id (a retry) or one entry per option (somebody else got there while we waited)
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    SELECT t.id INTO v_existing FROM public.trip_timeline_events t WHERE t.trip_id = v_trip AND t.source_option_id = p_option_id ORDER BY t.created_at, t.id LIMIT 1;
    IF v_existing IS NOT NULL THEN
      RETURN jsonb_build_object('id', v_existing, 'created', false, 'replayed', true);
    END IF;
  END IF;
  RETURN jsonb_build_object('id', p_client_id, 'created', v_n = 1, 'replayed', v_n = 0);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. decide_question (body of 20261222110000 plus the lines marked known_gaps)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_question(p_section_id uuid, p_option_id uuid DEFAULT NULL::uuid, p_put_on_plan jsonb DEFAULT NULL::jsonb, p_book_todo jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_trip_id       uuid;
  v_title         text;
  v_status        public.section_status;
  v_meta          jsonb;
  v_section_type  text;
  v_own           boolean;
  v_stamp         text;
  v_opt_title     text;
  v_opt_desc      text;
  v_opt_place     uuid;
  v_opt_status    public.option_status;
  v_top           integer;
  v_top_n         integer;
  v_tied          boolean := false;
  v_event_id      uuid;
  v_event_reused  boolean := false;
  v_action_id     uuid;
  v_action_reused boolean := false;
  v_event_date    date;
  v_start         time;
  v_end           time;
  v_all_day       boolean;
  v_category      public.timeline_event_category;
  v_assignee      uuid;
  v_due           date;
  v_kind          text;
  v_todo_title    text;
  v_followup      text;
  v_new_meta      jsonb;
  v_already       boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Permission BEFORE the row lock, so a non-organizer can neither take the
  -- lock nor probe it.
  SELECT ps.trip_id INTO v_trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  SELECT ps.trip_id, ps.title, ps.status, ps.metadata, ps.section_type::text
    INTO v_trip_id, v_title, v_status, v_meta, v_section_type
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;

  IF jsonb_typeof(v_meta) IS DISTINCT FROM 'object' THEN
    v_meta := '{}'::jsonb;
  END IF;
  v_own := COALESCE((v_meta ->> 'decision_shape') = 'personal', false);
  v_stamp := v_meta ->> 'decided_option_id';

  -- Already closed: idempotent success only for the same outcome.
  IF v_status = 'completed' THEN
    IF v_own AND p_option_id IS NULL THEN
      RETURN jsonb_build_object(
        'section_id', p_section_id, 'option_id', NULL, 'event_id', NULL,
        'action_id', NULLIF(v_meta ->> 'followup_action_id', ''), 'tied', false, 'already_decided', true);
    END IF;
    IF NOT v_own AND p_option_id IS NOT NULL AND v_stamp = p_option_id::text THEN
      IF p_put_on_plan IS NULL AND p_book_todo IS NULL THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id AND e.trip_id = v_trip_id ORDER BY e.created_at LIMIT 1;
        RETURN jsonb_build_object(
          'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
          'action_id', NULLIF(v_meta ->> 'followup_action_id', ''), 'tied', false, 'already_decided', true);
      END IF;
      -- Same winner, but a plan event / Book: to-do was asked for: create what
      -- does not exist yet (an organizer and the job can race), decide nothing new.
      v_already := true;
    ELSE
      RAISE EXCEPTION 'This question has already been decided. Reopen it to change the answer.'
        USING ERRCODE = 'P0001', HINT = 'already_decided';
    END IF;
  END IF;

  -- ---- Own choice: just stop taking answers --------------------------------
  IF v_own THEN
    IF p_option_id IS NOT NULL OR p_put_on_plan IS NOT NULL OR p_book_todo IS NOT NULL THEN
      RAISE EXCEPTION 'An own-choice question has no single winner, so it cannot be put on the plan or booked from here'
        USING ERRCODE = 'P0001', HINT = 'own_choice';
    END IF;

    UPDATE public.planning_sections SET status = 'completed' WHERE id = p_section_id;

    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip_id, v_uid, 'poll_closed',
            jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
            jsonb_build_object('own_choice', true));

    RETURN jsonb_build_object(
      'section_id', p_section_id, 'option_id', NULL, 'event_id', NULL, 'action_id', NULL,
      'tied', false, 'already_decided', false);
  END IF;

  -- ---- Group choice: validate the winner -----------------------------------
  IF p_option_id IS NULL THEN
    RAISE EXCEPTION 'Choose the winning option' USING ERRCODE = 'P0001', HINT = 'option_required';
  END IF;

  SELECT o.title, o.description, o.place_id, o.status
    INTO v_opt_title, v_opt_desc, v_opt_place, v_opt_status
    FROM public.options o
   WHERE o.id = p_option_id AND o.section_id = p_section_id;

  IF NOT FOUND OR (v_opt_status = 'cancelled' AND NOT v_already) THEN
    RAISE EXCEPTION 'That option is not on this question any more'
      USING ERRCODE = 'P0001', HINT = 'invalid_option';
  END IF;

  -- Informational: was the vote tied at the top? (the caller may still override) Counts only people who still count, like the screen and the daily job.
  SELECT max(t.score) INTO v_top FROM public.question_vote_tally(p_section_id, true) t;
  IF COALESCE(v_top, 0) > 0 THEN
    SELECT count(*) INTO v_top_n FROM public.question_vote_tally(p_section_id, true) t WHERE t.score = v_top;
    v_tied := v_top_n > 1;
  END IF;

  -- ---- Optional: put it on the plan ----------------------------------------
  IF p_put_on_plan IS NOT NULL AND jsonb_typeof(p_put_on_plan) = 'object' THEN
    SELECT e.id INTO v_event_id
      FROM public.trip_timeline_events e
     WHERE e.source_option_id = p_option_id AND e.trip_id = v_trip_id ORDER BY e.created_at LIMIT 1;

    IF FOUND THEN
      v_event_reused := true;
    ELSE
      BEGIN
        v_event_date := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'date', '')), '')::date;
        v_start := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'start_time', '')), '')::time;
        v_end := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'end_time', '')), '')::time;
        v_all_day := COALESCE((p_put_on_plan ->> 'all_day')::boolean, v_start IS NULL);
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'The day or time for the plan is not valid' USING ERRCODE = 'P0001', HINT = 'invalid_plan_date';
      END;
      IF v_event_date IS NULL THEN
        RAISE EXCEPTION 'Pick a day to put this on the plan' USING ERRCODE = 'P0001', HINT = 'invalid_plan_date';
      END IF;

      v_category := (CASE v_section_type
        WHEN 'accommodation' THEN 'accommodation'
        WHEN 'flights'       THEN 'flight'
        WHEN 'transport'     THEN 'transport'
        WHEN 'activities'    THEN 'activity'
        WHEN 'lessons'       THEN 'activity'
        ELSE 'other'
      END)::public.timeline_event_category;

      INSERT INTO public.trip_timeline_events
        (trip_id, created_by, title, description, category, event_date, all_day, start_time, end_time, place_id, source_option_id)
      VALUES
        (v_trip_id, v_uid, left(v_opt_title, 200), v_opt_desc, v_category, v_event_date, v_all_day, v_start, v_end, v_opt_place, p_option_id)
      ON CONFLICT (trip_id, source_option_id) WHERE source_option_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_event_id;
      -- known_gaps: "Put it on the plan" landed while we were deciding: use that entry instead of failing
      IF v_event_id IS NULL THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id AND e.trip_id = v_trip_id ORDER BY e.created_at LIMIT 1;
        v_event_reused := true;
      END IF;
    END IF;
  END IF;

  -- ---- Optional: the "Book: <option>" to-do ----------------------------------
  v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
  IF p_book_todo IS NOT NULL AND jsonb_typeof(p_book_todo) = 'object' THEN
    IF v_followup IS NOT NULL THEN
      SELECT a.id INTO v_action_id FROM public.trip_actions a
       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id;
      IF FOUND THEN v_action_reused := true; END IF;
    END IF;

    IF NOT v_action_reused THEN
      BEGIN
        v_assignee := COALESCE(NULLIF(btrim(COALESCE(p_book_todo ->> 'assigned_to', '')), '')::uuid, v_uid);
        v_due := NULLIF(btrim(COALESCE(p_book_todo ->> 'due_date', '')), '')::date;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'The person or due date for the to-do is not valid' USING ERRCODE = 'P0001', HINT = 'invalid_todo';
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.trip_participants tp
         WHERE tp.trip_id = v_trip_id AND tp.user_id = v_assignee AND tp.active
      ) THEN
        RAISE EXCEPTION 'The person doing the booking has to be on the trip'
          USING ERRCODE = 'P0001', HINT = 'assignee_not_on_trip';
      END IF;

      v_kind := 'fixed';
      IF v_due IS NULL AND EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.trip_actions'::regclass AND conname = 'trip_actions_due_when_fixed'
      ) THEN
        v_kind := 'before_trip';  -- old schema cannot store "fixed, no date"
      END IF;

      v_todo_title := left(COALESCE(NULLIF(btrim(COALESCE(p_book_todo ->> 'title', '')), ''), 'Book: ' || v_opt_title), 120);

      INSERT INTO public.trip_actions (trip_id, title, notes, created_by, assigned_to, deadline_kind, due_date, section_id)
      VALUES (
        v_trip_id, v_todo_title,
        left('From the question "' || v_title || '" - decided: ' || v_opt_title || '.', 400),
        v_uid, v_assignee, v_kind, v_due, NULL)
      RETURNING id INTO v_action_id;
    END IF;
  END IF;

  -- ---- Same winner as before: only the missing extras were created ---------------
  IF v_already THEN
    IF v_action_id IS NOT NULL AND v_action_id::text IS DISTINCT FROM v_followup THEN
      UPDATE public.planning_sections
         SET metadata = v_meta || jsonb_build_object('followup_action_id', v_action_id)
       WHERE id = p_section_id;
    END IF;
    IF v_event_id IS NULL THEN
      SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
       WHERE e.source_option_id = p_option_id AND e.trip_id = v_trip_id ORDER BY e.created_at LIMIT 1;
    END IF;
    IF v_action_id IS NULL AND v_followup IS NOT NULL THEN
      SELECT a.id INTO v_action_id FROM public.trip_actions a WHERE a.id::text = v_followup AND a.trip_id = v_trip_id;
    END IF;
    RETURN jsonb_build_object(
      'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
      'action_id', v_action_id, 'tied', false, 'already_decided', true);
  END IF;

  -- ---- Close + stamp (merge, never overwrite) --------------------------------
  v_new_meta := v_meta || jsonb_build_object('decided_option_id', p_option_id);
  IF v_action_id IS NOT NULL THEN
    v_new_meta := v_new_meta || jsonb_build_object('followup_action_id', v_action_id);
  END IF;
  UPDATE public.planning_sections SET status = 'completed', metadata = v_new_meta WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid, 'poll_closed',
    jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
    jsonb_build_object(
      'decided_option_id', p_option_id,
      'decided_option_title', v_opt_title,
      'tied', v_tied,
      'event_id', v_event_id,
      'event_reused', v_event_reused,
      'action_id', v_action_id,
      'action_reused', v_action_reused));

  RETURN jsonb_build_object(
    'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
    'action_id', v_action_id, 'tied', v_tied, 'already_decided', false);
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. notify_conditional_users (live body plus the SKIP LOCKED)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_conditional_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_waiting_user RECORD;
  v_conditions_met BOOLEAN;
BEGIN
  -- Only proceed if status changed to 'confirmed'
  IF NEW.confirmation_status = 'confirmed' AND 
     (OLD.confirmation_status IS NULL OR OLD.confirmation_status != 'confirmed') THEN

    -- Find users waiting on this user
    FOR v_waiting_user IN
      SELECT user_id, trip_id, conditional_user_ids
      FROM trip_participants
      WHERE trip_id = NEW.trip_id
        AND confirmation_status = 'conditional'
        AND conditional_type IN ('users', 'both')
        AND NEW.user_id = ANY(conditional_user_ids)
    LOOP
      -- Check if their conditions are now met
      v_conditions_met := check_conditions_met(v_waiting_user.trip_id, v_waiting_user.user_id);
      
      -- Update their updated_at to signal a change (used for notifications)
      IF v_conditions_met THEN
        -- known_gaps: SKIP LOCKED. A row someone else is changing right now (that person confirming) needs no signal, and waiting for it can deadlock.
        UPDATE trip_participants
        SET updated_at = NOW()
        WHERE (trip_id, user_id) IN (SELECT w.trip_id, w.user_id FROM trip_participants w
                                      WHERE w.trip_id = v_waiting_user.trip_id AND w.user_id = v_waiting_user.user_id
                                      FOR NO KEY UPDATE SKIP LOCKED);
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Abandoned sign-ups
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_abandoned_signups(p_dry_run boolean DEFAULT true, p_older_than_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dry boolean := coalesce(p_dry_run, true);
  v_ids uuid[];
  v_cut timestamptz;
  v_never integer;
  v_col record;
  v_hit uuid[];
  v_list jsonb;
  v_deleted integer := 0;
BEGIN
  IF p_older_than_days IS NULL OR p_older_than_days < 7 THEN
    RAISE EXCEPTION 'Only accounts at least 7 days old can be purged' USING ERRCODE = '22023', HINT = 'too_recent';
  END IF;
  v_cut := now() - make_interval(days => p_older_than_days);

  -- never confirmed, never signed in, not invited from the admin side, quiet since the cut-off, and not an administrator.
  -- greatest() ignores NULLs: a re-sent confirmation or a password reset counts as activity.
  SELECT coalesce(array_agg(a.id), '{}'::uuid[]) INTO v_ids FROM auth.users a
   WHERE a.email_confirmed_at IS NULL AND a.phone_confirmed_at IS NULL AND a.confirmed_at IS NULL AND a.last_sign_in_at IS NULL
     AND a.invited_at IS NULL AND a.deleted_at IS NULL
     AND a.is_sso_user IS NOT TRUE AND a.is_anonymous IS NOT TRUE
     AND coalesce(a.raw_app_meta_data ->> 'provider', 'email') IN ('email', 'phone')
     AND a.created_at < v_cut
     AND greatest(a.created_at, a.updated_at, a.confirmation_sent_at, a.recovery_sent_at, a.email_change_sent_at) < v_cut
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = a.id AND i.provider NOT IN ('email', 'phone'))
     AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id AND u.role::text = 'admin');

  -- for a real run, hold the rows first: a confirmation or an "add to trip" arriving now waits, and the checks below see whatever was committed before the lock.
  -- A row somebody is changing right now is left for another day.
  IF NOT v_dry THEN
    SELECT coalesce(array_agg(x.id), '{}'::uuid[]) INTO v_ids FROM (
      SELECT a.id FROM auth.users a
       WHERE a.id = ANY (v_ids) AND a.email_confirmed_at IS NULL AND a.phone_confirmed_at IS NULL AND a.last_sign_in_at IS NULL
         FOR UPDATE SKIP LOCKED) x;
    PERFORM 1 FROM public.users u WHERE u.id = ANY (v_ids) FOR UPDATE;
  END IF;
  v_never := cardinality(v_ids);

  -- keep anyone who is mentioned anywhere: every id, list, text and JSON column of every table in public (bar the person's own profile row) and uploaded files.
  -- Read from the catalogue, so a table added later is covered without touching this function.
  FOR v_col IN
    SELECT n.nspname AS s, c.relname AS t, a.attname AS c, ty.typname = 'uuid' AS is_uuid
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      JOIN pg_type ty ON ty.oid = a.atttypid
     WHERE c.relkind IN ('r', 'p')
       AND ((n.nspname = 'public' AND c.relname <> 'users') OR (n.nspname = 'storage' AND c.relname = 'objects' AND a.attname IN ('owner', 'owner_id', 'name')))
       AND ty.typname IN ('uuid', '_uuid', 'text', '_text', 'varchar', '_varchar', 'json', 'jsonb')
  LOOP
    EXIT WHEN cardinality(v_ids) = 0;
    IF v_col.is_uuid THEN
      EXECUTE format('SELECT array_agg(x) FROM unnest($1) x WHERE EXISTS (SELECT 1 FROM %I.%I r WHERE r.%I = x)', v_col.s, v_col.t, v_col.c) INTO v_hit USING v_ids;
    ELSE
      EXECUTE format('SELECT array_agg(x) FROM unnest($1) x WHERE EXISTS (SELECT 1 FROM %I.%I r WHERE position(x::text in r.%I::text) > 0)', v_col.s, v_col.t, v_col.c) INTO v_hit USING v_ids;
    END IF;
    IF v_hit IS NOT NULL THEN
      v_ids := ARRAY(SELECT x FROM unnest(v_ids) x WHERE x <> ALL (v_hit));
    END IF;
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'email', a.email, 'created_at', a.created_at) ORDER BY a.created_at, a.id), '[]'::jsonb)
    INTO v_list FROM auth.users a WHERE a.id = ANY (v_ids);

  IF NOT v_dry AND cardinality(v_ids) > 0 THEN
    DELETE FROM auth.users a WHERE a.id = ANY (v_ids);   -- the profile row goes with it (users_id_fkey ON DELETE CASCADE)
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('dry_run', v_dry, 'older_than_days', p_older_than_days, 'found', cardinality(v_ids), 'deleted', v_deleted,
    'kept_because_something_refers_to_them', v_never - cardinality(v_ids), 'accounts', v_list);
END
$$;

COMMENT ON FUNCTION public.purge_abandoned_signups(boolean, integer) IS 'Lists (p_dry_run, the default) or removes accounts that were never confirmed, never signed in, not invited from the admin side, older than p_older_than_days (at least 7) and mentioned nowhere else in the database. Service role / SQL editor only. Not scheduled.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. admin_health (body of 20261222100000 with the money card's three classes, marked known_gaps)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_checks jsonb := '[]'::jsonb;
  v_status text;
  v_summary text;
  v_todo text;
  v_n bigint;
  v_m bigint;
  v_k bigint;
  v_json jsonb;
  v_json2 jsonb;
  v_last public.job_runs%ROWTYPE;
  v_last_ok timestamptz;
  v_cron_bad text;
  v_cron jsonb := '[]'::jsonb;
  v_queued timestamptz;
  v_unfinished boolean;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_spend_day numeric;
  v_spend_month numeric;
  v_cap_day numeric;
  v_cap_month numeric;
  v_ratio numeric;
  v_fx timestamptz;
  v_allowed_anon text[] := ARRAY['validate_invitation_code', 'get_invitation_preview', 'log_invitation_attempt', 'log_client_error', 'health_ping'];
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin') THEN
    RAISE EXCEPTION 'Site admins only' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;

  -- 1. the daily reminder run -----------------------------------------------------------------------------------------
  SELECT * INTO v_last FROM public.job_runs WHERE job = 'auto-chase' ORDER BY finished_at DESC LIMIT 1;
  SELECT max(finished_at) INTO v_last_ok FROM public.job_runs WHERE job = 'auto-chase' AND ok;
  v_cron_bad := NULL;
  IF to_regclass('cron.job_run_details') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'status', r.status, 'at', r.start_time, 'message', left(coalesce(r.return_message, ''), 120)) ORDER BY j.jobname), '[]'::jsonb)
        FROM cron.job j
        LEFT JOIN LATERAL (SELECT d.status, d.start_time, d.return_message FROM cron.job_run_details d WHERE d.jobid = j.jobid ORDER BY d.start_time DESC LIMIT 1) r ON true
        WHERE j.active
      $q$ INTO v_cron;
      SELECT string_agg(x ->> 'job', ', ') INTO v_cron_bad FROM jsonb_array_elements(v_cron) x WHERE x ->> 'status' IS NOT NULL AND x ->> 'status' <> 'succeeded';
      -- "succeeded" to the scheduler only means the request was QUEUED. The newest one that has had 15 minutes to finish:
      EXECUTE $q$
        SELECT max(d.start_time) FROM cron.job j JOIN cron.job_run_details d ON d.jobid = j.jobid
        WHERE j.jobname = 'auto-chase-daily' AND d.status = 'succeeded' AND d.start_time < now() - interval '15 minutes'
      $q$ INTO v_queued;
    EXCEPTION WHEN OTHERS THEN
      v_cron := '[]'::jsonb;
    END;
  END IF;
  -- Did the function actually run and finish (its own heartbeat row) since that request was queued?
  v_unfinished := v_queued IS NOT NULL AND (v_last.id IS NULL OR v_last.finished_at < v_queued);
  IF v_last.id IS NULL THEN
    v_status := 'amber';
    v_summary := 'No reminder run has been recorded yet.' || CASE WHEN v_unfinished THEN ' The scheduler sent a request ' || public._health_ago(v_queued) || ', but the function did not record a finished run.' ELSE '' END;
    v_todo := 'Normal until the next run after the auto-chase function is redeployed with the heartbeat. If it stays like this for more than a day after that, open Supabase, Edge Functions, auto-chase, Logs.';
  ELSIF v_last_ok IS NULL OR v_last_ok < now() - interval '26 hours' THEN
    v_status := 'red';
    v_summary := 'The reminder run has not worked for more than a day. Last good run: ' || public._health_ago(v_last_ok) || '.' || CASE WHEN v_unfinished THEN ' The scheduler is still sending requests, but the function is not finishing them.' ELSE '' END;
    v_todo := 'Open Supabase, Edge Functions, auto-chase, Logs and read the newest error. Then run the function once by hand (docs/RUNBOOK.md, Daily run). Until it works nobody is sent reminders.';
  ELSIF NOT v_last.ok THEN
    v_status := 'red';
    v_summary := 'The latest reminder run failed ' || public._health_ago(v_last.finished_at) || '.';
    v_todo := 'Open Supabase, Edge Functions, auto-chase, Logs and read the newest error.';
  ELSIF v_unfinished THEN
    v_status := 'amber';
    v_summary := 'The scheduler sent the reminder request ' || public._health_ago(v_queued) || ', but the function did not record a finished run. Last good run: ' || public._health_ago(v_last_ok) || '.';
    v_todo := 'The scheduler only queues the request. Open Supabase, Edge Functions, auto-chase, Logs: a refused (401) or timed-out call shows there (docs/RUNBOOK.md, section 4).';
  ELSIF v_cron_bad IS NOT NULL THEN
    v_status := 'amber';
    v_summary := 'The reminder run worked ' || public._health_ago(v_last_ok) || ', but the scheduler reported a problem with: ' || v_cron_bad || '.';
    v_todo := 'Open Supabase, Database, Cron jobs and read the latest message for that job.';
  ELSE
    v_status := 'green';
    v_summary := 'The reminder run finished ' || public._health_ago(v_last_ok) || '. It looked at ' || coalesce(v_last.counts ->> 'scanned_trips', '0') || ' trips and sent ' || coalesce(v_last.counts ->> 'emails_sent', '0') || ' emails.';
    v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('daily_run', 'Reminders', v_status, v_summary, v_todo,
    jsonb_build_object('last_ok_at', v_last_ok, 'last_run_at', v_last.finished_at, 'last_run_ok', v_last.ok, 'last_error', left(v_last.error, 300), 'last_queued_at', v_queued, 'counts', coalesce(v_last.counts, '{}'::jsonb), 'scheduler', v_cron));

  -- 2. things that went wrong in people's browsers (last 24 hours) ------------------------------------------------------
  SELECT count(*) INTO v_n FROM public.client_errors WHERE created_at >= now() - interval '24 hours';
  SELECT coalesce(jsonb_agg(g ORDER BY (g ->> 'count')::int DESC, g ->> 'message'), '[]'::jsonb) INTO v_json
  FROM (
    SELECT jsonb_build_object('message', left(e.message, 160), 'count', count(*), 'versions', (SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM unnest(array_agg(e.app_version)) v WHERE v IS NOT NULL), 'last_at', max(e.created_at)) AS g
    FROM public.client_errors e WHERE e.created_at >= now() - interval '24 hours'
    GROUP BY left(e.message, 160) ORDER BY count(*) DESC, left(e.message, 160) LIMIT 20
  ) t;
  SELECT coalesce(max((g ->> 'count')::int), 0) INTO v_m FROM jsonb_array_elements(v_json) g;
  IF v_n = 0 THEN
    v_status := 'green'; v_summary := 'No errors were reported from anyone''s browser in the last 24 hours.'; v_todo := 'Nothing to do.';
  ELSIF v_n >= 20 OR v_m >= 10 THEN
    v_status := 'red'; v_summary := v_n || ' errors were reported from people''s browsers in the last 24 hours; the most common happened ' || v_m || ' times.'; v_todo := 'Read the list below, starting at the top. If the same message shows on one app version, it came with a recent update: fix it or roll the update back.';
  ELSE
    v_status := 'amber'; v_summary := v_n || ' error' || CASE WHEN v_n = 1 THEN ' was' ELSE 's were' END || ' reported from people''s browsers in the last 24 hours.'; v_todo := 'Skim the list below. A single odd message is usually a bad connection; a message that repeats is worth fixing.';
  END IF;
  v_checks := v_checks || public._health_check('client_errors', 'Errors people hit', v_status, v_summary, v_todo, jsonb_build_object('total_24h', v_n, 'by_message', v_json));

  -- 3. emails ---------------------------------------------------------------------------------------------------------------
  SELECT coalesce(jsonb_object_agg(channel, n), '{}'::jsonb) INTO v_json FROM (SELECT channel, count(*) AS n FROM public.notifications WHERE sent_at >= now() - interval '24 hours' GROUP BY channel) c;
  v_n := coalesce((v_json ->> 'email')::bigint, 0);
  v_m := coalesce((v_json ->> 'skipped')::bigint, 0);
  IF v_last.id IS NOT NULL AND (v_last.counts ->> 'email_channel_available') = 'false' THEN
    v_status := 'red'; v_summary := 'The daily run could not send email at all: no email service is set up for it.'; v_todo := 'Check the email provider key in Supabase, Edge Functions, Secrets, then run the daily run once by hand.';
  ELSIF v_m > 0 AND v_n = 0 AND (v_last.counts ->> 'emails_sent') IS NOT NULL AND (v_last.counts ->> 'emails_sent')::int = 0 AND coalesce((v_last.counts ->> 'open_loops_found')::int, 0) > 0 THEN
    v_status := 'amber'; v_summary := v_m || ' reminder item' || CASE WHEN v_m = 1 THEN ' was' ELSE 's were' END || ' left unsent in the last 24 hours and none went out.'; v_todo := 'This is normal if everyone has switched reminders off. Otherwise open the email provider''s dashboard and look for rejected or bounced messages, then check auto-chase Logs for "email send failed".';
  ELSIF v_m > 0 THEN
    v_status := 'green'; v_summary := v_n || ' reminder item' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' emailed and ' || v_m || ' not emailed (reminders switched off, no address, or a send that failed) in the last 24 hours.'; v_todo := 'Nothing to do unless that second number looks high. Failed sends are retried by the next daily run.';
  ELSE
    v_status := 'green'; v_summary := v_n || ' reminder item' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' emailed in the last 24 hours; none held back.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('emails', 'Reminder emails', v_status, v_summary, v_todo, jsonb_build_object('by_channel_24h', v_json));

  -- 4. exchange rates -------------------------------------------------------------------------------------------------------
  -- Measured on the rates actually STORED, never on the job: the scheduler reports "succeeded" for a call the function refused.
  SELECT max(fetched_at) INTO v_fx FROM public.fx_rates;
  SELECT * INTO v_last FROM public.job_runs WHERE job = 'refresh-fx-rates' ORDER BY finished_at DESC LIMIT 1;
  IF v_fx IS NULL THEN
    v_status := 'red'; v_summary := 'There are no exchange rates saved at all.'; v_todo := 'Run the refresh-fx-rates function once by hand (Supabase, Edge Functions, refresh-fx-rates, Test).';
  ELSIF v_fx < now() - interval '5 days' THEN
    v_status := 'red'; v_summary := 'No exchange rate has been saved since ' || public._health_ago(v_fx) || '.'; v_todo := 'Open Supabase, Edge Functions, refresh-fx-rates, Logs. A 401 means the scheduled job is not sending its secret (docs/RUNBOOK.md, section 4): the scheduler still says it succeeded. Foreign-currency expenses keep their old rate until this works.';
  ELSIF v_fx < now() - interval '4 days' OR (v_last.id IS NOT NULL AND (NOT v_last.ok OR coalesce((v_last.counts ->> 'failed')::int, 0) > 0)) THEN
    v_status := 'amber'; v_summary := 'Exchange rates were last refreshed ' || public._health_ago(v_fx) || CASE WHEN v_last.id IS NOT NULL AND (NOT v_last.ok OR coalesce((v_last.counts ->> 'failed')::int, 0) > 0) THEN ', and the latest run had problems.' ELSE '.' END;
    v_todo := 'The refresh runs on weekdays, so a weekend gap is normal. Otherwise open Supabase, Edge Functions, refresh-fx-rates, Logs.';
  ELSE
    v_status := 'green'; v_summary := 'Exchange rates were refreshed ' || public._health_ago(v_fx) || '.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('fx', 'Exchange rates', v_status, v_summary, v_todo,
    jsonb_build_object('last_fetched_at', v_fx, 'last_run_at', v_last.finished_at, 'last_run_ok', v_last.ok, 'counts', coalesce(v_last.counts, '{}'::jsonb)));

  -- 5. assistant and receipt-reading spend ------------------------------------------------------------------------------------
  SELECT coalesce(sum(estimated_cost_usd), 0) INTO v_spend_day FROM public.ai_usage WHERE created_at >= v_day;
  SELECT coalesce(sum(estimated_cost_usd), 0) INTO v_spend_month FROM public.ai_usage WHERE created_at >= v_month;
  SELECT daily_usd, monthly_usd INTO v_cap_day, v_cap_month FROM public.ai_budget_config WHERE scope = 'site';
  v_ratio := greatest(CASE WHEN coalesce(v_cap_day, 0) > 0 THEN v_spend_day / v_cap_day ELSE 0 END, CASE WHEN coalesce(v_cap_month, 0) > 0 THEN v_spend_month / v_cap_month ELSE 0 END);
  IF v_cap_day IS NULL AND v_cap_month IS NULL THEN
    v_status := 'amber'; v_summary := 'No site-wide spend cap is set. Spent today: US$' || round(v_spend_day, 2) || '; this month: US$' || round(v_spend_month, 2) || '.'; v_todo := 'Set one: UPDATE ai_budget_config SET daily_usd = 15, monthly_usd = 150 WHERE scope = ''site'' (docs/RUNBOOK.md, AI limits).';
  ELSIF v_ratio >= 1 THEN
    v_status := 'red'; v_summary := 'The spend cap has been reached, so the assistant and receipt reading are refusing requests. Today US$' || round(v_spend_day, 2) || ' of ' || coalesce('US$' || round(v_cap_day, 2)::text, 'no daily cap') || '; this month US$' || round(v_spend_month, 2) || ' of ' || coalesce('US$' || round(v_cap_month, 2)::text, 'no monthly cap') || '.'; v_todo := 'If this is unexpected, look at the AI usage tab for what ran. To allow more, raise the cap (docs/RUNBOOK.md, AI limits). The day resets at midnight UTC.';
  ELSIF v_ratio >= 0.7 THEN
    v_status := 'amber'; v_summary := 'Spend is at ' || round(v_ratio * 100) || '% of a cap. Today US$' || round(v_spend_day, 2) || '; this month US$' || round(v_spend_month, 2) || '.'; v_todo := 'Look at the AI usage tab to see what is using it.';
  ELSE
    v_status := 'green'; v_summary := 'Today US$' || round(v_spend_day, 2) || ' of ' || coalesce('US$' || round(v_cap_day, 2)::text, 'no cap') || '; this month US$' || round(v_spend_month, 2) || ' of ' || coalesce('US$' || round(v_cap_month, 2)::text, 'no cap') || '.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('ai_spend', 'Assistant spend', v_status, v_summary, v_todo,
    jsonb_build_object('today_usd', round(v_spend_day, 4), 'month_usd', round(v_spend_month, 4), 'daily_cap_usd', v_cap_day, 'monthly_cap_usd', v_cap_month,
      'last_logged_call_at', (SELECT max(created_at) FROM public.ai_usage), 'calls_30d', (SELECT count(*) FROM public.ai_usage WHERE created_at >= now() - interval '30 days')));   -- the two figures answer "is usage logging recording at all?" (finding AI-16)

  -- 6. things that look stuck ---------------------------------------------------------------------------------------------------
  SELECT count(*) INTO v_n FROM public.ai_budget_reservations WHERE status = 'reserved' AND created_at < now() - interval '15 minutes';
  SELECT count(*) INTO v_m FROM public.chat_actions WHERE status = 'executing' AND started_at < now() - interval '10 minutes';
  SELECT count(*) INTO v_k FROM public.trip_participants WHERE waitlist_offer_expires_at IS NOT NULL AND waitlist_offer_expires_at < now() - interval '2 hours' AND active;
  v_json := jsonb_build_object('spend_reservations_open', v_n, 'assistant_actions_stuck', v_m, 'expired_place_offers', v_k, 'open_reservations_now', (SELECT count(*) FROM public.ai_budget_reservations WHERE status = 'reserved'));
  SELECT count(*) INTO v_n FROM public.expenses WHERE claims_sent_at IS NOT NULL AND claims_closed_at IS NULL AND claim_deadline IS NOT NULL AND claim_deadline < now() - interval '2 days';
  v_json := v_json || jsonb_build_object('receipts_open_past_deadline', v_n);
  IF (v_json ->> 'spend_reservations_open')::int + v_m + v_k + v_n = 0 THEN
    v_status := 'green'; v_summary := 'Nothing looks stuck.'; v_todo := 'Nothing to do.';
  ELSE
    v_status := 'amber';
    v_summary := concat_ws('; ',
      CASE WHEN v_k > 0 THEN v_k || ' held place' || CASE WHEN v_k = 1 THEN '' ELSE 's' END || ' offered to someone on the waiting list whose time ran out and was not cleared' END,
      CASE WHEN v_m > 0 THEN v_m || ' assistant action' || CASE WHEN v_m = 1 THEN '' ELSE 's' END || ' still saying "working" after 10 minutes' END,
      CASE WHEN v_n > 0 THEN v_n || ' receipt' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' still open for claims two days after the deadline' END,
      CASE WHEN (v_json ->> 'spend_reservations_open')::int > 0 THEN (v_json ->> 'spend_reservations_open') || ' spend hold' || CASE WHEN (v_json ->> 'spend_reservations_open') = '1' THEN '' ELSE 's' END || ' on the assistant budget not released after 15 minutes' END) || '.';
    v_todo := 'Places and receipts are cleared by the next daily run: if they are still here tomorrow, check the Daily reminders card. Assistant actions and spend holds clear themselves; if they stay, check the trip-chat function logs.';
  END IF;
  v_checks := v_checks || public._health_check('stuck', 'Stuck items', v_status, v_summary, v_todo, v_json);

  -- 7. money integrity (counts only; the full list is supabase/checks/money_integrity.sql, which judges the same way) ------------------
  -- known_gaps: broken = nobody sharing, or out by more than 1 minor unit per person, or ANY difference on an expense made since save_expense
  -- went live (2026-12-22 10:54:35 UTC), which saves exact shares. Older equal splits rounded to 2 decimals are counted, not alarmed about.
  SELECT coalesce(jsonb_object_agg(problem, n), '{}'::jsonb) INTO v_json
  FROM (
    SELECT CASE WHEN a.split_count = 0 AND a.line_item_count = 0 THEN 'no_splits_or_lines'
                WHEN a.created_at >= timestamptz '2026-12-22 10:54:35+00' OR abs(round((a.amount - a.split_sum) * a.unit)) > greatest(a.people, 1) THEN 'splits_do_not_add_up'
                ELSE 'splits_off_by_rounding' END AS problem, count(*) AS n
    FROM (
      SELECT e.id, e.amount, e.created_at,
             (SELECT count(DISTINCT s.user_id) FROM public.expense_splits s WHERE s.expense_id = e.id) AS people,
             (CASE WHEN upper(e.currency) IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') THEN 1
                   WHEN upper(e.currency) IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 1000
                   WHEN upper(e.currency) IN ('CLF','UYW') THEN 10000 ELSE 100 END)::numeric AS unit,
             (SELECT coalesce(sum(s.amount), 0) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_sum,
             (SELECT count(*) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_count,
             (SELECT count(*) FROM public.expense_line_items li WHERE li.expense_id = e.id) AS line_item_count
      FROM public.expenses e
      WHERE NOT (coalesce(e.ai_parsed, false) AND e.status IS NOT NULL AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id))
    ) a
    WHERE a.split_count = 0 AND a.line_item_count = 0 OR round((a.amount - a.split_sum) * a.unit) <> 0
    GROUP BY 1
  ) p;
  v_n := coalesce((v_json ->> 'splits_do_not_add_up')::bigint, 0);
  v_m := coalesce((v_json ->> 'no_splits_or_lines')::bigint, 0);
  v_k := coalesce((v_json ->> 'splits_off_by_rounding')::bigint, 0);
  IF v_n + v_m > 0 THEN
    v_status := 'red';
    v_summary := concat_ws('; ',
      CASE WHEN v_n > 0 THEN v_n || ' expense' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' where the shares do not add up to the amount' END,
      CASE WHEN v_m > 0 THEN v_m || ' expense' || CASE WHEN v_m = 1 THEN ' has' ELSE 's have' END || ' nobody sharing the cost' END) || '.';
    v_todo := 'Run supabase/checks/money_integrity.sql in the Supabase SQL editor to see which ones, then fix them with the people on that trip before anyone settles up.';
  ELSIF v_k > 0 THEN
    v_status := 'green';
    v_summary := 'Every expense adds up. ' || v_k || CASE WHEN v_k = 1 THEN ' older expense is' ELSE ' older expenses are' END || ' off by rounding only; the ledger shares the remainder out.';
    v_todo := 'Nothing to do.';
  ELSE
    v_status := 'green'; v_summary := 'Every expense adds up.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('money', 'Money adds up', v_status, v_summary, v_todo, v_json);

  -- 8. database surface drift (counts only; the full list is supabase/checks/api_surface.sql) -------------------------------------------
  SELECT count(*) INTO v_n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
     AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE');
  SELECT count(*), coalesce(string_agg(p.proname, ', ' ORDER BY p.proname), '') INTO v_m, v_cron_bad FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
     AND has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT (p.proname = ANY (v_allowed_anon));
  SELECT count(*) INTO v_k FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity;
  v_json := jsonb_build_object('functions_open_to_everyone', v_n, 'functions_open_to_signed_out_beyond_the_list', v_m, 'tables_without_row_security', v_k);
  IF v_n + v_m + v_k = 0 THEN
    v_status := 'green'; v_summary := 'The database''s doors are as designed: signed-out visitors can only use the sign-up and uptime functions, and every table is protected.'; v_todo := 'Nothing to do.';
  ELSE
    v_status := 'red';
    v_summary := concat_ws('; ',
      CASE WHEN v_n > 0 THEN v_n || ' function' || CASE WHEN v_n = 1 THEN ' is' ELSE 's are' END || ' open to everyone' END,
      CASE WHEN v_m > 0 THEN v_m || ' function' || CASE WHEN v_m = 1 THEN '' ELSE 's' END || ' open to signed-out visitors beyond the sign-up list (' || left(v_cron_bad, 120) || ')' END,
      CASE WHEN v_k > 0 THEN v_k || ' table' || CASE WHEN v_k = 1 THEN ' has' ELSE 's have' END || ' row protection switched off' END) || '.';
    v_todo := 'Run supabase/checks/api_surface.sql in the SQL editor for the exact names. If you did not add them, close them (REVOKE EXECUTE ... FROM PUBLIC, anon, or ENABLE ROW LEVEL SECURITY) and tell whoever made the last change.';
  END IF;
  v_checks := v_checks || public._health_check('surface', 'Database doors', v_status, v_summary, v_todo, v_json);

  RETURN jsonb_build_object(
    'generated_at', now(),
    'overall', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_checks) c WHERE c ->> 'status' = 'red') THEN 'red'
                    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_checks) c WHERE c ->> 'status' = 'amber') THEN 'amber' ELSE 'green' END,
    'checks', v_checks
  );
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.put_on_plan(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.put_on_plan(uuid, jsonb, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.notify_conditional_users() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_health() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.purge_abandoned_signups(boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_abandoned_signups(boolean, integer) TO service_role;
