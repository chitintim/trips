// The per-trip reminder loops that build "open loop" items for the daily email: unclaimed receipt items (a), questions closing (b), "Are you
// coming?" (c), a date someone gave has arrived (d), the trip countdown nudges (g, h, i). The waitlist (e) is runWaitlist.ts, payments (f)
// runSettlements.ts, "we have an answer" (j) collectDecisions.ts, to-do deadlines collectActions.ts.
//
// Each function returns the items for ONE trip and THROWS when a read it depends on fails, so the caller skips the trip for this run: a failed lookup
// must never turn into "nobody has answered" and chase everybody (NOTIFY-12). Dates are read on the trip's clock (trip.today, trip.zone); the
// shared to-dos engine (chaseEngine.ts) stays a pure FILTER on these candidates, so the set of emails can only shrink.
import type { PayPermit } from '../_shared/money/payGateTypes.ts'
import { diffDays } from '../_shared/time/ymd.ts'
import { replyByDate } from '../_shared/time/replyBy.ts'
import { fetchAllIn } from '../_shared/fetchAll.ts'
import { receiptFullyClaimedWithinDust } from '../_shared/receiptDust.ts'
import { confirmationDeadlineDate } from '../_shared/todos/deps/rsvpStanding.ts'
import {
  answerTodoId, type ChaseSectionRow, claimChaseOpen, claimEmailLink, conditionalDateChaseRecipients, DEEP_LINKS, emailLink, engineTodoIds,
  isOwnChoiceSection, pendingRsvpChaseRecipients, toEngineSections, travelTodoId, withinRsvpChaseWindow,
} from './chaseEngine.ts'
import { answerDescription, checkinDescription, claimDescription, conditionalDateDescription, noTransportDescription, rsvpDescription, travelDescription } from './chaseCopy.ts'
import { chaseScopes, isChaseableParticipant, isSectionClosed } from './chaseScope.ts'
import { isUnclaimedChaseRetired } from './receiptPasses.ts'
import { localDate } from './localTime.ts'
import { readInWithFallback, readWithFallback } from './loaders.ts'
import type { AnswerPass } from '../_shared/answers/answers.ts'
import type { ChaseKind } from './chaseKinds.ts'
import type { ChaseItem, Db, ParticipantRow, TripCtx } from './types.ts'

const HOUR = 3600_000

export function makeItem(
  trip: TripCtx,
  userId: string,
  /** Asking somebody to pay is not made here: `makePayItem`. */
  kind: Exclude<ChaseKind, 'unpaid_settlement'>,
  entityType: string,
  entityId: string,
  description: string,
  deepLink: string,
  extra: Partial<ChaseItem> = {},
): ChaseItem {
  return { tripId: trip.id, tripName: trip.name, userId, kind, entityType, entityId, description, deepLink, maxReminders: trip.settings.max_reminders, settings: trip.settings, ...extra }
}

/** The one reminder that asks for money: it takes the gate's yes (`payGate`), so a new one cannot be written without it. */
export function makePayItem(_permit: PayPermit, trip: TripCtx, userId: string, entityId: string, description: string, deepLink: string, extra: Partial<ChaseItem> = {}): ChaseItem {
  return { tripId: trip.id, tripName: trip.name, userId, kind: 'unpaid_settlement', entityType: 'settlement', entityId, description, deepLink, maxReminders: trip.settings.max_reminders, settings: trip.settings, ...extra }
}

/** A claim row the person made themselves (the engine's own rule: a share of leftovers, or a row somebody else made for them, is not a claim). */
export function isSelfMadeClaim(
  c: { user_id: string; source?: string | null; created_by?: string | null; quantity_claimed?: number | null; leftover_quantity?: number | null },
  userId: string,
): boolean {
  if (c.user_id !== userId) return false
  if (c.source === 'leftover') return false
  if (typeof c.quantity_claimed === 'number' && Math.round((c.quantity_claimed - (c.leftover_quantity ?? 0)) * 100) <= 0) return false
  if (c.source === 'shared' || c.source === 'on_behalf') return c.created_by === userId
  return true
}

export interface CollectCtx {
  db: Db
  now: Date
  appBaseUrl: string
  trip: TripCtx
  /** Active people of the trip. */
  participants: ParticipantRow[]
}

/** (a) Unclaimed items on itemised receipts, past the trip's wait. Not once balances are frozen (claims are locked) and not for receipts sent to the table. */
export async function collectUnclaimed({ db, now, appBaseUrl, trip, participants }: CollectCtx): Promise<ChaseItem[]> {
  if (!chaseScopes(trip, now).money || !claimChaseOpen(trip.settlement_snapshot)) return []
  const cutoff = new Date(now.getTime() - trip.settings.delay_hours * HOUR).toISOString()
  const base = 'id, description, amount, currency, paid_by, participant_ids, created_at'
  // claims_sent_at (receipts phase 2): receipts SENT to the table have their own notices, so this kind is retired for them.
  const expenses = await readWithFallback<{
    id: string; description: string; amount: number; currency: string; paid_by: string; participant_ids: string[] | null; claims_sent_at?: string | null
  }>(db, 'expenses', `${base}, claims_sent_at`, base, (q) =>
    q.eq('trip_id', trip.id).eq('ai_parsed', true).in('status', ['unallocated', 'pending_allocation']).lt('created_at', cutoff).order('id'))
  const open = expenses.filter((e) => !isUnclaimedChaseRetired(e))
  if (open.length === 0) return []
  const ids = open.map((e) => e.id)
  const [lines, claims, links] = await Promise.all([
    readInWithFallback<{ id: string; expense_id: string; quantity: number; total_amount: number | null }>(db, 'expense_line_items', 'id, expense_id, quantity, total_amount', null, 'expense_id', ids),
    readInWithFallback<{ expense_id: string; line_item_id: string | null; user_id: string; quantity_claimed: number | null; leftover_quantity?: number | null; source?: string | null; created_by?: string | null }>(
      db, 'expense_item_claims', 'expense_id, line_item_id, user_id, quantity_claimed, leftover_quantity, source, created_by',
      'expense_id, line_item_id, user_id, quantity_claimed', 'expense_id', ids, (q) => q, 'expense_id'),
    readInWithFallback<{ expense_id: string; code: string }>(db, 'expense_allocation_links', 'expense_id, code', null, 'expense_id', ids, (q) => q, 'expense_id'),
  ])
  const group = <T extends { expense_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>()
    for (const r of rows) m.set(r.expense_id, [...(m.get(r.expense_id) ?? []), r])
    return m
  }
  const linesBy = group(lines)
  const claimsBy = group(claims)
  const linksBy = group(links)
  const allActive = participants.map((p) => p.user_id)
  const out: ChaseItem[] = []
  for (const e of open) {
    const expenseClaims = claimsBy.get(e.id) ?? []
    // expenses.status is set by a trigger that compares quantities exactly; a legacy receipt split in thirds can read 'pending_allocation' while every
    // item is in fact claimed. Judge it with the shared dust tolerance, never chase for that.
    if (receiptFullyClaimedWithinDust(linesBy.get(e.id), expenseClaims)) continue
    // Tagged people only when the receipt names people (plan section 14), else everyone. Never the payer.
    const targets = (e.participant_ids && e.participant_ids.length > 0 ? e.participant_ids : allActive).filter((uid) => uid !== e.paid_by)
    const code = linksBy.get(e.id)?.[0]?.code
    for (const uid of targets) {
      if (expenseClaims.some((c) => isSelfMadeClaim(c, uid))) continue
      out.push(makeItem(trip, uid, 'unclaimed_items', 'expense', e.id, claimDescription(e.description, e.amount, e.currency), claimEmailLink(appBaseUrl, trip.id, code), {
        title: `What did you have on ${e.description}?`,
      }))
    }
  }
  return out
}

/** (b) Questions closing within 48 hours, for the people who still owe an answer. */
export async function collectQuestions({ db, now, appBaseUrl, trip, participants, recipientZoneFor }: CollectCtx & { recipientZoneFor: (userId: string) => string }): Promise<ChaseItem[]> {
  if (!chaseScopes(trip, now).planning) return []
  const sections = await readWithFallback<{
    id: string; title: string; status: string; vote_deadline: string | null; voting_method: string | null; metadata: unknown
  }>(db, 'planning_sections', 'id, title, status, vote_deadline, voting_method, metadata', null, (q) =>
    q.eq('trip_id', trip.id).neq('status', 'completed').not('vote_deadline', 'is', null).gt('vote_deadline', now.toISOString())
      .lt('vote_deadline', new Date(now.getTime() + 48 * HOUR).toISOString()).order('id'))
  if (sections.length === 0) return []
  const sectionIds = sections.map((s) => s.id)
  const options = await readInWithFallback<{ id: string; section_id: string; status: string | null }>(db, 'options', 'id, section_id, status', null, 'section_id', sectionIds, (q) => q, 'id')
  const optionIds = options.map((o) => o.id)
  const [votes, selections, passes] = await Promise.all([
    readInWithFallback<{ option_id: string; user_id: string }>(db, 'option_votes', 'option_id, user_id', null, 'option_id', optionIds, (q) => q, 'option_id'),
    readInWithFallback<{ option_id: string; user_id: string }>(db, 'selections', 'option_id, user_id', null, 'option_id', optionIds, (q) => q, 'option_id'),
    readPasses(db, sectionIds),
  ])
  const rows: ChaseSectionRow[] = sections.map((s) => ({
    ...s,
    metadata: s.metadata as ChaseSectionRow['metadata'],
    options: options.filter((o) => o.section_id === s.id).map((o) => ({
      id: o.id,
      status: o.status,
      option_votes: votes.filter((v) => v.option_id === o.id),
      selections: selections.filter((v) => v.option_id === o.id),
    })),
  }))
  const chaseable = participants.filter(isChaseableParticipant)
  const participantIds = chaseable.map((p) => p.user_id)
  const { sections: engineSections, votes: engineVotes } = toEngineSections(rows)
  const owed = engineTodoIds({ trip: engineTrip(trip), participants, sections: engineSections, votes: engineVotes, passes }, participantIds, now)
  const out: ChaseItem[] = []
  for (const s of rows) {
    if (isSectionClosed(s)) continue
    const own = isOwnChoiceSection(s.metadata)
    for (const uid of participantIds) {
      if (!owed.get(uid)?.has(answerTodoId(s.id))) continue
      const zone = recipientZoneFor(uid)
      out.push(makeItem(trip, uid, own ? 'unfilled_order' : 'unvoted_poll', 'planning_section', s.id, answerDescription(s.title, own, s.vote_deadline as string, zone, now), emailLink(appBaseUrl, trip.id, DEEP_LINKS.question(s.id)), {
        title: `${own ? 'Choose your own for' : 'Answer'} "${s.title}"`,
        day: localDate(new Date(s.vote_deadline as string), zone),
        hasTime: true,
      }))
    }
  }
  return out
}

/** `question_passes` ("No preference"): a pass is an answer. Until the table exists it is simply none (a pass only ever REMOVES a recipient). */
async function readPasses(db: Db, sectionIds: string[]): Promise<AnswerPass[]> {
  try {
    return await fetchAllIn<AnswerPass>(sectionIds, (ids, from, to) =>
      db.from('question_passes').select('section_id, user_id, kind').in('section_id', ids).order('section_id').range(from, to))
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    if (/42P01|PGRST205|does not exist|schema cache/i.test(m)) return []
    throw e
  }
}

export function engineTrip(trip: TripCtx) {
  return {
    id: trip.id,
    name: trip.name,
    status: trip.status,
    start_date: trip.start_date ?? '',
    end_date: trip.end_date ?? '',
    confirmation_enabled: trip.confirmation_enabled ?? null,
    confirmation_deadline: trip.confirmation_deadline ?? null,
    capacity_limit: trip.capacity_limit ?? null,
    base_currency: trip.base_currency ?? 'GBP',
    time_zone: trip.time_zone ?? null,
  }
}

/** (c) "Are you coming?": in the 72 hours before the end of the reply-by day (the trip's clock). */
export function collectRsvp({ now, appBaseUrl, trip, participants }: CollectCtx): ChaseItem[] {
  if (!chaseScopes(trip, now).planning || !trip.confirmation_deadline) return []
  if (!withinRsvpChaseWindow(trip.confirmation_deadline, now, trip.zone)) return []
  const recipients = new Set(pendingRsvpChaseRecipients({ trip: engineTrip(trip), participants }, now))
  const day = replyByDate(trip.confirmation_deadline, trip.zone) ?? confirmationDeadlineDate(trip.confirmation_deadline) ?? ''
  return participants
    .filter((p) => recipients.has(p.user_id))
    .map((p) => makeItem(trip, p.user_id, 'pending_rsvp', 'trip_participant', trip.id, rsvpDescription(trip.name, day), emailLink(appBaseUrl, trip.id, DEEP_LINKS.rsvp()), {
      title: `Are you coming to ${trip.name}?`,
      ...(day ? { day } : {}),
    }))
}

/** (d) A "not sure" person's own date has arrived. */
export function collectConditionalDates({ now, appBaseUrl, trip, participants }: CollectCtx): ChaseItem[] {
  if (!chaseScopes(trip, now).planning) return []
  const arrived = new Set(conditionalDateChaseRecipients({ trip: engineTrip(trip), participants }, now))
  return participants
    .filter((p) => arrived.has(p.user_id) && p.conditional_date)
    .map((p) => makeItem(trip, p.user_id, 'conditional_date_arrived', 'trip_participant', trip.id, conditionalDateDescription(trip.name, p.conditional_date as string), emailLink(appBaseUrl, trip.id, DEEP_LINKS.rsvp()), {
      title: `Are you coming to ${trip.name}?`,
    }))
}

/** Whole calendar days from today to the start, both on the trip's own clock; null without a start date. */
export function daysToStart(trip: TripCtx): number | null {
  return trip.start_date ? diffDays(trip.today, trip.start_date.slice(0, 10)) : null
}

/**
 * The kind of plan section ("flights", "transport", "accommodation"...) each option belongs to. The type lives on planning_sections, not on options: the
 * old job asked options for `section_type` (which does not exist), so its flight and transport checks never saw anything.
 */
export async function sectionTypesForOptions(db: Db, optionIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (optionIds.length === 0) return out
  const options = await readInWithFallback<{ id: string; section_id: string }>(db, 'options', 'id, section_id', null, 'id', optionIds)
  const sections = await readInWithFallback<{ id: string; section_type: string | null }>(db, 'planning_sections', 'id, section_type', null, 'id', [...new Set(options.map((o) => o.section_id))])
  const typeBySection = new Map(sections.map((x) => [x.id, x.section_type]))
  for (const o of options) out.set(o.id, typeBySection.get(o.section_id) ?? null)
  return out
}

/** (g) 30 days or fewer before the start and nothing for getting there is planned or booked: the organisers are nudged. */
export async function collectNoTransport({ db, now, appBaseUrl, trip, participants }: CollectCtx): Promise<ChaseItem[]> {
  const days = daysToStart(trip)
  if (!chaseScopes(trip, now).planning || days === null || days < 1 || days > 30) return []
  const { data: events, error } = await db.from('trip_timeline_events').select('id').eq('trip_id', trip.id).in('category', ['flight', 'transport']).limit(1)
  if (error) throw new Error(`timeline: ${error.code ?? 'error'}`)
  let hasTransport = (events ?? []).length > 0
  if (!hasTransport) {
    // Bookings carry no category of their own: look at their linked option's section type.
    const bookings = await readInWithFallback<{ id: string; option_id: string | null }>(db, 'bookings', 'id, option_id', null, 'trip_id', [trip.id])
    const types = await sectionTypesForOptions(db, bookings.map((b) => b.option_id).filter((x): x is string => !!x))
    hasTransport = [...types.values()].some((t) => t === 'flights' || t === 'transport')
  }
  if (hasTransport) return []
  return participants
    .filter((p) => p.role === 'organizer')
    .map((o) => makeItem(trip, o.user_id, 't30_no_transport', 'trip', trip.id, noTransportDescription(trip.name, days), emailLink(appBaseUrl, trip.id), { title: `No flights or transport yet for ${trip.name}` }))
}

/** (h) 14 days or fewer before the start: confirmed people the shared engine says still owe their travel details. */
export async function collectMissingTravel({ db, now, appBaseUrl, trip, participants }: CollectCtx): Promise<ChaseItem[]> {
  const days = daysToStart(trip)
  if (!chaseScopes(trip, now).planning || days === null || days < 1 || days > 14) return []
  const { data: events, error } = await db.from('trip_timeline_events').select('title, participant_ids, metadata').eq('trip_id', trip.id).in('category', ['flight', 'transfer'])
  if (error) throw new Error(`timeline: ${error.code ?? 'error'}`)
  const chaseable = participants.filter(isChaseableParticipant)
  // The ENGINE decides who still owes travel details (the same rule as the "Your travel" to-do): an event for everybody does not count as theirs.
  const owed = engineTodoIds({ trip: engineTrip(trip), participants, travelEvents: events ?? [] }, chaseable.map((p) => p.user_id), now)
  return chaseable
    .filter((p) => owed.get(p.user_id)?.has(travelTodoId(trip.id)))
    .map((p) => makeItem(trip, p.user_id, 't14_missing_arrival', 'trip_participant', trip.id, travelDescription(trip.name, days), emailLink(appBaseUrl, trip.id, DEEP_LINKS.travelDetails()), {
      title: 'Add your flights or travel times',
    }))
}

/** (i) The eve of the trip: whoever made a flight booking with a reference is told to check in. */
export async function collectCheckin({ db, now, appBaseUrl, trip }: CollectCtx): Promise<ChaseItem[]> {
  if (!chaseScopes(trip, now).planning || daysToStart(trip) !== 1) return []
  const bookings = await readWithFallback<{ id: string; title: string | null; booked_by: string | null; confirmation_ref: string | null; option_id: string | null; status: string | null }>(
    db, 'bookings', 'id, title, booked_by, confirmation_ref, option_id, status', null, (q) => q.eq('trip_id', trip.id).not('confirmation_ref', 'is', null).neq('status', 'cancelled').order('id'))
  const sectionTypes = await sectionTypesForOptions(db, bookings.map((b) => b.option_id).filter((x): x is string => !!x))
  const out: ChaseItem[] = []
  for (const b of bookings) {
    const looksLikeFlight = (b.option_id && sectionTypes.get(b.option_id) === 'flights') || /flight|airline|airways/i.test(b.title ?? '')
    if (!looksLikeFlight || !b.booked_by || !b.confirmation_ref) continue
    out.push(makeItem(trip, b.booked_by, 't1_checkin', 'booking', b.id, checkinDescription(b.title ?? 'your flight', b.confirmation_ref), b.option_id ? emailLink(appBaseUrl, trip.id, DEEP_LINKS.item(b.option_id)) : emailLink(appBaseUrl, trip.id), {
      title: `Check in for ${b.title ?? 'your flight'}`,
    }))
  }
  return out
}
