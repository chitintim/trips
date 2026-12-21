SET LOCAL lock_timeout = '5s';

-- Plan apply (W3-B): server-side "already applied" state for AI proposals, one event per decided option, and a check-out date on bookings.
--
-- WHAT IT ADDS (nothing is removed or changed for existing rows; every old client keeps working):
--   1. public.ai_proposals.applied_keys jsonb NOT NULL DEFAULT '[]'      the list of actions of a proposal that have been claimed / applied: [ { "key": <idempotency key>, "at": <time>, "created_id": <uuid or absent> } ].
--      Until now this lived only in the approver's browser (localStorage), so a second device or a second organiser applied the same proposal again and made duplicates.
--   2. public.claim_proposal_action(p_proposal_id uuid, p_key text) RETURNS boolean      atomic: true = "you may write this action now" (the key was added), false = "already claimed, do not write".
--      public.release_proposal_action(p_proposal_id uuid, p_key text) RETURNS boolean    gives a claim back when the write FAILED, so the card can be tried again (a claim that already has a created_id is never released).
--      public.record_proposal_created(p_proposal_id uuid, p_key text, p_created_id uuid) RETURNS boolean   stores the id the action created, so a later action that points at it ("ref:<key>") still resolves after a reload or on another device.
--      public._assert_proposal_editor(p_proposal_id uuid) RETURNS uuid    internal: locks the proposal row and checks the caller may review it; returns the trip id. Nobody but the other three can call it.
--      WHO MAY CALL: the person who created the proposal, an organiser of its trip (active), or a site admin. The same people the existing UPDATE policy lets review it, plus the site admin the app already treats as an organiser.
--   3. a UNIQUE index on public.trip_timeline_events (source_option_id) WHERE source_option_id IS NOT NULL: one plan event per decided option ("Put it on the plan" could run twice and make two).
--      The migration REFUSES to apply while duplicates exist (it never deletes anything): see supabase/rehearsal/20261222120000_plan_apply_preflight.sql group B for the list to sort out by hand first.
--   4. public.bookings.end_date date NULL      the last day of a stay / journey (an accommodation banner ran to the end of the trip because no such column existed). Nothing is backfilled; the app falls back to "one night" when it is empty.
--
-- BACKWARD COMPATIBLE: an old client never names applied_keys or end_date; `select *` gains two fields and that is all. An old client that inserts a second event for the same option is refused by the new index (a plain
--   duplicate-key error); the new front end looks first and never tries.
-- RE-RUNNABLE: IF NOT EXISTS / CREATE OR REPLACE only. Grants are at the end. ROLLBACK is at the bottom of this file (a comment block).

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_bad text;
  v_dupes integer;
BEGIN
  IF to_regclass('public.ai_proposals') IS NULL OR to_regclass('public.trip_timeline_events') IS NULL OR to_regclass('public.bookings') IS NULL OR to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'plan apply migration: ai_proposals / trip_timeline_events / bookings / users are missing; this is not the expected database';
  END IF;
  IF to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL THEN
    RAISE EXCEPTION 'plan apply migration: is_trip_organizer(uuid, uuid) and is_admin(uuid) must exist';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_bad FROM (VALUES
      ('ai_proposals', 'id', 'uuid'), ('ai_proposals', 'trip_id', 'uuid'), ('ai_proposals', 'created_by', 'uuid'), ('ai_proposals', 'status', 'text'), ('ai_proposals', 'actions', 'jsonb'),
      ('trip_timeline_events', 'source_option_id', 'uuid'), ('trip_timeline_events', 'trip_id', 'uuid'),
      ('bookings', 'id', 'uuid'), ('bookings', 'booking_date', 'date')) AS x(t, c, ty)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c AND k.data_type = x.ty);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'plan apply migration: expected columns are missing or have another type: %', v_bad;
  END IF;
  -- a column of the same name but another type would be silently kept by ADD COLUMN IF NOT EXISTS
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ai_proposals' AND column_name = 'applied_keys' AND data_type <> 'jsonb') THEN
    RAISE EXCEPTION 'plan apply migration: ai_proposals.applied_keys already exists with another type';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'end_date' AND data_type <> 'date') THEN
    RAISE EXCEPTION 'plan apply migration: bookings.end_date already exists with another type';
  END IF;
  -- the function names must be free, or already ours (same signature)
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'claim_proposal_action' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'release_proposal_action' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_proposal_created' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text, p_created_id uuid')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_assert_proposal_editor' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid') THEN
    RAISE EXCEPTION 'plan apply migration: one of the proposal function names is already taken by a function with a different signature';
  END IF;
  -- the index: refuse while one decided option already has two events (never delete anything here)
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'trip_timeline_events_source_option_uidx'
             AND indexdef NOT ILIKE '%UNIQUE%source_option_id%WHERE%source_option_id IS NOT NULL%') THEN
    RAISE EXCEPTION 'plan apply migration: an index named trip_timeline_events_source_option_uidx already exists with another definition';
  END IF;
  SELECT count(*) INTO v_dupes FROM (SELECT source_option_id FROM public.trip_timeline_events WHERE source_option_id IS NOT NULL GROUP BY source_option_id HAVING count(*) > 1) d;
  IF v_dupes > 0 THEN
    RAISE EXCEPTION 'plan apply migration: % decided option(s) already have more than one plan event. Merge or delete the extra events first (supabase/rehearsal/20261222120000_plan_apply_preflight.sql, group B lists them), then apply again.', v_dupes;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.ai_proposals ADD COLUMN IF NOT EXISTS applied_keys jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS end_date date;

COMMENT ON COLUMN public.ai_proposals.applied_keys IS 'Actions of this proposal already claimed or applied: [{"key": idempotency key, "at": time, "created_id": uuid of the row it created, when it created one}]. Written only through claim_proposal_action / release_proposal_action / record_proposal_created.';
COMMENT ON COLUMN public.bookings.end_date IS 'Last day of the stay or journey (inclusive). Empty = unknown; the plan then shows one night after booking_date.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. One plan event per decided option
-- ---------------------------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS trip_timeline_events_source_option_uidx
  ON public.trip_timeline_events (source_option_id)
  WHERE source_option_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Claiming the actions of a proposal
-- ---------------------------------------------------------------------------------------------------------------------
-- Locks the proposal row (so two devices are served one after the other) and checks the caller. Returns the trip id.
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

CREATE OR REPLACE FUNCTION public.claim_proposal_action(p_proposal_id uuid, p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
BEGIN
  IF p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 128 THEN
    RAISE EXCEPTION 'That change has no usable key.' USING ERRCODE = '22023', HINT = 'bad_key';
  END IF;
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_keys) e WHERE (CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key) THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_keys || jsonb_build_array(jsonb_build_object('key', p_key, 'at', now())) WHERE id = p_proposal_id;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.release_proposal_action(p_proposal_id uuid, p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
  v_kept jsonb;
BEGIN
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  -- a claim that already recorded the row it made is a finished write: it is never given back
  SELECT coalesce(jsonb_agg(e ORDER BY o), '[]'::jsonb) INTO v_kept
    FROM jsonb_array_elements(v_keys) WITH ORDINALITY AS t(e, o)
   WHERE NOT ((CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key AND NOT (jsonb_typeof(e) = 'object' AND e ? 'created_id'));
  IF v_kept = v_keys THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_kept WHERE id = p_proposal_id;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.record_proposal_created(p_proposal_id uuid, p_key text, p_created_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
  v_new jsonb;
BEGIN
  IF p_created_id IS NULL THEN
    RAISE EXCEPTION 'There is no id to record.' USING ERRCODE = '22023', HINT = 'bad_id';
  END IF;
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  SELECT coalesce(jsonb_agg(
           CASE WHEN (CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key
                THEN (CASE WHEN jsonb_typeof(e) = 'object' THEN e ELSE jsonb_build_object('key', e #>> '{}') END) || jsonb_build_object('created_id', p_created_id)
                ELSE e END ORDER BY o), '[]'::jsonb) INTO v_new
    FROM jsonb_array_elements(v_keys) WITH ORDINALITY AS t(e, o);
  IF v_new = v_keys THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_new WHERE id = p_proposal_id;
  RETURN true;
END
$$;

COMMENT ON FUNCTION public.claim_proposal_action(uuid, text) IS 'Atomically marks one action of an AI proposal as being applied. true = the caller may write it now; false = it was already claimed (by this or another device).';
COMMENT ON FUNCTION public.release_proposal_action(uuid, text) IS 'Gives a claim back after a failed write so the action can be tried again. A claim that already has a created_id stays.';
COMMENT ON FUNCTION public.record_proposal_created(uuid, text, uuid) IS 'Stores the id of the row an action created, so later actions that refer to it with ref:<key> still resolve after a reload.';
COMMENT ON FUNCTION public._assert_proposal_editor(uuid) IS 'Internal: locks the proposal and checks the caller may review it (creator, trip organiser or site admin). Returns the trip id.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.claim_proposal_action(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_proposal_action(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.release_proposal_action(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_proposal_action(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_proposal_created(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_proposal_created(uuid, text, uuid) TO authenticated, service_role;
-- the helper is only ever called by the three functions above (they run as their owner), never by a client
REVOKE ALL ON FUNCTION public._assert_proposal_editor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._assert_proposal_editor(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------------
-- ROLLBACK (paste by hand; nothing here runs): the new front end stops claiming and looks at localStorage only, the plan falls back to one night.
--   DROP FUNCTION IF EXISTS public.claim_proposal_action(uuid, text);
--   DROP FUNCTION IF EXISTS public.release_proposal_action(uuid, text);
--   DROP FUNCTION IF EXISTS public.record_proposal_created(uuid, text, uuid);
--   DROP FUNCTION IF EXISTS public._assert_proposal_editor(uuid);
--   DROP INDEX IF EXISTS public.trip_timeline_events_source_option_uidx;
--   ALTER TABLE public.ai_proposals DROP COLUMN IF EXISTS applied_keys;      -- loses the applied-state of proposals
--   ALTER TABLE public.bookings DROP COLUMN IF EXISTS end_date;              -- loses any check-out dates entered
-- ---------------------------------------------------------------------------------------------------------------------
