-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Tables, enum types and column defaults.
-- Status of this file: APPROXIMATE, RECONSTRUCTED from the Supabase table list (not from pg_dump). Column names, nullability, defaults and enum labels are right; see the list of gaps below.
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- GAPS (what this reconstruction does not know): exact types of length-limited columns (varchar(n), numeric(p,s) show as plain varchar / numeric),
-- identity and generated columns, column order after later ALTERs, table comments, storage parameters, tablespaces, and any enum that is not used by a
-- column listed here. The primary keys, foreign keys, unique and check constraints and indexes are in the constraints file and are exact.
-- To replace this file with the real thing, run on a machine with Docker:
--   npx -y supabase@latest db dump --db-url "$LIVE_DB_URL" -s public,storage --file supabase/baseline/<date>_baseline_schema.sql   (docs/RUNBOOK.md, "Replace the approximate table file")
-- and delete this one.
-- =====================================================================================================================

-- Extensions the schema relies on (see the cron file for versions): pg_cron, pg_net, pgcrypto, uuid-ossp, supabase_vault.

-- Enum types (labels in order):
CREATE TYPE public.chat_message_role AS ENUM ('user', 'assistant', 'system');
CREATE TYPE public.conditional_type AS ENUM ('none', 'date', 'users', 'both');
CREATE TYPE public.confirmation_status AS ENUM ('pending', 'confirmed', 'interested', 'conditional', 'waitlist', 'declined', 'cancelled');
CREATE TYPE public.expense_category AS ENUM ('accommodation', 'transport', 'food', 'activities', 'equipment', 'other');
CREATE TYPE public.expense_status AS ENUM ('unallocated', 'pending_allocation', 'allocated', 'confirmed');
CREATE TYPE public.invitation_status AS ENUM ('active', 'pending_verification', 'completed', 'expired');
CREATE TYPE public.note_type AS ENUM ('announcement', 'note', 'reminder', 'question', 'info');
CREATE TYPE public.option_status AS ENUM ('draft', 'available', 'booking', 'booked', 'cancelled');
CREATE TYPE public.participant_role AS ENUM ('organizer', 'participant');
CREATE TYPE public.price_type AS ENUM ('per_person_fixed', 'total_split', 'per_person_tiered');
CREATE TYPE public.section_status AS ENUM ('not_started', 'in_progress', 'completed');
CREATE TYPE public.section_type AS ENUM ('accommodation', 'flights', 'transport', 'equipment', 'insurance', 'activities', 'lessons');
CREATE TYPE public.split_type AS ENUM ('equal', 'custom', 'percentage', 'shares');
CREATE TYPE public.timeline_event_category AS ENUM ('flight', 'accommodation', 'transport', 'activity', 'dining', 'transfer', 'meeting_point', 'free_time', 'other');
CREATE TYPE public.trip_status AS ENUM ('gathering_interest', 'confirming_participants', 'booking_details', 'booked_awaiting_departure', 'trip_ongoing', 'trip_completed');
CREATE TYPE public.user_role AS ENUM ('admin', 'member');

CREATE TABLE public.activity_feed (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  actor uuid,
  verb text NOT NULL,
  entity jsonb,
  metadata jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.admin_audit_log (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  admin_id uuid NOT NULL,
  action text NOT NULL,
  target_user_id uuid,
  target_invitation_id uuid,
  detail jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ai_proposals (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  created_by uuid NOT NULL,
  source_text text,
  actions jsonb NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  reviewed_by uuid,
  applied_at timestamp with time zone,
  expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval),
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ai_usage (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  trip_id uuid,
  function_name text NOT NULL,
  model text NOT NULL,
  input_tokens integer,
  output_tokens integer,
  cache_read_tokens integer,
  cache_write_tokens integer,
  estimated_cost_usd numeric,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.announcement_dismissals (
  announcement_id uuid NOT NULL,
  user_id uuid NOT NULL,
  dismissed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.app_secrets (
  name text NOT NULL,
  value text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.bookings (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  option_id uuid,
  title text NOT NULL,
  vendor text,
  confirmation_ref text,
  booked_by uuid NOT NULL,
  amount numeric,
  currency text,
  booking_date date,
  cancellation_deadline timestamp with time zone,
  refundable boolean DEFAULT false,
  status text DEFAULT 'reserved'::text NOT NULL,
  document_url text,
  expense_id uuid,
  timeline_event_id uuid,
  place_id uuid,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.chat_actions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  turn_id uuid NOT NULL,
  message_id uuid,
  kind text NOT NULL,
  params jsonb NOT NULL,
  preview jsonb NOT NULL,
  basis jsonb NOT NULL,
  requires text NOT NULL,
  status text DEFAULT 'proposed'::text NOT NULL,
  result jsonb,
  error text,
  edited boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL,
  started_at timestamp with time zone,
  finished_at timestamp with time zone
);

CREATE TABLE public.chat_site_settings (
  id boolean DEFAULT true NOT NULL,
  mode text DEFAULT 'actions'::text NOT NULL,
  actions_scope text DEFAULT 'upcoming'::text NOT NULL,
  updated_by uuid,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.client_direct_writes (
  at timestamp with time zone DEFAULT now() NOT NULL,
  tbl text NOT NULL,
  op text NOT NULL,
  build text,
  user_id uuid
);

CREATE TABLE public.client_errors (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  message text NOT NULL,
  stack text,
  context text,
  url text,
  user_id uuid,
  user_agent text,
  app_version text
);

CREATE TABLE public.comments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  section_id uuid,
  option_id uuid,
  user_id uuid NOT NULL,
  content text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.expense_allocation_links (
  id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
  expense_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  code text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  expires_at timestamp with time zone,
  created_by uuid NOT NULL
);

CREATE TABLE public.expense_claim_responses (
  expense_id uuid NOT NULL,
  user_id uuid NOT NULL,
  response text NOT NULL,
  responded_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.expense_item_claims (
  id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
  line_item_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  quantity_claimed numeric NOT NULL,
  amount_owed numeric NOT NULL,
  confirmed boolean DEFAULT false,
  claimed_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  source text DEFAULT 'self'::text NOT NULL,
  created_by uuid,
  leftover_quantity numeric DEFAULT 0 NOT NULL,
  leftover_amount numeric DEFAULT 0 NOT NULL
);

CREATE TABLE public.expense_line_items (
  id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
  expense_id uuid NOT NULL,
  name_original text NOT NULL,
  name_english text,
  quantity numeric NOT NULL,
  unit_price numeric NOT NULL,
  line_discount_amount numeric DEFAULT 0,
  line_discount_percent numeric DEFAULT 0,
  subtotal numeric NOT NULL,
  tax_amount numeric DEFAULT 0,
  service_amount numeric DEFAULT 0,
  total_amount numeric NOT NULL,
  line_number integer NOT NULL,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  shared_by_all boolean DEFAULT false NOT NULL
);

CREATE TABLE public.expense_splits (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  expense_id uuid NOT NULL,
  user_id uuid NOT NULL,
  amount numeric NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  split_type public.split_type DEFAULT 'equal'::split_type NOT NULL,
  percentage numeric,
  base_currency_amount numeric,
  shares numeric
);
COMMENT ON COLUMN public.expense_splits.shares IS 'Weight used when split_type = shares (e.g. couples count 2x). Nullable for pre-existing split types.';

CREATE TABLE public.expenses (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  paid_by uuid NOT NULL,
  amount numeric NOT NULL,
  currency text DEFAULT 'EUR'::text NOT NULL,
  description text NOT NULL,
  receipt_url text,
  ai_parsed_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  payment_date date DEFAULT CURRENT_DATE NOT NULL,
  category public.expense_category DEFAULT 'other'::expense_category NOT NULL,
  vendor_name text,
  location text,
  base_currency_amount numeric,
  fx_rate numeric,
  fx_rate_date date,
  status public.expense_status DEFAULT 'confirmed'::expense_status,
  ai_parsed boolean DEFAULT false,
  parsing_error text,
  service_charge_percent numeric,
  tax_percent numeric,
  discount_amount numeric,
  discount_percent numeric,
  subtotal numeric,
  tax_amount numeric,
  service_charge_amount numeric,
  receipt_date date,
  option_id uuid,
  tip_amount numeric,
  tax_lines jsonb,
  rounding_adjustment numeric,
  place_id uuid,
  booking_id uuid,
  rate_source text,
  participant_ids uuid[],
  leftover_mode text,
  leftover_user_id uuid,
  claim_deadline timestamp with time zone,
  claims_sent_at timestamp with time zone,
  claims_closed_at timestamp with time zone
);
COMMENT ON COLUMN public.expenses.tax_lines IS 'v2 array of {rate, amount, inclusive} tax groups, replaces flat tax_amount/tax_percent as source of truth (old columns kept for compatibility)';
COMMENT ON COLUMN public.expenses.rate_source IS 'How fx_rate was determined: frankfurter | open_er_api | manual | same_currency';
COMMENT ON COLUMN public.expenses.participant_ids IS 'Who was present/involved in this expense (distinct from who it is split among) -- the auto-chase engine targets these users for related nudges.';

CREATE TABLE public.fx_rates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  rate_date date NOT NULL,
  from_currency text NOT NULL,
  to_currency text NOT NULL,
  rate numeric NOT NULL,
  source text DEFAULT 'frankfurter'::text,
  fetched_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.invitation_attempts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  code_attempted text NOT NULL,
  ip_address inet,
  user_agent text,
  success boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.invitations (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid,
  code text DEFAULT generate_invitation_code() NOT NULL,
  created_by uuid NOT NULL,
  max_uses integer,
  current_uses integer DEFAULT 0 NOT NULL,
  expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  used_by uuid,
  used_at timestamp with time zone,
  status public.invitation_status DEFAULT 'active'::invitation_status
);
COMMENT ON COLUMN public.invitations.trip_id IS 'Trip this invitation is for (can be assigned later by admin)';
COMMENT ON COLUMN public.invitations.used_by IS 'User who used this invitation (one-time use only)';
COMMENT ON COLUMN public.invitations.used_at IS 'When the invitation was used';

CREATE TABLE public.notifications (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  entity_type text,
  entity_id uuid,
  channel text DEFAULT 'email'::text NOT NULL,
  dedupe_key text NOT NULL,
  sent_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.option_votes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  option_id uuid NOT NULL,
  user_id uuid NOT NULL,
  rank integer,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.options (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  section_id uuid NOT NULL,
  title text NOT NULL,
  description text,
  price numeric,
  currency text DEFAULT 'EUR'::text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  status public.option_status DEFAULT 'available'::option_status NOT NULL,
  locked boolean DEFAULT false NOT NULL,
  price_type public.price_type DEFAULT 'per_person_fixed'::price_type NOT NULL,
  order_index integer DEFAULT 0 NOT NULL,
  place_id uuid
);
COMMENT ON COLUMN public.options.status IS 'Current status of the option: draft (not visible to users), available (users can select), booking (in process), booked (confirmed), cancelled (no longer available)';
COMMENT ON COLUMN public.options.locked IS 'When true, users cannot change their selections for this option (e.g., after booking is confirmed)';
COMMENT ON COLUMN public.options.price_type IS 'How the price is calculated: per_person_fixed (everyone pays the same), total_split (total price divided by number of selectors), per_person_tiered (user chooses from price tiers in metadata)';

CREATE TABLE public.payment_confirm_rate_limits (
  key text NOT NULL,
  window_start timestamp with time zone DEFAULT now() NOT NULL,
  hits integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.payment_confirm_tokens (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  settlement_id uuid NOT NULL,
  receiver_id uuid NOT NULL,
  token_hash text NOT NULL,
  amount numeric NOT NULL,
  currency text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
  used_at timestamp with time zone,
  used_action text
);

CREATE TABLE public.places (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  name text NOT NULL,
  lat double precision,
  lng double precision,
  google_place_url text,
  google_maps_link text,
  address text,
  source text DEFAULT 'manual'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.planning_sections (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  section_type public.section_type NOT NULL,
  title text NOT NULL,
  description text,
  status public.section_status DEFAULT 'not_started'::section_status NOT NULL,
  order_index integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  allow_multiple_selections boolean DEFAULT false NOT NULL,
  vote_deadline timestamp with time zone,
  quorum integer,
  voting_method text DEFAULT 'single'::text NOT NULL,
  hide_votes_until_close boolean DEFAULT true NOT NULL,
  metadata jsonb
);
COMMENT ON COLUMN public.planning_sections.allow_multiple_selections IS 'If false (default), selecting a new option deselects previous selections in this section. If true, users can select multiple options independently (like checkboxes).';
COMMENT ON COLUMN public.planning_sections.voting_method IS 'single | approval | ranked';

CREATE TABLE public.question_passes (
  section_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.rate_limits (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  feature text NOT NULL,
  tokens numeric NOT NULL,
  last_refill timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.reactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  option_id uuid,
  comment_id uuid,
  emoji text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.receipt_claim_rate_limits (
  key text NOT NULL,
  window_start timestamp with time zone DEFAULT now() NOT NULL,
  hits integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.receipt_claim_tokens (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  expense_id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
  used_at timestamp with time zone
);

CREATE TABLE public.selections (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  option_id uuid NOT NULL,
  user_id uuid NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  selected_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.settlement_carryovers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  source_trip_id uuid NOT NULL,
  from_user_id uuid NOT NULL,
  to_user_id uuid NOT NULL,
  amount numeric NOT NULL,
  currency text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.settlements (
  id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
  trip_id uuid NOT NULL,
  from_user_id uuid NOT NULL,
  to_user_id uuid NOT NULL,
  amount numeric NOT NULL,
  payment_method text,
  notes text,
  settled_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  created_by uuid NOT NULL,
  status text DEFAULT 'suggested'::text NOT NULL,
  currency text,
  receipt_disputed_at timestamp with time zone,
  last_retracted_at timestamp with time zone
);
COMMENT ON COLUMN public.settlements.status IS 'suggested | marked_paid | confirmed. Defaults to confirmed so pre-v2 rows (recorded as already-settled) keep their existing meaning.';

CREATE TABLE public.site_announcements (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  title text NOT NULL,
  body_md text NOT NULL,
  starts_at timestamp with time zone DEFAULT now() NOT NULL,
  ends_at timestamp with time zone NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trip_action_completions (
  action_id uuid NOT NULL,
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  completed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trip_action_reminders (
  action_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  stage text NOT NULL,
  sent_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trip_actions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  title text NOT NULL,
  notes text,
  created_by uuid NOT NULL,
  assigned_to uuid,
  deadline_kind text DEFAULT 'fixed'::text NOT NULL,
  due_date date,
  completed_at timestamp with time zone,
  completed_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  section_id uuid,
  who_mode text
);
COMMENT ON COLUMN public.trip_actions.who_mode IS 'NULL = derive from assigned_to (NULL: Everyone, set: a person). ''anyone'' = up for grabs: assigned_to NULL until someone claims it.';

CREATE TABLE public.trip_chat_messages (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid,
  role public.chat_message_role NOT NULL,
  content text NOT NULL,
  actions_executed jsonb DEFAULT '[]'::jsonb,
  had_write_actions boolean DEFAULT false,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now(),
  thread_user_id uuid,
  turn_id uuid
);

CREATE TABLE public.trip_chat_settings (
  trip_id uuid NOT NULL,
  chat text DEFAULT 'inherit'::text NOT NULL,
  actions text DEFAULT 'inherit'::text NOT NULL,
  updated_by uuid,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trip_chat_threads (
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  cleared_at timestamp with time zone
);

CREATE TABLE public.trip_checklists (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  title text NOT NULL,
  assigned_to uuid,
  created_by uuid NOT NULL,
  done boolean DEFAULT false NOT NULL,
  done_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  done_by uuid
);
COMMENT ON COLUMN public.trip_checklists.done_by IS 'Who actually marked the item done (may differ from assigned_to when an organizer marks on someone''s behalf). NULL when the item is not done.';

CREATE TABLE public.trip_notes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  note_type public.note_type DEFAULT 'note'::note_type NOT NULL,
  content text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trip_participants (
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role public.participant_role DEFAULT 'participant'::participant_role NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  confirmation_status public.confirmation_status DEFAULT 'pending'::confirmation_status,
  confirmed_at timestamp with time zone,
  confirmation_note text,
  conditional_type public.conditional_type DEFAULT 'none'::conditional_type,
  conditional_date date,
  conditional_user_ids uuid[],
  updated_at timestamp with time zone DEFAULT now(),
  active boolean DEFAULT true NOT NULL,
  waitlist_offer_expires_at timestamp with time zone
);
COMMENT ON COLUMN public.trip_participants.confirmation_status IS 'Current confirmation status for this participant';
COMMENT ON COLUMN public.trip_participants.confirmed_at IS 'Timestamp when participant confirmed (for priority ordering)';
COMMENT ON COLUMN public.trip_participants.confirmation_note IS 'Optional note from participant (max 500 chars)';
COMMENT ON COLUMN public.trip_participants.conditional_type IS 'Type of conditions participant is waiting for';
COMMENT ON COLUMN public.trip_participants.conditional_date IS 'Date by which participant will confirm (for date-based conditionals)';
COMMENT ON COLUMN public.trip_participants.conditional_user_ids IS 'Array of user IDs participant is waiting for (for user-based conditionals)';
COMMENT ON COLUMN public.trip_participants.updated_at IS 'Last time this record was updated';
COMMENT ON COLUMN public.trip_participants.active IS 'Whether the participant is currently active in the trip. Set to false for soft delete to preserve expense data.';
COMMENT ON COLUMN public.trip_participants.waitlist_offer_expires_at IS 'Set when a freed spot is offered to a waitlisted participant (default 48h window). NULL means no pending offer. If the expiry passes without the participant confirming, the auto-chase engine (or a client-side sweep) clears this and cascades the offer to the next person in waitlist order. Read/written by the confirmations UI (workstream C) and the auto-chase edge function.';

CREATE TABLE public.trip_timeline_events (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  trip_id uuid NOT NULL,
  event_date date NOT NULL,
  start_time time without time zone,
  end_time time without time zone,
  all_day boolean DEFAULT false,
  title text NOT NULL,
  description text,
  category public.timeline_event_category DEFAULT 'other'::timeline_event_category NOT NULL,
  location text,
  participant_ids uuid[],
  metadata jsonb DEFAULT '{}'::jsonb,
  sort_order integer DEFAULT 0,
  source_option_id uuid,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  place_id uuid
);

CREATE TABLE public.trips (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  location text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status public.trip_status DEFAULT 'gathering_interest'::trip_status NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  confirmation_enabled boolean DEFAULT false,
  confirmation_message text,
  estimated_accommodation_cost numeric,
  accommodation_cost_currency text DEFAULT 'GBP'::text,
  full_cost_link text,
  capacity_limit integer,
  confirmation_deadline timestamp with time zone,
  is_public boolean DEFAULT false NOT NULL,
  settlement_snapshot jsonb,
  settlement_snapshot_at timestamp with time zone,
  settlement_snapshot_by uuid,
  base_currency text DEFAULT 'GBP'::text NOT NULL,
  chase_settings jsonb,
  receipt_notices_enabled boolean DEFAULT true NOT NULL
);
COMMENT ON COLUMN public.trips.status IS 'Trip lifecycle: gathering_interest -> confirming_participants -> booking_details -> booked_awaiting_departure -> trip_ongoing -> trip_completed';
COMMENT ON COLUMN public.trips.confirmation_enabled IS 'Whether confirmation tracking is enabled for this trip';
COMMENT ON COLUMN public.trips.confirmation_message IS 'Message explaining what commitment means (max 1000 chars)';
COMMENT ON COLUMN public.trips.estimated_accommodation_cost IS 'Estimated accommodation cost per person';
COMMENT ON COLUMN public.trips.accommodation_cost_currency IS 'Currency for accommodation cost (default GBP)';
COMMENT ON COLUMN public.trips.full_cost_link IS 'External link to full trip cost details (max 500 chars)';
COMMENT ON COLUMN public.trips.capacity_limit IS 'Maximum number of confirmed participants';
COMMENT ON COLUMN public.trips.confirmation_deadline IS 'Deadline for participants to confirm';
COMMENT ON COLUMN public.trips.is_public IS 'If true, non-participants can see this trip on their dashboard (greyed out with option to contact organizer)';
COMMENT ON COLUMN public.trips.base_currency IS 'ISO 4217 settlement/display currency for this trip. Defaults to GBP to match pre-v2 behavior.';
COMMENT ON COLUMN public.trips.chase_settings IS 'Per-trip auto-chase engine configuration (which blockers to nudge for, cadence, channels).';

CREATE TABLE public.users (
  id uuid NOT NULL,
  email text NOT NULL,
  full_name text,
  avatar_url text,
  role public.user_role DEFAULT 'member'::user_role NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  avatar_data jsonb DEFAULT jsonb_build_object('emoji', '😊', 'accessory', NULL::unknown, 'bgColor', '#0ea5e9'),
  first_name text,
  last_name text,
  payment_details jsonb,
  email_notifications_enabled boolean DEFAULT true NOT NULL
);
COMMENT ON COLUMN public.users.full_name IS 'Full name (can be auto-computed from first_name + last_name or manually set)';
COMMENT ON COLUMN public.users.avatar_data IS 'Avatar customization: {"emoji": "🎿", "accessory": "🎩", "bgColor": "#0ea5e9"}';
COMMENT ON COLUMN public.users.first_name IS 'First name (used for display name collision detection)';
COMMENT ON COLUMN public.users.last_name IS 'Last name (used when first names collide)';
COMMENT ON COLUMN public.users.payment_details IS 'Free-form JSON of preferred payment rails: bank/PayNow/Revolut/Wise handle, free text.';
COMMENT ON COLUMN public.users.email_notifications_enabled IS 'Global opt-out for email notifications from the auto-chase engine. Defaults to true (matches current no-opt-out behavior).';
