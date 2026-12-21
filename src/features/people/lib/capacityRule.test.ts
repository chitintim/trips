import { describe, it, expect } from 'vitest'
import cases from './capacityRuleCases.json'
import { decideConfirm, placeIsFreeToOffer, statusAfterImIn, type RulePerson } from './capacityRule'
import { joinBlockedByWaitlist, tripPlaces } from './rsvpStanding'

const NOW = Date.parse('2027-03-01T12:00:00Z')
const MIN = 60_000

interface CaseperPerson {
  id: string
  status: string
  active?: boolean
  joined?: number
  offer?: 'live' | 'expired'
}
interface Case {
  name: string
  capacity: number | null
  tracking?: boolean
  people: CaseperPerson[]
  actor: string
  expect: 'confirmed' | 'waitlist'
}

function toRule(p: CaseperPerson): RulePerson {
  return {
    id: p.id,
    status: p.status,
    active: p.active,
    joinedAt: p.joined === undefined ? null : NOW + p.joined * MIN,
    offerExpiresAt: p.offer === 'live' ? NOW + 60 * MIN : p.offer === 'expired' ? NOW - 60 * MIN : null,
  }
}

describe('the capacity rule (shared cases, also run against the database trigger)', () => {
  for (const c of (cases as { cases: Case[] }).cases) {
    it(c.name, () => {
      const input = { capacity: c.capacity, trackingOn: c.tracking, people: c.people.map(toRule), actorId: c.actor, now: NOW }
      expect(statusAfterImIn(input)).toBe(c.expect)
    })
  }

  // The rule that rsvpStanding already used for "I'm in is held for the waitlist" must agree with it for everyone who is not on the waitlist.
  it('agrees with rsvpStanding.joinBlockedByWaitlist for people who are not on the waitlist', () => {
    for (const c of (cases as { cases: Case[] }).cases) {
      if (c.tracking === false) continue
      const actor = c.people.find((p) => p.id === c.actor)!
      if (actor.status === 'waitlist') continue
      const people = c.people.map((p) => ({ user_id: p.id, active: p.active, confirmation_status: p.status }))
      const places = tripPlaces({ confirmation_enabled: true, confirmation_deadline: null, capacity_limit: c.capacity }, people)
      // the actor stands outside the count in the database; rsvpStanding counts only going and waitlisted, so the actor's own pending/declined status adds nothing either way
      const blocked = joinBlockedByWaitlist(actor.status, places)
      const full = places.capacity !== null && places.going >= places.capacity
      const decided = statusAfterImIn({ capacity: c.capacity, trackingOn: true, people: c.people.map(toRule), actorId: c.actor, now: NOW })
      // "held for the waitlist" or "full" is exactly "the database says waitlist" (live offers only make the database stricter, never looser)
      if (decided === 'confirmed') expect(blocked || full).toBe(false)
      const hasLive = c.people.some((p) => p.offer === 'live')
      if (!hasLive && decided === 'waitlist') expect(blocked || full).toBe(true)
    }
  })

  it('placeIsFreeToOffer: a place is free only when going plus live offers is below capacity', () => {
    const base = { capacity: 2, trackingOn: true, now: NOW }
    expect(placeIsFreeToOffer({ ...base, people: [{ id: 'a', status: 'confirmed' }, { id: 'b', status: 'waitlist' }], targetId: 'b' })).toBe(true)
    expect(placeIsFreeToOffer({ ...base, people: [{ id: 'a', status: 'confirmed' }, { id: 'c', status: 'confirmed' }, { id: 'b', status: 'waitlist' }], targetId: 'b' })).toBe(false)
    expect(
      placeIsFreeToOffer({ ...base, people: [{ id: 'a', status: 'confirmed' }, { id: 'b', status: 'waitlist' }, { id: 'c', status: 'waitlist', offerExpiresAt: NOW + MIN }], targetId: 'b' })
    ).toBe(false)
    expect(placeIsFreeToOffer({ ...base, capacity: null, people: [], targetId: 'b' })).toBe(false)
  })
})
