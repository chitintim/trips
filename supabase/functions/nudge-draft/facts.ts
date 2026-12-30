// What a nudge may claim. The organiser's request names a person and a thing that person is supposed to be holding up (a poll, a receipt,
// a payment); this checks, against the database, that the claim is true BEFORE a token or any money is spent, and that the facts that go
// into the model's prompt come from the database rows, not from the request.
//
//   settlement  : on this trip, and the person is the party the to-do waits on, by what the organiser console offers (the to-dos engine):
//                   pay             the payer (from_user_id), status suggested
//                   confirm_payment the receiver (to_user_id), status marked_paid, not disputed
//                   respond_payment the payer (from_user_id), status marked_paid, receiver says it has not arrived (receipt_disputed_at set)
//   receipt     : on this trip, the person is on it (tagged, or it is split between everyone), and it still has unclaimed items
//   poll        : on this trip, still open, and the person has not voted, passed or picked
//   rsvp        : the person has not answered yet (not confirmed, not declined)
//   others      : when an id is given it must belong to this trip
// Without an id nothing specific is claimed: the message stays general, as before.

import { hasAnswered } from '../_shared/answers/answers.ts'
import { ValidationError } from '../_shared/errors.ts'
import { isPrivateTitle } from '../_shared/share/privateTitle.ts'
import { fetchSnapshotData, snapshotGate } from '../_shared/todos/snapshot.ts'
import type { PayGate, PayPermit } from '../_shared/money/payGate.ts'
import type { BlockerType } from '../_shared/contracts/nudgeDraft.ts'

export interface NudgeReader {
  participant(tripId: string, userId: string): Promise<{ active: boolean; confirmation_status: string | null } | null>
  settlement(id: string): Promise<{ trip_id: string; from_user_id: string; to_user_id: string; amount: number | string; currency: string | null; status: string; receipt_disputed_at: string | null } | null>
  expense(id: string): Promise<{ trip_id: string; participant_ids: string[] | null; description: string; amount: number | string; currency: string; status: string | null } | null>
  section(id: string): Promise<{ trip_id: string; title: string; status: string | null; vote_deadline: string | null } | null>
  /** Votes, passes and picks the person already made on this section (0 = none). */
  /** Has this person answered it, by the app's one definition (_shared/answers)? */
  hasAnswered(sectionId: string, userId: string): Promise<boolean>
  booking(id: string): Promise<{ trip_id: string } | null>
  /** The trip's booking references, only to compare with: a title holding one is not sent to the model. null when they cannot be read. */
  secrets(tripId: string): Promise<Array<string | null> | null>
  /** What this person may be asked to pay (`payGate`); `unknown` when the money cannot be read. */
  gate(tripId: string, userId: string): Promise<PayGate>
}

export interface VerifiedNudge {
  /** One plain sentence built from database rows (empty when nothing specific is claimed). */
  detail: string
}

/** For a question or receipt whose title is about a personal detail (141 section 5.2): the title is not sent to the model. */
const PRIVATE = 'They have something left on their list.'
const NOT_WAITING = "That isn't waiting on them any more, so there's nothing to remind them about."
const HELD = "They have nothing to pay until a payment is confirmed, so there's nothing to remind them about."
const ON_HOLD = "Payments that look the same are being checked, so there's nothing to remind them about yet."
const CANNOT_TELL = "Couldn't check what they owe, so there's no reminder. Try again in a moment."

/** The fact the model is given when somebody is to be asked to pay: it takes the gate's yes. */
const unpaidDetail = (_permit: PayPermit, money: string) => `They have an unpaid payment of ${money}.`

/** A reminder to pay is written only where the gate says `pay`. */
function mustBeAskable(gate: PayGate): asserts gate is PayPermit {
  if (gate.kind === 'held') throw new ValidationError(HELD)
  if (gate.kind === 'onHold') throw new ValidationError(ON_HOLD)
  if (gate.kind === 'unknown') throw new ValidationError(CANNOT_TELL)
  if (gate.kind === 'nothing') throw new ValidationError(NOT_WAITING)
}

export async function verifyNudge(
  reader: NudgeReader,
  p: { tripId: string; targetUserId: string; blockerType: BlockerType; entityId?: string | null },
): Promise<VerifiedNudge> {
  const { tripId, targetUserId, blockerType, entityId } = p
  const person = await reader.participant(tripId, targetUserId)
  if (!person || !person.active) throw new ValidationError("That person isn't on this trip.")

  /** True for a title that is about a personal detail or holds a booking reference; also when they cannot be read. */
  const isPrivate = async (title: string) => {
    const saved = await reader.secrets(tripId)
    return saved === null || isPrivateTitle(title, saved)
  }

  switch (blockerType) {
    case 'pending_rsvp': {
      const s = (person.confirmation_status ?? '').toLowerCase()
      if (s === 'confirmed' || s === 'declined') throw new ValidationError(NOT_WAITING)
      return { detail: 'They have not confirmed whether they are joining the trip yet.' }
    }
    case 'unpaid_settlement': {
      if (!entityId) {
        mustBeAskable(await reader.gate(tripId, targetUserId))
        return { detail: '' }
      }
      const s = await reader.settlement(entityId)
      if (!s || s.trip_id !== tripId) throw new ValidationError(NOT_WAITING)
      // asked to pay (a listed payment of theirs): not while what they owe is only money waiting to be confirmed
      const money = `${s.currency ?? ''} ${s.amount}`.trim()
      if (s.status === 'suggested' && s.from_user_id === targetUserId) {
        const gate = await reader.gate(tripId, targetUserId)
        mustBeAskable(gate)
        if (!gate.rows.some((r) => r.listedId === entityId)) throw new ValidationError(NOT_WAITING)
        return { detail: unpaidDetail(gate, money) }
      }
      if (s.status === 'marked_paid' && s.to_user_id === targetUserId && !s.receipt_disputed_at) return { detail: `Someone says they have paid them ${money}, and they have not yet confirmed it arrived.` }
      if (s.status === 'marked_paid' && s.from_user_id === targetUserId && s.receipt_disputed_at) return { detail: `They sent ${money}, and the person it went to says it has not arrived.` }
      throw new ValidationError(NOT_WAITING)
    }
    case 'unclaimed_items': {
      if (!entityId) return { detail: '' }
      const e = await reader.expense(entityId)
      const eligible = e && (e.participant_ids == null || e.participant_ids.includes(targetUserId))
      if (!e || e.trip_id !== tripId || !eligible || !['unallocated', 'pending_allocation'].includes(e.status ?? '')) throw new ValidationError(NOT_WAITING)
      if (await isPrivate(e.description)) return { detail: PRIVATE }
      return { detail: `Receipt "${e.description}" (${e.currency} ${e.amount}) has items awaiting their claim.` }
    }
    case 'unvoted_poll': {
      if (!entityId) return { detail: '' }
      const s = await reader.section(entityId)
      if (!s || s.trip_id !== tripId || s.status === 'completed') throw new ValidationError(NOT_WAITING)
      if (await reader.hasAnswered(entityId, targetUserId)) throw new ValidationError(NOT_WAITING)
      if (await isPrivate(s.title)) return { detail: PRIVATE }
      return { detail: `Question "${s.title}" needs their answer${s.vote_deadline ? ` before ${s.vote_deadline}` : ''}.` }
    }
    case 'unbooked_won_poll': {
      if (entityId) {
        const s = await reader.section(entityId)
        if (!s || s.trip_id !== tripId) throw new ValidationError(NOT_WAITING)
      }
      return { detail: 'A question they are involved in has a winning option that still needs booking.' }
    }
    case 'expiring_cancellation_window': {
      if (entityId) {
        const b = await reader.booking(entityId)
        if (!b || b.trip_id !== tripId) throw new ValidationError(NOT_WAITING)
      }
      return { detail: 'A free-cancellation deadline related to them is approaching.' }
    }
  }
}

/** The database side of NudgeReader. Pass the SERVICE client: it reads another person's votes, which row-level security hides from an organiser. Every read is by id and checked against the trip afterwards. */
// deno-lint-ignore no-explicit-any
export function supabaseNudgeReader(db: any): NudgeReader {
  return {
    async participant(tripId, userId) {
      const { data } = await db.from('trip_participants').select('active, confirmation_status').eq('trip_id', tripId).eq('user_id', userId).maybeSingle()
      return data ?? null
    },
    async settlement(id) {
      const { data } = await db.from('settlements').select('trip_id, from_user_id, to_user_id, amount, currency, status, receipt_disputed_at').eq('id', id).maybeSingle()
      return data ?? null
    },
    async expense(id) {
      const { data } = await db.from('expenses').select('trip_id, participant_ids, description, amount, currency, status').eq('id', id).maybeSingle()
      return data ?? null
    },
    async section(id) {
      const { data } = await db.from('planning_sections').select('trip_id, title, status, vote_deadline').eq('id', id).maybeSingle()
      return data ?? null
    },
    async hasAnswered(sectionId, userId) {
      const [{ data: section }, { data: opts }] = await Promise.all([
        db.from('planning_sections').select('metadata, voting_method').eq('id', sectionId).maybeSingle(),
        db.from('options').select('id, status').eq('section_id', sectionId),
      ])
      const options = (opts ?? []) as Array<{ id: string; status: string | null }>
      const ids = options.map((o) => o.id)
      const [votes, picks, passes] = await Promise.all([
        ids.length ? db.from('option_votes').select('option_id, user_id').eq('user_id', userId).in('option_id', ids) : { data: [] },
        ids.length ? db.from('selections').select('option_id, user_id').eq('user_id', userId).in('option_id', ids) : { data: [] },
        db.from('question_passes').select('section_id, user_id, kind').eq('user_id', userId).eq('section_id', sectionId),
      ])
      return hasAnswered({ id: sectionId, ...section, options }, userId, { votes: votes.data ?? [], selections: picks.data ?? [], passes: passes.data ?? [] })
    },
    async gate(tripId, userId) {
      const data = await fetchSnapshotData(db, tripId)
      return data ? snapshotGate(data, userId) : { kind: 'unknown', failed: true }
    },
    // Booking references only: the codes kept under "Good to have" are never read by the server (auto-chase/privateThings.test.ts).
    async secrets(tripId) {
      const { data, error } = await db.from('bookings').select('confirmation_ref').eq('trip_id', tripId)
      return error ? null : ((data ?? []) as Array<{ confirmation_ref: string | null }>).map((b) => b.confirmation_ref)
    },
    async booking(id) {
      const { data } = await db.from('bookings').select('trip_id').eq('id', id).maybeSingle()
      return data ?? null
    },
  }
}
