-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Row level security on every public table: which tables have it switched on, and every policy.
-- Status of this file: DUMPED from pg_policies / pg_class (exact).
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- =====================================================================================================================

-- Row level security switched on (and FORCE where set):
ALTER TABLE public.activity_feed ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcement_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_direct_writes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_allocation_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_claim_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_item_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitation_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.option_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_confirm_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_confirm_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.places ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_claim_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_claim_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_carryovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_action_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_action_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_chat_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_chat_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_timeline_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- 136 policies in schema public (storage policies are in the storage file).

CREATE POLICY "Participants can view activity feed" ON public.activity_feed AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Participants can write their own activity" ON public.activity_feed AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((is_trip_participant(trip_id, auth.uid()) AND ((actor IS NULL) OR (actor = auth.uid()))));

CREATE POLICY "Admins can view the audit log" ON public.admin_audit_log AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_admin(( SELECT auth.uid() AS uid)));

CREATE POLICY "Creator or organizer can update ai proposal status" ON public.ai_proposals AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((auth.uid() = created_by) OR is_trip_organizer(trip_id, auth.uid())))
  WITH CHECK (((auth.uid() = created_by) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "Participants can create their own ai proposals" ON public.ai_proposals AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = created_by) AND is_trip_participant(trip_id, auth.uid())));

CREATE POLICY "Participants can view ai proposals" ON public.ai_proposals AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Users can view their own ai usage" ON public.ai_usage AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can record their own dismissal" ON public.announcement_dismissals AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "Users can view their own dismissals, admins all" ON public.announcement_dismissals AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (((( SELECT auth.uid() AS uid) = user_id) OR is_admin(( SELECT auth.uid() AS uid))));

CREATE POLICY "Organizers can create bookings" ON public.bookings AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Organizers can delete bookings" ON public.bookings AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Organizers can update bookings" ON public.bookings AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()))
  WITH CHECK (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Participants can view bookings" ON public.bookings AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Users can view their own chat actions" ON public.chat_actions AS PERMISSIVE FOR SELECT TO authenticated
  USING ((user_id = auth.uid()));

CREATE POLICY "Admins can view client errors" ON public.client_errors AS PERMISSIVE FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Users can create comments on their trips" ON public.comments AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = user_id) AND (((section_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = comments.section_id) AND (tp.user_id = auth.uid()))))) OR ((option_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = comments.option_id) AND (tp.user_id = auth.uid()))))))));

CREATE POLICY "Users can delete their own comments" ON public.comments AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can update their own comments" ON public.comments AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can view comments for their trips" ON public.comments AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((((section_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = comments.section_id) AND (tp.user_id = auth.uid()))))) OR ((option_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = comments.option_id) AND (tp.user_id = auth.uid())))))));

CREATE POLICY "Link creator or admin can delete allocation links" ON public.expense_allocation_links AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((auth.uid() = created_by) OR (EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = auth.uid()) AND (u.role = 'admin'::user_role))))));

CREATE POLICY "Trip participants can create allocation links" ON public.expense_allocation_links AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = created_by) AND (EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid()))))));

CREATE POLICY "Trip participants can view allocation links" ON public.expense_allocation_links AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM trip_participants tp
  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Trip members can view claim responses" ON public.expense_claim_responses AS PERMISSIVE FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM expenses e
  WHERE ((e.id = expense_claim_responses.expense_id) AND is_trip_participant(e.trip_id, auth.uid())))));

CREATE POLICY "Trip participants can view claims" ON public.expense_item_claims AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Users can create their own claims" ON public.expense_item_claims AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid()))))));

CREATE POLICY "Users can delete their own claims" ON public.expense_item_claims AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((auth.uid() = user_id) OR (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN users u ON ((u.id = auth.uid())))
  WHERE ((e.id = expense_item_claims.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role)))))));

CREATE POLICY "Users can update their own claims" ON public.expense_item_claims AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Expense creator or admin can delete line items" ON public.expense_line_items AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN users u ON ((u.id = auth.uid())))
  WHERE ((e.id = expense_line_items.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role))))));

CREATE POLICY "Trip participants can create line items" ON public.expense_line_items AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Trip participants can view line items" ON public.expense_line_items AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Admins can delete any expense splits" ON public.expense_splits AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can update any expense splits" ON public.expense_splits AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Expense creators can delete splits" ON public.expense_splits AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid())))));

CREATE POLICY "Expense creators can update splits" ON public.expense_splits AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid())))));

CREATE POLICY "Organizers can delete trip expense splits" ON public.expense_splits AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));

CREATE POLICY "Organizers can update trip expense splits" ON public.expense_splits AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));

CREATE POLICY "Participants can create splits for trip expenses" ON public.expense_splits AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (expenses
     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))
  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid())))));

CREATE POLICY "Participants can delete trip expense splits" ON public.expense_splits AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid))))));

CREATE POLICY "Participants can update trip expense splits" ON public.expense_splits AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid))))));

CREATE POLICY "Users can settle their own splits" ON public.expense_splits AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can view expense splits for their trips" ON public.expense_splits AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.id = expense_splits.expense_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Admins can delete any expense" ON public.expenses AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can update any expense" ON public.expenses AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Organizers can delete trip expenses" ON public.expenses AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));

CREATE POLICY "Organizers can update trip expenses" ON public.expenses AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))));

CREATE POLICY "Participants can create expenses" ON public.expenses AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))));

CREATE POLICY "Participants can update trip expenses" ON public.expenses AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (is_trip_participant(trip_id, ( SELECT auth.uid() AS uid)));

CREATE POLICY "Users can delete their own expenses" ON public.expenses AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((auth.uid() = paid_by));

CREATE POLICY "Users can update their own expenses" ON public.expenses AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = paid_by));

CREATE POLICY "Users can view expenses for their trips" ON public.expenses AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid())))));

CREATE POLICY "Authenticated users can insert fx rates" ON public.fx_rates AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);

CREATE POLICY "Authenticated users can read fx rates" ON public.fx_rates AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "Admins can view all invitation attempts" ON public.invitation_attempts AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can create invitations" ON public.invitations AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can delete invitations" ON public.invitations AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can read invitations" ON public.invitations AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Admins can update invitations" ON public.invitations AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))));

CREATE POLICY "Organizers can view all trip notifications" ON public.notifications AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Users can view their own notifications" ON public.notifications AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Participants can cast their own vote" ON public.option_votes AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM options o
  WHERE ((o.id = option_votes.option_id) AND is_trip_participant(( SELECT ps.trip_id
           FROM planning_sections ps
          WHERE (ps.id = o.section_id)), auth.uid()))))));

CREATE POLICY "Participants can delete their own vote" ON public.option_votes AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Participants can update their own vote" ON public.option_votes AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Participants can view votes" ON public.option_votes AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM options o
  WHERE ((o.id = option_votes.option_id) AND is_trip_participant(( SELECT ps.trip_id
           FROM planning_sections ps
          WHERE (ps.id = o.section_id)), auth.uid())))));

CREATE POLICY "Trip organizers can create options" ON public.options AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));

CREATE POLICY "Trip organizers can delete options" ON public.options AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));

CREATE POLICY "Trip organizers can update options" ON public.options AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trips t ON ((t.id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role))))));

CREATE POLICY "Users can view options for their trips" ON public.options AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM (planning_sections ps
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Organizers can delete places" ON public.places AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Organizers can update places" ON public.places AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()))
  WITH CHECK (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Participants can create places" ON public.places AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (is_trip_participant(trip_id, auth.uid()));

CREATE POLICY "Participants can view places" ON public.places AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Trip organizers can create planning sections" ON public.planning_sections AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));

CREATE POLICY "Trip organizers can delete planning sections" ON public.planning_sections AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));

CREATE POLICY "Trip organizers can update planning sections" ON public.planning_sections AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM trips
  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))));

CREATE POLICY "Users can view planning sections for their trips" ON public.planning_sections AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM trip_participants
  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid())))));

CREATE POLICY "question_passes_delete_own" ON public.question_passes AS PERMISSIVE FOR DELETE TO authenticated
  USING (((user_id = auth.uid()) AND is_trip_participant(question_pass_trip_id(section_id), auth.uid())));

CREATE POLICY "question_passes_insert_own" ON public.question_passes AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((user_id = auth.uid()) AND is_trip_participant(question_pass_trip_id(section_id), auth.uid())));

CREATE POLICY "question_passes_select" ON public.question_passes AS PERMISSIVE FOR SELECT TO authenticated
  USING ((is_admin(auth.uid()) OR is_trip_participant(question_pass_trip_id(section_id), auth.uid()) OR is_trip_organizer(question_pass_trip_id(section_id), auth.uid())));

CREATE POLICY "Participants can create their own reactions" ON public.reactions AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = user_id) AND is_trip_participant(trip_id, auth.uid())));

CREATE POLICY "Participants can view reactions" ON public.reactions AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Users can delete their own reactions" ON public.reactions AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can create their own selections" ON public.selections AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = user_id) AND (EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = selections.option_id) AND (tp.user_id = auth.uid()))))));

CREATE POLICY "Users can delete their own selections" ON public.selections AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can update their own selections" ON public.selections AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id));

CREATE POLICY "Users can view selections for their trips" ON public.selections AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM ((options o
     JOIN planning_sections ps ON ((ps.id = o.section_id)))
     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))
  WHERE ((o.id = selections.option_id) AND (tp.user_id = auth.uid())))));

CREATE POLICY "Organizers can create settlement carryovers" ON public.settlement_carryovers AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((is_trip_organizer(trip_id, auth.uid()) AND (auth.uid() = created_by) AND can_view_trip(source_trip_id, auth.uid())));

CREATE POLICY "Organizers can delete settlement carryovers" ON public.settlement_carryovers AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "Participants can view settlement carryovers" ON public.settlement_carryovers AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "Creator, organizer or admin can delete settlement" ON public.settlements AS PERMISSIVE FOR DELETE TO authenticated
  USING ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR (is_trip_organizer(trip_id, auth.uid()) AND (status = 'suggested'::text)) OR (EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))));

CREATE POLICY "Creator, organizer, payer or payee can update settlement" ON public.settlements AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid())))
  WITH CHECK ((((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid())));

CREATE POLICY "Participants can create settlements" ON public.settlements AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))) AND (created_by = auth.uid())));

CREATE POLICY "Participants can view settlements" ON public.settlements AS PERMISSIVE FOR SELECT TO authenticated
  USING ((trip_id IN ( SELECT trip_participants.trip_id
   FROM trip_participants
  WHERE (trip_participants.user_id = auth.uid()))));

CREATE POLICY "Admins can create announcements" ON public.site_announcements AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((is_admin(( SELECT auth.uid() AS uid)) AND (( SELECT auth.uid() AS uid) = created_by)));

CREATE POLICY "Admins can delete announcements" ON public.site_announcements AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (is_admin(( SELECT auth.uid() AS uid)));

CREATE POLICY "Admins can update announcements" ON public.site_announcements AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (is_admin(( SELECT auth.uid() AS uid)));

CREATE POLICY "Authenticated users can view live announcements" ON public.site_announcements AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((now() >= starts_at) AND (now() <= ends_at)) OR is_admin(( SELECT auth.uid() AS uid)))));

CREATE POLICY "Own completion or organizer can delete" ON public.trip_action_completions AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((( SELECT auth.uid() AS uid) = user_id) OR is_trip_organizer(trip_id, ( SELECT auth.uid() AS uid))));

CREATE POLICY "Participants can record their own completion" ON public.trip_action_completions AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((( SELECT auth.uid() AS uid) = user_id) AND is_trip_participant(trip_id, ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM trip_actions ta
  WHERE ((ta.id = trip_action_completions.action_id) AND (ta.trip_id = trip_action_completions.trip_id))))));

CREATE POLICY "Participants can view trip action completions" ON public.trip_action_completions AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, ( SELECT auth.uid() AS uid)));

CREATE POLICY "Participants can view trip action reminders" ON public.trip_action_reminders AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, ( SELECT auth.uid() AS uid)));

CREATE POLICY "Creator or organizer can delete trip actions" ON public.trip_actions AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((( SELECT auth.uid() AS uid) = created_by) OR is_trip_organizer(trip_id, ( SELECT auth.uid() AS uid))));

CREATE POLICY "Creator, assignee or organizer can update trip actions" ON public.trip_actions AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((( SELECT auth.uid() AS uid) = created_by) OR (( SELECT auth.uid() AS uid) = assigned_to) OR is_trip_organizer(trip_id, ( SELECT auth.uid() AS uid))))
  WITH CHECK ((((( SELECT auth.uid() AS uid) = created_by) OR (( SELECT auth.uid() AS uid) = assigned_to) OR is_trip_organizer(trip_id, ( SELECT auth.uid() AS uid))) AND is_trip_participant(trip_id, ( SELECT auth.uid() AS uid))));

CREATE POLICY "Participants can create trip actions" ON public.trip_actions AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((( SELECT auth.uid() AS uid) = created_by) AND is_trip_participant(trip_id, ( SELECT auth.uid() AS uid))));

CREATE POLICY "Participants can view trip actions" ON public.trip_actions AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, ( SELECT auth.uid() AS uid)));

CREATE POLICY "participants_view_chat" ON public.trip_chat_messages AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (is_trip_participant(trip_id, auth.uid()));

CREATE POLICY "Private chat threads: change only your own thread" ON public.trip_chat_messages AS RESTRICTIVE FOR UPDATE TO PUBLIC
  USING ((thread_user_id = auth.uid()))
  WITH CHECK ((thread_user_id = auth.uid()));

CREATE POLICY "Private chat threads: delete only your own thread" ON public.trip_chat_messages AS RESTRICTIVE FOR DELETE TO PUBLIC
  USING ((thread_user_id = auth.uid()));

CREATE POLICY "Private chat threads: read only your own thread or legacy histo" ON public.trip_chat_messages AS RESTRICTIVE FOR SELECT TO PUBLIC
  USING (((thread_user_id IS NULL) OR (thread_user_id = auth.uid())));

CREATE POLICY "Private chat threads: write only into your own thread" ON public.trip_chat_messages AS RESTRICTIVE FOR INSERT TO PUBLIC
  WITH CHECK ((thread_user_id = auth.uid()));

CREATE POLICY "Users can view their own chat thread state" ON public.trip_chat_threads AS PERMISSIVE FOR SELECT TO authenticated
  USING ((user_id = auth.uid()));

CREATE POLICY "Creator or organizer can delete checklist items" ON public.trip_checklists AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((auth.uid() = created_by) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "Creator, assignee or organizer can update checklist items" ON public.trip_checklists AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((auth.uid() = created_by) OR (auth.uid() = assigned_to) OR is_trip_organizer(trip_id, auth.uid())))
  WITH CHECK (((auth.uid() = created_by) OR (auth.uid() = assigned_to) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "Participants can create checklist items" ON public.trip_checklists AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((auth.uid() = created_by) AND is_trip_participant(trip_id, auth.uid())));

CREATE POLICY "Participants can view checklist items" ON public.trip_checklists AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "trip_notes_delete_policy" ON public.trip_notes AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((auth.uid() = user_id) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "trip_notes_insert_policy" ON public.trip_notes AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((can_view_trip(trip_id, auth.uid()) AND (auth.uid() = user_id)));

CREATE POLICY "trip_notes_select_policy" ON public.trip_notes AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(trip_id, auth.uid()));

CREATE POLICY "trip_notes_update_policy" ON public.trip_notes AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Organizers can update any confirmation status" ON public.trip_participants AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((is_trip_organizer(trip_id, auth.uid()) OR (( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role)));

CREATE POLICY "Remove participants" ON public.trip_participants AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR (user_id = auth.uid()) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "trip_participants_insert_policy" ON public.trip_participants AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (((( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "Update participant roles" ON public.trip_participants AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR is_trip_organizer(trip_id, auth.uid())));

CREATE POLICY "Users can update own confirmation status" ON public.trip_participants AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = user_id))
  WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "View trip participants" ON public.trip_participants AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (((( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR (user_id = auth.uid()) OR is_trip_participant(trip_id, auth.uid()) OR (( SELECT trips.is_public
   FROM trips
  WHERE (trips.id = trip_participants.trip_id)) = true)));

CREATE POLICY "organizers_delete_timeline" ON public.trip_timeline_events AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "organizers_insert_timeline" ON public.trip_timeline_events AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "organizers_update_timeline" ON public.trip_timeline_events AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (is_trip_organizer(trip_id, auth.uid()));

CREATE POLICY "participants_view_timeline" ON public.trip_timeline_events AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (is_trip_participant(trip_id, auth.uid()));

CREATE POLICY "Authenticated users can create trips" ON public.trips AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((auth.uid() = created_by));

CREATE POLICY "Organizers can update confirmation settings" ON public.trips AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((created_by = auth.uid()) OR is_trip_organizer(id, auth.uid()) OR (( SELECT users.role
   FROM users
  WHERE (users.id = auth.uid())) = 'admin'::user_role)));

CREATE POLICY "Trip creators can delete their trips" ON public.trips AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))) OR (auth.uid() = created_by)));

CREATE POLICY "Trip creators can update their trips" ON public.trips AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))) OR (auth.uid() = created_by)));

CREATE POLICY "Users can view trips they participate in" ON public.trips AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_view_trip(id, auth.uid()));

CREATE POLICY "Users can insert own profile" ON public.users AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((auth.uid() = id));

CREATE POLICY "Users can update own profile" ON public.users AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((auth.uid() = id));

CREATE POLICY "Users readable by self, trip co-participants, admins" ON public.users AS PERMISSIVE FOR SELECT TO authenticated
  USING (((id = auth.uid()) OR shares_trip_with(id) OR is_admin(auth.uid())));
