SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Dashboard in one call: my_dashboard(). Part of the performance package (W3-D): the dashboard used to load every trip's whole data set (about 17 requests per trip) just to
-- draw a badge, plus two count requests per trip for "going". This one call returns, for every trip the person can see, the trip row, their own place on it, the head counts and
-- a simple "needs you" number.
--
--   public.my_dashboard() RETURNS jsonb   one array, newest trip first (start_date descending, then id). Each element:
--     { "trip": <the whole trips row>, "is_member": bool, "my_role": "organizer" | "participant" | null,
--       "going": n, "invited": n, "participant_count": n, "capacity": n | null, "attention": n }
--     is_member / my_role come from the caller's ACTIVE place on the trip (a removed person is not a member, even though they once had a row).
--     going = active people who said yes; invited = active people who have not answered yet; participant_count = active people; capacity = trips.capacity_limit.
--     It runs with the CALLER's rights (SECURITY INVOKER), so the people allowed to see a trip, and the rows they may count, are exactly what the app showed before: nothing new is exposed.
--
-- "attention" is DELIBERATELY A SIMPLIFIED COUNT, so there is no fourth copy of the to-do engine in SQL. It counts, for a trip the caller is an active member of (0 otherwise):
--   a. RSVP: the trip asks for replies, my answer is "not answered" (or "interested" while a reply-by date is set) and bookings have not started;
--   b. questions: open group/own-choice questions I have not answered (no choice, no vote, no "no preference"), not the Ideas list, not closed, deadline not passed,
--      with at least one live option and (for group questions) no booked option, on a trip that is not finished and where I am not out;
--   c. payments (frozen trips): payments I still have to make, plus payments waiting for me to confirm;
--   d. receipts: sent receipts still open for claiming, that I am on, did not pay for, and have not claimed from or replied to;
--   e. to-dos: my own to-dos that are overdue (a fixed date before today, or "before the trip" when the trip has started), on the trip's own clock (trips.time_zone, London if unset).
-- The full to-do engine runs only when a trip is opened. The dashboard badge says "needs you" and no longer shows an exact number.
--
-- BACKWARD COMPATIBLE: one new function; nothing existing is replaced and no table changes. The currently deployed front end never calls it.
-- RE-RUNNABLE: CREATE OR REPLACE and idempotent REVOKE / GRANT.
-- ROLLBACK (nothing else depends on it until the front end that calls it ships; then the front end falls back to the old per-trip reads):
--   DROP FUNCTION IF EXISTS public.my_dashboard();
--
-- APPLY PROCEDURE (two scripts; the order between them does not matter, the function works with or without the indexes):
--   1. This file, pasted whole into the SQL editor (it is one transaction). Then record it as RUNBOOK 1.2 says.
--   2. The two indexes, from supabase/rehearsal/20261222130000_dashboard_indexes_concurrent.sql. They use CREATE INDEX CONCURRENTLY (no write lock on notifications or
--      trip_chat_messages while they build), which PostgreSQL refuses inside a transaction, so they are NOT in this file: run each of the two statements ALONE (one paste, one
--      Run). That file also says how to spot and clear a half-built index. The last step of this file only prints a NOTICE naming the indexes that are still missing.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(t, ', ' ORDER BY t) INTO v_missing
  FROM unnest(ARRAY['trips', 'trip_participants', 'planning_sections', 'options', 'selections', 'option_votes', 'question_passes', 'settlements', 'expenses',
                    'expense_item_claims', 'expense_claim_responses', 'trip_actions', 'notifications', 'trip_chat_messages']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'dashboard migration: these tables are missing (%); this is not the expected database', v_missing;
  END IF;

  SELECT string_agg(x.t || '.' || x.c, ', ' ORDER BY x.t, x.c) INTO v_missing
  FROM (VALUES
    ('trips', 'status'), ('trips', 'capacity_limit'), ('trips', 'confirmation_enabled'), ('trips', 'confirmation_deadline'), ('trips', 'time_zone'),
    ('trips', 'settlement_snapshot'), ('trips', 'start_date'),
    ('trip_participants', 'active'), ('trip_participants', 'role'), ('trip_participants', 'confirmation_status'),
    ('planning_sections', 'status'), ('planning_sections', 'vote_deadline'), ('planning_sections', 'metadata'),
    ('options', 'section_id'), ('options', 'status'), ('selections', 'option_id'), ('selections', 'user_id'), ('option_votes', 'option_id'), ('option_votes', 'user_id'),
    ('question_passes', 'section_id'), ('question_passes', 'user_id'),
    ('settlements', 'status'), ('settlements', 'from_user_id'), ('settlements', 'to_user_id'),
    ('expenses', 'ai_parsed'), ('expenses', 'status'), ('expenses', 'claims_sent_at'), ('expenses', 'claims_closed_at'), ('expenses', 'claim_deadline'), ('expenses', 'participant_ids'), ('expenses', 'paid_by'),
    ('expense_item_claims', 'expense_id'), ('expense_item_claims', 'user_id'), ('expense_claim_responses', 'expense_id'), ('expense_claim_responses', 'user_id'),
    ('trip_actions', 'assigned_to'), ('trip_actions', 'completed_at'), ('trip_actions', 'due_date'), ('trip_actions', 'deadline_kind'),
    ('notifications', 'user_id'), ('trip_chat_messages', 'user_id')
  ) AS x(t, c)
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'dashboard migration: these columns are missing (%); the time zone migration (20261221110000) and the earlier ones must be applied first', v_missing;
  END IF;

  IF to_regprocedure('public.my_dashboard()') IS NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'my_dashboard') THEN
    RAISE EXCEPTION 'dashboard migration: my_dashboard already exists with a different signature; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- my_dashboard(): every set-based, no loop of queries per trip
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH me AS (
    SELECT auth.uid() AS uid
  ),
  -- the trips the caller may see (row security applies), each with "today" on the trip's own clock
  vis AS (
    SELECT t.id, (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date AS today
    FROM public.trips t
  ),
  -- head counts: one grouped read of the people on the visible trips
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
  -- my own ACTIVE place on each trip
  mine AS (
    SELECT tp.trip_id, tp.role::text AS role, tp.confirmation_status::text AS cs
    FROM public.trip_participants tp
    JOIN me ON tp.user_id = me.uid
    WHERE tp.active
  ),
  -- a. RSVP not answered
  a_rsvp AS (
    SELECT t.id AS trip_id, 1 AS n
    FROM public.trips t
    JOIN mine m ON m.trip_id = t.id
    WHERE t.confirmation_enabled IS TRUE
      AND (m.cs = 'pending' OR (m.cs = 'interested' AND t.confirmation_deadline IS NOT NULL))
      AND t.status::text NOT IN ('booked_awaiting_departure', 'trip_ongoing', 'trip_completed')
  ),
  -- b. open questions I have not answered
  b_questions AS (
    SELECT s.trip_id, count(*)::int AS n
    FROM public.planning_sections s
    JOIN public.trips t ON t.id = s.trip_id
    JOIN mine m ON m.trip_id = s.trip_id
    CROSS JOIN me
    WHERE coalesce(s.metadata ->> 'ideas_bucket', '') <> 'true'
      AND s.status::text <> 'completed'
      AND t.status::text <> 'trip_completed'
      AND coalesce(m.cs, '') NOT IN ('declined', 'cancelled')
      AND (s.vote_deadline IS NULL OR s.vote_deadline > now())
      -- at least one live option; a group question with a booked option is decided, an own-choice question never is
      AND EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text <> 'cancelled')
      AND (coalesce(s.metadata ->> 'decision_shape', 'vote') = 'personal'
           OR NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text = 'booked'))
      -- not answered: no choice, no vote, no "no preference" / "none for me"
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.selections x ON x.option_id = o.id WHERE o.section_id = s.id AND x.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.option_votes v ON v.option_id = o.id WHERE o.section_id = s.id AND v.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = s.id AND qp.user_id = me.uid)
    GROUP BY s.trip_id
  ),
  -- c. payments on frozen trips: ones I have to make, and ones waiting for me to confirm
  c_payments AS (
    SELECT st.trip_id, count(*)::int AS n
    FROM public.settlements st
    JOIN public.trips t ON t.id = st.trip_id AND t.settlement_snapshot IS NOT NULL
    JOIN mine m ON m.trip_id = st.trip_id
    CROSS JOIN me
    WHERE (st.from_user_id = me.uid AND st.status = 'suggested')
       OR (st.to_user_id = me.uid AND st.status = 'marked_paid')
    GROUP BY st.trip_id
  ),
  -- d. sent receipts still open for claiming that I am on and have not touched
  d_receipts AS (
    SELECT e.trip_id, count(*)::int AS n
    FROM public.expenses e
    JOIN mine m ON m.trip_id = e.trip_id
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
  -- e. my overdue to-dos
  e_todos AS (
    SELECT a.trip_id, count(*)::int AS n
    FROM public.trip_actions a
    JOIN public.trips t ON t.id = a.trip_id
    JOIN vis ON vis.id = a.trip_id
    JOIN mine m ON m.trip_id = a.trip_id
    CROSS JOIN me
    WHERE a.assigned_to = me.uid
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
        'going', coalesce(c.going, 0),
        'invited', coalesce(c.invited, 0),
        'participant_count', coalesce(c.participant_count, 0),
        'capacity', t.capacity_limit,
        'attention', CASE WHEN m.trip_id IS NULL THEN 0 ELSE coalesce(attn.n, 0) END
      )
      ORDER BY t.start_date DESC, t.id
    ),
    '[]'::jsonb
  )
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
$$;

COMMENT ON FUNCTION public.my_dashboard() IS 'The dashboard in one call: every trip the caller can see with their own place, head counts and a simplified "needs you" number (not the full to-do engine). Runs with the caller''s rights.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_dashboard() TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Last step: tell the person applying which of the two indexes still need their separate (concurrent) script. A NOTICE only; this never fails.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(x.n, ', ' ORDER BY x.n) INTO v_missing
  FROM (VALUES ('idx_notifications_user_id'), ('idx_trip_chat_messages_user_id')) AS x(n)
  WHERE to_regclass('public.' || x.n) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE NOTICE 'dashboard migration: index(es) not built yet: %. Run supabase/rehearsal/20261222130000_dashboard_indexes_concurrent.sql, one statement at a time. The dashboard works without them.', v_missing;
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
