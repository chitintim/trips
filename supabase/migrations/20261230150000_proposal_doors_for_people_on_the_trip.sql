SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Somebody who has left a trip can no longer act on their own assistant suggestion (review 184, access note 2).
--
-- WHAT WAS WRONG
--   claim_proposal_action, release_proposal_action and record_proposal_created ask _assert_proposal_editor who may. It let the person who asked for the suggestion through
--   whether or not they were still on the trip. These functions run as their owner, so the rules on the table did not stop them.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   The person who asked may only while they are an active participant of the trip. Organisers on the trip and site admins as before. Same refusal, hint not_allowed.
--   NOT here: a person who left can still read a booking file they uploaded themselves (the storage rule on their own folder).
--
-- DEPENDS ON: 20261222120000 (the body this replaces). Independent of the other 20261230 files and of both lockdowns.
-- ROLLBACK: supabase/rehearsal/20261230150000_proposal_doors_for_people_on_the_trip_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF to_regprocedure('public._assert_proposal_editor(uuid)') IS NULL OR to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'proposal doors migration: _assert_proposal_editor() or is_trip_participant() is missing; apply 20261222120000 first';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public._assert_proposal_editor(p_proposal_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_creator uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in to do that.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  SELECT p.trip_id, p.created_by INTO v_trip, v_creator FROM public.ai_proposals p WHERE p.id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That suggestion no longer exists.' USING ERRCODE = 'P0002', HINT = 'proposal_not_found';
  END IF;
  -- the person who asked, only while they are on the trip: somebody who left or was taken off does nothing on it (ruling 182). coalesce: anything unknown is a "no".
  IF NOT coalesce((v_uid = v_creator AND public.is_trip_participant(v_trip, v_uid)) OR public.is_trip_organizer(v_trip, v_uid) OR public.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Only the person who asked for this, or an organiser, can approve it.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  RETURN v_trip;
END
$$;
REVOKE ALL ON FUNCTION public._assert_proposal_editor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._assert_proposal_editor(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
