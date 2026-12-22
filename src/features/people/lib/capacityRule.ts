/**
 * The ONE rule for "may this person be confirmed now, or do they go on the waitlist?" (W4-A).
 *
 * The database enforces it (trigger enforce_capacity_limit and _capacity_check in supabase/migrations/20261222140000_people_waitlist_invites.sql). This file is the same rule for the
 * screens, so the buttons, the toasts and the Waitlist tab say what the database is about to do. Both are tested against the same cases (capacityRuleCases.json).
 *
 *   - Only ACTIVE people count. "Going" = active and confirmed.
 *   - Free places = capacity - going. No capacity, a capacity of 0, or reply tracking off: nothing is limited.
 *   - The waitlist stands in a line: people holding a live (unexpired) offer first, then the order people joined the waitlist (ties by id).
 *   - A person on the waitlist may be confirmed if fewer people stand ahead of them than there are free places.
 *   - A person who is not on the waitlist stands behind all of it (a freed place goes to the waitlist first).
 */
export interface RulePerson {
  id: string
  status: string | null | undefined
  /** false = removed from the trip. Anything else counts as active. */
  active?: boolean | null
  /** When they joined the waitlist (waitlisted_at), as epoch milliseconds. Falls back to `fallbackAt`. */
  joinedAt?: number | null
  /** When their row was last changed or made: used only when joinedAt is missing. */
  fallbackAt?: number | null
  /** When a place offered to them runs out (epoch ms), or null. */
  offerExpiresAt?: number | null
}

export interface CapacityInput {
  capacity: number | null | undefined
  /** Reply tracking on for this trip. Off = nothing is limited. */
  trackingOn?: boolean | null
  people: ReadonlyArray<RulePerson>
  actorId: string
  /** The moment to judge offers against (epoch ms). */
  now: number
}

export interface CapacityDecision {
  /** null = no limit. */
  capacity: number | null
  /** Active, confirmed, not counting the actor. */
  going: number
  /** How many waitlisted people stand ahead of the actor. */
  ahead: number
  mayConfirm: boolean
}

const isActive = (p: RulePerson) => p.active !== false
const hasLiveOffer = (p: RulePerson, now: number) => typeof p.offerExpiresAt === 'number' && p.offerExpiresAt > now
const joinedKey = (p: RulePerson) => p.joinedAt ?? p.fallbackAt ?? 0
const isWaiting = (p: RulePerson) => isActive(p) && p.status === 'waitlist'

/** True when `q` stands in front of `p` in the line (both are on the waitlist). */
function standsAhead(q: RulePerson, p: RulePerson, now: number): boolean {
  const ql = hasLiveOffer(q, now)
  const pl = hasLiveOffer(p, now)
  if (ql !== pl) return ql
  const qk = joinedKey(q)
  const pk = joinedKey(p)
  if (qk !== pk) return qk < pk
  return q.id < p.id
}

export function decideConfirm(input: CapacityInput): CapacityDecision {
  const { capacity, trackingOn, people, actorId, now } = input
  const cap = typeof capacity === 'number' && capacity > 0 ? capacity : null
  if (cap === null || trackingOn === false) return { capacity: null, going: 0, ahead: 0, mayConfirm: true }

  const going = people.filter((p) => p.id !== actorId && isActive(p) && p.status === 'confirmed').length
  const me = people.find((p) => p.id === actorId)
  const others = people.filter((p) => p.id !== actorId && isWaiting(p))
  const ahead = me && isWaiting(me) ? others.filter((q) => standsAhead(q, me, now)).length : others.length
  return { capacity: cap, going, ahead, mayConfirm: ahead < cap - going }
}

/** The status the database will store when this person asks to be confirmed. */
export function statusAfterImIn(input: CapacityInput): 'confirmed' | 'waitlist' {
  return decideConfirm(input).mayConfirm ? 'confirmed' : 'waitlist'
}

/**
 * Whether an organiser can offer a place right now: tracking on, a capacity, and fewer people going plus holding a live offer than there are places.
 * `targetId` (the person about to be offered) does not count against themselves.
 */
export function placeIsFreeToOffer(input: Omit<CapacityInput, 'actorId'> & { targetId?: string }): boolean {
  const { capacity, trackingOn, people, targetId, now } = input
  const cap = typeof capacity === 'number' && capacity > 0 ? capacity : null
  if (cap === null || trackingOn === false) return false
  const going = people.filter((p) => isActive(p) && p.status === 'confirmed').length
  const held = people.filter((p) => p.id !== targetId && isWaiting(p) && hasLiveOffer(p, now)).length
  return going + held < cap
}

/** Participant rows as the screens hold them, turned into the people the rule works on. */
export function toRulePeople(
  participants: ReadonlyArray<{
    user_id: string
    active?: boolean | null
    confirmation_status?: string | null
    waitlisted_at?: string | null
    updated_at?: string | null
    created_at?: string | null
    waitlist_offer_expires_at?: string | null
  }>
): RulePerson[] {
  const t = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : null)
  return participants.map((p) => ({
    id: p.user_id,
    status: p.confirmation_status,
    active: p.active,
    joinedAt: t(p.waitlisted_at),
    fallbackAt: t(p.updated_at) ?? t(p.created_at),
    offerExpiresAt: t(p.waitlist_offer_expires_at),
  }))
}
