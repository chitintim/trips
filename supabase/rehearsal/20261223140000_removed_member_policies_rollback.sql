-- ROLLBACK of 20261223140000_removed_member_policies.sql: the policies as live had them (read 2026-12-22, after the second release). Re-runnable.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- GUARD (round 4), before anything is changed: round 4 redefines something this file puts back. It refuses while that later definition is in place; run the round-4
-- rollbacks first, newest first. Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public._can_edit_plan(uuid,uuid)')) = '3446aa6976530f179a34b6c75460858d' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230090000_making_a_trip_grants_nothing is still applied on top of this one (public._can_edit_plan). Run 20261230090000_making_a_trip_grants_nothing_rollback.sql first.';
  END IF;
END
$guard$;

-- the older policies, as they were
ALTER POLICY "Users can view planning sections for their trips" ON public.planning_sections
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid())))));
ALTER POLICY "Trip organizers can create planning sections" ON public.planning_sections
  WITH CHECK (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));
ALTER POLICY "Trip organizers can update planning sections" ON public.planning_sections
  USING (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));
ALTER POLICY "Trip organizers can delete planning sections" ON public.planning_sections
  USING (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));
ALTER POLICY "Users can view options for their trips" ON public.options
  USING ((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Trip organizers can create options" ON public.options
  WITH CHECK (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));
ALTER POLICY "Trip organizers can update options" ON public.options
  USING (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));
ALTER POLICY "Trip organizers can delete options" ON public.options
  USING (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));
ALTER POLICY "Users can view comments for their trips" ON public.comments
  USING ((((section_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = comments.section_id) AND (tp.user_id = auth.uid()))))) OR ((option_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = comments.option_id) AND (tp.user_id = auth.uid())))))));
ALTER POLICY "Users can create comments on their trips" ON public.comments
  WITH CHECK (((auth.uid() = user_id) AND (((section_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = comments.section_id) AND (tp.user_id = auth.uid()))))) OR ((option_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = comments.option_id) AND (tp.user_id = auth.uid()))))))));
ALTER POLICY "Users can update their own comments" ON public.comments
  USING ((auth.uid() = user_id));
ALTER POLICY "Users can delete their own comments" ON public.comments
  USING ((auth.uid() = user_id));
ALTER POLICY "Users can view selections for their trips" ON public.selections
  USING ((EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = selections.option_id) AND (tp.user_id = auth.uid())))));
ALTER POLICY "Users can create their own selections" ON public.selections
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = selections.option_id) AND (tp.user_id = auth.uid()))))));
ALTER POLICY "Users can update their own selections" ON public.selections
  USING ((auth.uid() = user_id));
ALTER POLICY "Users can delete their own selections" ON public.selections
  USING ((auth.uid() = user_id));
ALTER POLICY "Participants can delete their own vote" ON public.option_votes
  USING ((auth.uid() = user_id));
ALTER POLICY "Users can delete their own reactions" ON public.reactions
  USING ((auth.uid() = user_id));
ALTER POLICY "Users can read receipts for their trips" ON storage.objects
  USING (((bucket_id = 'receipts'::text) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.receipt_url = objects.name) AND (tp.user_id = auth.uid()))))));
ALTER POLICY "Users can delete their own receipts" ON storage.objects
  USING (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

DROP FUNCTION IF EXISTS public._can_edit_plan(uuid, uuid);
DROP FUNCTION IF EXISTS public._receipt_file_locked(text);
NOTIFY pgrst, 'reload schema';
COMMIT;
