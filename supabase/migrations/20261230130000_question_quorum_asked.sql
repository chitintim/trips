SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Questions: the number of answers needed is measured against the people who are being ASKED (round 4 ruling 3).
--
-- THE FAULT. The card's "N of M answered" leaves out somebody who has never answered "Are you coming?" (their questions are not shown to them until they do, or
-- the trip starts). The daily job counted them in its "half of the people", and did not count "No preference" as an answer. A card could read "4 of 4 answered"
-- and need 5, so the question could never decide itself.
--
-- THE RULE. Asked = the people in "N of M answered" (countedPeople('question', ...), src/lib/todos/counted.ts): on the roster, active, not declined or
-- cancelled, and not still unanswered on the invitation of a trip that tracks replies and has not started. "Maybe", conditional and waitlisted people are asked.
-- Answered = an asked person with a vote or an old-style selection on a live option, or a "No preference"; nothing left on a cancelled option is an answer.
-- A selection also counts for its option (not on a ranked question, and not once the question is completed), as the card's tally and "Leading" already did. On a one-choice
-- question a person is one answer: with a vote on a live option, their left-over selections count nowhere. Needed = the question's own quorum exactly as typed, else
-- GREATEST(2, ceil(asked / 2)): one person's answer never decides a question by itself (review 186). The vote of somebody not yet counted still counts for its option.
--
-- QUESTIONS OPEN WHEN THIS IS APPLIED. The job looks at questions whose answer-by time passed in the last 48 hours. Under the new numbers one of those could
-- decide at the next run with no new answer. So a question whose answer-by time passed BEFORE this migration was first applied keeps the old rule; the new one
-- is for answer-by times from then on. question_quorum_rule_since() records that moment (kept when the file is run again).
--
-- WHAT THIS CHANGES
--   public.question_quorum_rule_since()          NEW  when this rule arrived (service role only).
--   public.question_person_asked(trip, user)     NEW  "asked", written once (service role only).
--   public.question_answer_tally(section)        NEW  the vote tally plus old-style selections (service role only); 20261230130300 makes decide_question use it.
--   public.auto_decide_question(section)         REPLACED (same signature, same result keys)  the counts above, read in ONE statement.
-- question_vote_tally, decide_question and question_voter_in_scope are not touched.
--
-- BACKWARD COMPATIBLE: same names, signatures and grants; the deployed front end and edge functions keep working before and after. The new front end calls
-- nothing new. RE-RUNNABLE. DEPENDS ON: 20261222110000 and the time zone column (20261221110000); NOT on the money lockdown or the users column lockdown.
-- ROLLBACK: supabase/rehearsal/20261230130000_question_quorum_asked_rollback.sql.

DO $$
DECLARE
  v_missing text;
  v_src     text;
BEGIN
  IF to_regprocedure('public.auto_decide_question(uuid)') IS NULL OR to_regprocedure('public.question_voter_in_scope(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'question quorum: auto_decide_question / question_voter_in_scope are missing (apply 20261222110000_questions_one_scope_rule.sql first)';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = 'public.auto_decide_question(uuid)'::regprocedure;
  IF md5(v_src) <> '079bee5561ca2152767df500d8f8b44f' AND position('quorum-asked:20261230130000' IN v_src) = 0 THEN
    RAISE EXCEPTION 'question quorum: auto_decide_question is not the version this was written from (md5 %); inspect it before applying', md5(v_src);
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('trips', 'confirmation_enabled'), ('trips', 'status'), ('trips', 'start_date'), ('trips', 'end_date'), ('trips', 'time_zone'),
      ('selections', 'option_id'), ('selections', 'user_id'), ('planning_sections', 'voting_method'),
      ('question_passes', 'section_id'), ('question_passes', 'user_id'), ('question_passes', 'kind')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'question quorum: expected columns are missing: %', v_missing;
  END IF;
END
$$;

-- When the rule arrived. Created once, so running the file again keeps the first moment.
DO $$
BEGIN
  IF to_regprocedure('public.question_quorum_rule_since()') IS NULL THEN
    EXECUTE format('CREATE FUNCTION public.question_quorum_rule_since() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_temp AS %L',
                   format('SELECT %L::timestamptz', now()));
  END IF;
END
$$;

-- Is this person being asked: counted in the "of M" of a question's "N of M answered". The same answer as countedPeople('question', ...) in the app
-- (compared person by person in supabase/tests/contract/quorum.test.ts). "Not started" is my_dashboard's "underway", on the trip's own clock.
CREATE OR REPLACE FUNCTION public.question_person_asked(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.question_voter_in_scope(p_trip_id, p_user_id) AND NOT EXISTS (
    SELECT 1
      FROM public.trips t
      JOIN public.trip_participants tp ON tp.trip_id = t.id AND tp.user_id = p_user_id
     WHERE t.id = p_trip_id
       AND COALESCE(t.confirmation_enabled, false)
       AND COALESCE(tp.confirmation_status::text, '') = 'pending'
       AND NOT COALESCE(
             t.status::text IN ('trip_ongoing', 'trip_completed')
             OR (now() AT TIME ZONE COALESCE(NULLIF(t.time_zone, ''), 'Europe/London'))::date >= t.start_date
             OR (now() AT TIME ZONE COALESCE(NULLIF(t.time_zone, ''), 'Europe/London'))::date > t.end_date, false));
$function$;

COMMENT ON FUNCTION public.question_person_asked(uuid, uuid) IS 'Is this person asked a trip''s questions (counted in "N of M answered"): counts in a question and is not still unanswered on the invitation of a trip that has not started.';
COMMENT ON FUNCTION public.question_quorum_rule_since() IS 'When the quorum began to be measured against the people asked; questions whose answer-by time passed before this keep the older rule.';

-- How the options stand, as the card, the Decide sheet and the job all read it: the votes of people still in the trip (question_vote_tally), plus, except on a
-- ranked or completed question, each old-style selection of theirs on a live option as one approval, once per person and option. On a one-choice question a vote on a
-- live option wins: that person's selections are not added.
CREATE OR REPLACE FUNCTION public.question_answer_tally(p_section_id uuid)
 RETURNS TABLE(opt_id uuid, score integer, first_places integer, null_rank_votes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT t.opt_id,
         t.score + CASE WHEN s.voting_method IS DISTINCT FROM 'ranked' AND s.status IS DISTINCT FROM 'completed' THEN (
           SELECT count(DISTINCT x.user_id)::integer FROM public.selections x
            WHERE x.option_id = t.opt_id AND public.question_voter_in_scope(s.trip_id, x.user_id)
              AND NOT EXISTS (SELECT 1 FROM public.option_votes v WHERE v.option_id = x.option_id AND v.user_id = x.user_id)
              AND (COALESCE(s.voting_method, 'single') <> 'single' OR NOT EXISTS (
                SELECT 1 FROM public.option_votes v2 JOIN public.options o2 ON o2.id = v2.option_id
                 WHERE o2.section_id = s.id AND o2.status <> 'cancelled' AND v2.user_id = x.user_id))) ELSE 0 END,
         t.first_places, t.null_rank_votes
    FROM public.planning_sections s CROSS JOIN LATERAL public.question_vote_tally(s.id, true) t
   WHERE s.id = p_section_id;
$function$;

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
  v_new_rule    boolean;
BEGIN
  -- quorum-asked:20261230130000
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

  -- A question whose answer-by time had already passed when this rule arrived keeps the rule it was shown under (everybody still in the trip, votes only), so
  -- applying this migration decides nothing that would not have been decided anyway.
  v_new_rule := v_deadline >= public.question_quorum_rule_since();

  -- ONE statement, so ONE snapshot: an answer arriving while the job runs cannot be counted as an answer and missed by the tally, or the other way round.
  -- The tally counts everybody still in the trip (question_voter_in_scope). "How many answered" and "how many are asked" count the people being asked
  -- (question_person_asked), the same people as the card's "N of M answered"; "No preference" is an answer, a person counts once.
  WITH picks AS (
    -- old-style selections still on a group choice: the card shows them as answers
    SELECT DISTINCT x.option_id, x.user_id
      FROM public.selections x JOIN public.options o ON o.id = x.option_id
     WHERE v_new_rule AND o.section_id = p_section_id AND o.status <> 'cancelled'
  ), tally AS (
    -- the current rule counts them for their option too (question_answer_tally); the older one counts votes only
    SELECT a.opt_id, a.score, a.null_rank_votes FROM public.question_answer_tally(p_section_id) a WHERE v_new_rule
    UNION ALL
    SELECT t.opt_id, t.score, t.null_rank_votes FROM public.question_vote_tally(p_section_id, true) t WHERE NOT v_new_rule
  ), top AS (
    SELECT max(tally.score) AS score, max(tally.null_rank_votes) AS nulls FROM tally
  ), answered AS (
    SELECT v.user_id
      FROM public.option_votes v JOIN public.options o ON o.id = v.option_id
     WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
    UNION
    SELECT picks.user_id FROM picks
    UNION
    SELECT qp.user_id FROM public.question_passes qp
     WHERE v_new_rule AND qp.section_id = p_section_id AND qp.kind = 'no_preference'
  )
  SELECT top.score, top.nulls,
         (SELECT array_agg(tally.opt_id ORDER BY tally.opt_id) FROM tally WHERE tally.score = top.score),
         (SELECT count(*) FROM answered a
           WHERE CASE WHEN v_new_rule THEN public.question_person_asked(v_trip_id, a.user_id) ELSE public.question_voter_in_scope(v_trip_id, a.user_id) END),
         (SELECT count(*) FROM public.trip_participants tp
           WHERE tp.trip_id = v_trip_id
             AND CASE WHEN v_new_rule THEN public.question_person_asked(v_trip_id, tp.user_id) ELSE public.question_voter_in_scope(v_trip_id, tp.user_id) END)
    INTO v_top, v_nulls, v_leaders, v_answers, v_in_scope
    FROM top;

  IF COALESCE(v_nulls, 0) > 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'ranked_null_rank');
  END IF;
  IF COALESCE(v_top, 0) <= 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_answers');
  END IF;

  -- Enough people must have answered: the question's own number when it has one (exactly as typed), otherwise half of the people asked (rounded up),
  -- never fewer than two, so one person asked (or nobody) is not enough for the job to decide by itself.
  v_needed := CASE
    WHEN COALESCE(v_quorum, 0) > 0 THEN v_quorum
    WHEN v_new_rule THEN GREATEST(2, ceil(v_in_scope / 2.0)::integer)
    ELSE GREATEST(1, ceil(v_in_scope / 2.0)::integer)
  END;
  IF v_answers < v_needed THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'not_enough_answers',
                                        'answered', v_answers, 'needed', v_needed);
  END IF;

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

REVOKE ALL ON FUNCTION public.question_answer_tally(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.question_answer_tally(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.question_quorum_rule_since() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.question_quorum_rule_since() TO service_role;
REVOKE ALL ON FUNCTION public.question_person_asked(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.question_person_asked(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.auto_decide_question(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_decide_question(uuid) TO service_role;
