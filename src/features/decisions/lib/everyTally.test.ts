// ONE DEFINITION of an answer, held to every tally in the app on the same made-up questions: the card (its rows, "Leading" and the winner of a closed
// question), the Decide sheet's standing, Plan, Today (the dates poll and "what changed"), Your cost, the organiser's "Book" to-do and the closed
// question's decided option. The database's own tally is held to the same definition in supabase/tests/contract/quorum.test.ts.
import { describe, expect, it } from 'vitest'
import { answerVotes, answerVotesForAll } from './autoDecide'
import { answerVotesForAll as serverAnswerVotesForAll } from '../../../../supabase/functions/_shared/decisions/autoDecide'
import { buildAnswerControlModel } from './answerModel'
import { buildQuestionCardModel } from './questionCardModel'
import { resolveDecidedOptionId, resolveTieInfo } from './closeDecision'
import { tallyVotes } from './voting'
import { composePlanItems } from '../../plan/lib/planItems'
import { computeDatePollWinner } from '../../today/lib/datePoll'
import { buildParts } from '../../today/lib/tripDiff'
import { buildYourCost } from '../../../lib/cost/yourCost'
import { computeTodos } from '../../../lib/todos/computeTodos'

// a seeded generator, so a failure can be run again
let seed = 20261230
const rnd = (n: number) => {
  seed = (seed * 48271) % 2147483647
  return seed % n
}

const NOW = new Date('2027-01-10T12:00:00Z')
const PEOPLE = ['tim', 'ann', 'bo', 'cy', 'di', 'ed']
const STATUSES = ['confirmed', 'confirmed', 'confirmed', 'interested', 'declined', 'cancelled']
const trip = { id: 't', name: 'Made-up', status: 'booking_details', start_date: '2027-03-06', end_date: '2027-03-13', base_currency: 'GBP', confirmation_enabled: false, confirmation_deadline: null, created_by: 'tim' }

function made(method: 'single' | 'approval') {
  const participants = PEOPLE.map((user_id, i) => ({
    user_id,
    trip_id: 't',
    role: i === 0 ? 'organizer' : 'participant',
    active: i === 0 || rnd(8) > 0,
    confirmation_status: i === 0 ? 'confirmed' : STATUSES[rnd(STATUSES.length)],
    user: { id: user_id, full_name: user_id, first_name: user_id },
  }))
  const options = [0, 1, 2].map((k) => ({
    id: `o${k}`,
    section_id: 's',
    title: `Place ${'ABC'[k]}`,
    status: k === 2 && rnd(3) === 0 ? 'cancelled' : 'available',
    order_index: k,
    created_at: `2026-01-0${k + 1}T00:00:00Z`,
    price: 100 * (k + 1),
    price_type: 'per_person_fixed',
    currency: 'GBP',
    metadata: null as Record<string, unknown> | null,
    selections: [] as Array<{ id: string; user_id: string; option_id: string; metadata: null }>,
  }))
  const votes: Array<{ id: string; option_id: string; user_id: string; rank: null; created_at: string }> = []
  for (const user of PEOPLE) {
    for (const o of options) {
      const answer = rnd(6)
      // "single" allows one vote a person; old-style selections can be on any option
      if (answer === 0 && (method === 'approval' || !votes.some((v) => v.user_id === user))) votes.push({ id: `v-${user}-${o.id}`, option_id: o.id, user_id: user, rank: null, created_at: '2026-01-01T00:00:00Z' })
      if (answer === 1 || (answer === 0 && rnd(3) === 0)) o.selections.push({ id: `p-${user}-${o.id}`, user_id: user, option_id: o.id, metadata: null })
    }
  }
  const section = { id: 's', trip_id: 't', section_type: 'accommodation', title: 'Where to stay', status: 'in_progress', metadata: null, voting_method: method, vote_deadline: null, quorum: null, hide_votes_until_close: false, order_index: 0, created_at: '2026-01-01T00:00:00Z', options }
  return { participants, votes, section }
}

/** The definition, written out again by hand: a vote or an old-style selection, on an option still there, by somebody still in; once a person an option; on one choice a vote sets their selections aside. */
function byHand({ participants, votes, section }: ReturnType<typeof made>): Map<string, number> {
  const inTrip = new Set(participants.filter((p) => p.active && !['declined', 'cancelled'].includes(p.confirmation_status)).map((p) => p.user_id))
  const live = new Set(section.options.filter((o) => o.status !== 'cancelled').map((o) => o.id))
  const voted = new Set(section.voting_method === 'single' ? votes.filter((v) => live.has(v.option_id)).map((v) => v.user_id) : [])
  return new Map(
    section.options
      .filter((o) => o.status !== 'cancelled')
      .map((o) => [o.id, new Set([...votes.filter((v) => v.option_id === o.id).map((v) => v.user_id), ...o.selections.map((s) => s.user_id).filter((u) => !voted.has(u))].filter((u) => inTrip.has(u))).size])
  )
}

const nonZero = (m: Map<string, number>) => Object.fromEntries([...m].filter(([, n]) => n > 0).sort())

describe('every tally counts the same answers', () => {
  it('an open question: the card, the Decide sheet, Plan and the server copy', () => {
    let picksMattered = 0
    for (let i = 0; i < 300; i++) {
      const m = made(i % 2 ? 'approval' : 'single')
      const { participants, votes, section } = m
      const want = byHand(m)
      const why = JSON.stringify({ i, participants: participants.map((p) => [p.user_id, p.active, p.confirmation_status]), votes: votes.map((v) => [v.user_id, v.option_id]), picks: section.options.map((o) => o.selections.map((s) => s.user_id)), status: section.options.map((o) => o.status) })
      const live = section.options.filter((o) => o.status !== 'cancelled')

      const standing = answerVotes(section as never, votes, participants)
      const sheet = new Map(tallyVotes(live.map((o) => o.id), standing as never, section.voting_method).map((t) => [t.optionId, t.score]))
      expect(nonZero(sheet), why).toEqual(nonZero(want))
      expect(answerVotesForAll([section] as never, votes, participants), why).toEqual(standing)
      expect(serverAnswerVotesForAll([section] as never, votes, participants), why).toEqual(standing)

      const card = buildAnswerControlModel({ section: section as never, viewer: { userId: 'tim', tripFinished: false }, votes, passes: [], participants, now: NOW.getTime() })
      expect(nonZero(new Map(card.rows.map((r) => [r.optionId, r.count ?? 0]))), why).toEqual(nonZero(want))
      const top = Math.max(0, ...want.values())
      const tops = top ? live.filter((o) => want.get(o.id) === top).map((o) => o.title) : []
      expect(card.results.leaderLabel, why).toBe(!tops.length ? null : tops.length > 1 ? `Tied: ${tops.join(', ')} (${top} each)` : `Leading: ${tops[0]} (${top})`)

      const plan = composePlanItems({ events: [], sections: [section] as never, votes: votes as never, bookings: [], confirmedCount: 4, currentUserId: 'tim', trip, participants }).items
      const planCounts = new Map(plan.filter((p) => p.vote).map((p) => [p.optionId as string, p.vote!.totalVotes]))
      expect(nonZero(planCounts), why).toEqual(nonZero(want))
      if (votes.length !== standing.length) picksMattered++
    }
    expect(picksMattered).toBeGreaterThan(100)
  })

  it('a closed question nobody stamped: what the votes alone say, everywhere; old selections name no winner and a level vote is never booked or costed', () => {
    let picksAlone = 0
    let level = 0
    for (let i = 0; i < 300; i++) {
      const m = made(i % 2 ? 'approval' : 'single')
      const { participants, votes } = m
      const section = { ...m.section, status: 'completed' }
      const why = JSON.stringify({ i, participants: participants.map((p) => [p.user_id, p.active, p.confirmation_status]), votes: votes.map((v) => [v.user_id, v.option_id]), picks: section.options.map((o) => o.selections.map((s) => s.user_id)) })

      const bare = { ...section, options: section.options.map((o) => ({ ...o, selections: [] })) }
      const counts = byHand({ ...m, section: bare })
      const top = Math.max(0, ...counts.values())
      const tops = [...counts].filter(([, n]) => top > 0 && n === top).map(([id]) => id)
      const want = resolveDecidedOptionId(section as never, votes as never, participants)
      expect(want, why).toBe(tops[0] ?? null)
      expect(resolveTieInfo(section as never, answerVotes(section as never, votes, participants) as never).pickedOptionId, why).toBe(want)

      const card = buildQuestionCardModel({ section: section as never, userId: 'tim', votes, passes: [], participants, trip: trip as never, now: NOW })
      expect(card.decided?.optionId ?? null, why).toBe(want)

      const changed = buildParts({ userId: 'tim', trip: trip as never, participants: participants as never, sections: [section] as never, votes: votes as never })
      expect(changed.decided?.s?.winner ?? null, why).toBe(want)

      const sure = tops.length === 1 ? want : null
      const todo = computeTodos({ trip, participants, sections: [section], votes, actions: [], checklists: [], expenses: [], settlements: [], travelEvents: [] } as never, 'tim', NOW).find((t) => t.kind === 'org_book')
      expect(todo?.entityId ?? null, why).toBe(sure)

      const cost = buildYourCost({ trip: trip as never, userId: 'tim', headcount: 4, sections: [section] as never, votes, participants, now: NOW })
      expect(cost.lines.map((l) => l.low), why).toEqual(sure ? [section.options.find((o) => o.id === sure)!.price] : [])

      if (top === 0 && byHand(m).size && Math.max(...byHand(m).values()) > 0) picksAlone++
      if (tops.length > 1) level++
    }
    // the made-up questions do reach both cases a guess could come from
    expect(picksAlone).toBeGreaterThan(5)
    expect(level).toBeGreaterThan(5)
  })

  it("the dates poll on Today counts the winner's answers the same way", () => {
    let picksCounted = 0
    for (let i = 0; i < 200; i++) {
      const m = made(i % 2 ? 'approval' : 'single')
      const section = { ...m.section, title: 'Trip dates', options: m.section.options.map((o, k) => ({ ...o, metadata: { date_range: { start: `2027-03-0${k + 1}`, end: `2027-03-0${k + 5}` } } })) }
      const counts = byHand(m)
      const winner = computeDatePollWinner(section as never, m.votes as never, m.participants)!
      const top = Math.max(0, ...counts.values())
      expect(winner.votes, JSON.stringify({ i })).toBe(top)
      if (top > 0) expect(counts.get(winner.optionId)).toBe(top)
      if (top > Math.max(0, ...section.options.map((o) => m.votes.filter((v) => v.option_id === o.id).length))) picksCounted++
    }
    expect(picksCounted).toBeGreaterThan(20)
  })

  it("on an Own choice question a selection is that person's own pick, not a vote for the group", () => {
    const m = made('approval')
    const own = { ...m.section, metadata: { decision_shape: 'personal' }, options: m.section.options.map((o) => ({ ...o, selections: [{ id: `p-${o.id}`, user_id: 'tim', option_id: o.id, metadata: null }] })) }
    expect(answerVotes(own as never, [], m.participants)).toEqual([])
  })
})
