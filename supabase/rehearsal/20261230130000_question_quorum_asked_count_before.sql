-- Read-only, one query, counts only. Run BEFORE applying 20261230130000_question_quorum_asked.sql: how many open questions would decide themselves under the new rule.
-- Nothing is decided by applying the migration itself (a question whose answer-by time has already passed keeps the old rule), so what matters is the questions whose time
-- is still to come. Each is counted as if its time came now, on the answers it has today; later answers, and "not started yet" turning into "started", can change that.
--   questions_this_role_can_see    every question (open or not) the role running this can read, with its trip. 0 here means "cannot see the table: do not trust the counts":
--                                  row security hides the rows from this role, and the three zeros beside it say nothing. Run it as a role that reads every row.
--   would_decide_new_rule          open questions that would decide, on today's answers, under the new rule
--   of_those_only_because_of_it    of those, the ones the rule on live today would leave open. Above 0: tell the owner how many before applying.
--   of_those_within_7_days         would_decide_new_rule whose answer-by time is in the next 7 days
-- Only the questions the hourly job looks at: reminders on, automatic deciding not off, trip not finished, not an own-choice question, not the Ideas list, not a date poll,
-- nothing booked yet. It names no functions of the migration and calls none, so it also runs for a read-only database user.
WITH q AS (
  SELECT s.id, s.trip_id, s.voting_method, s.quorum, s.vote_deadline,
         coalesce(t.confirmation_enabled, false) AS tracks_replies,
         coalesce(t.status::text IN ('trip_ongoing', 'trip_completed')
           OR (now() AT TIME ZONE coalesce(nullif(t.time_zone, ''), 'Europe/London'))::date >= t.start_date
           OR (now() AT TIME ZONE coalesce(nullif(t.time_zone, ''), 'Europe/London'))::date > t.end_date, false) AS started
    FROM public.planning_sections s
    JOIN public.trips t ON t.id = s.trip_id
   WHERE s.status <> 'completed' AND s.vote_deadline > now()
     AND t.status::text IS DISTINCT FROM 'trip_completed'
     AND (t.end_date IS NULL OR t.end_date >= (now() AT TIME ZONE coalesce(nullif(t.time_zone, ''), 'Europe/London'))::date)
     AND t.chase_settings -> 'enabled' = 'true'::jsonb
     AND lower(btrim(coalesce(t.chase_settings ->> 'auto_decide', 'true'))) NOT IN ('false', 'off', 'no', '0')
     AND coalesce(s.metadata ->> 'decision_shape', '') <> 'personal'
     AND coalesce(s.metadata ->> 'ideas_bucket', '') <> 'true'
     AND lower(btrim(s.title)) <> 'trip dates'
     AND NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND (o.status = 'booked' OR (o.status <> 'cancelled' AND jsonb_typeof(o.metadata -> 'date_range') = 'object')))
),
-- everybody still in the trip (question_voter_in_scope), and whether they are being asked (question_person_asked)
people AS (
  SELECT q.id, tp.user_id,
         NOT (q.tracks_replies AND coalesce(tp.confirmation_status::text, '') = 'pending' AND NOT q.started) AS asked
    FROM q
    JOIN public.trip_participants tp ON tp.trip_id = q.trip_id
   WHERE tp.active IS DISTINCT FROM false AND coalesce(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')
),
votes AS (
  SELECT q.id, v.option_id, v.user_id, v.rank
    FROM q
    JOIN public.options o ON o.section_id = q.id AND o.status <> 'cancelled'
    JOIN public.option_votes v ON v.option_id = o.id
),
picks AS (
  SELECT DISTINCT q.id, x.option_id, x.user_id
    FROM q
    JOIN public.options o ON o.section_id = q.id AND o.status <> 'cancelled'
    JOIN public.selections x ON x.option_id = o.id
),
-- a ranked choice scores by its place among that person's ranked choices
ranked AS (
  SELECT v.id, v.option_id,
         count(*) OVER (PARTITION BY v.id, v.user_id) - row_number() OVER (PARTITION BY v.id, v.user_id ORDER BY v.rank, v.option_id) + 1 AS points
    FROM votes v JOIN people p ON p.id = v.id AND p.user_id = v.user_id
   WHERE v.rank IS NOT NULL
),
tally AS (
  SELECT q.id, o.id AS option_id,
         CASE WHEN q.voting_method = 'ranked' THEN coalesce((SELECT sum(r.points) FROM ranked r WHERE r.id = q.id AND r.option_id = o.id), 0)
              ELSE (SELECT count(*) FROM votes v JOIN people p ON p.id = v.id AND p.user_id = v.user_id WHERE v.id = q.id AND v.option_id = o.id) END AS old_score,
         CASE WHEN q.voting_method IS DISTINCT FROM 'ranked' THEN
              (SELECT count(*) FROM picks x JOIN people p ON p.id = x.id AND p.user_id = x.user_id
                WHERE x.id = q.id AND x.option_id = o.id AND NOT EXISTS (SELECT 1 FROM votes v WHERE v.id = x.id AND v.option_id = x.option_id AND v.user_id = x.user_id)
                  AND (coalesce(q.voting_method, 'single') <> 'single' OR NOT EXISTS (SELECT 1 FROM votes v WHERE v.id = x.id AND v.user_id = x.user_id)))
              ELSE 0 END AS picked
    FROM q JOIN public.options o ON o.section_id = q.id AND o.status <> 'cancelled'
),
score AS (
  SELECT tally.id, r.new_rule, CASE WHEN r.new_rule THEN tally.old_score + tally.picked ELSE tally.old_score END AS score
    FROM tally CROSS JOIN (VALUES (true), (false)) AS r(new_rule)
),
leader AS (
  SELECT s.id, s.new_rule, max(s.score) AS top, count(*) FILTER (WHERE s.score = m.top) AS leaders
    FROM score s
    JOIN (SELECT id, new_rule, max(score) AS top FROM score GROUP BY id, new_rule) m ON m.id = s.id AND m.new_rule = s.new_rule
   GROUP BY s.id, s.new_rule
),
counted AS (
  SELECT q.id, q.vote_deadline, q.quorum,
         q.voting_method = 'ranked' AND EXISTS (SELECT 1 FROM votes v JOIN people p ON p.id = v.id AND p.user_id = v.user_id WHERE v.id = q.id AND v.rank IS NULL) AS unranked,
         (SELECT count(*) FROM people p WHERE p.id = q.id) AS in_scope,
         (SELECT count(*) FROM people p WHERE p.id = q.id AND p.asked) AS asked,
         (SELECT count(*) FROM people p WHERE p.id = q.id AND EXISTS (SELECT 1 FROM votes v WHERE v.id = q.id AND v.user_id = p.user_id)) AS old_answered,
         (SELECT count(*) FROM people p WHERE p.id = q.id AND p.asked AND (
              EXISTS (SELECT 1 FROM votes v WHERE v.id = q.id AND v.user_id = p.user_id)
              OR EXISTS (SELECT 1 FROM picks x WHERE x.id = q.id AND x.user_id = p.user_id)
              OR EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = q.id AND qp.user_id = p.user_id AND qp.kind = 'no_preference'))) AS new_answered
    FROM q
),
verdict AS (
  SELECT c.id, c.vote_deadline,
         NOT c.unranked AND coalesce(n.top, 0) > 0 AND n.leaders = 1
           AND c.new_answered >= CASE WHEN coalesce(c.quorum, 0) > 0 THEN c.quorum ELSE greatest(2, ceil(c.asked / 2.0)) END AS new_decides,
         NOT c.unranked AND coalesce(o.top, 0) > 0 AND o.leaders = 1
           AND c.old_answered >= CASE WHEN coalesce(c.quorum, 0) > 0 THEN c.quorum ELSE greatest(1, ceil(c.in_scope / 2.0)) END AS old_decides
    FROM counted c
    LEFT JOIN leader n ON n.id = c.id AND n.new_rule
    LEFT JOIN leader o ON o.id = c.id AND NOT o.new_rule
)
SELECT (SELECT count(*) FROM public.planning_sections s JOIN public.trips t ON t.id = s.trip_id) AS questions_this_role_can_see,
       count(*) FILTER (WHERE new_decides) AS would_decide_new_rule,
       count(*) FILTER (WHERE new_decides AND NOT old_decides) AS of_those_only_because_of_it,
       count(*) FILTER (WHERE new_decides AND vote_deadline <= now() + interval '7 days') AS of_those_within_7_days
  FROM verdict;
