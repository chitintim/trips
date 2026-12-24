import { describe, expect, it } from 'vitest'
import { shownWaitingOn } from '../queries/useTodos'
import { computeTodos, computeWaitingOn } from './computeTodos'
import { buildQuestionCardModel } from '../../features/decisions/lib/questionCardModel'
import { buildEveryonesAnswers } from '../../features/decisions/lib/everyonesAnswers'
import { computeQuestionStates } from '../../features/plan/lib/responseState'
import { buildTodoViews, groupTodos } from '../../features/actions/lib/todoModel'
import type { TripSnapshot } from './types'

/**
 * One rule for who is in an "of N" (behaviour review 159, M1): the people the board names. No reply yet: in neither a question's nor an
 * everyone to-do's count. Waitlist or not sure: not in an everyone to-do's (it waits for them), still asked the questions.
 */
const now = new Date('2027-01-05T12:00:00Z')
const person = (user_id: string, confirmation_status: string, role = 'participant') =>
  ({ user_id, trip_id: 't', active: true, role, confirmation_status, user: { id: user_id, full_name: user_id, first_name: user_id } }) as never

const trip = { id: 't', name: 'Japow', status: 'confirming_participants', start_date: '2027-02-06', end_date: '2027-02-13', confirmation_enabled: true, confirmation_deadline: null, capacity_limit: null, base_currency: 'GBP' } as never
const participants = [person('org', 'confirmed', 'organizer'), person('yes', 'confirmed'), person('none', 'pending'), person('wait', 'waitlist'), person('maybe', 'interested')]
const section = { id: 's1', trip_id: 't', title: 'Where to stay', section_type: 'poll', status: 'selecting', allow_multiple: false, vote_deadline: null, options: [{ id: 'o1', title: 'A', status: 'available', selections: [] }, { id: 'o2', title: 'B', status: 'available', selections: [] }] } as never
const action = { id: 'a1', trip_id: 't', title: 'Buy travel insurance', assigned_to: null, due_date: null, deadline_kind: 'fixed', status: 'open', completed_at: null, section_id: null, created_by: 'org', notes: null, who_mode: 'everyone', trip_action_completions: [] as { user_id: string }[] }

const snap = (voters: string[] = [], ticked: string[] = []): TripSnapshot => ({
  trip,
  participants,
  sections: [section],
  votes: voters.map((user_id) => ({ option_id: 'o1', user_id })),
  actions: [{ ...action, trip_action_completions: ticked.map((user_id) => ({ user_id })) } as never],
  checklists: [], expenses: [], settlements: [], travelEvents: [], bookings: [],
})

function surfaces(voters: string[] = [], ticked: string[] = []) {
  const s = snap(voters, ticked)
  const board = shownWaitingOn(s, now)
  const card = buildQuestionCardModel({ section, userId: 'org', votes: s.votes as never, passes: [], participants, trip, now }).counts
  const plan = computeQuestionStates({ sections: [section], votes: s.votes, userId: 'org', trip, participants, now }).get('s1')!
  const everyones = buildEveryonesAnswers({ section, votes: s.votes, passes: [], participants, trip, fallbackCurrency: 'GBP', now })
  const views = buildTodoViews({ actions: s.actions as never, checklists: [], participants, userId: 'org', trip, sectionVoters: new Map(), closedSectionIds: new Set(), finished: false, now })
  return { s, board, card, plan, everyones, sheet: views[0], views }
}

describe('one count of people on every screen', () => {
  it('a question: the board, the card, Plan, everyone’s answers and the person’s own to-do say the same', () => {
    const { s, board, card, plan, everyones } = surfaces(['yes', 'none'])
    const item = board.byItem.find((i) => i.kind === 'answer')!
    // org, yes, wait, maybe are asked; "none" has not replied, so their answer is kept but not in the count
    expect([item.done, item.total]).toEqual([1, 4])
    expect([card.answered, card.total]).toEqual([1, 4])
    expect([plan.answered, plan.total]).toEqual([1, 4])
    expect([everyones.answeredCount, everyones.total]).toEqual([1, 4])
    expect(everyones.people.find((p) => p.userId === 'none')?.state).toBe('answered')
    expect(everyones.waiting.map((p) => p.userId).sort()).toEqual(['maybe', 'org', 'wait'])
    expect(item.userIds.sort()).toEqual(['maybe', 'org', 'wait'])
    expect(computeTodos(s, 'org', now).find((t) => t.kind === 'answer')?.progress).toEqual({ done: 1, total: 4 })
  })

  it('an everyone to-do: the board and the to-dos sheet say the same, and a held person’s tick is kept but not counted', () => {
    const { board, sheet } = surfaces([], ['yes', 'wait'])
    const item = board.byItem.find((i) => i.kind === 'task')!
    expect([item.done, item.total]).toEqual([1, 2])
    expect([sheet.doneIds, sheet.leftIds, sheet.total]).toEqual([['yes'], ['org'], 2])
  })

  it('when only held-back people are missing, it is complete everywhere and the organiser gets the "everyone answered" job', () => {
    const { s, board, card, sheet } = surfaces(['org', 'yes', 'wait', 'maybe'], ['org', 'yes'])
    expect([card.answered, card.total]).toEqual([4, 4])
    expect(sheet.done).toBe(true)
    expect(board.byItem.filter((i) => i.kind === 'answer' || i.kind === 'task')).toEqual([])
    const job = computeTodos(s, 'org', now).find((t) => t.kind === 'org_decide')
    expect(job?.title).toContain('all 4')
    // the engine itself (the assistant reads it) names nobody who is held
    expect(computeWaitingOn(s, now).byItem.filter((i) => i.kind === 'task')).toEqual([])
  })

  it('a held person who has not ticked still finds the to-do in their own list', () => {
    const { views } = surfaces([], ['org', 'yes'])
    const mine = buildTodoViews({ actions: snap([], ['org', 'yes']).actions as never, checklists: [], participants, userId: 'wait', trip, sectionVoters: new Map(), closedSectionIds: new Set(), finished: false, now })
    expect(views[0].done).toBe(true)
    expect(groupTodos(mine, { userId: 'wait', finished: false, viewerInScope: true }).yours).toHaveLength(1)
  })
})
