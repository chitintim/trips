// Two rules about old-style picks ("selections"), checked on both copies of the shared code:
//   - a completed question's winner is never made up from them;
//   - a person is one answer: on a one-choice question their vote wins over a pick they left on another option.
import { describe, expect, it } from 'vitest'
import { answerVotes, autoDecideOutcome } from './autoDecide'
import { answerVotes as serverAnswerVotes, autoDecideOutcome as serverOutcome } from '../../../../supabase/functions/_shared/decisions/autoDecide'
import { computeTodos as serverTodos } from '../../../../supabase/functions/_shared/todos/computeTodos'
import { answersFor } from '../../../lib/answers/answers'
import { answersFor as serverAnswersFor } from '../../../../supabase/functions/_shared/answers/answers'
import { computeTodos } from '../../../lib/todos/computeTodos'
import { buildYourCost } from '../../../lib/cost/yourCost'
import { composePlanItems } from '../../plan/lib/planItems'
import { buildAnswerControlModel, planAnswer } from './answerModel'
import { resolveDecidedOptionId } from './closeDecision'

const NOW = new Date('2027-01-10T12:00:00Z')
const trip = { id: 't', name: 'Made-up', status: 'booking_details', start_date: '2027-03-06', end_date: '2027-03-13', base_currency: 'GBP', confirmation_enabled: false, confirmation_deadline: null, created_by: 'u1' }
const participants = ['u1', 'u2', 'u3'].map((user_id, i) => ({ user_id, trip_id: 't', role: i ? 'participant' : 'organizer', active: true, confirmation_status: 'confirmed', user: { id: user_id, full_name: user_id } }))
const vote = (option_id: string, user_id: string) => ({ id: `v-${user_id}-${option_id}`, option_id, user_id, rank: null, created_at: '2026-01-01T00:00:00Z' })

function question(over: { status?: string; method?: string; picks?: Record<string, string[]>; booked?: string } = {}) {
  return {
    id: 's', trip_id: 't', section_type: 'accommodation', title: 'Where to eat', status: over.status ?? 'completed', metadata: null,
    voting_method: over.method ?? 'single', vote_deadline: null, quorum: null, hide_votes_until_close: false, order_index: 0, created_at: '2026-01-01T00:00:00Z',
    options: ['a', 'b', 'c'].map((id, k) => ({
      id, section_id: 's', title: `Place ${id}`, status: over.booked === id ? 'booked' : 'available', order_index: k, created_at: '2026-01-01T00:00:00Z',
      price: 100 * (k + 1), price_type: 'per_person_fixed', currency: 'GBP', metadata: null,
      selections: (over.picks?.[id] ?? []).map((u) => ({ id: `p-${u}-${id}`, user_id: u, option_id: id, metadata: null })),
    })),
  }
}

const snapshot = (section: ReturnType<typeof question>, votes: ReturnType<typeof vote>[]) =>
  ({ trip, participants, sections: [section], votes, actions: [], checklists: [], expenses: [], settlements: [], travelEvents: [] }) as never
const books = (section: ReturnType<typeof question>, votes: ReturnType<typeof vote>[] = []) =>
  [computeTodos, serverTodos].map((f) => f(snapshot(section, votes), 'u1', NOW).filter((t) => t.kind === 'org_book').map((t) => t.entityId))
const costs = (section: ReturnType<typeof question>, votes: ReturnType<typeof vote>[] = []) =>
  buildYourCost({ trip: trip as never, userId: 'u1', headcount: 3, sections: [section] as never, votes, participants, now: NOW }).lines.map((l) => l.low)

describe('a completed question is never given a winner by old picks', () => {
  const split = { a: ['u1'], b: ['u2'], c: ['u3'] }

  it('picks only: no winner, no Book to-do, no cost, nothing decided on Plan', () => {
    const s = question({ picks: split })
    for (const count of [answerVotes, serverAnswerVotes]) expect(count(s as never, [], participants)).toEqual([])
    expect(resolveDecidedOptionId(s as never, [], participants)).toBeNull()
    expect(books(s)).toEqual([[], []])
    expect(costs(s)).toEqual([])
    const plan = composePlanItems({ events: [], sections: [s] as never, votes: [], bookings: [], confirmedCount: 3, currentUserId: 'u1', trip, participants }).items
    expect(plan.filter((p) => p.stage === 'decided')).toEqual([])
  })

  it('votes and picks: the votes alone decide, as before', () => {
    const s = question({ picks: { a: ['u2', 'u3'] } })
    expect(resolveDecidedOptionId(s as never, [vote('b', 'u1')] as never, participants)).toBe('b')
    expect(books(s, [vote('b', 'u1')])).toEqual([['b'], ['b']])
  })

  it('level votes and no recorded winner: nobody is asked to book one and none is costed', () => {
    const level = [vote('a', 'u1'), vote('b', 'u2')]
    expect(books(question(), level)).toEqual([[], []])
    expect(costs(question(), level)).toEqual([])
  })

  it('level votes, one option really booked: the booked one is costed, the tie-break is not', () => {
    expect(costs(question({ booked: 'b' }), [vote('a', 'u1'), vote('b', 'u2')])).toEqual([200])
  })

  it('an open question still counts them', () => {
    const s = question({ status: 'in_progress', picks: split })
    for (const count of [answerVotes, serverAnswerVotes]) expect(count(s as never, [], participants)).toHaveLength(3)
  })
})

describe('one choice: a vote wins over a pick left on another option', () => {
  const s = question({ status: 'in_progress', picks: { a: ['u1'] } })
  const votes = [vote('b', 'u1')]

  it('counts the person once, for the vote, in both copies', () => {
    for (const count of [answerVotes, serverAnswerVotes]) expect(count(s as never, votes, participants).map((v) => v.option_id)).toEqual(['b'])
    for (const answers of [answersFor, serverAnswersFor]) expect([...answers(s as never, { votes }).get('u1')!.optionIds]).toEqual(['b'])
  })

  it('the job: the old pick makes no tie', () => {
    const input = {
      section: { title: s.title, status: s.status, metadata: null, voting_method: 'single', vote_deadline: '2027-01-09T00:00:00Z', options: s.options },
      participants, tripStatus: trip.status, chaseSettings: null, now: NOW,
      votes: [vote('b', 'u1'), vote('b', 'u2')],
      selections: [{ option_id: 'a', user_id: 'u1' }, { option_id: 'a', user_id: 'u2' }],
    }
    for (const outcome of [autoDecideOutcome, serverOutcome]) expect(outcome(input)).toEqual({ decided: true, optionId: 'b' })
  })

  it('several-choice questions keep both', () => {
    const many = question({ status: 'in_progress', method: 'approval', picks: { a: ['u1'] } })
    for (const count of [answerVotes, serverAnswerVotes]) expect(count(many as never, votes, participants)).toHaveLength(2)
  })

  it('a vote on a removed option sets nothing aside', () => {
    const gone = { ...s, options: s.options.map((o) => (o.id === 'b' ? { ...o, status: 'cancelled' } : o)) }
    expect(answerVotes(gone as never, votes, participants).map((v) => v.option_id)).toEqual(['a'])
  })

  it('the card shows one choice, and tapping the old one chooses it instead of removing it', () => {
    const viewer = { userId: 'u1', tripFinished: false }
    const card = buildAnswerControlModel({ section: s as never, viewer, votes, passes: [], participants, now: NOW.getTime() })
    expect(card.rows.map((r) => [r.selected, r.count])).toEqual([[false, 0], [true, 1], [false, 0]])
    const done = planAnswer({ section: s as never, userId: 'u1', gate: { canAnswer: true }, votes, passes: [] } as never, { type: 'pick', optionId: 'a' })
    expect(done.ok && done.plan.voteUpserts.map((v) => v.optionId)).toEqual(['a'])
    expect(done.ok && done.plan.voteDeletes.map((v) => v.optionId)).toEqual(['b'])
  })
})
