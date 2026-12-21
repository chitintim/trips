SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- API surface hardening: who may call which database function, plus the small integrity holes found in the 2026-12 review (package W1-B).
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. Function access (SEC-2, SEC-47, SEC-33). Every function in the public schema is now granted on purpose. Before, 38 of the 158 were open to anyone with the public key (anon) and 77 to every
--      signed-in person, mostly through the default "PUBLIC" grant. After:
--        * anon (not signed in): only validate_invitation_code, get_invitation_preview, log_invitation_attempt, log_client_error (sign-up, the invitation page, error reports);
--        * signed-in people (authenticated): the functions the app and the edge functions call with the person's own sign-in, and the helpers the row-level-security policies call;
--        * trigger functions, rate-limit helpers, token helpers, log helpers: nobody through the API (the service role keeps what it uses). Triggers fire without any EXECUTE grant.
--      Any function that exists on the database but is not on the lists below gets no PUBLIC and no anon access and keeps authenticated only if it had it (reported with a NOTICE).
--   2. "Member" now means an ACTIVE member (SEC-44). is_trip_participant, is_trip_organizer, can_view_trip (participant branch) add "AND active"; shares_trip_with requires the CALLER to be active (the other person may have been removed, so their name still shows in shared money history). People who declined or
--      cancelled stay active, so they keep their money pages. A removed person (active = false) loses access, and can no longer put themselves back: a new trigger refuses a plain member's
--      change of their own active (false -> true), waitlist_offer_expires_at (to a value) or role.
--      The same goes for the money tables: expenses, splits, receipt lines, claims, payments and claim links had their own inline membership test that ignored "active"; those policies (18 of them) now
--      also require an active row, so removal really cuts off the money pages. (The remaining older inline policies - comments, options, planning sections, selections, receipt files - are W3-C.)
--   3. Leaving with a balance (SEC-45). Deleting a participant row now runs the same balance and payment checks as removing them (a person whose trip or account is being deleted is exempt).
--   4. Invitations. mark_invitation_used / assign_user_to_trip only work for the signed-in person's own id (the app always passes its own id), anon can no longer call them, and assign_user_to_trip
--      refuses an invitation that had already expired when it was used (SEC-47). Codes come from a secure random source (SEC-46). The invitation preview counts only active people (PPL-12).
--   5. Helpers answer only to members (SEC-DB-11 / SEC-2): question_pass_trip_id, _trip_frozen_for_write, _expense_frozen_for_write return nothing / false for a stranger and take no lock for them.
--   6. fx_rates (SEC-7): the client INSERT policy is dropped (only the refresh job, as service role, writes rates) and a rate must be > 0 and < 1,000,000.
--   7. activity_feed (SEC-8): a client may only write rows as themselves (or with no actor, as the deployed app does while a profile loads). option_votes (SEC-26): a vote cannot be moved to another trip's option. ai_proposals.trip_id becomes immutable.
--   8. Settlements (SEC-27): the creator's 24-hour delete right applies to suggested payments only; an organiser can no longer change the amount or currency of a CONFIRMED payment (site admin excepted).
--   9. log_client_error (SEC-28): does nothing when more than 300 errors arrived in the last 10 minutes. A daily job "purge-logs" (03:00 UTC) deletes old rows from the log tables.
--  10. mark_booked (SEC-29): authorises before locking; checks currency (three capital letters), document link (http/https), place (on this trip) and amount (below 100,000,000: the column is numeric(10,2)).
--  11. receipt_claim_act (SEC-30): a person using an emailed link only ever sees the app's own wording or "Couldn't save that, try again", never a raw database message.
--
-- WHAT IT DOES NOT TOUCH: table grants (except fx_rates writes), the other policies, any function body not named above. Old browsers and edge functions keep working: every function they call
--   is still granted to the role they use (the list is generated from the code by scripts/list-client-rpcs.mjs and checked in the pglite suite and supabase/checks/api_surface.sql).
--
-- ROLLBACK: supabase/rehearsal/20261221090000_api_surface_rollback.sql puts the previous grants, bodies and policies back. Read-only checks: supabase/rehearsal/20261221090000_api_surface_preflight.sql (before) and supabase/checks/api_surface.sql (after).
-- RE-RUNNABLE: CREATE OR REPLACE / ALTER POLICY / DROP ... IF EXISTS only. Safe to paste inside begin; ... commit;.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
  v_n integer;
BEGIN
  SELECT string_agg(t, ', ') INTO v_missing FROM unnest(ARRAY['trips', 'users', 'trip_participants', 'expenses', 'settlements', 'activity_feed', 'fx_rates', 'options', 'option_votes',
      'planning_sections', 'ai_proposals', 'client_errors', 'invitation_attempts', 'invitations', 'bookings', 'places', 'client_direct_writes', 'payment_confirm_rate_limits',
      'receipt_claim_rate_limits']) AS t WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'api surface migration: these tables are missing, so this is not the expected database: %', v_missing;
  END IF;

  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('trip_participants', 'trip_id', 'uuid'), ('trip_participants', 'user_id', 'uuid'), ('trip_participants', 'active', 'boolean'), ('trip_participants', 'role', NULL),
      ('trip_participants', 'waitlist_offer_expires_at', 'timestamp with time zone'), ('trips', 'created_by', 'uuid'), ('users', 'role', NULL),
      ('invitations', 'used_by', 'uuid'), ('invitations', 'used_at', 'timestamp with time zone'), ('invitations', 'expires_at', 'timestamp with time zone'), ('invitations', 'code', 'text'),
      ('client_errors', 'created_at', 'timestamp with time zone'), ('invitation_attempts', 'created_at', 'timestamp with time zone'),
      ('payment_confirm_rate_limits', 'window_start', 'timestamp with time zone'), ('receipt_claim_rate_limits', 'window_start', 'timestamp with time zone'),
      ('client_direct_writes', 'at', 'timestamp with time zone'), ('fx_rates', 'rate', 'numeric'), ('activity_feed', 'actor', 'uuid'), ('ai_proposals', 'trip_id', 'uuid'),
      ('bookings', 'amount', 'numeric'), ('bookings', 'currency', 'text'), ('bookings', 'document_url', 'text'), ('bookings', 'place_id', 'uuid'), ('places', 'trip_id', 'uuid'),
      ('settlements', 'status', 'text'), ('settlements', 'amount', 'numeric'), ('settlements', 'currency', 'text')) AS x(t, c, ty)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c AND (x.ty IS NULL OR k.data_type = x.ty));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'api surface migration: expected columns are missing or have another type: %', v_missing;
  END IF;

  -- the functions this migration replaces must exist with the signatures it was written against (a different signature would create a second function next to the live one)
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY[
      'public.is_trip_participant(uuid,uuid)', 'public.is_trip_organizer(uuid,uuid)', 'public.can_view_trip(uuid,uuid)', 'public.shares_trip_with(uuid)', 'public.is_admin(uuid)',
      'public.question_pass_trip_id(uuid)', 'public._trip_frozen_for_write(uuid)', 'public._expense_frozen_for_write(uuid)', 'public.mark_invitation_used(uuid,uuid)',
      'public.assign_user_to_trip(uuid,uuid)', 'public.generate_invitation_code()', 'public.get_invitation_preview(text)', 'public.guard_participant_removal()',
      'public.guard_immutable_keys()', 'public.guard_settlement_party_update()', 'public.log_client_error(text,text,text,text,text,text)', 'public.mark_booked(uuid,jsonb)',
      'public.receipt_claim_act(text,text,jsonb)', 'public.assert_can_manage_trip(uuid,uuid)', 'public.trip_participant_balance_minor(uuid,uuid)']) AS s WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'api surface migration: these functions are missing or have a different signature than the one this migration replaces: %', v_missing;
  END IF;
  SELECT count(*) INTO v_n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('is_trip_participant', 'is_trip_organizer', 'can_view_trip', 'shares_trip_with', 'is_admin',
      'question_pass_trip_id', '_trip_frozen_for_write', '_expense_frozen_for_write', 'mark_invitation_used', 'assign_user_to_trip', 'generate_invitation_code', 'get_invitation_preview',
      'guard_participant_removal', 'guard_immutable_keys', 'guard_settlement_party_update', 'log_client_error', 'mark_booked', 'receipt_claim_act');
  IF v_n <> 18 THEN
    RAISE EXCEPTION 'api surface migration: one of the functions it replaces has more than one version (overload): % found, expected 18', v_n;
  END IF;

  -- the policies that are altered in place must exist
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_feed' AND policyname = 'Participants can write their own activity' AND cmd = 'INSERT')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'option_votes' AND policyname = 'Participants can update their own vote' AND cmd = 'UPDATE')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'settlements' AND policyname = 'Creator, organizer or admin can delete settlement' AND cmd = 'DELETE') THEN
    RAISE EXCEPTION 'api surface migration: one of the policies it alters (activity_feed insert, option_votes update, settlements delete) is missing or renamed';
  END IF;

  -- a secure random source for invitation codes: pgcrypto must be reachable from the function's search path (public, extensions)
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = 'gen_random_bytes' AND p.pronamespace IN (to_regnamespace('public'), to_regnamespace('extensions'))) THEN
    RAISE EXCEPTION 'api surface migration: gen_random_bytes (pgcrypto) is not in the public or extensions schema';
  END IF;

  -- the new rate limits must not break a rate already stored
  IF EXISTS (SELECT 1 FROM public.fx_rates WHERE rate >= 1000000) THEN
    RAISE EXCEPTION 'api surface migration: fx_rates already holds a rate of 1,000,000 or more; look at it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Who counts as "in this trip"
-- ---------------------------------------------------------------------------------------------------------------------
-- Used by the three helpers that answer questions about a trip by its id. System callers (no sign-in at all: the service role, cron, the SQL editor) always get the real answer. A signed-in person
-- gets it only for a trip they have a row on (ANY row, so a removed person is still held to the freeze rules), made, or administer. Nobody gets a lock or an answer for a trip that is not theirs.
CREATE OR REPLACE FUNCTION public._caller_related_to_trip(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT auth.uid() IS NULL
      OR EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = auth.uid())
      OR public.is_admin(auth.uid())
$$;

-- the frozen check itself, without the caller test (the previous body of _trip_frozen_for_write)
CREATE OR REPLACE FUNCTION public._trip_frozen_raw(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_frozen boolean;
BEGIN
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = p_trip_id FOR SHARE;
  RETURN coalesce(v_frozen, false);
END
$$;

CREATE OR REPLACE FUNCTION public._trip_frozen_for_write(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT public._caller_related_to_trip(p_trip_id) THEN
    RETURN false;   -- not their trip: no answer, and no lock on the trip row
  END IF;
  RETURN public._trip_frozen_raw(p_trip_id);
END
$$;

-- an expense's trip is "theirs" if they are related to the trip, or they are the person who paid it (a payer can still delete their own expense after leaving)
CREATE OR REPLACE FUNCTION public._expense_frozen_for_write(p_expense_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_trip uuid;
  v_payer uuid;
BEGIN
  SELECT e.trip_id, e.paid_by INTO v_trip, v_payer FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_trip IS NULL THEN
    RETURN false;
  END IF;
  IF NOT (public._caller_related_to_trip(v_trip) OR v_payer = auth.uid()) THEN
    RETURN false;
  END IF;
  RETURN public._trip_frozen_raw(v_trip);
END
$$;

CREATE OR REPLACE FUNCTION public.question_pass_trip_id(p_section_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT ps.trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id AND public._caller_related_to_trip(ps.trip_id)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Membership means ACTIVE membership (SEC-44)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_trip_participant(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
    AND user_id = p_user_id
    AND active
  );
$$;

CREATE OR REPLACE FUNCTION public.is_trip_organizer(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
    AND user_id = p_user_id
    AND role = 'organizer'
    AND active
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is trip creator
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id
  ) OR EXISTS (
    -- User is an active trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id AND active
  ) OR EXISTS (
    -- Trip is public (any authenticated user can view)
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND is_public = true
  );
$$;

-- people you share a trip with: YOU must be an active member; the OTHER person may have been removed since. A removed person's name and picture still show in the money history
-- (expenses, payments) of the people who shared a trip with them, as "left the trip"; the removed person themselves, being inactive, sees nobody (people who declined are still active).
CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants mine
    JOIN public.trip_participants theirs
      ON theirs.trip_id = mine.trip_id
    WHERE mine.user_id = auth.uid()
      AND mine.active
      AND theirs.user_id = p_other_user
  );
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Removal rules: one shared check, used when someone is removed (active -> false) and when their row is deleted (SEC-45)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._assert_participant_removable(p_trip_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_net numeric;
  v_unconv int;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.settlements st
    WHERE st.trip_id = p_trip_id
      AND (st.from_user_id = p_user_id OR st.to_user_id = p_user_id)
      AND coalesce(st.status, 'confirmed') <> 'confirmed'
  ) THEN
    RAISE EXCEPTION 'Cannot remove this person: a payment involving them is still in progress (suggested or marked paid). Let it finish first, or, if it is only an out-of-date suggestion, ask an organizer to unfreeze balances on the Settle up tab (and freeze again) to refresh the suggestions.'
      USING ERRCODE = '23514';
  END IF;

  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv
  FROM public.trip_participant_balance_minor(p_trip_id, p_user_id) b;

  IF v_unconv > 0 THEN
    RAISE EXCEPTION 'Cannot remove this person: % expense(s) involving them have no exchange rate yet, so their balance is unknown.', v_unconv
      USING ERRCODE = '23514';
  END IF;

  IF abs(v_net) > 1 THEN
    RAISE EXCEPTION 'Cannot remove this person: they still have an open balance. Settle up first.'
      USING ERRCODE = '23514';
  END IF;
END
$$;

-- same behaviour as before: only a true -> false change of active, system callers (no sign-in) are not blocked
CREATE OR REPLACE FUNCTION public.guard_participant_removal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT (OLD.active IS TRUE AND NEW.active IS NOT TRUE) THEN
    RETURN NEW;
  END IF;
  -- System callers (service role, SQL editor, cron) are not blocked.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public._assert_participant_removable(OLD.trip_id, OLD.user_id);
  RETURN NEW;
END
$$;

-- deleting a participant row is a removal too. Skipped for: system callers; a person already removed (the check ran then); and a row going away because its trip or its account is being deleted.
CREATE OR REPLACE FUNCTION public.guard_participant_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR OLD.active IS NOT TRUE THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id) OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  PERFORM public._assert_participant_removable(OLD.trip_id, OLD.user_id);
  RETURN OLD;
END
$$;

-- a plain member cannot put themselves back on a trip, take a place on the waitlist, or change their role. Organisers, site admins and system callers can.
-- (Clearing a waitlist offer, setting it to empty, stays allowed: it only ever hurts the person doing it.)
CREATE OR REPLACE FUNCTION public.guard_participant_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.is_admin(v_uid) OR public.is_trip_organizer(OLD.trip_id, v_uid) THEN
    RETURN NEW;
  END IF;
  IF OLD.active IS NOT TRUE AND NEW.active IS TRUE THEN
    RAISE EXCEPTION 'Only an organiser can add someone back to a trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.waitlist_offer_expires_at IS NOT NULL AND NEW.waitlist_offer_expires_at IS DISTINCT FROM OLD.waitlist_offer_expires_at THEN
    RAISE EXCEPTION 'Only an organiser can offer a waitlist place' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Only trip organizers may change participant roles' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS guard_participant_self_update ON public.trip_participants;
CREATE TRIGGER guard_participant_self_update
  BEFORE UPDATE OF active, waitlist_offer_expires_at, role ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_self_update();

DROP TRIGGER IF EXISTS guard_participant_delete ON public.trip_participants;
CREATE TRIGGER guard_participant_delete
  BEFORE DELETE ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_delete();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Invitations
-- ---------------------------------------------------------------------------------------------------------------------
-- Only for the signed-in person's own id (the app always passes its own). The service role (admin tooling) may still pass any id.
CREATE OR REPLACE FUNCTION public.mark_invitation_used(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'An invitation can only be used for your own account' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;

  -- Update the invitation
  UPDATE invitations
  SET
    used_by = p_user_id,
    used_at = NOW(),
    current_uses = current_uses + 1,
    status = 'pending_verification'::invitation_status
  WHERE id = p_invitation_id
    AND (used_by IS NULL OR used_by = p_user_id) -- Allow same user to retry
    AND (max_uses IS NULL OR current_uses < max_uses)
    AND (expires_at IS NULL OR expires_at > NOW());

  -- Return true if a row was updated
  RETURN FOUND;
END;
$$;

-- Same rule for the id. The invitation must have been used before it expired (used_at <= expires_at): someone who used it in time and is finishing sign-up later is still let in.
CREATE OR REPLACE FUNCTION public.assign_user_to_trip(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_trip_id UUID;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'An invitation can only be used for your own account' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;

  -- Get the trip_id from the invitation
  SELECT trip_id INTO v_trip_id
  FROM invitations
  WHERE id = p_invitation_id
    AND used_by = p_user_id
    AND (expires_at IS NULL OR used_at IS NULL OR used_at <= expires_at);

  -- If invitation has a trip_id, add user as participant
  IF v_trip_id IS NOT NULL THEN
    INSERT INTO trip_participants (trip_id, user_id, role)
    VALUES (v_trip_id, p_user_id, 'participant')
    ON CONFLICT (trip_id, user_id) DO NOTHING;

    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- 20 capital hex characters (80 bits) from a secure random source instead of md5(random()).
CREATE OR REPLACE FUNCTION public.generate_invitation_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  new_code text;
  code_exists boolean;
BEGIN
  LOOP
    new_code := upper(encode(gen_random_bytes(10), 'hex'));

    -- Check if code already exists (using new_code to avoid ambiguity)
    SELECT EXISTS(
      SELECT 1 FROM public.invitations WHERE invitations.code = new_code
    ) INTO code_exists;

    -- Exit loop if unique
    EXIT WHEN NOT code_exists;
  END LOOP;

  RETURN new_code;
END;
$$;

-- the invitation page's "N confirmed" counts people who are still on the trip (PPL-12)
CREATE OR REPLACE FUNCTION public.get_invitation_preview(p_code text)
 RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.name                                   AS trip_name,
    t.location                               AS location,
    t.start_date                             AS start_date,
    t.end_date                               AS end_date,
    t.id::text                               AS accent_seed,
    t.estimated_accommodation_cost::numeric  AS estimated_cost,
    t.accommodation_cost_currency            AS cost_currency,
    (
      SELECT count(*)::int
      FROM public.trip_participants tp
      WHERE tp.trip_id = t.id
        AND tp.confirmation_status = 'confirmed'
        AND tp.active
    )                                        AS confirmed_count,
    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)) AS organizer_first_name
  FROM public.invitations i
  JOIN public.trips t ON t.id = i.trip_id
  LEFT JOIN public.users u ON u.id = t.created_by
  WHERE i.code = upper(p_code)
    AND i.used_by IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND i.trip_id IS NOT NULL;

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Integrity: keys that never change, settlements, policies
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_immutable_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN
      RAISE EXCEPTION 'expenses.trip_id is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'expense_splits' THEN
    IF NEW.expense_id IS DISTINCT FROM OLD.expense_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'expense_splits keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'settlements' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.from_user_id IS DISTINCT FROM OLD.from_user_id
       OR NEW.to_user_id IS DISTINCT FROM OLD.to_user_id THEN
      RAISE EXCEPTION 'settlements keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trips' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'trips.created_by is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trip_participants' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'trip_participants keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'ai_proposals' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN
      RAISE EXCEPTION 'ai_proposals.trip_id is immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trigger_guard_immutable_keys ON public.ai_proposals;
CREATE TRIGGER trigger_guard_immutable_keys
  BEFORE UPDATE ON public.ai_proposals
  FOR EACH ROW EXECUTE FUNCTION public.guard_immutable_keys();

CREATE OR REPLACE FUNCTION public.guard_settlement_party_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  is_privileged boolean;
  v_uid uuid := auth.uid();
  v_rest_same boolean;
BEGIN
  is_privileged := (OLD.created_by = v_uid AND OLD.created_at > now() - interval '24 hours'
                      AND public._settlement_can_manage(OLD.trip_id, v_uid))
                    OR public.is_trip_organizer(OLD.trip_id, v_uid);

  -- Nobody sets last_retracted_at directly: whatever the client sent is discarded, then the guard itself stamps it
  -- when (and only when) the payment goes back from marked_paid to suggested.
  NEW.last_retracted_at := OLD.last_retracted_at;
  IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
    NEW.last_retracted_at := now();
  END IF;

  -- The flag only exists while the payment is marked paid.
  IF NEW.status IS DISTINCT FROM 'marked_paid' THEN
    NEW.receipt_disputed_at := NULL;
  END IF;

  IF is_privileged THEN
    -- An organizer may edit a payment, but never into NaN / Infinity / zero / negative / absurd.
    IF NEW.amount IS DISTINCT FROM OLD.amount
       AND (NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000)) THEN
      RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    -- A payment the receiver has confirmed is a record: its amount and currency can no longer be changed (only a site admin can correct it).
    IF OLD.status = 'confirmed'
       AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency)
       AND NOT public.is_admin(v_uid) THEN
      RAISE EXCEPTION 'A confirmed payment can no longer be changed' USING ERRCODE = '42501', HINT = 'confirmed';
    END IF;
    IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- Taking a payment back: the mark-paid details no longer apply. Only fields the organizer did NOT
      -- explicitly change in this same update are reset (a value they set on purpose is kept).
      IF NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method THEN NEW.payment_method := NULL; END IF;
      IF NEW.notes IS NOT DISTINCT FROM OLD.notes THEN NEW.notes := NULL; END IF;
      IF NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN NEW.settled_at := COALESCE(OLD.created_at, now()); END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'May not change who created this settlement or when';
  END IF;

  IF v_uid = OLD.from_user_id THEN
    IF OLD.status = 'suggested' AND NEW.status = 'marked_paid' THEN
      IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency THEN
        RAISE EXCEPTION 'Payer may not change the settlement amount or currency';
      END IF;
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "I've sent it - ask again": clear the receiver's "not received", nothing else. SERVER ONLY: a payer must not
      -- be able to erase the receiver's "no" with a direct client update. clear_receipt_dispute() (service role only,
      -- after payment-notice's own checks and caps) sets auth.role() = 'service_role' with auth.uid() = the payer.
      IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'A not-received flag can only be cleared by asking the receiver again from the app';
      END IF;
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NULL OR NEW.receipt_disputed_at IS NOT NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- "I haven't paid yet": retract. Only the mark-paid details, the flag and the guard-stamped boundary may differ.
      v_rest_same := (to_jsonb(NEW) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at')
                     IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at');
      IF NOT v_rest_same THEN
        RAISE EXCEPTION 'Taking a payment back may not change the amount, currency or people';
      END IF;
      NEW.payment_method := NULL;
      NEW.notes := NULL;
      NEW.settled_at := COALESCE(OLD.created_at, now());
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
  ELSIF v_uid = OLD.to_user_id THEN
    IF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "It hasn't arrived": set the flag, nothing else.
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NOT NULL OR NEW.receipt_disputed_at IS NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid, or say it has not arrived';
      END IF;
      NEW.receipt_disputed_at := now();
      RETURN NEW;
    END IF;
    IF OLD.status IS DISTINCT FROM 'marked_paid' OR NEW.status IS DISTINCT FROM 'confirmed' THEN
      RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid';
    END IF;
    IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.settled_at IS DISTINCT FROM OLD.settled_at THEN
      RAISE EXCEPTION 'Confirming may not change the payer''s recorded payment details';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Not permitted to update this settlement'; -- fail closed
END;
$function$;

-- activity_feed (SEC-8): a client may not write a row AS SOMEONE ELSE, and only on a trip they are an active member of. A row with no actor stays allowed, as it was: the deployed app writes
-- actor = NULL while a person's profile is still loading, and a row with no actor cannot be passed off as anybody (the payment-notice reader ignores rows without an actor).
-- System writers (definer functions run as the table owner, the edge functions use the service role) bypass this policy, so auto-chase / auto-decide / the freeze and payment functions
-- keep writing rows with or without an actor.
ALTER POLICY "Participants can write their own activity" ON public.activity_feed
  WITH CHECK (public.is_trip_participant(trip_id, auth.uid()) AND (actor IS NULL OR actor = auth.uid()));

-- option_votes (SEC-26): moving a vote to another option must stay inside a trip the person is on
ALTER POLICY "Participants can update their own vote" ON public.option_votes
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.options o
      WHERE o.id = option_votes.option_id
        AND public.is_trip_participant((SELECT ps.trip_id FROM public.planning_sections ps WHERE ps.id = o.section_id), auth.uid())
    )
  );

-- settlements (SEC-27): the creator's 24-hour right to delete applies to a suggestion only, never to a payment already marked paid or confirmed
ALTER POLICY "Creator, organizer or admin can delete settlement" ON public.settlements
  USING (
    (created_by = auth.uid() AND status = 'suggested' AND created_at > now() - interval '24 hours')
    OR (public.is_trip_organizer(trip_id, auth.uid()) AND status = 'suggested')
    OR EXISTS (SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role = 'admin')
  );

-- The money tables (SEC-44, finishing the job for the pages that matter most): their older policies test membership with their own inline join on trip_participants, which ignores "active".
-- Each now also requires the person to be active on the trip, so a removed person can no longer read or add expenses, splits, receipt lines, claims, payments or claim links of that trip,
-- and can no longer change or delete an expense they once paid. (The other older inline policies - comments, options, planning sections, selections, receipt files - follow in W3-C.)
ALTER POLICY "Users can view expenses for their trips" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active)))));
ALTER POLICY "Participants can create expenses" ON public.expenses
  WITH CHECK ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE ((trip_participants.user_id = auth.uid()) AND trip_participants.active))));
ALTER POLICY "Organizers can update trip expenses" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Organizers can delete trip expenses" ON public.expenses
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Users can view expense splits for their trips" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_splits.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
ALTER POLICY "Participants can create splits for trip expenses" ON public.expense_splits
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active)))));
ALTER POLICY "Organizers can update trip expense splits" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Organizers can delete trip expense splits" ON public.expense_splits
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
ALTER POLICY "Trip participants can view line items" ON public.expense_line_items
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
ALTER POLICY "Trip participants can create line items" ON public.expense_line_items
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
ALTER POLICY "Trip participants can view claims" ON public.expense_item_claims
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
ALTER POLICY "Users can create their own claims" ON public.expense_item_claims
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active))))));
ALTER POLICY "Trip participants can view allocation links" ON public.expense_allocation_links
  USING ((EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
ALTER POLICY "Trip participants can create allocation links" ON public.expense_allocation_links
  WITH CHECK (((auth.uid() = created_by) AND (EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND ((tp.user_id = auth.uid()) AND tp.active))))));
ALTER POLICY "Participants can view settlements" ON public.settlements
  USING ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE ((trip_participants.user_id = auth.uid()) AND trip_participants.active))));
ALTER POLICY "Participants can create settlements" ON public.settlements
  WITH CHECK (((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE ((trip_participants.user_id = auth.uid()) AND trip_participants.active))) AND (created_by = auth.uid())));
ALTER POLICY "Users can delete their own expenses" ON public.expenses
  USING ((auth.uid() = paid_by) AND public.is_trip_participant(trip_id, auth.uid()));
ALTER POLICY "Users can update their own expenses" ON public.expenses
  USING ((auth.uid() = paid_by) AND public.is_trip_participant(trip_id, auth.uid()));

-- fx_rates (SEC-7): rates are written only by the refresh job (service role). A client can no longer insert one, and no rate can be absurd.
DROP POLICY IF EXISTS "Authenticated users can insert fx rates" ON public.fx_rates;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.fx_rates FROM anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fx_rates'::regclass AND conname = 'fx_rates_rate_sane') THEN
    ALTER TABLE public.fx_rates ADD CONSTRAINT fx_rates_rate_sane CHECK (rate > 0 AND rate < 1000000);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Log tables: a cap on error reports, and a daily clean-up
-- ---------------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS client_errors_created_at_idx ON public.client_errors (created_at);

CREATE OR REPLACE FUNCTION public.log_client_error(p_message text, p_stack text DEFAULT NULL::text, p_context text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text, p_app_version text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Global cap: more than 300 reports in the last 10 minutes means a loop or an attack, so stop storing (the caller never sees a difference).
  IF (SELECT count(*) FROM public.client_errors WHERE created_at > now() - interval '10 minutes') > 300 THEN
    RETURN;
  END IF;

  INSERT INTO public.client_errors (
    message, stack, context, url, user_id, user_agent, app_version
  )
  VALUES (
    left(coalesce(p_message, ''), 4000),
    left(p_stack, 4000),
    left(p_context, 200),
    left(split_part(p_url, '?', 1), 500),
    auth.uid(),
    left(p_user_agent, 500),
    left(p_app_version, 100)
  );
EXCEPTION WHEN OTHERS THEN
  -- An error reporter that itself raises is worse than one that silently
  -- no-ops -- reportError.ts already never throws on the client side, and
  -- this mirrors that guarantee at the DB layer so a schema hiccup here
  -- can never surface as a new failure mode for callers.
  NULL;
END;
$function$;

-- Deletes old rows from the log tables: errors after 30 days, invitation attempts and the two rate-limit window tables after 7 days, direct-write counts after 60 days.
-- (Not rate_limits: that holds each person's AI allowance, not a log.)
CREATE OR REPLACE FUNCTION public.purge_old_logs()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_errors integer;
  v_attempts integer;
  v_payment integer;
  v_receipt integer;
  v_direct integer;
BEGIN
  DELETE FROM public.client_errors WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_errors = ROW_COUNT;
  DELETE FROM public.invitation_attempts WHERE created_at < now() - interval '7 days';
  GET DIAGNOSTICS v_attempts = ROW_COUNT;
  DELETE FROM public.payment_confirm_rate_limits WHERE window_start < now() - interval '7 days';
  GET DIAGNOSTICS v_payment = ROW_COUNT;
  DELETE FROM public.receipt_claim_rate_limits WHERE window_start < now() - interval '7 days';
  GET DIAGNOSTICS v_receipt = ROW_COUNT;
  DELETE FROM public.client_direct_writes WHERE at < now() - interval '60 days';
  GET DIAGNOSTICS v_direct = ROW_COUNT;
  RETURN jsonb_build_object('client_errors', v_errors, 'invitation_attempts', v_attempts, 'payment_confirm_rate_limits', v_payment,
                            'receipt_claim_rate_limits', v_receipt, 'client_direct_writes', v_direct);
END
$$;

-- daily at 03:00 UTC (pg_cron upserts a job by its name, so a re-run does not add a second one)
DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('purge-logs', '0 3 * * *', 'SELECT public.purge_old_logs();');
  ELSE
    RAISE NOTICE 'api surface migration: pg_cron is not installed here, the purge-logs job was not scheduled';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. mark_booked (SEC-29): authorise before locking, and validate what is stored
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_booked(p_option_id uuid, p_booking jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_section_id   uuid;
  v_trip_id      uuid;
  v_meta         jsonb;
  v_opt_title    text;
  v_opt_status   public.option_status;
  v_opt_cur      text;
  v_opt_place    uuid;
  v_base_cur     text;
  v_booking_id   uuid;
  v_created      boolean := false;
  v_action_id    uuid;
  v_followup     text;
  v_status       text;
  v_amount       numeric;
  v_booking_date date;
  v_cancel_dl    timestamptz;
  v_refundable   boolean;
  v_event_id     uuid;
  v_expense_id   uuid;
  v_place_id     uuid;
  v_title        text;
  v_currency     text;
  v_doc          text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Find the trip WITHOUT a lock and check the caller may manage it; only then lock the option row, so a stranger who knows an option id cannot hold a lock on it.
  SELECT ps.trip_id INTO v_trip_id
    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
   WHERE o.id = p_option_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  SELECT o.section_id, ps.trip_id, ps.metadata, o.title, o.status, o.currency, o.place_id
    INTO v_section_id, v_trip_id, v_meta, v_opt_title, v_opt_status, v_opt_cur, v_opt_place
    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
   WHERE o.id = p_option_id
   FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_opt_status = 'cancelled' THEN
    RAISE EXCEPTION 'That option was cancelled, so it cannot be marked booked'
      USING ERRCODE = 'P0001', HINT = 'invalid_option';
  END IF;

  UPDATE public.options SET status = 'booked' WHERE id = p_option_id AND status <> 'booked';

  IF p_booking IS NOT NULL AND jsonb_typeof(p_booking) = 'object' THEN
    SELECT t.base_currency INTO v_base_cur FROM public.trips t WHERE t.id = v_trip_id;

    BEGIN
      v_status := NULLIF(btrim(COALESCE(p_booking ->> 'status', '')), '');
      v_amount := NULLIF(btrim(COALESCE(p_booking ->> 'amount', '')), '')::numeric;
      v_booking_date := NULLIF(btrim(COALESCE(p_booking ->> 'booking_date', '')), '')::date;
      v_cancel_dl := NULLIF(btrim(COALESCE(p_booking ->> 'cancellation_deadline', '')), '')::timestamptz;
      v_refundable := (p_booking ->> 'refundable')::boolean;
      v_event_id := NULLIF(btrim(COALESCE(p_booking ->> 'timeline_event_id', '')), '')::uuid;
      v_expense_id := NULLIF(btrim(COALESCE(p_booking ->> 'expense_id', '')), '')::uuid;
      v_place_id := NULLIF(btrim(COALESCE(p_booking ->> 'place_id', '')), '')::uuid;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Some of the booking details are not valid' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END;

    IF v_status IS NOT NULL AND v_status NOT IN ('reserved', 'paid') THEN
      RAISE EXCEPTION 'A booking is reserved or paid; use unmark_booked to cancel it'
        USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_amount IS NOT NULL AND v_amount < 0 THEN
      RAISE EXCEPTION 'The amount cannot be negative' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    -- bookings.amount is numeric(10,2): anything from 100,000,000 up (and NaN) would be a raw database error
    IF v_amount IS NOT NULL AND v_amount >= 100000000 THEN
      RAISE EXCEPTION 'The amount is too large' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF p_booking ? 'currency' THEN
      v_currency := upper(NULLIF(btrim(COALESCE(p_booking ->> 'currency', '')), ''));
      IF v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'The currency must be a three-letter code such as GBP' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
      END IF;
    END IF;
    v_doc := NULLIF(btrim(COALESCE(p_booking ->> 'document_url', '')), '');
    IF v_doc IS NOT NULL AND (v_doc !~* '^https?://' OR length(v_doc) > 2000) THEN
      RAISE EXCEPTION 'The document link has to start with http:// or https://' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_place_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.places pl WHERE pl.id = v_place_id AND pl.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That place is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_event_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_timeline_events e WHERE e.id = v_event_id AND e.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That plan item is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_expense_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.expenses x WHERE x.id = v_expense_id AND x.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That expense is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;

    SELECT b.id INTO v_booking_id FROM public.bookings b
     WHERE b.option_id = p_option_id AND b.trip_id = v_trip_id AND b.status <> 'cancelled'
     ORDER BY b.created_at DESC LIMIT 1;

    IF FOUND THEN
      UPDATE public.bookings b SET
        title = CASE WHEN p_booking ? 'title' THEN COALESCE(left(NULLIF(btrim(p_booking ->> 'title'), ''), 200), b.title) ELSE b.title END,
        vendor = CASE WHEN p_booking ? 'vendor' THEN NULLIF(btrim(p_booking ->> 'vendor'), '') ELSE b.vendor END,
        confirmation_ref = CASE WHEN p_booking ? 'confirmation_ref' THEN NULLIF(btrim(p_booking ->> 'confirmation_ref'), '') ELSE b.confirmation_ref END,
        amount = CASE WHEN p_booking ? 'amount' THEN v_amount ELSE b.amount END,
        currency = CASE WHEN p_booking ? 'currency' THEN COALESCE(v_currency, b.currency) ELSE b.currency END,
        booking_date = CASE WHEN p_booking ? 'booking_date' THEN v_booking_date ELSE b.booking_date END,
        cancellation_deadline = CASE WHEN p_booking ? 'cancellation_deadline' THEN v_cancel_dl ELSE b.cancellation_deadline END,
        refundable = CASE WHEN p_booking ? 'refundable' THEN COALESCE(v_refundable, b.refundable) ELSE b.refundable END,
        status = COALESCE(v_status, b.status),
        document_url = CASE WHEN p_booking ? 'document_url' THEN v_doc ELSE b.document_url END,
        notes = CASE WHEN p_booking ? 'notes' THEN NULLIF(btrim(p_booking ->> 'notes'), '') ELSE b.notes END,
        place_id = CASE WHEN p_booking ? 'place_id' THEN v_place_id ELSE b.place_id END,
        timeline_event_id = CASE WHEN p_booking ? 'timeline_event_id' THEN v_event_id ELSE b.timeline_event_id END,
        expense_id = CASE WHEN p_booking ? 'expense_id' THEN v_expense_id ELSE b.expense_id END,
        updated_at = now()
      WHERE b.id = v_booking_id;
    ELSE
      v_title := left(COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'title', '')), ''), v_opt_title), 200);
      IF v_event_id IS NULL AND NOT (p_booking ? 'timeline_event_id') THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;
      END IF;
      INSERT INTO public.bookings
        (trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date,
         cancellation_deadline, refundable, status, document_url, expense_id, timeline_event_id, place_id, notes)
      VALUES
        (v_trip_id, p_option_id, v_title,
         NULLIF(btrim(COALESCE(p_booking ->> 'vendor', '')), ''),
         NULLIF(btrim(COALESCE(p_booking ->> 'confirmation_ref', '')), ''),
         v_uid, v_amount,
         COALESCE(v_currency, v_opt_cur, v_base_cur),
         v_booking_date, v_cancel_dl, COALESCE(v_refundable, false),
         COALESCE(v_status, 'reserved'),
         v_doc,
         v_expense_id, v_event_id,
         COALESCE(v_place_id, v_opt_place),
         NULLIF(btrim(COALESCE(p_booking ->> 'notes', '')), ''))
      RETURNING id INTO v_booking_id;
      v_created := true;
    END IF;
  END IF;

  -- Complete the "Book:" to-do made by decide_question (only for the decided option).
  IF jsonb_typeof(v_meta) = 'object' THEN
    v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
    IF v_followup IS NOT NULL AND (v_meta ->> 'decided_option_id') = p_option_id::text THEN
      UPDATE public.trip_actions a
         SET completed_at = now(), completed_by = v_uid
       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.completed_at IS NULL
      RETURNING a.id INTO v_action_id;

      -- A to-do for Everyone (no assignee) is done per person: record the caller's tick.
      IF v_action_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_actions a WHERE a.id = v_action_id AND a.assigned_to IS NULL) THEN
        INSERT INTO public.trip_action_completions (action_id, user_id, trip_id)
        VALUES (v_action_id, v_uid, v_trip_id)
        ON CONFLICT (action_id, user_id) DO NOTHING;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid,
    CASE WHEN v_booking_id IS NOT NULL AND NOT v_created THEN 'booking_updated' ELSE 'booking_added' END,
    jsonb_build_object('type', 'option', 'id', p_option_id, 'label', v_opt_title),
    jsonb_build_object('booking_id', v_booking_id, 'booking_created', v_created, 'todo_completed', v_action_id));

  RETURN jsonb_build_object(
    'option_id', p_option_id, 'section_id', v_section_id, 'booking_id', v_booking_id,
    'booking_created', v_created, 'action_id', v_action_id);
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. receipt_claim_act (SEC-30): a person with an emailed link never sees a raw database message
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receipt_claim_act(p_token_hash text, p_action text, p_payload jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_t jsonb;
  v_eid uuid;
  v_uid uuid;
  v_exp public.expenses;
  v_trip uuid;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_reason text;
  v_cur text;
  v_changed boolean := false;
  v_line uuid;
  v_on boolean;
  v_existing uuid[];
  v_users uuid[];
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_hint text;
  v_msg text;
  v_state text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  v_t := public._receipt_token_lookup(p_token_hash);
  IF v_t ->> 'result' <> 'ok' THEN
    RETURN jsonb_build_object('result', v_t ->> 'result');
  END IF;
  v_eid := (v_t ->> 'expense_id')::uuid;
  v_uid := (v_t ->> 'user_id')::uuid;
  IF v_action NOT IN ('done', 'not_there', 'undo_done', 'toggle') THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_action', 'message', 'Unknown action', 'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  -- same lock order as the other writers: the trip's freeze lock, the expense lock, then rows
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_eid::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;

  v_reason := public._receipt_claim_view(v_eid, v_uid) ->> 'closed_reason';
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', v_reason,
      'message', CASE v_reason
        WHEN 'frozen' THEN 'Balances are frozen for this trip'
        WHEN 'claims_closed' THEN 'The leftovers on this receipt have already been shared'
        WHEN 'deadline_passed' THEN 'The deadline for this receipt has passed'
        WHEN 'not_itemised' THEN 'This expense isn''t itemised'
        ELSE 'This receipt isn''t open for claims' END,
      'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = v_eid AND r.user_id = v_uid;

  IF v_action = 'done' THEN
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'done' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'done')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'done', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'not_there' THEN
    IF v_exp.paid_by = v_uid THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'payer', 'message', 'The person who paid is always on the receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF coalesce((public._receipt_response_state(v_eid, v_uid) ->> 'holds_chosen_leftover')::boolean, false) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_leftovers', 'message', 'The person who paid gave the rest of this receipt to you; ask them to change that first', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF EXISTS (SELECT 1 FROM public.expense_item_claims cl JOIN public.expense_line_items li ON li.id = cl.line_item_id AND NOT li.shared_by_all
               WHERE cl.expense_id = v_eid AND cl.user_id = v_uid AND cl.quantity_claimed - cl.leftover_quantity > 0) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_claims', 'message', 'Take yourself off your items first, then say you weren''t there', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS NULL THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'not_there' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'not_there')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'not_there', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'undo_done' THEN
    IF v_cur IS NOT NULL THEN
      DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
      v_changed := true;
    END IF;

  ELSE  -- toggle
    IF jsonb_typeof(v_payload) <> 'object' OR NOT (v_payload ? 'line_item_id') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is required', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    BEGIN
      v_line := (v_payload ->> 'line_item_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is not valid', 'state', public._receipt_claim_view(v_eid, v_uid));
    END;
    IF jsonb_typeof(v_payload -> 'on') IS NOT NULL AND jsonb_typeof(v_payload -> 'on') NOT IN ('boolean', 'null') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'on must be true or false', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.id = v_line AND li.expense_id = v_eid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_line', 'message', 'That item isn''t on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT public._receipt_can_toggle(v_line, v_uid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'forbidden',
        'message', 'You can''t change this item yourself. Ask the person who paid.', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing
    FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;
    v_on := coalesce((v_payload ->> 'on')::boolean, NOT (v_uid = ANY (v_existing)));
    IF v_on = (v_uid = ANY (v_existing)) THEN
      NULL;   -- already in the requested state: nothing to do
    ELSE
      IF v_on THEN
        v_users := v_existing || v_uid;
      ELSE
        v_users := ARRAY(SELECT x FROM unnest(v_existing) AS x WHERE x <> v_uid);
      END IF;
      v_old_sub := current_setting('request.jwt.claim.sub', true);
      v_old_claims := current_setting('request.jwt.claims', true);
      v_old_role := current_setting('request.jwt.claim.role', true);
      BEGIN
        IF v_cur = 'not_there' AND v_on THEN
          DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
        END IF;
        -- Run set_receipt_claims AS THE LINK'S PERSON (exactly how confirm_payment_by_token acts as the receiver): its own rules for an ordinary
        -- tagged person then apply. Only this service_role-only function sets these settings; PostgREST sets them from the verified JWT, so a
        -- client cannot. They are transaction-local and restored below (and rolled back with the sub-transaction on any error).
        PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
        PERFORM public.set_receipt_claims(v_eid, jsonb_build_array(jsonb_build_object('line_item_id', v_line, 'user_ids', to_jsonb(v_users))));
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        -- If the payer already shared the leftovers by hand, the line just re-split lost its leftover parts: share again the same way.
        IF v_exp.leftover_mode IS NOT NULL THEN
          PERFORM public.share_receipt_leftovers(v_eid, public._receipt_reshare_mode(v_eid));
        END IF;
        v_changed := true;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        RETURN jsonb_build_object('result', 'refused',
          'reason', CASE WHEN v_hint IN ('frozen', 'forbidden', 'too_many_sharers', 'not_tagged', 'overclaimed') THEN v_hint ELSE 'error' END,
          'message', CASE WHEN v_hint IN ('frozen', 'forbidden', 'too_many_sharers', 'not_tagged', 'overclaimed') THEN v_msg ELSE 'Couldn''t save that, try again' END,
          'state', public._receipt_claim_view(v_eid, v_uid));
      END;
    END IF;
  END IF;

  IF v_changed AND v_action <> 'toggle' THEN
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip, v_uid,
            CASE v_action WHEN 'done' THEN 'receipt_claims_done' WHEN 'not_there' THEN 'receipt_claims_not_there' ELSE 'receipt_claims_undone' END,
            jsonb_build_object('type', 'expense', 'id', v_eid, 'label', v_exp.description),
            jsonb_build_object('via', 'email_link'));
  END IF;
  RETURN jsonb_build_object('result', 'ok', 'action', v_action, 'changed', v_changed, 'state', public._receipt_claim_view(v_eid, v_uid));
END
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Grants: every function in public, on purpose (SEC-2, SEC-47)
-- ---------------------------------------------------------------------------------------------------------------------
-- Four groups (by function name; every version of a name gets the same rule):
--   v_anon  anon + authenticated + service_role : the pre-sign-in functions (sign-up, the invitation page, error reports)
--   v_auth  authenticated + service_role        : what the app calls, what edge functions call with the person's own sign-in, and the helpers the row-level-security policies and
--                                                 invoker triggers call (those run as the signed-in person, so they need the grant)
--   v_svc   service_role only                   : internal helpers, token and rate-limit functions, log helpers, admin-only reports (reached through edge functions or other functions)
--   v_trig  nobody through the API              : trigger functions (a trigger fires without any EXECUTE grant; service_role is left as it was)
-- The EXECUTE grants are made first and PUBLIC is revoked afterwards, so nothing is ever without access in between.
DO $grants$
DECLARE
  v_anon text[] := ARRAY[
    'validate_invitation_code', 'get_invitation_preview', 'log_invitation_attempt', 'log_client_error'
  ];
  v_auth text[] := ARRAY[
    '_expense_frozen_for_write', '_log_client_direct_write', '_receipt_response_state', '_trip_frozen_for_write', 'admin_ai_usage_summary',
    'admin_get_chat_settings', 'admin_set_chat_settings', 'apply_receipt_deadline', 'assign_user_to_trip', 'begin_chat_action', 'can_view_trip',
    'check_conditions_met', 'claim_todo', 'consume_rate_limit', 'create_invitation', 'create_trip_with_participant', 'decide_question',
    'delete_question', 'dismiss_chat_action', 'extend_receipt_deadline', 'finish_chat_action', 'freeze_settlements', 'get_chat_availability',
    'get_invitation_admin_details', 'is_admin', 'is_trip_organizer', 'is_trip_participant', 'mark_booked', 'mark_chat_action_edited',
    'mark_chat_action_undone', 'mark_chat_seen', 'mark_invitation_used', 'new_chat', 'question_pass_trip_id', 'reitemize_expense',
    'remove_duplicate_settlement', 'reopen_receipt_claims', 'reset_trip_confirmations', 'respond_to_receipt', 'save_my_plan_item',
    'send_receipt_to_table', 'set_my_receipt_claims', 'set_my_travel', 'set_receipt_claims', 'set_trip_chat_settings', 'share_receipt_leftovers',
    'shares_trip_with', 'suggest_option', 'unfreeze_settlements', 'unmark_booked', 'withdraw_suggestion'
  ];
  v_svc text[] := ARRAY[
    '_assert_participant_removable', '_caller_related_to_trip', '_chat_action_json', '_chat_action_own', '_chat_admin_json',
    '_chat_availability_json', '_chat_effective', '_chat_is_site_admin', '_chat_trip_upcoming', '_expense_trip_member', '_own_clean', '_own_ctrl',
    '_own_is_travel', '_own_travel_date', '_payment_token_check', '_payment_token_name', '_payment_token_summary', '_receipt_after_tagged_change',
    '_receipt_begin', '_receipt_can_toggle', '_receipt_claim_view', '_receipt_default_deadline', '_receipt_even_split',
    '_receipt_leftover_confirmed', '_receipt_leftover_distribute', '_receipt_leftover_place', '_receipt_leftover_plan', '_receipt_lines',
    '_receipt_refresh_status', '_receipt_reshare_mode', '_receipt_resplit_table_items', '_receipt_strip_leftovers', '_receipt_sync_token_expiry',
    '_receipt_tagged', '_receipt_token_lookup', '_receipt_token_name', '_reitemize_num', '_settlement_can_manage', '_trip_frozen_raw',
    '_trip_overclaimed_receipts', '_trip_unclaimed_receipts', 'assert_can_manage_trip', 'auto_decide_question', 'chat_actions_expire_stale',
    'check_all_items_claimed', 'cleanup_expired_invitations', 'clear_receipt_dispute', 'confirm_payment_by_token', 'currency_exponent',
    'dispute_payment_by_token', 'generate_invitation_code', 'get_confirmation_summary', 'get_confirmed_count', 'get_recent_failed_attempts',
    'invitation_code_locked_out', 'issue_payment_confirm_token', 'issue_receipt_claim_token', 'log_invitation_probe', 'payment_confirm_rate_hit',
    'purge_old_logs', 'question_vote_tally', 'receipt_claim_act', 'receipt_claim_peek', 'receipt_claim_rate_hit', 'refund_rate_limit',
    'restore_receipt_dispute', 'settlement_assert_can_manage', 'trip_participant_balance_minor', 'update_invitation_on_confirm'
  ];
  v_trig text[] := ARRAY[
    'after_claim_response', 'auto_update_expense_status', 'clear_confirmed_timestamp', 'clear_done_on_claim_change', 'count_client_direct_write',
    'enforce_capacity_limit', 'guard_chat_action_update', 'guard_chat_site_settings_delete', 'guard_claim_closed', 'guard_claim_overclaim',
    'guard_claim_provenance', 'guard_claim_response', 'guard_expense_claim_state', 'guard_expense_leftover_mode', 'guard_frozen_expense',
    'guard_frozen_expense_child', 'guard_immutable_keys', 'guard_line_items_closed', 'guard_option_votes_closed_question',
    'guard_participant_delete', 'guard_participant_removal', 'guard_participant_role_change', 'guard_participant_self_update',
    'guard_question_passes_closed_question', 'guard_selections_closed_question', 'guard_settlement_insert', 'guard_settlement_party_update',
    'guard_todo_update', 'guard_trip_settlement_columns', 'guard_user_role_change', 'handle_new_user', 'handle_updated_at',
    'handle_user_email_changed', 'handle_user_email_confirmed', 'notify_conditional_users', 'reset_action_reminders_on_action_due_change',
    'reset_action_reminders_on_trip_start_change', 'supersede_payment_tokens_on_status_change', 'update_invitation_status_on_email_verify',
    'update_trip_participants_updated_at'
  ];
  r record;
  v_unlisted text[] := ARRAY[]::text[];
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS had_auth
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')   -- functions that belong to an extension are not ours
  LOOP
    IF r.name = ANY (v_anon) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', r.sig);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.sig);
    ELSIF r.name = ANY (v_auth) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    ELSIF r.name = ANY (v_svc) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    ELSIF r.name = ANY (v_trig) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    ELSE
      -- not on any list (created after the 2026-12 review): never open to the public or anon; signed-in access is kept only if it already existed
      v_unlisted := v_unlisted || r.name;
      IF r.had_auth THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig);
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
      ELSE
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
      END IF;
    END IF;
  END LOOP;
  IF cardinality(v_unlisted) > 0 THEN
    RAISE NOTICE 'api surface migration: functions not on the grant lists (no PUBLIC / anon access now): %', v_unlisted;
  END IF;
END
$grants$;
