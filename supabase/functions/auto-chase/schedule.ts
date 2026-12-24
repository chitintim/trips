// THE reminder schedule, as data. One row per kind of email the engine can send: what triggers it, who gets it, when (in whose local time), how it
// is de-duplicated, how often, and which switches stop it. The engine reads its caps and gates from here, and schedule.test.ts checks that every
// kind the engine knows is listed exactly once, that the keys really look like the template, and that no kind is missing a gate. docs/REMINDERS.md
// is the same table in prose.
//
// Switches (see _shared/chaseSettings.ts):
//   summary      trips.chase_settings.enabled and not paused     (the bundled reminders in the one daily email)
//   action       chase_settings.action_reminders and not paused  (the to-do deadline ladder; on unless switched off)
//   receipt      trips.receipt_notices_enabled and not paused    (the reminder before a receipt's claim deadline)
//   group        an organiser wrote it: goes with the bundled reminders off, not when the trip's emails are paused
//   transactional   answers something a person just did or an offer that is theirs: no trip switch, only the person's own "money and place" switch
// Always: the person's own opt-out (users.email_notifications_enabled; users.personal_emails_enabled for transactional rows) and their per-trip mute (trip_participants.reminders_muted) apply to every
// row except where noted; quiet hours (chase_settings.quiet_hours, read on the recipient's clock) hold the daily email only.
import { CHASE_KINDS, type ChaseKind } from './chaseKinds.ts'

export type ScheduleSwitch = 'summary' | 'action' | 'receipt' | 'group' | 'transactional'
export type ScheduleChannel = 'daily_email' | 'own_email'
/** per_item: at most max_reminders emails per (person, item), then it is escalated to the Waiting-on board; once_per_stage; once_ever; offers: at most 3 per waitlist stint. */
export type ScheduleCap = 'per_item' | 'once_per_stage' | 'once_ever' | 'offers' | 'once_per_day'

export interface ScheduleRow {
  kind: string
  switch: ScheduleSwitch
  channel: ScheduleChannel
  trigger: string
  recipient: string
  timing: string
  /** The notifications.dedupe_key shape. <n> is the count of earlier sent reminders plus one. */
  dedupe: string
  cap: ScheduleCap
  /** Extra conditions besides the person's opt-out and mute. */
  conditions: string[]
}

const DAILY = 'In the recipient\'s daily email: the first hourly run at or after 08:00 on their clock (and before 20:00), at most one email a day.'

export const REMINDER_SCHEDULE: readonly ScheduleRow[] = [
  { kind: 'unclaimed_items', switch: 'summary', channel: 'daily_email', trigger: 'A receipt with items has items nobody has claimed, delay_hours (48) after it was added', recipient: 'People put down on the receipt, or every active person when nobody is; not the payer; not anyone who has claimed something', timing: DAILY, dedupe: 'chase:unclaimed_items:<expense>:<user>:<n>', cap: 'per_item', conditions: ['trip not frozen', 'receipt not already sent to the table (it has its own notices)', 'not fully claimed within a penny'] },
  { kind: 'unvoted_poll', switch: 'summary', channel: 'daily_email', trigger: 'A question closes within 48 hours and the person has not answered', recipient: 'Active people who have not voted, passed or picked', timing: DAILY, dedupe: 'chase:unvoted_poll:<question>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'question open with live options'] },
  { kind: 'unfilled_order', switch: 'summary', channel: 'daily_email', trigger: 'An "own choice" question closes within 48 hours and the person has picked nothing', recipient: 'Active people with no selection', timing: DAILY, dedupe: 'chase:unfilled_order:<question>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished'] },
  { kind: 'pending_rsvp', switch: 'summary', channel: 'daily_email', trigger: 'The reply-by day ends within 72 hours (end of that day on the trip\'s clock) and the person has not said whether they are coming', recipient: 'People who are pending or interested', timing: DAILY, dedupe: 'chase:pending_rsvp:<trip>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'a place is still free', 'replies still open'] },
  { kind: 'conditional_date_arrived', switch: 'summary', channel: 'daily_email', trigger: 'The date a "not sure" person said they would know by has arrived', recipient: 'That person', timing: DAILY, dedupe: 'chase:conditional_date_arrived:<trip>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'a place is still free', 'replies still open'] },
  { kind: 'waitlist_offer', switch: 'transactional', channel: 'own_email', trigger: 'A place is free and this person is next in the queue (the engine writes the offer), or an organiser made them an offer by hand', recipient: 'The person holding a live offer that has not been emailed yet', timing: 'Own email, on the next hourly run after the offer exists. Not held for 08:00 and not in the daily cap.', dedupe: 'offer:<trip>:<user>:<offer expiry in epoch seconds>', cap: 'offers', conditions: ['an expired offer is cleared and the next person is offered', 'a person is offered at most 3 times per waitlist stint', 'an engine offer is only written for someone who can be emailed'] },
  { kind: 'unpaid_settlement', switch: 'summary', channel: 'daily_email', trigger: 'A suggested payment is more than 3 days old', recipient: 'The person who has to pay', timing: DAILY, dedupe: 'chase:unpaid_settlement:<payment>:<user>:<n>', cap: 'per_item', conditions: ['balances are frozen (a stale suggestion after an unfreeze is never chased)', 'what they owe is not only money still waiting to be confirmed'] },
  { kind: 'unconfirmed_settlement', switch: 'summary', channel: 'daily_email', trigger: 'A payment marked paid is more than 3 days old and not confirmed', recipient: 'The person who should have received it', timing: DAILY, dedupe: 'chase:unconfirmed_settlement:<payment>:<user>:<n>', cap: 'per_item', conditions: ['not if they already disputed it', 'not if the "X paid you" email went to them today'] },
  { kind: 't30_no_transport', switch: 'summary', channel: 'daily_email', trigger: '30 days or fewer (calendar days on the trip\'s clock) before the start and no flight or transport is planned or booked', recipient: 'Organisers', timing: DAILY, dedupe: 'chase:t30_no_transport:<trip>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'at least 1 day before the start'] },
  { kind: 't14_missing_arrival', switch: 'summary', channel: 'daily_email', trigger: '14 days or fewer before the start and the person has no flight or transfer in the plan', recipient: 'Confirmed people with no travel details of their own', timing: DAILY, dedupe: 'chase:t14_missing_arrival:<trip>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'at least 1 day before the start', 'an event for everybody does not count as theirs'] },
  { kind: 't1_checkin', switch: 'summary', channel: 'daily_email', trigger: 'The day before the start (the eve, on the trip\'s clock) and a flight booking has a confirmation reference', recipient: 'Whoever made the booking', timing: DAILY, dedupe: 'chase:t1_checkin:<booking>:<user>:<n>', cap: 'per_item', conditions: ['trip not finished', 'booking not cancelled'] },
  { kind: 'decision', switch: 'summary', channel: 'daily_email', trigger: 'A question was decided in the last 26 hours', recipient: 'The people who were asked, except whoever decided', timing: DAILY, dedupe: 'chase:decision:<question>:<option>:<user>:1', cap: 'once_ever', conditions: ['trip not finished'] },
  { kind: 'action_due_7d', switch: 'action', channel: 'daily_email', trigger: 'A to-do is due in 2 to 7 days (calendar days on the trip\'s clock)', recipient: 'Whoever it is assigned to, or every active person for a to-do for everyone; not people who finished it or already voted in its question', timing: DAILY, dedupe: 'chase:action_due_7d:<todo>:<user>:<n>', cap: 'once_per_stage', conditions: ['trip not finished', 'unclaimed "anyone" to-dos are never mailed to everybody'] },
  { kind: 'action_due_1d', switch: 'action', channel: 'daily_email', trigger: 'A to-do is due today or tomorrow', recipient: 'As above', timing: DAILY, dedupe: 'chase:action_due_1d:<todo>:<user>:<n>', cap: 'once_per_stage', conditions: ['trip not finished'] },
  { kind: 'overdue_action', switch: 'action', channel: 'daily_email', trigger: 'A to-do\'s due day has passed', recipient: 'As above; not people who joined after the due day', timing: DAILY, dedupe: 'chase:overdue_action:<todo>:<user>:<n>', cap: 'once_per_stage', conditions: ['trip not finished'] },
  { kind: 'unclaimed_todo', switch: 'action', channel: 'daily_email', trigger: 'A to-do for "anyone" has nobody on it and is due within 2 days or already overdue', recipient: 'Organisers (a to-do for anyone is never mailed to everybody)', timing: DAILY, dedupe: 'chase:unclaimed_todo:<todo>:<user>:1', cap: 'once_ever', conditions: ['trip not finished', 'a to-do assigned to someone who left goes on the Waiting-on board, not in an email'] },
  { kind: 'group_update', switch: 'group', channel: 'daily_email', trigger: 'An organiser used "Tell the group" less than 48 hours ago', recipient: 'Active people, except the author and people who are out; first in the trip\'s section, newest first', timing: DAILY, dedupe: 'chase:group_update:<update>:<user>:1', cap: 'once_ever', conditions: ['never an email of its own', 'trip emails not paused (the bundled reminders may be off)', 'only offered in the app when the engine is live'] },
]

/** The notifications kind of the per-person, per-local-day lock row that makes "one email a day" hold under overlapping runs. */
export const DIGEST_LOCK_KIND = 'digest'
export const OFFER_KIND = 'waitlist_offer'
export const MAX_OFFERS_PER_STINT = 3

export function scheduleFor(kind: string): ScheduleRow | undefined {
  return REMINDER_SCHEDULE.find((r) => r.kind === kind)
}

/** The kinds the engine can email about that are not in the schedule (must be none). */
export function unscheduledKinds(): string[] {
  return CHASE_KINDS.filter((k) => !scheduleFor(k))
}

export function itemDedupeKey(item: { kind: ChaseKind | string; entityId: string; userId: string; dedupeKey?: string }, seq: number): string {
  return item.dedupeKey ?? `chase:${item.kind}:${item.entityId}:${item.userId}:${seq}`
}

export function digestLockKey(userId: string, localDate: string): string {
  return `digest:${userId}:${localDate}`
}

export function offerKey(tripId: string, userId: string, expiresAt: string): string {
  return `offer:${tripId}:${userId}:${Math.floor(Date.parse(expiresAt) / 1000)}`
}
