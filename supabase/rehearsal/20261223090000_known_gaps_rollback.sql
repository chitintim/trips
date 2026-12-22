-- ROLLBACK for 20261223090000_known_gaps.sql (package T1). Paste as ONE batch in the SQL editor.
-- Puts the three functions back exactly as they were and drops the purge. No table or row was changed by the migration, so there is nothing else to undo.
-- (Accounts already removed by the purge stay removed: they had never been confirmed or used, and the person can simply sign up again.)
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP FUNCTION IF EXISTS public.purge_abandoned_signups(boolean, integer);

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
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('id', p_client_id, 'created', v_n = 1, 'replayed', v_n = 0);
END
$$;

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
      RETURNING id INTO v_event_id;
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
        UPDATE trip_participants
        SET updated_at = NOW()
        WHERE trip_id = v_waiting_user.trip_id
          AND user_id = v_waiting_user.user_id;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
