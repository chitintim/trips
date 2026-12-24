SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Email switches and "Tell the group" (fourth release, P14). Plain words: it sends nothing and schedules nothing.
--
--   users.personal_emails_enabled boolean NOT NULL DEFAULT true   emails about the person's money and their place: a payment said to be made to them, a
--                                    receipt to fill in and its result, a place offered. users.email_notifications_enabled stays the REMINDER switch.
--                                    People who had already switched emails off get BOTH off: they asked for silence. Only the person may change it.
--   public.trip_updates              short messages an organiser asked to have told ("Tell the group"); the daily email carries them for 48 hours.
--   public.tell_group(...)           the one way to write one: active organisers (or a site admin), at most 3 per trip per day.
--   public.group_updates_go_out(...) true only when the daily email is really being sent for this trip.
--
--   public.set_email_choices(...)     the one way to set the two switches apart; any other write of the old switch sets both (review 117, M3).
--
-- No function body is replaced. Needs the third release (trips.archived_at, users.deleted_at, the reminder engine). Does NOT need the money lockdown.
-- BACKWARD COMPATIBLE: a new column with a default, a new table, two new functions. The front end and the functions live today keep working.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261224100000_email_choices_and_updates_rollback.sql.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the database is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email_notifications_enabled' AND data_type = 'boolean')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'deleted_at')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'archived_at')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'chase_settings') THEN
    RAISE EXCEPTION 'email choices: users / trips do not have the columns of the third release; apply that first';
  END IF;
  IF to_regclass('public.reminder_engine_config') IS NULL OR to_regprocedure('public._assert_active_manager(uuid,uuid)') IS NULL
     OR to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NULL OR to_regprocedure('public.guard_archived_trip()') IS NULL
     OR to_regprocedure('public.attach_deleted_account_guards()') IS NULL OR to_regprocedure('public.is_active_user()') IS NULL THEN
    RAISE EXCEPTION 'email choices: the reminder engine or the third release''s guards are missing; this is not the expected database';
  END IF;
  IF to_regclass('public.trip_updates') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_updates' AND column_name = 'body') THEN
    RAISE EXCEPTION 'email choices: trip_updates already exists with another shape; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The second switch. The back-fill runs ONLY when the column is being added: a re-run must not undo anybody's later choice.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'personal_emails_enabled') THEN
    ALTER TABLE public.users ADD COLUMN personal_emails_enabled boolean NOT NULL DEFAULT true;
    UPDATE public.users SET personal_emails_enabled = false WHERE email_notifications_enabled = false;
  END IF;
END
$$;
COMMENT ON COLUMN public.users.personal_emails_enabled IS 'Emails about the person''s money and place (payments said to be made to them, receipts, a place offered). email_notifications_enabled is the reminder switch.';

-- THE OLD SCREEN'S PROMISE (security review 117, M3). The live app's one switch says "Turning this off stops all of them at once" and writes only the old column. So EVERY write of the old
-- column that does not come through set_email_choices sets BOTH switches the same way (off: both off; on: both on), the old one-click link included. Only set_email_choices sets them
-- apart: it raises app.email_choices for its own update. (A client cannot call set_config, and faking it would only change what it may already change: its own two switches.)
--   * an old "off" written over an old "off" still stops everything (a client that writes "off" means off);
--   * only the person may turn the second switch ON: somebody else's write of the old column (a site admin) can turn both off, never the second one on;
--   * a signed-in person's direct write of the second column alone is refused (use set_email_choices). The service role may (the unsubscribe link of the second switch).
-- NOT security definer: current_user tells a direct write (a signed-in client) from a definer function or the service role.
CREATE OR REPLACE FUNCTION public.guard_email_choices()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NEW.personal_emails_enabled IS DISTINCT FROM OLD.personal_emails_enabled AND auth.uid() IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Only the person can change which emails they get.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF coalesce(current_setting('app.email_choices', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NEW.email_notifications_enabled IS DISTINCT FROM OLD.email_notifications_enabled THEN
    IF NOT NEW.email_notifications_enabled OR auth.uid() IS NULL OR auth.uid() = OLD.id THEN
      NEW.personal_emails_enabled := NEW.email_notifications_enabled;
    END IF;
  ELSIF NEW.personal_emails_enabled IS DISTINCT FROM OLD.personal_emails_enabled THEN
    IF current_user IN ('authenticated', 'anon') THEN
      RAISE EXCEPTION 'Reload the page and try again.' USING ERRCODE = '42501', HINT = 'use_set_email_choices';
    END IF;
  ELSIF NOT NEW.email_notifications_enabled THEN
    NEW.personal_emails_enabled := false;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_email_choices() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_email_choices ON public.users;
CREATE TRIGGER guard_email_choices BEFORE UPDATE OF email_notifications_enabled, personal_emails_enabled ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_email_choices();

-- The one way to set the two switches apart. NULL leaves a switch as it is. A signed-in person: their own only. The service role (the unsubscribe page) names the person.
CREATE OR REPLACE FUNCTION public.set_email_choices(p_reminders boolean DEFAULT NULL, p_personal boolean DEFAULT NULL, p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_who uuid := coalesce(v_uid, p_user_id);
  v_prev text := coalesce(current_setting('app.email_choices', true), '');
  v_out jsonb;
BEGIN
  IF v_uid IS NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF v_uid IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF v_uid IS NOT NULL AND p_user_id IS NOT NULL AND p_user_id <> v_uid THEN
    RAISE EXCEPTION 'Only the person can change which emails they get.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  PERFORM set_config('app.email_choices', '1', true);
  UPDATE public.users u SET email_notifications_enabled = coalesce(p_reminders, u.email_notifications_enabled), personal_emails_enabled = coalesce(p_personal, u.personal_emails_enabled)
   WHERE u.id = v_who AND u.deleted_at IS NULL
   RETURNING jsonb_build_object('reminders', u.email_notifications_enabled, 'personal', u.personal_emails_enabled) INTO v_out;
  PERFORM set_config('app.email_choices', v_prev, true);
  IF v_out IS NULL THEN
    RAISE EXCEPTION 'That account does not exist.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  RETURN v_out;
END
$$;
REVOKE ALL ON FUNCTION public.set_email_choices(boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_email_choices(boolean, boolean, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Messages to the group
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_updates (
  id         uuid        PRIMARY KEY,
  trip_id    uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  author     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- an account is anonymised, not removed; a removed test account takes its own
  kind       text        NOT NULL CONSTRAINT trip_updates_kind_check CHECK (kind IN ('dates', 'plan', 'note', 'other')),
  body       text        NOT NULL CONSTRAINT trip_updates_body_check CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.trip_updates IS 'Short messages an organiser asked to have told. Written only by tell_group; carried by the daily email for 48 hours.';
CREATE INDEX IF NOT EXISTS trip_updates_trip_created_idx ON public.trip_updates (trip_id, created_at DESC);

ALTER TABLE public.trip_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.trip_updates TO authenticated;
GRANT ALL ON TABLE public.trip_updates TO service_role;
DROP POLICY IF EXISTS trip_updates_read ON public.trip_updates;
-- active people on the trip only (not removed, not left), and never a deleted account's left-over sign-in (review 115, rulings a and b)
CREATE POLICY trip_updates_read ON public.trip_updates FOR SELECT TO authenticated USING (public.is_trip_participant(trip_id, auth.uid()) AND (SELECT public.is_active_user()));

DROP TRIGGER IF EXISTS aa_guard_archived_trip ON public.trip_updates;
CREATE TRIGGER aa_guard_archived_trip BEFORE INSERT OR UPDATE OR DELETE ON public.trip_updates FOR EACH ROW EXECUTE FUNCTION public.guard_archived_trip();
SELECT public.attach_deleted_account_guards();

-- True only when a message would really reach the daily email: the engine is live and the trip's emails are not paused. Anyone who does not run the
-- trip is told false, never an error.
CREATE OR REPLACE FUNCTION public.group_updates_go_out(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user()   -- signed in, and the account not deleted
     AND (coalesce(public.is_admin(auth.uid()), false) OR coalesce(public.is_trip_organizer(p_trip_id, auth.uid()), false))
     AND EXISTS (SELECT 1 FROM public.reminder_engine_config c WHERE c.mode = 'live')
     AND EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.archived_at IS NULL
                   AND (t.chase_settings -> 'paused') IS DISTINCT FROM 'true'::jsonb)
$$;
REVOKE ALL ON FUNCTION public.group_updates_go_out(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_updates_go_out(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tell_group(p_trip_id uuid, p_kind text, p_body text, p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), E'\r\n?', E'\n', 'g'), E' \n\t');
  v_zone text;
  v_archived timestamptz;
  v_old public.trip_updates%ROWTYPE;
  v_at timestamptz;
BEGIN
  -- a deleted account's left-over sign-in (review 115, ruling a)
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  -- as everywhere in the app, an active organiser OR a site admin (on the trip or not); the row records who wrote it
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'That message could not be saved. Try again.' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  -- one writer per trip at a time: the day's count and the repeat check must see each other
  PERFORM pg_advisory_xact_lock(hashtextextended('tell_group:' || p_trip_id::text, 0));
  SELECT * INTO v_old FROM public.trip_updates u WHERE u.id = p_client_id;
  IF FOUND THEN
    IF v_old.trip_id <> p_trip_id OR v_old.author <> v_uid THEN
      RAISE EXCEPTION 'That message could not be saved. Try again.' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    RETURN jsonb_build_object('id', v_old.id, 'created_at', v_old.created_at, 'replayed', true);
  END IF;
  SELECT coalesce(t.time_zone, 'Europe/London'), t.archived_at INTO v_zone, v_archived FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF v_archived IS NOT NULL THEN
    RAISE EXCEPTION 'This trip is archived, so it can''t be changed. An organiser can unarchive it from the trip menu.' USING ERRCODE = 'P0001', HINT = 'archived';
  END IF;
  IF NOT public.group_updates_go_out(p_trip_id) THEN
    RAISE EXCEPTION 'This trip doesn''t send emails, so share it yourself.' USING ERRCODE = 'P0001', HINT = 'not_sending';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('dates', 'plan', 'note', 'other') THEN
    RAISE EXCEPTION 'That message could not be saved. Try again.' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF char_length(v_body) = 0 THEN
    RAISE EXCEPTION 'Write a message.' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF char_length(v_body) > 500 THEN
    RAISE EXCEPTION 'Keep the message under 500 characters.' USING ERRCODE = '22023', HINT = 'too_long';
  END IF;
  IF v_body ~ E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]' THEN
    RAISE EXCEPTION 'Use plain text in the message.' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  -- a saved door code or Wi-Fi password does not go to the group (review 117, S6): the daily email would carry it, and the group includes people who may not see it.
  -- Compared twice, ignoring case: without spaces, and as letters and digits only, so "CODE4471" is caught for a saved "CODE-4471" (review 122, note 2). Fewer than 3 characters are not
  -- looked for. The message never quotes the value. (trip_essentials arrives with 20261224110000.)
  IF to_regclass('public.trip_essentials') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.trip_essentials e
                CROSS JOIN LATERAL (SELECT lower(regexp_replace(e.value, '\s', '', 'g')) AS v, lower(regexp_replace(e.value, '[^[:alnum:]]', '', 'g')) AS a) n
                WHERE e.trip_id = p_trip_id
                  AND ((char_length(n.v) >= 3 AND strpos(lower(regexp_replace(v_body, '\s', '', 'g')), n.v) > 0)
                    OR (char_length(n.a) >= 3 AND strpos(lower(regexp_replace(v_body, '[^[:alnum:]]', '', 'g')), n.a) > 0))) THEN
      RAISE EXCEPTION 'This has a door code or booking number in it, so it can''t go in an email. Take it out and try again. People who are going can see it in the app.' USING ERRCODE = '22023', HINT = 'holds_code';
    END IF;
  END IF;
  -- "a day" is the trip's own calendar day
  IF (SELECT count(*) FROM public.trip_updates u WHERE u.trip_id = p_trip_id AND (u.created_at AT TIME ZONE v_zone)::date = (now() AT TIME ZONE v_zone)::date) >= 3 THEN
    RAISE EXCEPTION 'Three messages have gone out by email today, which is the most in a day. You can still share this one yourself.' USING ERRCODE = 'P0001', HINT = 'daily_limit';
  END IF;
  INSERT INTO public.trip_updates (id, trip_id, author, kind, body) VALUES (p_client_id, p_trip_id, v_uid, p_kind, v_body) RETURNING created_at INTO v_at;
  RETURN jsonb_build_object('id', p_client_id, 'created_at', v_at, 'replayed', false);
END
$$;
REVOKE ALL ON FUNCTION public.tell_group(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tell_group(uuid, text, text, uuid) TO authenticated;
