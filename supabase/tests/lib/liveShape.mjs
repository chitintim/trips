// The LIVE shape of the pieces the API-surface suite needs, as dumped from the production database on 2026-12-21 (pg_policies and pg_get_functiondef; nothing else).
// Used by supabase/tests/pglite/parts/98zz_api_surface.mjs to put the stub database into the state the migration really meets, before it is applied.
// The 18 functions the migration replaces are here byte for byte, so the pre-flight check (md5 of every body) passes on the stub exactly as it should on live.
// Policy texts are the deparsed expressions exactly as Postgres prints them. Do not edit by hand.
export const LIVE_POLICIES = [
 {
  "table": "activity_feed",
  "name": "Participants can view activity feed",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "can_view_trip(trip_id, auth.uid())",
  "check": null
 },
 {
  "table": "activity_feed",
  "name": "Participants can write their own activity",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "(is_trip_participant(trip_id, auth.uid()) AND ((actor IS NULL) OR (actor = auth.uid())))"
 },
 {
  "table": "ai_proposals",
  "name": "Creator or organizer can update ai proposal status",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "((auth.uid() = created_by) OR is_trip_organizer(trip_id, auth.uid()))",
  "check": "((auth.uid() = created_by) OR is_trip_organizer(trip_id, auth.uid()))"
 },
 {
  "table": "ai_proposals",
  "name": "Participants can create their own ai proposals",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((auth.uid() = created_by) AND is_trip_participant(trip_id, auth.uid()))"
 },
 {
  "table": "ai_proposals",
  "name": "Participants can view ai proposals",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "can_view_trip(trip_id, auth.uid())",
  "check": null
 },
 {
  "table": "client_errors",
  "name": "Admins can view client errors",
  "cmd": "SELECT",
  "roles": [
   "authenticated"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "expense_allocation_links",
  "name": "Link creator or admin can delete allocation links",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "((auth.uid() = created_by) OR (EXISTS ( SELECT 1\n   FROM users u\n  WHERE ((u.id = auth.uid()) AND (u.role = 'admin'::user_role)))))",
  "check": null
 },
 {
  "table": "expense_allocation_links",
  "name": "Trip participants can create allocation links",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((auth.uid() = created_by) AND (EXISTS ( SELECT 1\n   FROM trip_participants tp\n  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid())))))"
 },
 {
  "table": "expense_allocation_links",
  "name": "Trip participants can view allocation links",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM trip_participants tp\n  WHERE ((tp.trip_id = expense_allocation_links.trip_id) AND (tp.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "expense_item_claims",
  "name": "Trip participants can view claims",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))\n  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "expense_item_claims",
  "name": "Users can create their own claims",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((auth.uid() = user_id) AND (EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))\n  WHERE ((e.id = expense_item_claims.expense_id) AND (tp.user_id = auth.uid())))))"
 },
 {
  "table": "expense_item_claims",
  "name": "Users can delete their own claims",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "((auth.uid() = user_id) OR (EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN users u ON ((u.id = auth.uid())))\n  WHERE ((e.id = expense_item_claims.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role))))))",
  "check": null
 },
 {
  "table": "expense_item_claims",
  "name": "Users can update their own claims",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = user_id)",
  "check": "(auth.uid() = user_id)"
 },
 {
  "table": "expense_line_items",
  "name": "Expense creator or admin can delete line items",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN users u ON ((u.id = auth.uid())))\n  WHERE ((e.id = expense_line_items.expense_id) AND ((e.paid_by = auth.uid()) OR (u.role = 'admin'::user_role)))))",
  "check": null
 },
 {
  "table": "expense_line_items",
  "name": "Trip participants can create line items",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "(EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))\n  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid()))))"
 },
 {
  "table": "expense_line_items",
  "name": "Trip participants can view line items",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))\n  WHERE ((e.id = expense_line_items.expense_id) AND (tp.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Admins can delete any expense splits",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Admins can update any expense splits",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Expense creators can delete splits",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM expenses\n  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid()))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Expense creators can update splits",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM expenses\n  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.paid_by = auth.uid()))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Organizers can delete trip expense splits",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses\n     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))\n  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Organizers can update trip expense splits",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses\n     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))\n  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Participants can create splits for trip expenses",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "(EXISTS ( SELECT 1\n   FROM (expenses\n     JOIN trip_participants ON ((trip_participants.trip_id = expenses.trip_id)))\n  WHERE ((expenses.id = expense_splits.expense_id) AND (trip_participants.user_id = auth.uid()))))"
 },
 {
  "table": "expense_splits",
  "name": "Participants can delete trip expense splits",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM expenses\n  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid)))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Participants can update trip expense splits",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM expenses\n  WHERE ((expenses.id = expense_splits.expense_id) AND is_trip_participant(expenses.trip_id, ( SELECT auth.uid() AS uid)))))",
  "check": null
 },
 {
  "table": "expense_splits",
  "name": "Users can settle their own splits",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = user_id)",
  "check": "(auth.uid() = user_id)"
 },
 {
  "table": "expense_splits",
  "name": "Users can view expense splits for their trips",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (expenses e\n     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))\n  WHERE ((e.id = expense_splits.expense_id) AND (tp.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Admins can delete any expense",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Admins can update any expense",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Organizers can delete trip expenses",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Organizers can update trip expenses",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role))))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Participants can create expenses",
  "cmd": "INSERT",
  "roles": [
   "authenticated"
  ],
  "qual": null,
  "check": "(trip_id IN ( SELECT trip_participants.trip_id\n   FROM trip_participants\n  WHERE (trip_participants.user_id = auth.uid())))"
 },
 {
  "table": "expenses",
  "name": "Participants can update trip expenses",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "is_trip_participant(trip_id, ( SELECT auth.uid() AS uid))",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Users can delete their own expenses",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = paid_by)",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Users can update their own expenses",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = paid_by)",
  "check": null
 },
 {
  "table": "expenses",
  "name": "Users can view expenses for their trips",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = expenses.trip_id) AND (trip_participants.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "fx_rates",
  "name": "Authenticated users can insert fx rates",
  "cmd": "INSERT",
  "roles": [
   "authenticated"
  ],
  "qual": null,
  "check": "true"
 },
 {
  "table": "fx_rates",
  "name": "Authenticated users can read fx rates",
  "cmd": "SELECT",
  "roles": [
   "authenticated"
  ],
  "qual": "true",
  "check": null
 },
 {
  "table": "invitations",
  "name": "Admins can create invitations",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))"
 },
 {
  "table": "invitations",
  "name": "Admins can delete invitations",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "invitations",
  "name": "Admins can read invitations",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "invitations",
  "name": "Admins can update invitations",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role))))",
  "check": null
 },
 {
  "table": "option_votes",
  "name": "Participants can cast their own vote",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((auth.uid() = user_id) AND (EXISTS ( SELECT 1\n   FROM options o\n  WHERE ((o.id = option_votes.option_id) AND is_trip_participant(( SELECT ps.trip_id\n           FROM planning_sections ps\n          WHERE (ps.id = o.section_id)), auth.uid())))))"
 },
 {
  "table": "option_votes",
  "name": "Participants can delete their own vote",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = user_id)",
  "check": null
 },
 {
  "table": "option_votes",
  "name": "Participants can update their own vote",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = user_id)",
  "check": "(auth.uid() = user_id)"
 },
 {
  "table": "option_votes",
  "name": "Participants can view votes",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM options o\n  WHERE ((o.id = option_votes.option_id) AND is_trip_participant(( SELECT ps.trip_id\n           FROM planning_sections ps\n          WHERE (ps.id = o.section_id)), auth.uid()))))",
  "check": null
 },
 {
  "table": "options",
  "name": "Trip organizers can create options",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trips t ON ((t.id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role)))))"
 },
 {
  "table": "options",
  "name": "Trip organizers can delete options",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "((EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trips t ON ((t.id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role)))))",
  "check": null
 },
 {
  "table": "options",
  "name": "Trip organizers can update options",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "((EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trips t ON ((t.id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (t.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()) AND (tp.role = 'organizer'::participant_role)))))",
  "check": null
 },
 {
  "table": "options",
  "name": "Users can view options for their trips",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM (planning_sections ps\n     JOIN trip_participants tp ON ((tp.trip_id = ps.trip_id)))\n  WHERE ((ps.id = options.section_id) AND (tp.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "planning_sections",
  "name": "Trip organizers can create planning sections",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((EXISTS ( SELECT 1\n   FROM trips\n  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))))"
 },
 {
  "table": "planning_sections",
  "name": "Trip organizers can delete planning sections",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "((EXISTS ( SELECT 1\n   FROM trips\n  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))))",
  "check": null
 },
 {
  "table": "planning_sections",
  "name": "Trip organizers can update planning sections",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "((EXISTS ( SELECT 1\n   FROM trips\n  WHERE ((trips.id = planning_sections.trip_id) AND (trips.created_by = auth.uid())))) OR (EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()) AND (trip_participants.role = 'organizer'::participant_role)))))",
  "check": null
 },
 {
  "table": "planning_sections",
  "name": "Users can view planning sections for their trips",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "(EXISTS ( SELECT 1\n   FROM trip_participants\n  WHERE ((trip_participants.trip_id = planning_sections.trip_id) AND (trip_participants.user_id = auth.uid()))))",
  "check": null
 },
 {
  "table": "settlements",
  "name": "Creator, organizer or admin can delete settlement",
  "cmd": "DELETE",
  "roles": [
   "authenticated"
  ],
  "qual": "(((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR (is_trip_organizer(trip_id, auth.uid()) AND (status = 'suggested'::text)) OR (EXISTS ( SELECT 1\n   FROM users\n  WHERE ((users.id = auth.uid()) AND (users.role = 'admin'::user_role)))))",
  "check": null
 },
 {
  "table": "settlements",
  "name": "Creator, organizer, payer or payee can update settlement",
  "cmd": "UPDATE",
  "roles": [
   "authenticated"
  ],
  "qual": "(((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid()))",
  "check": "(((created_by = auth.uid()) AND (created_at > (now() - '24:00:00'::interval))) OR is_trip_organizer(trip_id, auth.uid()) OR (from_user_id = auth.uid()) OR (to_user_id = auth.uid()))"
 },
 {
  "table": "settlements",
  "name": "Participants can create settlements",
  "cmd": "INSERT",
  "roles": [
   "authenticated"
  ],
  "qual": null,
  "check": "((trip_id IN ( SELECT trip_participants.trip_id\n   FROM trip_participants\n  WHERE (trip_participants.user_id = auth.uid()))) AND (created_by = auth.uid()))"
 },
 {
  "table": "settlements",
  "name": "Participants can view settlements",
  "cmd": "SELECT",
  "roles": [
   "authenticated"
  ],
  "qual": "(trip_id IN ( SELECT trip_participants.trip_id\n   FROM trip_participants\n  WHERE (trip_participants.user_id = auth.uid())))",
  "check": null
 },
 {
  "table": "trip_participants",
  "name": "Organizers can update any confirmation status",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(is_trip_organizer(trip_id, auth.uid()) OR (( SELECT users.role\n   FROM users\n  WHERE (users.id = auth.uid())) = 'admin'::user_role))",
  "check": null
 },
 {
  "table": "trip_participants",
  "name": "Remove participants",
  "cmd": "DELETE",
  "roles": [
   "public"
  ],
  "qual": "((( SELECT users.role\n   FROM users\n  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR (user_id = auth.uid()) OR is_trip_organizer(trip_id, auth.uid()))",
  "check": null
 },
 {
  "table": "trip_participants",
  "name": "Update participant roles",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "((( SELECT users.role\n   FROM users\n  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR is_trip_organizer(trip_id, auth.uid()))",
  "check": null
 },
 {
  "table": "trip_participants",
  "name": "Users can update own confirmation status",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = user_id)",
  "check": "(auth.uid() = user_id)"
 },
 {
  "table": "trip_participants",
  "name": "View trip participants",
  "cmd": "SELECT",
  "roles": [
   "public"
  ],
  "qual": "((( SELECT users.role\n   FROM users\n  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR (user_id = auth.uid()) OR is_trip_participant(trip_id, auth.uid()) OR (( SELECT trips.is_public\n   FROM trips\n  WHERE (trips.id = trip_participants.trip_id)) = true))",
  "check": null
 },
 {
  "table": "trip_participants",
  "name": "trip_participants_insert_policy",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "((( SELECT users.role\n   FROM users\n  WHERE (users.id = auth.uid())) = 'admin'::user_role) OR is_trip_organizer(trip_id, auth.uid()))"
 },
 {
  "table": "users",
  "name": "Users can insert own profile",
  "cmd": "INSERT",
  "roles": [
   "public"
  ],
  "qual": null,
  "check": "(auth.uid() = id)"
 },
 {
  "table": "users",
  "name": "Users can update own profile",
  "cmd": "UPDATE",
  "roles": [
   "public"
  ],
  "qual": "(auth.uid() = id)",
  "check": null
 },
 {
  "table": "users",
  "name": "Users readable by self, trip co-participants, admins",
  "cmd": "SELECT",
  "roles": [
   "authenticated"
  ],
  "qual": "((id = auth.uid()) OR shares_trip_with(id) OR is_admin(auth.uid()))",
  "check": null
 }
]

export const LIVE_FUNCTIONS = {
 "is_admin": "CREATE OR REPLACE FUNCTION public.is_admin(p_user_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT EXISTS (\n    SELECT 1 FROM public.users\n    WHERE id = p_user_id AND role = 'admin'::public.user_role\n  );\n$function$\n",
 "can_view_trip": "CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT EXISTS (\n    -- User is admin\n    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'\n  ) OR EXISTS (\n    -- User is trip creator\n    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id\n  ) OR EXISTS (\n    -- User is trip participant\n    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id\n  ) OR EXISTS (\n    -- Trip is public (any authenticated user can view)\n    SELECT 1 FROM public.trips WHERE id = p_trip_id AND is_public = true\n  );\n$function$\n",
 "shares_trip_with": "CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT EXISTS (\n    SELECT 1\n    FROM public.trip_participants mine\n    JOIN public.trip_participants theirs\n      ON theirs.trip_id = mine.trip_id\n    WHERE mine.user_id = auth.uid()\n      AND theirs.user_id = p_other_user\n  );\n$function$\n",
 "assign_user_to_trip": "CREATE OR REPLACE FUNCTION public.assign_user_to_trip(p_invitation_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nDECLARE\n  v_trip_id UUID;\nBEGIN\n  -- Get the trip_id from the invitation\n  SELECT trip_id INTO v_trip_id\n  FROM invitations\n  WHERE id = p_invitation_id\n    AND used_by = p_user_id;\n  \n  -- If invitation has a trip_id, add user as participant\n  IF v_trip_id IS NOT NULL THEN\n    INSERT INTO trip_participants (trip_id, user_id, role)\n    VALUES (v_trip_id, p_user_id, 'participant')\n    ON CONFLICT (trip_id, user_id) DO NOTHING;\n    \n    RETURN TRUE;\n  END IF;\n  \n  RETURN FALSE;\nEND;\n$function$\n",
 "mark_invitation_used": "CREATE OR REPLACE FUNCTION public.mark_invitation_used(p_invitation_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nBEGIN\n  -- Update the invitation\n  UPDATE invitations\n  SET \n    used_by = p_user_id,\n    used_at = NOW(),\n    current_uses = current_uses + 1,\n    status = 'pending_verification'::invitation_status\n  WHERE id = p_invitation_id\n    AND (used_by IS NULL OR used_by = p_user_id) -- Allow same user to retry\n    AND (max_uses IS NULL OR current_uses < max_uses)\n    AND (expires_at IS NULL OR expires_at > NOW());\n  \n  -- Return true if a row was updated\n  RETURN FOUND;\nEND;\n$function$\n",
 "generate_invitation_code": "CREATE OR REPLACE FUNCTION public.generate_invitation_code()\n RETURNS text\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nDECLARE\n  new_code text;\n  code_exists boolean;\nBEGIN\n  LOOP\n    -- Generate 20-character code using uppercase letters and numbers\n    new_code := upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 10) || \n                  substring(md5(random()::text || clock_timestamp()::text) from 1 for 10));\n    \n    -- Check if code already exists (using new_code to avoid ambiguity)\n    SELECT EXISTS(\n      SELECT 1 FROM public.invitations WHERE invitations.code = new_code\n    ) INTO code_exists;\n    \n    -- Exit loop if unique\n    EXIT WHEN NOT code_exists;\n  END LOOP;\n  \n  RETURN new_code;\nEND;\n$function$\n",
 "create_invitation": "CREATE OR REPLACE FUNCTION public.create_invitation(p_trip_id uuid, p_expires_at timestamp with time zone)\n RETURNS TABLE(id uuid, code text, created_by uuid, trip_id uuid, expires_at timestamp with time zone, created_at timestamp with time zone)\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nDECLARE\n  v_user_id uuid;\n  v_is_admin boolean;\nBEGIN\n  -- Get current user\n  v_user_id := auth.uid();\n  \n  IF v_user_id IS NULL THEN\n    RAISE EXCEPTION 'Not authenticated';\n  END IF;\n\n  -- Check if user is admin\n  SELECT role = 'admin' INTO v_is_admin\n  FROM public.users\n  WHERE users.id = v_user_id;\n\n  IF NOT v_is_admin THEN\n    RAISE EXCEPTION 'Only admins can create invitations';\n  END IF;\n\n  -- Insert and return the invitation\n  RETURN QUERY\n  INSERT INTO public.invitations (created_by, trip_id, expires_at)\n  VALUES (v_user_id, p_trip_id, p_expires_at)\n  RETURNING \n    invitations.id,\n    invitations.code,\n    invitations.created_by,\n    invitations.trip_id,\n    invitations.expires_at,\n    invitations.created_at;\nEND;\n$function$\n",
 "guard_participant_role_change": "CREATE OR REPLACE FUNCTION public.guard_participant_role_change()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nBEGIN\n  IF NEW.role IS DISTINCT FROM OLD.role THEN\n    IF NOT (\n      public.is_trip_organizer(NEW.trip_id, auth.uid())\n      OR EXISTS (\n        SELECT 1 FROM public.users\n        WHERE id = auth.uid() AND role = 'admin'::public.user_role\n      )\n    ) THEN\n      RAISE EXCEPTION 'Only trip organizers may change participant roles';\n    END IF;\n  END IF;\n  RETURN NEW;\nEND;\n$function$\n",
 "handle_new_user": "CREATE OR REPLACE FUNCTION public.handle_new_user()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nBEGIN\n  INSERT INTO public.users (\n    id, \n    email, \n    first_name,\n    last_name,\n    full_name,\n    avatar_data,\n    avatar_url\n  )\n  VALUES (\n    NEW.id,\n    NEW.email,\n    (NEW.raw_user_meta_data->>'first_name'::text),\n    (NEW.raw_user_meta_data->>'last_name'::text),\n    COALESCE(\n      (NEW.raw_user_meta_data->>'full_name'::text),\n      ((NEW.raw_user_meta_data->>'first_name'::text) || ' ' || (NEW.raw_user_meta_data->>'last_name'::text))\n    ),\n    (NEW.raw_user_meta_data->'avatar_data'),\n    (NEW.raw_user_meta_data->>'avatar_url'::text)\n  );\n  RETURN NEW;\nEND;\n$function$\n",
 "consume_rate_limit": "CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer)\n RETURNS boolean\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nDECLARE\n  v_user_id uuid := auth.uid();\n  v_now timestamptz := now();\n  v_row public.rate_limits%ROWTYPE;\n  v_elapsed_days double precision;\n  v_refilled_tokens numeric;\nBEGIN\n  IF v_user_id IS NULL THEN\n    RAISE EXCEPTION 'consume_rate_limit requires an authenticated user';\n  END IF;\n\n  -- Lock (or create) this user+feature's bucket row for the duration of the\n  -- transaction so concurrent requests serialize instead of racing.\n  INSERT INTO public.rate_limits (user_id, feature, tokens, last_refill)\n  VALUES (v_user_id, p_feature, p_capacity, v_now)\n  ON CONFLICT (user_id, feature) DO NOTHING;\n\n  SELECT * INTO v_row\n  FROM public.rate_limits\n  WHERE user_id = v_user_id AND feature = p_feature\n  FOR UPDATE;\n\n  -- Refill proportionally to elapsed time since last refill, capped at capacity.\n  v_elapsed_days := GREATEST(EXTRACT(EPOCH FROM (v_now - v_row.last_refill)) / 86400.0, 0);\n  v_refilled_tokens := LEAST(p_capacity, v_row.tokens + v_elapsed_days * p_refill_per_day);\n\n  IF v_refilled_tokens < 1 THEN\n    -- Not enough tokens: persist the refill amount (so partial refill isn't\n    -- lost) but do not consume, and report failure.\n    UPDATE public.rate_limits\n    SET tokens = v_refilled_tokens, last_refill = v_now\n    WHERE user_id = v_user_id AND feature = p_feature;\n    RETURN false;\n  END IF;\n\n  UPDATE public.rate_limits\n  SET tokens = v_refilled_tokens - 1, last_refill = v_now\n  WHERE user_id = v_user_id AND feature = p_feature;\n\n  RETURN true;\nEND;\n$function$\n",
 "get_recent_failed_attempts": "CREATE OR REPLACE FUNCTION public.get_recent_failed_attempts(hours_back integer DEFAULT 24)\n RETURNS TABLE(code_attempted text, attempt_count bigint, last_attempt timestamp with time zone, ip_addresses text[])\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nDECLARE\n  v_is_admin boolean;\nBEGIN\n  SELECT role = 'admin' INTO v_is_admin\n  FROM public.users\n  WHERE id = auth.uid();\n\n  IF NOT COALESCE(v_is_admin, false) THEN\n    RAISE EXCEPTION 'Only admins can view invitation attempt monitoring data';\n  END IF;\n\n  RETURN QUERY\n  SELECT\n    ia.code_attempted,\n    COUNT(*) AS attempt_count,\n    MAX(ia.created_at) AS last_attempt,\n    ARRAY_AGG(DISTINCT ia.ip_address::text) AS ip_addresses\n  FROM public.invitation_attempts ia\n  WHERE ia.created_at > now() - (hours_back || ' hours')::interval\n    AND ia.success = false\n  GROUP BY ia.code_attempted\n  HAVING COUNT(*) > 2\n  ORDER BY attempt_count DESC, last_attempt DESC;\nEND;\n$function$\n",
 "is_trip_participant": "CREATE OR REPLACE FUNCTION public.is_trip_participant(p_trip_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT EXISTS (\n    SELECT 1 \n    FROM public.trip_participants \n    WHERE trip_id = p_trip_id \n    AND user_id = p_user_id\n  );\n$function$\n",
 "is_trip_organizer": "CREATE OR REPLACE FUNCTION public.is_trip_organizer(p_trip_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT EXISTS (\n    SELECT 1 \n    FROM public.trip_participants \n    WHERE trip_id = p_trip_id \n    AND user_id = p_user_id\n    AND role = 'organizer'\n  );\n$function$\n",
 "question_pass_trip_id": "CREATE OR REPLACE FUNCTION public.question_pass_trip_id(p_section_id uuid)\n RETURNS uuid\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\n  SELECT ps.trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id\n$function$\n",
 "_trip_frozen_for_write": "CREATE OR REPLACE FUNCTION public._trip_frozen_for_write(p_trip_id uuid)\n RETURNS boolean\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  v_frozen boolean;\nBEGIN\n  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = p_trip_id FOR SHARE;\n  RETURN coalesce(v_frozen, false);\nEND\n$function$\n",
 "_expense_frozen_for_write": "CREATE OR REPLACE FUNCTION public._expense_frozen_for_write(p_expense_id uuid)\n RETURNS boolean\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  v_trip uuid;\nBEGIN\n  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;\n  IF v_trip IS NULL THEN\n    RETURN false;\n  END IF;\n  RETURN public._trip_frozen_for_write(v_trip);\nEND\n$function$\n",
 "get_invitation_preview": "CREATE OR REPLACE FUNCTION public.get_invitation_preview(p_code text)\n RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text)\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nBEGIN\n  IF public.invitation_code_locked_out(p_code) THEN\n    RETURN;\n  END IF;\n\n  RETURN QUERY\n  SELECT\n    t.name                                   AS trip_name,\n    t.location                               AS location,\n    t.start_date                             AS start_date,\n    t.end_date                               AS end_date,\n    t.id::text                               AS accent_seed,\n    t.estimated_accommodation_cost::numeric  AS estimated_cost,\n    t.accommodation_cost_currency            AS cost_currency,\n    (\n      SELECT count(*)::int\n      FROM public.trip_participants tp\n      WHERE tp.trip_id = t.id\n        AND tp.confirmation_status = 'confirmed'\n    )                                        AS confirmed_count,\n    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)) AS organizer_first_name\n  FROM public.invitations i\n  JOIN public.trips t ON t.id = i.trip_id\n  LEFT JOIN public.users u ON u.id = t.created_by\n  WHERE i.code = upper(p_code)\n    AND i.used_by IS NULL\n    AND (i.expires_at IS NULL OR i.expires_at > now())\n    AND i.trip_id IS NOT NULL;\n\n  IF NOT FOUND THEN\n    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');\n  END IF;\nEND;\n$function$\n",
 "guard_participant_removal": "CREATE OR REPLACE FUNCTION public.guard_participant_removal()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  v_net numeric;\n  v_unconv int;\nBEGIN\n  IF NOT (OLD.active IS TRUE AND NEW.active IS NOT TRUE) THEN\n    RETURN NEW;\n  END IF;\n  -- System callers (service role, SQL editor, cron) are not blocked.\n  IF auth.uid() IS NULL THEN\n    RETURN NEW;\n  END IF;\n\n  IF EXISTS (\n    SELECT 1 FROM public.settlements st\n    WHERE st.trip_id = OLD.trip_id\n      AND (st.from_user_id = OLD.user_id OR st.to_user_id = OLD.user_id)\n      AND coalesce(st.status, 'confirmed') <> 'confirmed'\n  ) THEN\n    RAISE EXCEPTION 'Cannot remove this person: a payment involving them is still in progress (suggested or marked paid). Let it finish first, or, if it is only an out-of-date suggestion, ask an organizer to unfreeze balances on the Settle up tab (and freeze again) to refresh the suggestions.'\n      USING ERRCODE = '23514';\n  END IF;\n\n  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv\n  FROM public.trip_participant_balance_minor(OLD.trip_id, OLD.user_id) b;\n\n  IF v_unconv > 0 THEN\n    RAISE EXCEPTION 'Cannot remove this person: % expense(s) involving them have no exchange rate yet, so their balance is unknown.', v_unconv\n      USING ERRCODE = '23514';\n  END IF;\n\n  IF abs(v_net) > 1 THEN\n    RAISE EXCEPTION 'Cannot remove this person: they still have an open balance. Settle up first.'\n      USING ERRCODE = '23514';\n  END IF;\n\n  RETURN NEW;\nEND;\n$function$\n",
 "guard_immutable_keys": "CREATE OR REPLACE FUNCTION public.guard_immutable_keys()\n RETURNS trigger\n LANGUAGE plpgsql\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nBEGIN\n  IF TG_TABLE_NAME = 'expenses' THEN\n    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN\n      RAISE EXCEPTION 'expenses.trip_id is immutable';\n    END IF;\n  ELSIF TG_TABLE_NAME = 'expense_splits' THEN\n    IF NEW.expense_id IS DISTINCT FROM OLD.expense_id\n       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN\n      RAISE EXCEPTION 'expense_splits keys are immutable';\n    END IF;\n  ELSIF TG_TABLE_NAME = 'settlements' THEN\n    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id\n       OR NEW.from_user_id IS DISTINCT FROM OLD.from_user_id\n       OR NEW.to_user_id IS DISTINCT FROM OLD.to_user_id THEN\n      RAISE EXCEPTION 'settlements keys are immutable';\n    END IF;\n  ELSIF TG_TABLE_NAME = 'trips' THEN\n    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN\n      RAISE EXCEPTION 'trips.created_by is immutable';\n    END IF;\n  ELSIF TG_TABLE_NAME = 'trip_participants' THEN\n    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id\n       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN\n      RAISE EXCEPTION 'trip_participants keys are immutable';\n    END IF;\n  END IF;\n  RETURN NEW;\nEND;\n$function$\n",
 "guard_settlement_party_update": "CREATE OR REPLACE FUNCTION public.guard_settlement_party_update()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  is_privileged boolean;\n  v_uid uuid := auth.uid();\n  v_rest_same boolean;\nBEGIN\n  is_privileged := (OLD.created_by = v_uid AND OLD.created_at > now() - interval '24 hours'\n                      AND public._settlement_can_manage(OLD.trip_id, v_uid))\n                    OR public.is_trip_organizer(OLD.trip_id, v_uid);\n\n  -- Nobody sets last_retracted_at directly: whatever the client sent is discarded, then the guard itself stamps it\n  -- when (and only when) the payment goes back from marked_paid to suggested.\n  NEW.last_retracted_at := OLD.last_retracted_at;\n  IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN\n    NEW.last_retracted_at := now();\n  END IF;\n\n  -- The flag only exists while the payment is marked paid.\n  IF NEW.status IS DISTINCT FROM 'marked_paid' THEN\n    NEW.receipt_disputed_at := NULL;\n  END IF;\n\n  IF is_privileged THEN\n    -- An organizer may edit a payment, but never into NaN / Infinity / zero / negative / absurd.\n    IF NEW.amount IS DISTINCT FROM OLD.amount\n       AND (NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000)) THEN\n      RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';\n    END IF;\n    IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN\n      -- Taking a payment back: the mark-paid details no longer apply. Only fields the organizer did NOT\n      -- explicitly change in this same update are reset (a value they set on purpose is kept).\n      IF NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method THEN NEW.payment_method := NULL; END IF;\n      IF NEW.notes IS NOT DISTINCT FROM OLD.notes THEN NEW.notes := NULL; END IF;\n      IF NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN NEW.settled_at := COALESCE(OLD.created_at, now()); END IF;\n    END IF;\n    RETURN NEW;\n  END IF;\n\n  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN\n    RAISE EXCEPTION 'May not change who created this settlement or when';\n  END IF;\n\n  IF v_uid = OLD.from_user_id THEN\n    IF OLD.status = 'suggested' AND NEW.status = 'marked_paid' THEN\n      IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency THEN\n        RAISE EXCEPTION 'Payer may not change the settlement amount or currency';\n      END IF;\n      NEW.receipt_disputed_at := NULL;\n      RETURN NEW;\n    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN\n      -- \"I've sent it - ask again\": clear the receiver's \"not received\", nothing else. SERVER ONLY: a payer must not\n      -- be able to erase the receiver's \"no\" with a direct client update. clear_receipt_dispute() (service role only,\n      -- after payment-notice's own checks and caps) sets auth.role() = 'service_role' with auth.uid() = the payer.\n      IF auth.role() IS DISTINCT FROM 'service_role' THEN\n        RAISE EXCEPTION 'A not-received flag can only be cleared by asking the receiver again from the app';\n      END IF;\n      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');\n      IF OLD.receipt_disputed_at IS NULL OR NEW.receipt_disputed_at IS NOT NULL OR NOT v_rest_same THEN\n        RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';\n      END IF;\n      RETURN NEW;\n    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN\n      -- \"I haven't paid yet\": retract. Only the mark-paid details, the flag and the guard-stamped boundary may differ.\n      v_rest_same := (to_jsonb(NEW) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at')\n                     IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at');\n      IF NOT v_rest_same THEN\n        RAISE EXCEPTION 'Taking a payment back may not change the amount, currency or people';\n      END IF;\n      NEW.payment_method := NULL;\n      NEW.notes := NULL;\n      NEW.settled_at := COALESCE(OLD.created_at, now());\n      NEW.receipt_disputed_at := NULL;\n      RETURN NEW;\n    END IF;\n    RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';\n  ELSIF v_uid = OLD.to_user_id THEN\n    IF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN\n      -- \"It hasn't arrived\": set the flag, nothing else.\n      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');\n      IF OLD.receipt_disputed_at IS NOT NULL OR NEW.receipt_disputed_at IS NULL OR NOT v_rest_same THEN\n        RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid, or say it has not arrived';\n      END IF;\n      NEW.receipt_disputed_at := now();\n      RETURN NEW;\n    END IF;\n    IF OLD.status IS DISTINCT FROM 'marked_paid' OR NEW.status IS DISTINCT FROM 'confirmed' THEN\n      RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid';\n    END IF;\n    IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency\n       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR NEW.notes IS DISTINCT FROM OLD.notes\n       OR NEW.settled_at IS DISTINCT FROM OLD.settled_at THEN\n      RAISE EXCEPTION 'Confirming may not change the payer''s recorded payment details';\n    END IF;\n    RETURN NEW;\n  END IF;\n  RAISE EXCEPTION 'Not permitted to update this settlement'; -- fail closed\nEND;\n$function$\n",
 "log_client_error": "CREATE OR REPLACE FUNCTION public.log_client_error(p_message text, p_stack text DEFAULT NULL::text, p_context text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text, p_app_version text DEFAULT NULL::text)\n RETURNS void\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\nBEGIN\n  INSERT INTO public.client_errors (\n    message, stack, context, url, user_id, user_agent, app_version\n  )\n  VALUES (\n    left(coalesce(p_message, ''), 4000),\n    left(p_stack, 4000),\n    left(p_context, 200),\n    left(split_part(p_url, '?', 1), 500),\n    auth.uid(),\n    left(p_user_agent, 500),\n    left(p_app_version, 100)\n  );\nEXCEPTION WHEN OTHERS THEN\n  -- An error reporter that itself raises is worse than one that silently\n  -- no-ops -- reportError.ts already never throws on the client side, and\n  -- this mirrors that guarantee at the DB layer so a schema hiccup here\n  -- can never surface as a new failure mode for callers.\n  NULL;\nEND;\n$function$\n",
 "mark_booked": "CREATE OR REPLACE FUNCTION public.mark_booked(p_option_id uuid, p_booking jsonb DEFAULT NULL::jsonb)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  v_uid          uuid := auth.uid();\n  v_section_id   uuid;\n  v_trip_id      uuid;\n  v_meta         jsonb;\n  v_opt_title    text;\n  v_opt_status   public.option_status;\n  v_opt_cur      text;\n  v_opt_place    uuid;\n  v_base_cur     text;\n  v_booking_id   uuid;\n  v_created      boolean := false;\n  v_action_id    uuid;\n  v_followup     text;\n  v_status       text;\n  v_amount       numeric;\n  v_booking_date date;\n  v_cancel_dl    timestamptz;\n  v_refundable   boolean;\n  v_event_id     uuid;\n  v_expense_id   uuid;\n  v_place_id     uuid;\n  v_title        text;\nBEGIN\n  IF v_uid IS NULL THEN\n    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';\n  END IF;\n\n  SELECT o.section_id, ps.trip_id, ps.metadata, o.title, o.status, o.currency, o.place_id\n    INTO v_section_id, v_trip_id, v_meta, v_opt_title, v_opt_status, v_opt_cur, v_opt_place\n    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id\n   WHERE o.id = p_option_id\n   FOR UPDATE OF o;\n\n  IF NOT FOUND THEN\n    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';\n  END IF;\n\n  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);\n\n  IF v_opt_status = 'cancelled' THEN\n    RAISE EXCEPTION 'That option was cancelled, so it cannot be marked booked'\n      USING ERRCODE = 'P0001', HINT = 'invalid_option';\n  END IF;\n\n  UPDATE public.options SET status = 'booked' WHERE id = p_option_id AND status <> 'booked';\n\n  IF p_booking IS NOT NULL AND jsonb_typeof(p_booking) = 'object' THEN\n    SELECT t.base_currency INTO v_base_cur FROM public.trips t WHERE t.id = v_trip_id;\n\n    BEGIN\n      v_status := NULLIF(btrim(COALESCE(p_booking ->> 'status', '')), '');\n      v_amount := NULLIF(btrim(COALESCE(p_booking ->> 'amount', '')), '')::numeric;\n      v_booking_date := NULLIF(btrim(COALESCE(p_booking ->> 'booking_date', '')), '')::date;\n      v_cancel_dl := NULLIF(btrim(COALESCE(p_booking ->> 'cancellation_deadline', '')), '')::timestamptz;\n      v_refundable := (p_booking ->> 'refundable')::boolean;\n      v_event_id := NULLIF(btrim(COALESCE(p_booking ->> 'timeline_event_id', '')), '')::uuid;\n      v_expense_id := NULLIF(btrim(COALESCE(p_booking ->> 'expense_id', '')), '')::uuid;\n      v_place_id := NULLIF(btrim(COALESCE(p_booking ->> 'place_id', '')), '')::uuid;\n    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN\n      RAISE EXCEPTION 'Some of the booking details are not valid' USING ERRCODE = 'P0001', HINT = 'invalid_booking';\n    END;\n\n    IF v_status IS NOT NULL AND v_status NOT IN ('reserved', 'paid') THEN\n      RAISE EXCEPTION 'A booking is reserved or paid; use unmark_booked to cancel it'\n        USING ERRCODE = 'P0001', HINT = 'invalid_booking';\n    END IF;\n    IF v_amount IS NOT NULL AND v_amount < 0 THEN\n      RAISE EXCEPTION 'The amount cannot be negative' USING ERRCODE = 'P0001', HINT = 'invalid_booking';\n    END IF;\n    IF v_event_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_timeline_events e WHERE e.id = v_event_id AND e.trip_id = v_trip_id) THEN\n      RAISE EXCEPTION 'That plan item is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';\n    END IF;\n    IF v_expense_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.expenses x WHERE x.id = v_expense_id AND x.trip_id = v_trip_id) THEN\n      RAISE EXCEPTION 'That expense is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';\n    END IF;\n\n    SELECT b.id INTO v_booking_id FROM public.bookings b\n     WHERE b.option_id = p_option_id AND b.trip_id = v_trip_id AND b.status <> 'cancelled'\n     ORDER BY b.created_at DESC LIMIT 1;\n\n    IF FOUND THEN\n      UPDATE public.bookings b SET\n        title = CASE WHEN p_booking ? 'title' THEN COALESCE(left(NULLIF(btrim(p_booking ->> 'title'), ''), 200), b.title) ELSE b.title END,\n        vendor = CASE WHEN p_booking ? 'vendor' THEN NULLIF(btrim(p_booking ->> 'vendor'), '') ELSE b.vendor END,\n        confirmation_ref = CASE WHEN p_booking ? 'confirmation_ref' THEN NULLIF(btrim(p_booking ->> 'confirmation_ref'), '') ELSE b.confirmation_ref END,\n        amount = CASE WHEN p_booking ? 'amount' THEN v_amount ELSE b.amount END,\n        currency = CASE WHEN p_booking ? 'currency' THEN COALESCE(NULLIF(btrim(p_booking ->> 'currency'), ''), b.currency) ELSE b.currency END,\n        booking_date = CASE WHEN p_booking ? 'booking_date' THEN v_booking_date ELSE b.booking_date END,\n        cancellation_deadline = CASE WHEN p_booking ? 'cancellation_deadline' THEN v_cancel_dl ELSE b.cancellation_deadline END,\n        refundable = CASE WHEN p_booking ? 'refundable' THEN COALESCE(v_refundable, b.refundable) ELSE b.refundable END,\n        status = COALESCE(v_status, b.status),\n        document_url = CASE WHEN p_booking ? 'document_url' THEN NULLIF(btrim(p_booking ->> 'document_url'), '') ELSE b.document_url END,\n        notes = CASE WHEN p_booking ? 'notes' THEN NULLIF(btrim(p_booking ->> 'notes'), '') ELSE b.notes END,\n        place_id = CASE WHEN p_booking ? 'place_id' THEN v_place_id ELSE b.place_id END,\n        timeline_event_id = CASE WHEN p_booking ? 'timeline_event_id' THEN v_event_id ELSE b.timeline_event_id END,\n        expense_id = CASE WHEN p_booking ? 'expense_id' THEN v_expense_id ELSE b.expense_id END,\n        updated_at = now()\n      WHERE b.id = v_booking_id;\n    ELSE\n      v_title := left(COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'title', '')), ''), v_opt_title), 200);\n      IF v_event_id IS NULL AND NOT (p_booking ? 'timeline_event_id') THEN\n        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e\n         WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;\n      END IF;\n      INSERT INTO public.bookings\n        (trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date,\n         cancellation_deadline, refundable, status, document_url, expense_id, timeline_event_id, place_id, notes)\n      VALUES\n        (v_trip_id, p_option_id, v_title,\n         NULLIF(btrim(COALESCE(p_booking ->> 'vendor', '')), ''),\n         NULLIF(btrim(COALESCE(p_booking ->> 'confirmation_ref', '')), ''),\n         v_uid, v_amount,\n         COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'currency', '')), ''), v_opt_cur, v_base_cur),\n         v_booking_date, v_cancel_dl, COALESCE(v_refundable, false),\n         COALESCE(v_status, 'reserved'),\n         NULLIF(btrim(COALESCE(p_booking ->> 'document_url', '')), ''),\n         v_expense_id, v_event_id,\n         COALESCE(v_place_id, v_opt_place),\n         NULLIF(btrim(COALESCE(p_booking ->> 'notes', '')), ''))\n      RETURNING id INTO v_booking_id;\n      v_created := true;\n    END IF;\n  END IF;\n\n  -- Complete the \"Book:\" to-do made by decide_question (only for the decided option).\n  IF jsonb_typeof(v_meta) = 'object' THEN\n    v_followup := NULLIF(v_meta ->> 'followup_action_id', '');\n    IF v_followup IS NOT NULL AND (v_meta ->> 'decided_option_id') = p_option_id::text THEN\n      UPDATE public.trip_actions a\n         SET completed_at = now(), completed_by = v_uid\n       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.completed_at IS NULL\n      RETURNING a.id INTO v_action_id;\n\n      -- A to-do for Everyone (no assignee) is done per person: record the caller's tick.\n      IF v_action_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_actions a WHERE a.id = v_action_id AND a.assigned_to IS NULL) THEN\n        INSERT INTO public.trip_action_completions (action_id, user_id, trip_id)\n        VALUES (v_action_id, v_uid, v_trip_id)\n        ON CONFLICT (action_id, user_id) DO NOTHING;\n      END IF;\n    END IF;\n  END IF;\n\n  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)\n  VALUES (\n    v_trip_id, v_uid,\n    CASE WHEN v_booking_id IS NOT NULL AND NOT v_created THEN 'booking_updated' ELSE 'booking_added' END,\n    jsonb_build_object('type', 'option', 'id', p_option_id, 'label', v_opt_title),\n    jsonb_build_object('booking_id', v_booking_id, 'booking_created', v_created, 'todo_completed', v_action_id));\n\n  RETURN jsonb_build_object(\n    'option_id', p_option_id, 'section_id', v_section_id, 'booking_id', v_booking_id,\n    'booking_created', v_created, 'action_id', v_action_id);\nEND;\n$function$\n",
 "receipt_claim_act": "CREATE OR REPLACE FUNCTION public.receipt_claim_act(p_token_hash text, p_action text, p_payload jsonb DEFAULT NULL::jsonb)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$\nDECLARE\n  v_t jsonb;\n  v_eid uuid;\n  v_uid uuid;\n  v_exp public.expenses;\n  v_trip uuid;\n  v_action text := lower(btrim(coalesce(p_action, '')));\n  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);\n  v_reason text;\n  v_cur text;\n  v_changed boolean := false;\n  v_line uuid;\n  v_on boolean;\n  v_existing uuid[];\n  v_users uuid[];\n  v_old_sub text;\n  v_old_claims text;\n  v_old_role text;\n  v_hint text;\n  v_msg text;\n  v_state text;\nBEGIN\n  IF auth.role() IS DISTINCT FROM 'service_role' THEN\n    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';\n  END IF;\n  v_t := public._receipt_token_lookup(p_token_hash);\n  IF v_t ->> 'result' <> 'ok' THEN\n    RETURN jsonb_build_object('result', v_t ->> 'result');\n  END IF;\n  v_eid := (v_t ->> 'expense_id')::uuid;\n  v_uid := (v_t ->> 'user_id')::uuid;\n  IF v_action NOT IN ('done', 'not_there', 'undo_done', 'toggle') THEN\n    RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_action', 'message', 'Unknown action', 'state', public._receipt_claim_view(v_eid, v_uid));\n  END IF;\n\n  -- same lock order as the other writers: the trip's freeze lock, the expense lock, then rows\n  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = v_eid;\n  IF NOT FOUND THEN\n    RETURN jsonb_build_object('result', 'not_found');\n  END IF;\n  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));\n  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_eid::text, 0));\n  SELECT * INTO v_exp FROM public.expenses WHERE id = v_eid;\n  IF NOT FOUND THEN\n    RETURN jsonb_build_object('result', 'not_found');\n  END IF;\n\n  v_reason := public._receipt_claim_view(v_eid, v_uid) ->> 'closed_reason';\n  IF v_reason IS NOT NULL THEN\n    RETURN jsonb_build_object('result', 'refused', 'reason', v_reason,\n      'message', CASE v_reason\n        WHEN 'frozen' THEN 'Balances are frozen for this trip'\n        WHEN 'claims_closed' THEN 'The leftovers on this receipt have already been shared'\n        WHEN 'deadline_passed' THEN 'The deadline for this receipt has passed'\n        WHEN 'not_itemised' THEN 'This expense isn''t itemised'\n        ELSE 'This receipt isn''t open for claims' END,\n      'state', public._receipt_claim_view(v_eid, v_uid));\n  END IF;\n\n  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = v_eid AND r.user_id = v_uid;\n\n  IF v_action = 'done' THEN\n    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF v_cur IS DISTINCT FROM 'done' THEN\n      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'done')\n      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'done', responded_at = now();\n      v_changed := true;\n    END IF;\n\n  ELSIF v_action = 'not_there' THEN\n    IF v_exp.paid_by = v_uid THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'payer', 'message', 'The person who paid is always on the receipt', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF coalesce((public._receipt_response_state(v_eid, v_uid) ->> 'holds_chosen_leftover')::boolean, false) THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_leftovers', 'message', 'The person who paid gave the rest of this receipt to you; ask them to change that first', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF EXISTS (SELECT 1 FROM public.expense_item_claims cl JOIN public.expense_line_items li ON li.id = cl.line_item_id AND NOT li.shared_by_all\n               WHERE cl.expense_id = v_eid AND cl.user_id = v_uid AND cl.quantity_claimed - cl.leftover_quantity > 0) THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_claims', 'message', 'Take yourself off your items first, then say you weren''t there', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS NULL THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF v_cur IS DISTINCT FROM 'not_there' THEN\n      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'not_there')\n      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'not_there', responded_at = now();\n      v_changed := true;\n    END IF;\n\n  ELSIF v_action = 'undo_done' THEN\n    IF v_cur IS NOT NULL THEN\n      DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;\n      v_changed := true;\n    END IF;\n\n  ELSE  -- toggle\n    IF jsonb_typeof(v_payload) <> 'object' OR NOT (v_payload ? 'line_item_id') THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is required', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    BEGIN\n      v_line := (v_payload ->> 'line_item_id')::uuid;\n    EXCEPTION WHEN invalid_text_representation THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is not valid', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END;\n    IF jsonb_typeof(v_payload -> 'on') IS NOT NULL AND jsonb_typeof(v_payload -> 'on') NOT IN ('boolean', 'null') THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'on must be true or false', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF NOT EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.id = v_line AND li.expense_id = v_eid) THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_line', 'message', 'That item isn''t on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF NOT public._receipt_can_toggle(v_line, v_uid) THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'forbidden',\n        'message', 'You can''t change this item yourself. Ask the person who paid.', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN\n      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));\n    END IF;\n    SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing\n    FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;\n    v_on := coalesce((v_payload ->> 'on')::boolean, NOT (v_uid = ANY (v_existing)));\n    IF v_on = (v_uid = ANY (v_existing)) THEN\n      NULL;   -- already in the requested state: nothing to do\n    ELSE\n      IF v_on THEN\n        v_users := v_existing || v_uid;\n      ELSE\n        v_users := ARRAY(SELECT x FROM unnest(v_existing) AS x WHERE x <> v_uid);\n      END IF;\n      v_old_sub := current_setting('request.jwt.claim.sub', true);\n      v_old_claims := current_setting('request.jwt.claims', true);\n      v_old_role := current_setting('request.jwt.claim.role', true);\n      BEGIN\n        IF v_cur = 'not_there' AND v_on THEN\n          DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;\n        END IF;\n        -- Run set_receipt_claims AS THE LINK'S PERSON (exactly how confirm_payment_by_token acts as the receiver): its own rules for an ordinary\n        -- tagged person then apply. Only this service_role-only function sets these settings; PostgREST sets them from the verified JWT, so a\n        -- client cannot. They are transaction-local and restored below (and rolled back with the sub-transaction on any error).\n        PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);\n        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);\n        PERFORM set_config('request.jwt.claim.role', 'authenticated', true);\n        PERFORM public.set_receipt_claims(v_eid, jsonb_build_array(jsonb_build_object('line_item_id', v_line, 'user_ids', to_jsonb(v_users))));\n        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);\n        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);\n        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);\n        -- If the payer already shared the leftovers by hand, the line just re-split lost its leftover parts: share again the same way.\n        IF v_exp.leftover_mode IS NOT NULL THEN\n          PERFORM public.share_receipt_leftovers(v_eid, public._receipt_reshare_mode(v_eid));\n        END IF;\n        v_changed := true;\n      EXCEPTION WHEN OTHERS THEN\n        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;\n        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);\n        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);\n        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);\n        RETURN jsonb_build_object('result', 'refused',\n          'reason', CASE WHEN v_hint IN ('frozen', 'forbidden', 'too_many_sharers', 'not_tagged', 'overclaimed') THEN v_hint ELSE 'error' END,\n          'message', v_msg, 'state', public._receipt_claim_view(v_eid, v_uid));\n      END;\n    END IF;\n  END IF;\n\n  IF v_changed AND v_action <> 'toggle' THEN\n    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)\n    VALUES (v_trip, v_uid,\n            CASE v_action WHEN 'done' THEN 'receipt_claims_done' WHEN 'not_there' THEN 'receipt_claims_not_there' ELSE 'receipt_claims_undone' END,\n            jsonb_build_object('type', 'expense', 'id', v_eid, 'label', v_exp.description),\n            jsonb_build_object('via', 'email_link'));\n  END IF;\n  RETURN jsonb_build_object('result', 'ok', 'action', v_action, 'changed', v_changed, 'state', public._receipt_claim_view(v_eid, v_uid));\nEND\n$function$\n"
}
