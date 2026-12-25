// Shared types of the reminder engine. Every run function takes `(db, sender, now)` (plus its own options), so each one can be tested with a fake.
import type { EmailSender } from '../_shared/emailSender.ts'
import type { ChaseSettings } from '../_shared/chaseSettings.ts'
import type { StatusChipTone } from '../_shared/emailTemplate.ts'
import type { ActionReminderStage } from './actionDueDate.ts'
import type { ChaseKind } from './chaseKinds.ts'

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any
export type { EmailSender }

/**
 * off: nothing. dry_run: no email, no claim, no waitlist write; only the housekeeping the once-a-day job already did
 * (stage sync, auto-decide, receipt deadlines). digest_preview: the release window, everything as live except that the
 * new daily email is only planned (bar "We have an answer"). live.
 */
export type EngineMode = 'off' | 'dry_run' | 'digest_preview' | 'live'

/** Everything a run function needs besides the database, the sender and the clock. */
export interface RunOptions {
  mode: EngineMode
  /** The local hour a person's daily email becomes due (reminder_engine_config.digest_hour, default 8). */
  digestHour: number
  appBaseUrl: string
  /** Pause between two sends, so a run stays under the provider's rate limit (tests pass 0). */
  paceMs: number
  /** The unsubscribe secret, or null (then no header and no links are added). */
  unsubscribeSecret: string | null
  functionsBaseUrl?: string | null
  sleep?: (ms: number) => Promise<void>
}

export const isDry = (o: RunOptions): boolean => o.mode === 'dry_run'

/** A trip as the engine reads it. */
export interface TripRow {
  id: string
  name: string
  status: string
  start_date: string | null
  end_date: string | null
  time_zone?: string | null
  capacity_limit?: number | null
  confirmation_deadline?: string | null
  confirmation_enabled?: boolean | null
  base_currency?: string | null
  chase_settings?: unknown
  settlement_snapshot?: unknown
  receipt_notices_enabled?: boolean | null
}

export interface TripCtx extends TripRow {
  /** The trip's IANA zone (its own, else Europe/London). */
  zone: string
  /** "Today" on the trip's calendar, YYYY-MM-DD. */
  today: string
  settings: ChaseSettings
}

export interface ParticipantRow {
  user_id: string
  role?: string | null
  active?: boolean | null
  confirmation_status?: string | null
  conditional_type?: string | null
  conditional_date?: string | null
  created_at?: string | null
  reminders_muted?: boolean | null
}

/** One open loop targeting one person. */
export interface ChaseItem {
  tripId: string
  tripName: string
  userId: string
  kind: ChaseKind
  entityType: string
  entityId: string
  /** Overrides the default `chase:<kind>:<entityId>:<userId>:<seq>` key (the decision email carries the winner in it). */
  dedupeKey?: string
  /** One plain sentence for the email and for the log. */
  description: string
  /** Said after the sentence of the first such item of a trip in one person's email, and nowhere twice. */
  footnote?: string
  /** What the organiser's log shows (short, no deep detail). Defaults to `description`. */
  title?: string
  deepLink: string
  /** The reminder cap that applies (the trip's max_reminders). */
  maxReminders: number
  /** The trip's own settings (quiet hours). */
  settings: ChaseSettings
  /** The calendar day the item is about (YYYY-MM-DD), for the subject: reply-by, answer-by, due day. */
  day?: string
  /** True when the sentence carries a clock time (the email then says which zone the times are in). */
  hasTime?: boolean
  decision?: { headline: string; details: string[] }
  actionReminder?: {
    actionId: string
    stage: ActionReminderStage
    title: string
    deadlineLabel: string
    chipLabel: string
    chipTone: StatusChipTone
  }
}

export type SendableItem = ChaseItem & { seq: number }

/** What a run function reports (all numbers; the handler adds them up for the log and the response). */
export type Counts = Record<string, number>

export interface PlannedEmail {
  user_id: string
  kind: 'digest' | 'waitlist_offer' | 'receipt_reminder'
  trip_ids: string[]
  kinds: string[]
  items: number
  subject: string
  local_date: string
  local_time: string
  zone: string
}
