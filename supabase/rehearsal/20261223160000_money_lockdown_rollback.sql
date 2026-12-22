-- ROLLBACK of 20261223160000_money_lockdown.sql: signed-in people can write the money tables directly again (under the policies live had before), and the older policies go back.
-- Policy texts were read from the live project on 2026-12-22 (after the second release). Re-runnable. Part A's functions stay (the front end uses them).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TRIGGER IF EXISTS a_money_lockdown ON public.expenses;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.expenses TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.expense_splits;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.expense_splits TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.expense_line_items;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.expense_line_items TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.expense_item_claims;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.expense_item_claims TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.expense_allocation_links;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.expense_allocation_links TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.settlements;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.settlements TO anon, authenticated;
DROP TRIGGER IF EXISTS a_money_lockdown ON public.settlement_carryovers;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.settlement_carryovers TO anon, authenticated;

DROP POLICY IF EXISTS "Link creator or admin can delete allocation links" ON public.expense_allocation_links;
CREATE POLICY "Link creator or admin can delete allocation links" ON public.expense_allocation_links FOR DELETE TO public
  USING (((auth.uid() = created_by) OR (EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = auth.uid()) AND (u.role = 'admin'::user_role))))));
DROP POLICY IF EXISTS "Trip participants can create allocation links" ON public.expense_allocation_links;
CREATE POLICY "Trip participants can create allocation links" ON public.expense_allocation_links FOR INSERT TO public
  WITH CHECK (((auth.uid() = created_by) AND (EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND ((tp.user_id = auth.uid()) AND tp.active))))));
DROP POLICY IF EXISTS "Users can create their own claims" ON public.expense_item_claims;
CREATE POLICY "Users can create their own claims" ON public.expense_item_claims FOR INSERT TO public
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active))))));
DROP POLICY IF EXISTS "Users can delete their own claims" ON public.expense_item_claims;
CREATE POLICY "Users can delete their own claims" ON public.expense_item_claims FOR DELETE TO public
  USING (((auth.uid() = user_id) OR (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN users u ON ((u.id = auth.uid())))
  WHERE ((e.id = expense_item_claims.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role)))))));
DROP POLICY IF EXISTS "Users can update their own claims" ON public.expense_item_claims;
CREATE POLICY "Users can update their own claims" ON public.expense_item_claims FOR UPDATE TO public
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Expense creator or admin can delete line items" ON public.expense_line_items;
CREATE POLICY "Expense creator or admin can delete line items" ON public.expense_line_items FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN users u ON ((u.id = auth.uid())))
  WHERE ((e.id = expense_line_items.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role))))));
DROP POLICY IF EXISTS "Trip participants can create line items" ON public.expense_line_items;
CREATE POLICY "Trip participants can create line items" ON public.expense_line_items FOR INSERT TO public
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND ((tp.user_id = auth.uid()) AND tp.active)))));
DROP POLICY IF EXISTS "Admins can delete any expense splits" ON public.expense_splits;
CREATE POLICY "Admins can delete any expense splits" ON public.expense_splits FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));
DROP POLICY IF EXISTS "Admins can update any expense splits" ON public.expense_splits;
CREATE POLICY "Admins can update any expense splits" ON public.expense_splits FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));
DROP POLICY IF EXISTS "Expense creators can delete splits" ON public.expense_splits;
CREATE POLICY "Expense creators can delete splits" ON public.expense_splits FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid())))));
DROP POLICY IF EXISTS "Expense creators can update splits" ON public.expense_splits;
CREATE POLICY "Expense creators can update splits" ON public.expense_splits FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid())))));
DROP POLICY IF EXISTS "Organizers can delete trip expense splits" ON public.expense_splits;
CREATE POLICY "Organizers can delete trip expense splits" ON public.expense_splits FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
DROP POLICY IF EXISTS "Organizers can update trip expense splits" ON public.expense_splits;
CREATE POLICY "Organizers can update trip expense splits" ON public.expense_splits FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
DROP POLICY IF EXISTS "Participants can create splits for trip expenses" ON public.expense_splits;
CREATE POLICY "Participants can create splits for trip expenses" ON public.expense_splits FOR INSERT TO public
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active)))));
DROP POLICY IF EXISTS "Participants can delete trip expense splits" ON public.expense_splits;
CREATE POLICY "Participants can delete trip expense splits" ON public.expense_splits FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid))))));
DROP POLICY IF EXISTS "Participants can update trip expense splits" ON public.expense_splits;
CREATE POLICY "Participants can update trip expense splits" ON public.expense_splits FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid))))));
DROP POLICY IF EXISTS "Users can settle their own splits" ON public.expense_splits;
CREATE POLICY "Users can settle their own splits" ON public.expense_splits FOR UPDATE TO public
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Admins can delete any expense" ON public.expenses;
CREATE POLICY "Admins can delete any expense" ON public.expenses FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));
DROP POLICY IF EXISTS "Admins can update any expense" ON public.expenses;
CREATE POLICY "Admins can update any expense" ON public.expenses FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));
DROP POLICY IF EXISTS "Organizers can delete trip expenses" ON public.expenses;
CREATE POLICY "Organizers can delete trip expenses" ON public.expenses FOR DELETE TO public
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
DROP POLICY IF EXISTS "Organizers can update trip expenses" ON public.expenses;
CREATE POLICY "Organizers can update trip expenses" ON public.expenses FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND ((trip_participants.user_id = auth.uid()) AND trip_participants.active) AND (trip_participants.role = 'organizer'::participant_role)))));
DROP POLICY IF EXISTS "Participants can create expenses" ON public.expenses;
CREATE POLICY "Participants can create expenses" ON public.expenses FOR INSERT TO authenticated
  WITH CHECK ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE ((trip_participants.user_id = auth.uid()) AND trip_participants.active))));
DROP POLICY IF EXISTS "Participants can update trip expenses" ON public.expenses;
CREATE POLICY "Participants can update trip expenses" ON public.expenses FOR UPDATE TO public
  USING (is_trip_participant(trip_id, ( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "Users can delete their own expenses" ON public.expenses;
CREATE POLICY "Users can delete their own expenses" ON public.expenses FOR DELETE TO public
  USING (((auth.uid() = paid_by) AND is_trip_participant(trip_id, auth.uid())));
DROP POLICY IF EXISTS "Users can update their own expenses" ON public.expenses;
CREATE POLICY "Users can update their own expenses" ON public.expenses FOR UPDATE TO public
  USING (((auth.uid() = paid_by) AND is_trip_participant(trip_id, auth.uid())));
DROP POLICY IF EXISTS "Organizers can create settlement carryovers" ON public.settlement_carryovers;
CREATE POLICY "Organizers can create settlement carryovers" ON public.settlement_carryovers FOR INSERT TO public
  WITH CHECK ((is_trip_organizer(trip_id, auth.uid()) AND (auth.uid() = created_by) AND can_view_trip(source_trip_id, auth.uid())));
DROP POLICY IF EXISTS "Organizers can delete settlement carryovers" ON public.settlement_carryovers;
CREATE POLICY "Organizers can delete settlement carryovers" ON public.settlement_carryovers FOR DELETE TO public
  USING (is_trip_organizer(trip_id, auth.uid()));
DROP POLICY IF EXISTS "Creator, organizer or admin can delete settlement" ON public.settlements;
CREATE POLICY "Creator, organizer or admin can delete settlement" ON public.settlements FOR DELETE TO authenticated
  USING ((((created_by = auth.uid()) AND (status = 'suggested'::text) AND (created_at > (now() - '24:00:00'::interval))) OR (is_trip_organizer(trip_id, auth.uid()) AND (status = 'suggested'::text)) OR (EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))));
DROP POLICY IF EXISTS "Creator, organizer, payer or payee can update settlement" ON public.settlements;
CREATE POLICY "Creator, organizer, payer or payee can update settlement" ON public.settlements FOR UPDATE TO authenticated
  USING ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid())))
  WITH CHECK ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid())));
DROP POLICY IF EXISTS "Participants can create settlements" ON public.settlements;
CREATE POLICY "Participants can create settlements" ON public.settlements FOR INSERT TO authenticated
  WITH CHECK (((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE ((trip_participants.user_id = auth.uid()) AND trip_participants.active))) AND (created_by = auth.uid())));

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

DROP FUNCTION IF EXISTS public.refuse_direct_money_write();
DROP FUNCTION IF EXISTS public._can_edit_plan(uuid, uuid);
DROP FUNCTION IF EXISTS public._receipt_file_locked(text);
NOTIFY pgrst, 'reload schema';
COMMIT;
