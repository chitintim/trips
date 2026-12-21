-- PRE-FLIGHT for 20261222110000_questions_one_scope_rule.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.

-- A. Before the apply: a = 0 (the scope function is not there yet), b = 3 (the three functions exist), c = 3 (their bodies are exactly the baseline ones this migration was written from).
--    After the apply: a = 1, b = 3, c = 0.
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'question_voter_in_scope') AS a_scope_function,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('question_vote_tally', 'auto_decide_question', 'decide_question')) AS b_functions,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND
     ((proname = 'question_vote_tally' AND md5(prosrc) = '1602e4acf03559fb4f0aac4e0d7e14f4') OR
      (proname = 'auto_decide_question' AND md5(prosrc) = '948e346dfed8d79e173c0920dac1c405') OR
      (proname = 'decide_question' AND md5(prosrc) = 'd8a857892e7d043ee21c228fab5972fd'))) AS c_bodies_are_baseline;

-- B. The columns the migration reads (must be 13 rows of 13 expected: nothing missing)
SELECT count(*) AS b_columns_present_of_13 FROM information_schema.columns
WHERE table_schema = 'public' AND (table_name, column_name) IN (
  ('option_votes','option_id'), ('option_votes','user_id'), ('option_votes','rank'), ('options','section_id'), ('options','status'),
  ('planning_sections','trip_id'), ('planning_sections','voting_method'), ('planning_sections','quorum'), ('planning_sections','vote_deadline'),
  ('trip_participants','trip_id'), ('trip_participants','user_id'), ('trip_participants','active'), ('trip_participants','confirmation_status'));

-- C. WORKSHEET (not a check): open questions where someone who no longer counts has voted, i.e. where the old and the new count can differ. Nothing is changed for them by the apply; the screen and the daily job now agree.
SELECT ps.trip_id, ps.id AS section_id, ps.title, ps.voting_method, count(DISTINCT v.user_id) AS voters_out_of_scope
FROM public.planning_sections ps
JOIN public.options o ON o.section_id = ps.id AND o.status <> 'cancelled'
JOIN public.option_votes v ON v.option_id = o.id
WHERE ps.status <> 'completed'
  AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = ps.trip_id AND tp.user_id = v.user_id AND tp.active
                    AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled'))
GROUP BY ps.trip_id, ps.id, ps.title, ps.voting_method
ORDER BY ps.trip_id, ps.title;
