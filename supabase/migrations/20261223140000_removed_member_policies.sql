SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A person taken off a trip loses the rest of it too (split out of the money lockdown, 20261223160000, because none of it is money and it needs no waiting).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   Comments, options, questions, choices, their own votes and reactions, and the trip's receipt files are for people who are ON the trip: somebody removed (or who left) can no longer
--   read or change them. A member on the trip, whatever their reply, sees no difference. Questions and options are changed by an active organiser, or by the trip's creator unless taken off.
--
-- OLD SCREENS: nothing to reload. Only somebody no longer on a trip notices, and they see it empty.
-- DEPENDS ON: live policy names (checked below). Nothing else in this release: it may go before or without the money functions and the money lockdown.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261223140000_removed_member_policies_rollback.sql.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(x.t || ': ' || x.p, ', ') INTO v_missing
  FROM (VALUES
    ('public', 'planning_sections', 'Users can view planning sections for their trips'),
    ('public', 'planning_sections', 'Trip organizers can create planning sections'),
    ('public', 'planning_sections', 'Trip organizers can update planning sections'),
    ('public', 'planning_sections', 'Trip organizers can delete planning sections'),
    ('public', 'options', 'Users can view options for their trips'),
    ('public', 'options', 'Trip organizers can create options'),
    ('public', 'options', 'Trip organizers can update options'),
    ('public', 'options', 'Trip organizers can delete options'),
    ('public', 'comments', 'Users can view comments for their trips'),
    ('public', 'comments', 'Users can create comments on their trips'),
    ('public', 'comments', 'Users can update their own comments'),
    ('public', 'comments', 'Users can delete their own comments'),
    ('public', 'selections', 'Users can view selections for their trips'),
    ('public', 'selections', 'Users can create their own selections'),
    ('public', 'selections', 'Users can update their own selections'),
    ('public', 'selections', 'Users can delete their own selections'),
    ('public', 'option_votes', 'Participants can delete their own vote'),
    ('public', 'reactions', 'Users can delete their own reactions'),
    ('storage', 'objects', 'Users can read receipts for their trips'),
    ('storage', 'objects', 'Users can delete their own receipts')
  ) AS x(s, t, p)
  WHERE NOT EXISTS (SELECT 1 FROM pg_policies q WHERE q.schemaname = x.s AND q.tablename = x.t AND q.policyname = x.p);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'removed-member policies: these policies are not here, so this is not the expected database: %', v_missing;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The older inline policies: active members only (DB-04)
-- ---------------------------------------------------------------------------------------------------------------------
-- May this person change the trip's questions and options? An active organiser, or the trip's creator unless taken off the trip (the policies' old rule, narrowed).
CREATE OR REPLACE FUNCTION public._can_edit_plan(p_trip_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_trip_organizer(p_trip_id, p_uid)
      OR (EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_uid) AND NOT (EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_uid AND tp.active IS FALSE)
                  AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')))
$$;
REVOKE ALL ON FUNCTION public._can_edit_plan(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_edit_plan(uuid, uuid) TO authenticated, service_role;

-- a receipt file that an expense of a trip uses, where this person is no longer an active member (the storage delete policy; definer because they cannot read the expense)
CREATE OR REPLACE FUNCTION public._receipt_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = p_name AND NOT public.is_trip_participant(e.trip_id, auth.uid()))
$$;
REVOKE ALL ON FUNCTION public._receipt_file_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._receipt_file_locked(text) TO authenticated, service_role;

ALTER POLICY "Users can view planning sections for their trips" ON public.planning_sections
  USING (public.is_trip_participant(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can create planning sections" ON public.planning_sections WITH CHECK (public._can_edit_plan(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can update planning sections" ON public.planning_sections USING (public._can_edit_plan(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can delete planning sections" ON public.planning_sections USING (public._can_edit_plan(trip_id, auth.uid()));

ALTER POLICY "Users can view options for their trips" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can create options" ON public.options
  WITH CHECK (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can update options" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can delete options" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));

ALTER POLICY "Users can view comments for their trips" ON public.comments
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can create comments on their trips" ON public.comments
  WITH CHECK (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));
-- own rows: the SELECT policy above already hides them from a removed person; these say the same for the write itself
ALTER POLICY "Users can update their own comments" ON public.comments
  USING (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));
ALTER POLICY "Users can delete their own comments" ON public.comments
  USING (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));

ALTER POLICY "Users can view selections for their trips" ON public.selections
  USING (EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can create their own selections" ON public.selections
  WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can update their own selections" ON public.selections
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own selections" ON public.selections
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));

ALTER POLICY "Participants can delete their own vote" ON public.option_votes
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = option_votes.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own reactions" ON public.reactions
  USING (auth.uid() = user_id AND public.is_trip_participant(trip_id, auth.uid()));

ALTER POLICY "Users can read receipts for their trips" ON storage.objects
  USING (bucket_id = 'receipts' AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = objects.name AND public.is_trip_participant(e.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own receipts" ON storage.objects
  USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text AND NOT public._receipt_file_locked(name));

NOTIFY pgrst, 'reload schema';
