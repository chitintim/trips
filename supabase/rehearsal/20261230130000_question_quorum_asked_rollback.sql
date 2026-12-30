-- ROLLBACK of 20261230130000_question_quorum_asked.sql: the job function as 20261222110000 left it, and the two helpers dropped. No data is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- roll back 20261230130300 first: its decide_question calls the helper dropped here
DO $$
BEGIN
  IF position('question_answer_tally' in (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'public.decide_question(uuid,uuid,jsonb,jsonb)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'question quorum rollback: run 20261230130300_decide_tied_counts_answers_rollback.sql first';
  END IF;
END
$$;
-- GUARD, before anything is changed: run only while what this file undoes is what is there (or the file has already been run). Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF coalesce((SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.auto_decide_question(uuid)')), '') NOT IN ('77bc3e958fc9ecb35a8dc18cb993a1c1', '079bee5561ca2152767df500d8f8b44f') THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: public.auto_decide_question is not the version this file undoes (md5 %). Something later replaced it, or it was changed by hand: look before going on.', (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.auto_decide_question(uuid)'));
  END IF;
END
$guard$;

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

REVOKE ALL ON FUNCTION public.auto_decide_question(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_decide_question(uuid) TO service_role;
DROP FUNCTION IF EXISTS public.question_answer_tally(uuid);
DROP FUNCTION IF EXISTS public.question_person_asked(uuid, uuid);
DROP FUNCTION IF EXISTS public.question_quorum_rule_since();
COMMIT;
