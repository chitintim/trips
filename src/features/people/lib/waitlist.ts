/**
 * Waitlist lifecycle helpers (plan §14). The rules live in the database (see capacityRule.ts and
 * supabase/migrations/20261222140000_people_waitlist_invites.sql); this module is the client-side
 * surface: queue position, who should be offered next when a place frees, and offer-expiry state: all
 * pure functions over already-fetched participant data so the UI can render live without extra queries.
 */
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

/** The two columns the waitlist migration added; the generated database types do not know them yet. */
export type WaitlistFields = { waitlisted_at?: string | null; waitlist_offer_lapsed_at?: string | null }
export type QueueParticipant = ParticipantWithUser & WaitlistFields

export interface WaitlistEntry {
  participant: QueueParticipant
  /** 1-based position in the waitlist queue (ordered by when they joined the waitlist). */
  position: number
  /** True if this person currently has a live (unexpired) freed-place offer. */
  hasActiveOffer: boolean
  /** True if they had an offer that has since run out without being claimed (still stored, or already cleared by the system). */
  offerExpired: boolean
}

const ms = (iso: string | null | undefined): number => (iso ? new Date(iso).getTime() : 0)
const joinedAt = (p: QueueParticipant): number => ms(p.waitlisted_at) || ms(p.updated_at) || ms(p.created_at)

/**
 * Order the waitlist by the time each person joined it (`waitlisted_at`; people the old rows never stamped fall back to
 * their last update, then to when they were added), ties by id: the same order as the database. (`created_at` was used
 * before, which is when someone joined the TRIP, not the waitlist.)
 */
export function getWaitlistQueue(participants: QueueParticipant[], now: number = Date.now()): WaitlistEntry[] {
  const waitlisted = participants
    .filter((p) => p.confirmation_status === 'waitlist' && p.active !== false)
    .slice()
    .sort((a, b) => joinedAt(a) - joinedAt(b) || (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0))

  return waitlisted.map((participant, i) => {
    const expiresAt = participant.waitlist_offer_expires_at
    const hasActiveOffer = !!expiresAt && new Date(expiresAt).getTime() > now
    const offerExpired = (!!expiresAt && new Date(expiresAt).getTime() <= now) || (!expiresAt && !!participant.waitlist_offer_lapsed_at)
    return { participant, position: i + 1, hasActiveOffer, offerExpired }
  })
}

/**
 * Who should be offered the next free place: the first person without a live offer, where someone whose last offer ran
 * out waits until everyone else has had a turn (the database's next_waitlist_candidate). Whether a place is actually
 * free is a separate question: see placeIsFreeToOffer in capacityRule.ts.
 */
export function getNextWaitlistOffer(queue: WaitlistEntry[]): WaitlistEntry | null {
  const open = queue.filter((e) => !e.hasActiveOffer)
  return open.find((e) => !e.offerExpired) ?? open[0] ?? null
}

/** Default offer window used when the organizer/auto-chase creates a new offer. */
export const DEFAULT_WAITLIST_OFFER_HOURS = 48

export function computeOfferExpiry(now: number = Date.now(), hours: number = DEFAULT_WAITLIST_OFFER_HOURS): string {
  return new Date(now + hours * 60 * 60 * 1000).toISOString()
}
