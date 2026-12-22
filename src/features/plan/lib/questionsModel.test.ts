import { describe, expect, it } from 'vitest'
import { GROUP_HEADINGS, questionStatusLine, daysBannerText, defaultLens, groupQuestions, questionsEmptyState, selectDaysItems, selectMapItems, showAnswerAll } from './questionsModel'
import { option, section, vote } from '../../decisions/lib/answerFixtures'
import type { PlanItem } from './planItems'

const NOW = new Date(2026, 10, 16, 12)
const trip = { status: 'booking_details' as const, start_date: '2027-02-06', end_date: '2027-02-13' }
const finishedTrip = { status: 'booking_details' as const, start_date: '2025-02-06', end_date: '2025-02-13' }
const people = ['sam', 'tim'].map((id) => ({ user_id: id, active: true, confirmation_status: 'confirmed' }))

const two = (id: string, extra: Record<string, unknown> = {}) =>
  section(id, { title: id, options: [option(`${id}-a`, 'A'), option(`${id}-b`, 'B')], ...extra })

const run = (sections: ReturnType<typeof two>[], over = {}) =>
  groupQuestions({ sections, userId: 'sam', votes: [], passes: [], participants: people, trip, now: NOW, ...over })

describe('groupQuestions', () => {
  it('puts needs-your-answer first in Open, then answered, then Decided, then Booked/done', () => {
    const q1 = two('q1')
    const q2 = two('q2')
    const q3 = two('q3', { status: 'completed', metadata: { decided_option_id: 'q3-a' } })
    const q4 = two('q4', { status: 'completed', metadata: { decided_option_id: 'q4-a' } })
    const g = run([q1, q2, q3, q4], {
      votes: [vote('v1', 'q1-a', 'sam')],
      bookedOptionIds: new Set(['q4-a']),
    })
    expect(g.open.map((e) => e.section.id)).toEqual(['q2', 'q1'])
    expect(g.open.map((e) => e.needsAnswer)).toEqual([true, false])
    expect(g.decided.map((e) => e.section.id)).toEqual(['q3'])
    expect(g.booked.map((e) => e.section.id)).toEqual(['q4'])
    expect(g.closed).toHaveLength(0)
    expect(g.needsAnswerCount).toBe(1)
    expect(g.total).toBe(4)
  })

  it('a pass counts as answered', () => {
    const g = run([two('q1')], { passes: [{ section_id: 'q1', user_id: 'sam', kind: 'no_preference' }] })
    expect(g.needsAnswerCount).toBe(0)
  })

  it('skips an open question with no live option but keeps decided ones', () => {
    const empty = section('e', { title: 'e', options: [option('e-a', 'A', { status: 'cancelled' })] })
    const decidedEmpty = section('d', { title: 'd', status: 'completed', options: [option('d-a', 'A', { status: 'cancelled' })] })
    const g = run([empty as never, decidedEmpty as never])
    expect(g.open).toHaveLength(0)
    expect(g.total).toBe(1)
  })

  it('on a finished trip an undecided question is closed, never "needs your answer"', () => {
    const g = run([two('q1')], { trip: finishedTrip })
    expect(g.open).toHaveLength(0)
    expect(g.closed.map((e) => e.stage)).toEqual(['closed'])
    expect(g.booked).toHaveLength(0)
    expect(GROUP_HEADINGS.closed).toBe('Closed with no answer')
    expect(g.needsAnswerCount).toBe(0)
  })
})

describe('lens defaults', () => {
  it('defaults to Questions only while the viewer owes an answer', () => {
    expect(defaultLens({ needsAnswerCount: 1 })).toBe('questions')
    expect(defaultLens({ needsAnswerCount: 0 })).toBe('days')
  })
  it('shows Answer all from two owed answers', () => {
    expect([0, 1, 2, 5].map(showAnswerAll)).toEqual([false, false, true, true])
  })
  it('banner text', () => {
    expect(daysBannerText(0)).toBeNull()
    expect(daysBannerText(1)).toBe('1 question needs your answer')
    expect(daysBannerText(3)).toBe('3 questions need your answer')
  })
})

describe('questionsEmptyState', () => {
  it('participants see no ask; organisers do', () => {
    expect(questionsEmptyState(false)).toMatchObject({ title: 'No questions yet.', showAsk: false, showStarters: false })
    expect(questionsEmptyState(true)).toMatchObject({ showAsk: true, showStarters: true })
    // a finished trip offers nothing to ask, whoever is looking
    expect(questionsEmptyState(true, true)).toMatchObject({ title: 'No questions were asked.', showAsk: false, showStarters: false })
  })
})

describe('selectDaysItems', () => {
  const item = (over: Partial<PlanItem>): PlanItem =>
    ({ id: 'x', idKind: 'option', stage: 'proposal', date: null, sectionId: 's', isUnscheduledWinner: false, ...over }) as PlanItem

  it('hides options of open questions, shows events and booked items', () => {
    const r = selectDaysItems(
      [
        item({ id: 'ev', idKind: 'event', stage: 'decided', date: '2027-02-07', sectionId: null }),
        item({ id: 'open-opt', date: '2027-02-08', isUnscheduledWinner: true, sectionId: 'open' }),
        item({ id: 'booked', stage: 'booked', date: '2027-02-09' }),
        item({ id: 'booked-undated', stage: 'booked' }),
      ],
      new Set(['decided'])
    )
    expect(r.scheduled.map((i) => i.id)).toEqual(['ev', 'booked'])
    expect(r.notScheduled.map((i) => i.id)).toEqual(['booked-undated'])
  })

  it('a decided winner with no event is "not scheduled yet"; a losing option is hidden', () => {
    const r = selectDaysItems(
      [
        item({ id: 'win', sectionId: 'decided', isUnscheduledWinner: true, date: '2027-02-08' }),
        item({ id: 'lose', sectionId: 'decided' }),
      ],
      new Set(['decided'])
    )
    expect(r.notScheduled.map((i) => i.id)).toEqual(['win'])
    expect(r.scheduled).toHaveLength(0)
  })
})

import { groupQuestions as gq } from './questionsModel'
describe('booked options are never grouped under Closed (item 9)', () => {
  it('finished trip, legacy-booked option on an unstamped question', () => {
    const section = { id: 's', title: 'Stay', status: 'open', options: [{ id: 'a', title: 'Hotel', status: 'booked' }, { id: 'b', title: 'Hut', status: 'available' }] } as never
    const g = gq({ sections: [section], userId: 'u', votes: [], passes: [], participants: [], trip: { status: 'trip_completed', start_date: '2026-01-01', end_date: '2026-01-05' } as never })
    expect(g.closed).toHaveLength(0)
    expect(g.booked.length + g.decided.length).toBe(1)
  })
})

describe('selectMapItems', () => {
  const it0 = (over: Record<string, unknown>) => ({ idKind: 'option', sectionId: 's1', stage: 'proposal', isUnscheduledWinner: false, ...over }) as never
  const decided = new Set(['s1'])

  it('keeps events, options of open questions, the winner and booked options; drops the options that lost a decided question', () => {
    const event = it0({ id: 'e', idKind: 'event', sectionId: null })
    const loser = it0({ id: 'loser' })
    const winner = it0({ id: 'winner', stage: 'decided', isUnscheduledWinner: true })
    const booked = it0({ id: 'booked', stage: 'booked' })
    const open = it0({ id: 'open', sectionId: 's2' })
    expect(selectMapItems([event, loser, winner, booked, open], decided).map((i) => i.id)).toEqual(['e', 'winner', 'booked', 'open'])
  })
})

describe('questionStatusLine', () => {
  const line = (input: Parameters<typeof questionStatusLine>[0]) => {
    const { text, deadline } = questionStatusLine(input)
    return [text, deadline?.label].filter(Boolean).join(' · ')
  }
  const NOW = Date.parse('2027-01-07T12:00:00.000Z')
  const by = (iso: string, passed = false) => ({ iso, label: passed ? 'answer-by time has passed' : 'answer by Sat 9 Jan', passed })

  const card = (over: Partial<Parameters<typeof questionStatusLine>[0]['card']> = {}): Parameters<typeof questionStatusLine>[0]['card'] => ({
    stage: 'open',
    viewerState: 'needs_answer',
    counts: { answered: 5, total: 12, label: '5 of 12 answered' },
    deadline: null,
    decided: null,
    ownClosedLabel: null,
    ...over,
  })
  it('says how far along an open question is, and whether you have answered', () => {
    expect(line({ card: card(), needsAnswer: true })).toBe('5 of 12 answered')
    expect(line({ card: card() })).toBe('Not answered yet · 5 of 12 answered')
    expect(line({ card: card({ viewerState: 'answered', deadline: { iso: 'x', label: 'answer by Sat 9 Jan', passed: false } }) })).toBe('You’ve answered · 5 of 12 answered · answer by Sat 9 Jan')
  })
  it('names what was decided, and says when there is nothing to answer', () => {
    expect(line({ card: card({ stage: 'decided', decided: { optionId: 'o', title: 'Villa Shirakaba' } }) })).toBe('Villa Shirakaba')
    expect(line({ card: card({ stage: 'booked', ownClosedLabel: 'Answers closed' }) })).toBe('Answers closed')
    expect(line({ card: card({ stage: 'closed', counts: { answered: 0, total: 12, label: '' } }) })).toBe('Nobody answered')
    expect(line({ card: card({ viewerState: 'no_options' }), canManage: true })).toBe('No options yet. Add some so people can answer.')
  })

  it.each([
    ['five days left', by('2027-01-12T12:00:00.000Z'), true, 'muted'],
    ['two days left', by('2027-01-09T11:00:00.000Z'), true, 'warn'],
    ['passed', by('2027-01-06T12:00:00.000Z', true), true, 'danger'],
    ['two days left, not owed', by('2027-01-09T11:00:00.000Z'), false, 'muted'],
    ['passed, not owed', by('2027-01-06T12:00:00.000Z', true), false, 'muted'],
  ])('colours the answer-by part: %s', (_name, deadline, owes, tone) => {
    const viewerState = owes ? 'needs_answer' : 'answered'
    expect(questionStatusLine({ card: card({ viewerState, deadline }), needsAnswer: owes, now: NOW }).deadline).toEqual({ label: deadline.label, tone })
  })
})
