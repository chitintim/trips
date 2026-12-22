-- PAYMENT HANDLES: "how you'd like to be paid" (Monzo.me, PayPal.Me, Revolut, Wise, FPS, PayMe, UK bank details), shown as pay buttons at Settle up.
--
-- What it adds (additive only; the old front end keeps working, and users.payment_details is left exactly as it is, as the free-text field):
--   * table payment_handles (one row per person): the structured handles plus two timestamps only the database can write (added_at, changed_at);
--   * payment_handles_valid(jsonb): the same allow-list per field the app checks (src/features/expenses/settle-up/pay/handles.ts), as a CHECK constraint;
--   * set_payment_handles(jsonb): the only way a signed-in person writes, and only their own row;
--   * shares_active_trip_with(uuid) and the SELECT policy: your own row, or that of someone you BOTH hold an active place on a trip with;
--   * a trigger on users.payment_details, so a change of the free text (from any version of the app) also moves changed_at.
-- The table is deliberately NOT in the realtime publication. Roll back with supabase/rehearsal/20261223130000_payment_handles_rollback.sql.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('public.users') IS NULL OR to_regclass('public.trip_participants') IS NULL THEN
    RAISE EXCEPTION 'payment_handles: users / trip_participants are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'payment_details' AND data_type = 'jsonb') THEN
    RAISE EXCEPTION 'payment_handles: users.payment_details (jsonb) is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name = 'active') THEN
    RAISE EXCEPTION 'payment_handles: trip_participants.active is missing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.payment_handles_valid(p jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  k text;
  v jsonb;
  s text;
  c_email constant text := '^[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}$';
  -- control characters, angle brackets, and the invisible characters that can reorder or hide text
  c_unsafe constant text := U&'[\0001-\001F\007F-\009F<>\200B-\200F\2028-\202E\2060-\2069\FEFF]';
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN false; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p) LOOP
    IF jsonb_typeof(v) <> 'string' THEN RETURN false; END IF;
    s := v #>> '{}';
    IF s = '' OR length(s) > 254 THEN RETURN false; END IF;
    IF NOT coalesce(CASE k
      WHEN 'monzo' THEN s ~ '^[A-Za-z0-9]{1,30}$'
      WHEN 'paypal' THEN s ~ '^[A-Za-z0-9]{1,20}$'
      WHEN 'revolut' THEN s ~ '^[a-z0-9]{3,16}$'
      WHEN 'wise' THEN s ~ c_email OR s ~ '^https://wise\.com/pay/[A-Za-z0-9_-]{1,100}(/[A-Za-z0-9_-]{1,100}){0,3}$'
      WHEN 'fps_id' THEN s ~ '^([0-9]{7,15}|\+[0-9]{8,15})$' OR s ~ c_email
      WHEN 'fps_name' THEN length(s) <= 60 AND s = btrim(s) AND s !~ c_unsafe
      WHEN 'payme_link' THEN s ~ '^https://(qr\.)?payme\.hsbc\.com\.hk/[A-Za-z0-9_-]{1,100}(/[A-Za-z0-9_-]{1,100}){0,3}$'
      WHEN 'uk_account_name' THEN length(s) <= 60 AND s = btrim(s) AND s !~ c_unsafe
      WHEN 'uk_sort_code' THEN s ~ '^[0-9]{6}$'
      WHEN 'uk_account_number' THEN s ~ '^[0-9]{6,8}$'
    END, false) THEN
      RETURN false;
    END IF;
  END LOOP;
  -- a bank account needs both halves
  RETURN (p ? 'uk_sort_code') = (p ? 'uk_account_number');
END
$$;

CREATE TABLE IF NOT EXISTS public.payment_handles (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  handles jsonb NOT NULL DEFAULT '{}'::jsonb,
  added_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_handles_valid CHECK (public.payment_handles_valid(handles))
);

COMMENT ON TABLE public.payment_handles IS 'How a person likes to be paid. Read by people sharing an active trip with them; written only through set_payment_handles. changed_at is shown to payers.';

CREATE OR REPLACE FUNCTION public.shares_active_trip_with(p_other_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants mine
    JOIN public.trip_participants theirs ON theirs.trip_id = mine.trip_id
    WHERE mine.user_id = auth.uid() AND mine.active
      AND theirs.user_id = p_other_user AND theirs.active
  );
$$;

ALTER TABLE public.payment_handles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Payment handles readable by self and active co-participants" ON public.payment_handles;
CREATE POLICY "Payment handles readable by self and active co-participants"
  ON public.payment_handles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.shares_active_trip_with(user_id));

CREATE OR REPLACE FUNCTION public.set_payment_handles(p_handles jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.payment_handles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save payment details' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF NOT coalesce(public.payment_handles_valid(p_handles), false) THEN
    RAISE EXCEPTION 'Some payment details are not in the expected form' USING ERRCODE = '22023', HINT = 'bad_handles';
  END IF;
  SELECT * INTO v_row FROM public.payment_handles WHERE user_id = v_uid;
  IF NOT FOUND AND p_handles = '{}'::jsonb THEN
    RETURN jsonb_build_object('changed_at', NULL);
  END IF;
  -- the same details again change nothing, so payers are not told of a change that did not happen
  INSERT INTO public.payment_handles AS h (user_id, handles) VALUES (v_uid, p_handles)
  ON CONFLICT (user_id) DO UPDATE SET handles = excluded.handles, changed_at = now() WHERE h.handles IS DISTINCT FROM excluded.handles;
  SELECT * INTO v_row FROM public.payment_handles WHERE user_id = v_uid;
  RETURN jsonb_build_object('changed_at', v_row.changed_at);
END
$$;

CREATE OR REPLACE FUNCTION public.note_payment_details_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.payment_handles AS h (user_id) VALUES (NEW.id)
  ON CONFLICT (user_id) DO UPDATE SET changed_at = now();
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS trigger_note_payment_details_change ON public.users;
CREATE TRIGGER trigger_note_payment_details_change
  AFTER UPDATE OF payment_details ON public.users
  FOR EACH ROW WHEN (OLD.payment_details IS DISTINCT FROM NEW.payment_details)
  EXECUTE FUNCTION public.note_payment_details_change();

-- Grants: nothing for anon or PUBLIC; signed-in people read (through the policy) and write only through the function.
REVOKE ALL ON TABLE public.payment_handles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payment_handles TO authenticated;
GRANT ALL ON TABLE public.payment_handles TO service_role;
REVOKE ALL ON FUNCTION public.payment_handles_valid(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_handles_valid(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.shares_active_trip_with(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shares_active_trip_with(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_payment_handles(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payment_handles(jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.note_payment_details_change() FROM PUBLIC, anon, authenticated;

-- payment_handles is made after 20261223120000, so it asks for that file's guard against a deleted account's still-valid session (skipped where 20261223120000 is not applied: then no account can be deleted).
DO $$
BEGIN
  IF to_regprocedure('public.attach_deleted_account_guards()') IS NOT NULL THEN
    PERFORM public.attach_deleted_account_guards();
  END IF;
END
$$;
