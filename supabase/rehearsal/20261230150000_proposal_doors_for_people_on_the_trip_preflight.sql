-- PRE-FLIGHT for 20261230150000_proposal_doors_for_people_on_the_trip.sql. READ-ONLY (SELECTs only). Run before applying; every query has a "Safe if" line.

-- 1. The body is the one of 20261222120000, or already the new one. Safe if: one row, known = true. Otherwise it drifted: read it before it is overwritten.
SELECT md5(replace(p.prosrc, E'\r', '')) AS body_md5, md5(replace(p.prosrc, E'\r', '')) IN ('7249ef975bde2e405e5b2ed1c71eb817', 'cfe26b2eea10340e0ce063a031501972') AS known
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_assert_proposal_editor';

-- 2. For information: suggestions whose asker is no longer on the trip. Safe if: any answer.
SELECT count(*) AS asked_by_somebody_now_off_the_trip
FROM public.ai_proposals a
WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = a.trip_id AND p.user_id = a.created_by AND p.active);
