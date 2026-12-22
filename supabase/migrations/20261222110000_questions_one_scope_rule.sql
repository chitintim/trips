SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Questions: ONE rule for who counts. W3-A (findings PLN-7, PLN-16 d, PLN-18, OPS-11).
--
-- THE RULE. A person's answer to a question counts when they are on the trip's roster, active, and have not declined or cancelled. Someone who left (no roster row), was removed
-- (active = false), declined or cancelled counts for nothing: not in the tallies, not in who is leading, not in the "enough people answered" check. Pending, interested, conditional and
-- waitlisted people DO count (they have not said they are out). The app (src/features/decisions/lib/autoDecide.ts), the edge functions (supabase/functions/_shared/decisions/autoDecide.ts)
-- and this file are checked against the SAME cases (supabase/functions/_shared/decisions/decisionParityCases.json).
--
-- WHAT THIS CHANGES
--   public.question_voter_in_scope(trip, user)  NEW  the rule above, written once; the three functions below call it.
--   public.question_vote_tally(section, in_scope_only)  REPLACED (same signature and columns)  (1) the scope test is the new function (a voter with no roster row is out);
--       (2) ranked questions score each voter's choices by their ORDER, not by the stored rank numbers: n live choices score n, n-1 ... 1, so a gap left by a cancelled option (ranks 1 and 3)
--       changes nothing; first_places = voters whose top live choice it is. Before, the gap shifted the weights.
--   public.auto_decide_question(section)  REPLACED (same signature)  the "how many answered" and "how many in scope" counts use the new function. Same decisions as before for every
--       question whose voters were all on the roster; only a voter with a roster row of active = null could differ (the column is NOT NULL, so none).
--   public.decide_question(section, option, plan, todo)  REPLACED (same signature)  its informational "tied" flag now counts in-scope voters only (it counted everyone).
--       The app shows "Tied" from the same rule, so the flag agrees with the screen and with the daily job. Nothing else in the function changed.
--
-- BACKWARD COMPATIBLE: same names, signatures, columns and grants; an old browser tab or edge function keeps working before and after. Re-runnable (CREATE OR REPLACE, idempotent grants).
-- ROLLBACK: re-create the three functions from supabase/baseline/20261221000000_baseline_functions.sql (their bodies are the pre-migration state) and DROP FUNCTION public.question_voter_in_scope(uuid, uuid).

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.planning_sections') IS NULL OR to_regclass('public.options') IS NULL OR to_regclass('public.option_votes') IS NULL OR to_regclass('public.trip_participants') IS NULL THEN
    RAISE EXCEPTION 'questions scope migration: planning_sections / options / option_votes / trip_participants are missing; this is not the expected database';
  END IF;
  IF to_regprocedure('public.question_vote_tally(uuid,boolean)') IS NULL OR to_regprocedure('public.auto_decide_question(uuid)') IS NULL
     OR to_regprocedure('public.decide_question(uuid,uuid,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'questions scope migration: question_vote_tally / auto_decide_question / decide_question are missing (apply 20261118090000_decide_and_book.sql first)';
  END IF;
  -- a later migration replaced decide_question: running this file again would silently put the older body back
  IF position('known_gaps' in (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'public.decide_question(uuid,uuid,jsonb,jsonb)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'questions scope migration: 20261223090000_known_gaps has since replaced decide_question; do not run this older file again (run the newer one if decide_question needs repairing)';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('option_votes', 'option_id', 'uuid'), ('option_votes', 'user_id', 'uuid'), ('option_votes', 'rank', 'integer'),
      ('options', 'section_id', 'uuid'), ('options', 'status', 'USER-DEFINED'),
      ('planning_sections', 'trip_id', 'uuid'), ('planning_sections', 'voting_method', 'text'), ('planning_sections', 'quorum', 'integer'), ('planning_sections', 'vote_deadline', 'timestamp with time zone'),
      ('trip_participants', 'trip_id', 'uuid'), ('trip_participants', 'user_id', 'uuid'), ('trip_participants', 'active', 'boolean'), ('trip_participants', 'confirmation_status', NULL)) AS x(t, c, ty)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c AND (x.ty IS NULL OR k.data_type = x.ty));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'questions scope migration: expected columns are missing or have another type: %', v_missing;
  END IF;
  IF (SELECT count(*) FROM pg_proc p, unnest(p.proargmodes) m WHERE p.oid = 'public.question_vote_tally(uuid,boolean)'::regprocedure AND m = 't') <> 4 THEN
    RAISE EXCEPTION 'questions scope migration: question_vote_tally does not return the four expected columns';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The rule, once: who counts in a question
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.question_voter_in_scope(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants tp
     WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id
       AND tp.active IS DISTINCT FROM false
       AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled'));
$function$;

COMMENT ON FUNCTION public.question_voter_in_scope(uuid, uuid) IS 'Does this person''s answer count in a question on this trip: on the roster, active, not declined or cancelled. The one rule shared with the app and the edge functions (decisionParityCases.json).';

-- ---------------------------------------------------------------------------------------------------------------------
-- The tally: the rule above, and ranked scores by ORDER (gaps in stored ranks change nothing)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.question_vote_tally(p_section_id uuid, p_in_scope_only boolean DEFAULT false)
 RETURNS TABLE(opt_id uuid, score integer, first_places integer, null_rank_votes integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_method  text;
  v_trip_id uuid;
BEGIN
  SELECT ps.voting_method, ps.trip_id INTO v_method, v_trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id;

  IF v_method = 'ranked' THEN
    RETURN QUERY
    WITH lv AS (
      SELECT v.option_id AS oid, v.user_id AS uid, v.rank AS rk
      FROM public.option_votes v
      JOIN public.options o ON o.id = v.option_id
      WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
        AND (NOT p_in_scope_only OR public.question_voter_in_scope(v_trip_id, v.user_id))
    ),
    pos AS (
      -- each voter's live choices in order: place 1 = their first choice; n = how many live choices they ranked
      SELECT lv.oid AS oid,
             row_number() OVER (PARTITION BY lv.uid ORDER BY lv.rk, lv.oid) AS place,
             count(*) OVER (PARTITION BY lv.uid) AS n
      FROM lv WHERE lv.rk IS NOT NULL
    ),
    nul AS (
      SELECT count(*)::integer AS n FROM lv WHERE lv.rk IS NULL
    )
    SELECT o.id,
           COALESCE(sum(pos.n - pos.place + 1), 0)::integer,
           (count(*) FILTER (WHERE pos.place = 1))::integer,
           (SELECT nul.n FROM nul)
    FROM public.options o
    LEFT JOIN pos ON pos.oid = o.id
    WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
    GROUP BY o.id;
  ELSE
    RETURN QUERY
    SELECT o.id,
           count(v.id)::integer,
           0,
           0
    FROM public.options o
    LEFT JOIN public.option_votes v ON v.option_id = o.id
      AND (NOT p_in_scope_only OR public.question_voter_in_scope(v_trip_id, v.user_id))
    WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
    GROUP BY o.id;
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The daily job: the same rule for "how many answered" and "how many are in scope" (body of 20261118090000 plus that one change)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_decide_question(p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip_id     uuid;
  v_title       text;
  v_status      public.section_status;
  v_meta        jsonb;
  v_deadline    timestamptz;
  v_trip_status text;
  v_cs          jsonb;
  v_top         integer;
  v_leaders     uuid[];
  v_nulls       integer;
  v_winner      uuid;
  v_win_title   text;
  v_answers     integer;
  v_base        jsonb;
  v_quorum      integer;
  v_in_scope    integer;
  v_needed      integer;
BEGIN
  -- Belt and braces on top of the grants: only the service role (the scheduled
  -- job) may run this; a signed-in user or the anon role never can.
  IF COALESCE(auth.role(), 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'auto_decide_question is for the scheduled job only' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'auto_decide_question is for the scheduled job only' USING ERRCODE = '42501';
  END IF;

  SELECT ps.trip_id, ps.title, ps.status, ps.metadata, ps.vote_deadline, ps.quorum
    INTO v_trip_id, v_title, v_status, v_meta, v_deadline, v_quorum
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('decided', false, 'skipped', 'not_found', 'section_id', p_section_id);
  END IF;

  v_base := jsonb_build_object('section_id', p_section_id, 'trip_id', v_trip_id, 'title', v_title);

  IF v_status = 'completed' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'already_decided');
  END IF;

  SELECT t.status::text, t.chase_settings INTO v_trip_status, v_cs FROM public.trips t WHERE t.id = v_trip_id;
  IF v_trip_status = 'trip_completed' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'trip_finished');
  END IF;

  IF jsonb_typeof(v_cs) = 'object'
     AND COALESCE(lower(v_cs ->> 'auto_decide') IN ('false', 'off', 'no', '0'), false) THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'auto_decide_off');
  END IF;

  IF jsonb_typeof(v_meta) = 'object' AND (v_meta ->> 'decision_shape') = 'personal' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'own_choice');
  END IF;

  -- The Ideas list is a place to collect suggestions, never a decision.
  IF jsonb_typeof(v_meta) = 'object' AND (v_meta ->> 'ideas_bucket') = 'true' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'ideas_bucket');
  END IF;

  -- An option already marked booked IS the outcome; never stamp another winner.
  IF EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = p_section_id AND o.status = 'booked') THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'already_booked');
  END IF;

  IF v_deadline IS NULL THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_deadline');
  END IF;
  IF v_deadline > now() THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'deadline_not_passed');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = p_section_id AND o.status <> 'cancelled') THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_options');
  END IF;

  -- The "Trip dates" poll feeds the date-setting flow; an organizer decides it.
  IF lower(btrim(v_title)) = 'trip dates' OR EXISTS (
    SELECT 1 FROM public.options o
     WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
       AND jsonb_typeof(o.metadata -> 'date_range') = 'object'
  ) THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'date_poll');
  END IF;

  -- Only answers from people who still count (public.question_voter_in_scope: on the roster, active, not declined or cancelled) count.
  SELECT max(t.score), max(t.null_rank_votes) INTO v_top, v_nulls FROM public.question_vote_tally(p_section_id, true) t;

  IF COALESCE(v_nulls, 0) > 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'ranked_null_rank');
  END IF;
  IF COALESCE(v_top, 0) <= 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_answers');
  END IF;

  SELECT count(DISTINCT v.user_id) INTO v_answers
    FROM public.option_votes v JOIN public.options o ON o.id = v.option_id
   WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
     AND public.question_voter_in_scope(v_trip_id, v.user_id);
  SELECT count(*) INTO v_in_scope FROM public.trip_participants tp
   WHERE tp.trip_id = v_trip_id AND public.question_voter_in_scope(v_trip_id, tp.user_id);

  -- Enough people must have answered: the question's own quorum when it has
  -- one, otherwise at least half of the people in scope (rounded up).
  v_needed := CASE WHEN COALESCE(v_quorum, 0) > 0 THEN v_quorum ELSE GREATEST(1, ceil(v_in_scope / 2.0)::integer) END;
  IF v_answers < v_needed THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'not_enough_answers',
                                        'answered', v_answers, 'needed', v_needed);
  END IF;

  SELECT array_agg(t.opt_id ORDER BY t.opt_id) INTO v_leaders
    FROM public.question_vote_tally(p_section_id, true) t WHERE t.score = v_top;

  IF array_length(v_leaders, 1) > 1 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'tied', true, 'tied_option_ids', to_jsonb(v_leaders));
  END IF;

  v_winner := v_leaders[1];
  SELECT o.title INTO v_win_title FROM public.options o WHERE o.id = v_winner;

  UPDATE public.planning_sections
     SET status = 'completed',
         metadata = (CASE WHEN jsonb_typeof(v_meta) = 'object' THEN v_meta ELSE '{}'::jsonb END)
                    || jsonb_build_object('decided_option_id', v_winner)
   WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, NULL, 'poll_closed',
    jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
    jsonb_build_object(
      'auto', true,
      'reason', 'deadline_passed',
      'deadline', v_deadline,
      'decided_option_id', v_winner,
      'decided_option_title', v_win_title,
      'answers', v_answers,
      'needed', v_needed,
      'in_scope', v_in_scope));

  RETURN v_base || jsonb_build_object(
    'decided', true, 'auto', true, 'option_id', v_winner, 'option_title', v_win_title, 'answers', v_answers);
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The organiser's Decide: its informational "tied" flag counts only people who still count (body as live plus that one change)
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

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit; the same as before for the three that existed)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.question_voter_in_scope(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.question_voter_in_scope(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.question_vote_tally(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.question_vote_tally(uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.auto_decide_question(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_decide_question(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) TO authenticated, service_role;
