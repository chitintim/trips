// trips.chase_settings jsonb: parsing and the pure gates. ONE definition, mirrored byte for byte (comments aside) in
// src/features/organizer/lib/chaseSettings.ts and checked by scripts/check-contract-drift.mjs (FILE_PAIRS, label "chaseSettings").
// Pure on purpose: no clock, no time zone, no I/O. The caller turns "now" into the RECIPIENT's local hour (the engine does this with
// _shared/time) and asks hourInQuietHours().
//
// The knobs in this one jsonb blob (all optional; an absent key means the default below):
//   - `enabled`          the bundled reminder kinds in the daily summary email: unanswered questions, unclaimed receipt items, "Are you coming?",
//                        unpaid and unconfirmed payments, trip countdown nudges, "We have an answer". On for trips created after reminders
//                        go live (the column default, NEW_TRIP_CHASE_SETTINGS, set by a reminder cut-over statement); OFF for older trips until an organiser turns it on.
//   - `action_reminders` the to-do deadline ladder (7 days, 1 day, overdue). OPT-OUT: on unless explicitly false. Independent of `enabled`
//                        (giving a to-do a deadline is itself the opt-in); load-bearing for every trip that predates `enabled`.
//   - `paused`           the ONE switch that covers every kind of reminder email for the trip: the summary email, the to-do ladder and the
//                        receipt deadline reminders. Default false. NOT paused by it (they answer something a person just did):
//                        "send to the table" receipt notices, payment notices, the receipt result notice, and a waitlist offer.
//   - `quiet_hours`      {start, end} hours of the day (0-23) when this trip's reminders are held back. Read on the RECIPIENT's own clock.
//   - `auto_decide`      decide questions automatically at their deadline. OPT-OUT, same rule as the SQL function auto_decide_question.
import type { Json } from '../../../types/database.types'

export interface ChaseSettings {
  enabled: boolean
  action_reminders: boolean
  paused: boolean
  delay_hours: number
  quiet_hours: { start: number; end: number } | null
  max_reminders: number
  auto_decide: boolean
}

/** What a trip with no stored setting (an older trip) behaves like: reminder summary OFF, to-do ladder ON, nothing paused. */
export const DEFAULT_SETTINGS: ChaseSettings = {
  enabled: false,
  action_reminders: true,
  paused: false,
  delay_hours: 48,
  quiet_hours: null,
  max_reminders: 3,
  auto_decide: true,
}

/**
 * What a NEW trip gets: the value of the trips.chase_settings column default. The migration (20261222150000_reminders.sql) deliberately does NOT set it,
 * because the old reminder job would email a new trip; the reminder cut-over does, once the new engine is live
 * (supabase/rehearsal/20261222150000_reminders_cron_cutover.sql). Reminders on, to-do ladder on, and automatic decisions OFF (they only ever ran on trips
 * with `enabled`, and switching reminders on must not also start deciding questions for people). Keep this equal to the cut-over statement.
 */
export const NEW_TRIP_CHASE_SETTINGS: Json = { enabled: true, action_reminders: true, auto_decide: false }

/** Values that switch auto-decide off (mirrors the SQL: false/'false'/'off'/'no'/'0'). */
export function isAutoDecideOff(v: unknown): boolean {
  if (v === false || v === 0) return true
  return typeof v === 'string' && ['false', 'off', 'no', '0'].includes(v.trim().toLowerCase())
}

function hourOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23 ? v : null
}

export function parseChaseSettings(raw: unknown): ChaseSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SETTINGS
  const r = raw as Record<string, unknown>
  const q = r.quiet_hours && typeof r.quiet_hours === 'object' && !Array.isArray(r.quiet_hours) ? (r.quiet_hours as Record<string, unknown>) : null
  const start = q ? hourOrNull(q.start) : null
  const end = q ? hourOrNull(q.end) : null
  return {
    enabled: r.enabled === true,
    action_reminders: r.action_reminders === false ? false : DEFAULT_SETTINGS.action_reminders,
    paused: r.paused === true,
    delay_hours: typeof r.delay_hours === 'number' && r.delay_hours >= 0 ? r.delay_hours : DEFAULT_SETTINGS.delay_hours,
    quiet_hours: start !== null && end !== null ? { start, end } : null,
    max_reminders: typeof r.max_reminders === 'number' && r.max_reminders >= 1 ? r.max_reminders : DEFAULT_SETTINGS.max_reminders,
    auto_decide: !isAutoDecideOff(r.auto_decide),
  }
}

/** Is `hour` (0-23, the recipient's own clock) inside the trip's quiet hours? The window may wrap midnight (22 to 8). start = end means no quiet hours. */
export function hourInQuietHours(settings: ChaseSettings, hour: number): boolean {
  if (!settings.quiet_hours) return false
  const { start, end } = settings.quiet_hours
  if (start === end) return false
  return start < end ? hour >= start && hour < end : hour >= start || hour < end
}

/** Is the trip's summary email (the bundled reminder kinds) on? Needs `enabled` and not paused. */
export function summaryRemindersOn(settings: ChaseSettings): boolean {
  return settings.enabled && !settings.paused
}

/** Is the to-do deadline ladder on? Needs `action_reminders` (default on) and not paused. */
export function actionRemindersOn(settings: ChaseSettings): boolean {
  return settings.action_reminders && !settings.paused
}

/** Is this trip's "pause every reminder email" switch on? (Takes the raw jsonb.) */
export function remindersPaused(raw: unknown): boolean {
  return parseChaseSettings(raw).paused
}
