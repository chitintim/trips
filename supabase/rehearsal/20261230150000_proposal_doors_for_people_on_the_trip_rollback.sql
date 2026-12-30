-- ROLLBACK of 20261230150000_proposal_doors_for_people_on_the_trip: _assert_proposal_editor as 20261222120000 left it (somebody who left may act on their own suggestion again). No data is involved.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- GUARD, before anything is changed: run only while what this file undoes is what is there (or the file has already been run). Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF coalesce((SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public._assert_proposal_editor(uuid)')), '') NOT IN ('cfe26b2eea10340e0ce063a031501972', '7249ef975bde2e405e5b2ed1c71eb817') THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: public._assert_proposal_editor is not the version this file undoes (md5 %). Something later replaced it, or it was changed by hand: look before going on.', (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public._assert_proposal_editor(uuid)'));
  END IF;
END
$guard$;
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
  IF v_uid IS DISTINCT FROM v_creator AND NOT public.is_trip_organizer(v_trip, v_uid) AND NOT public.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Only the person who asked for this, or an organiser, can approve it.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  RETURN v_trip;
END
$$;
REVOKE ALL ON FUNCTION public._assert_proposal_editor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._assert_proposal_editor(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
