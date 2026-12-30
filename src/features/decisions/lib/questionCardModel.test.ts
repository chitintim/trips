import { describe, expect, it, afterAll, beforeAll, vi } from 'vitest'
import { buildQuestionCardModel, type CardInput } from './questionCardModel'
import { legacySkiRental, option, rankedStay, section, tripDates, vote } from './answerFixtures'

const NOW = new Date('2026-11-16T12:00:00Z')
// a deadline is worded for the reader's clock: here, somebody on the trip's own
beforeAll(() => { vi.stubEnv('TZ', 'Europe/London') })
afterAll(() => { vi.unstubAllEnvs() })
const trip = { status: 'booking_details' as const, start_date: '2027-02-06', end_date: '2027-02-13' }
const people = ['sam', 'tim', 'amy', 'bo'].map((id) => ({ user_id: id, active: true, confirmation_status: 'confirmed' }))

function card(over: Partial<CardInput> & { section: CardInput['section'] }) {
  return buildQuestionCardModel({ userId: 'sam', votes: [], passes: [], participants: people, trip, now: NOW, ...over })
}

describe('QuestionCard model: four states', () => {
  it('Open, needs your answer: warning chip, expanded, count and deadline in the subtitle', () => {
    const m = card({ section: { ...rankedStay, vote_deadline: '2026-11-21T12:00:00Z' }, votes: [vote('v1', 'o-granvia', 'tim', 1)] })
    expect(m.stage).toBe('open')
    expect(m.chip).toEqual({ label: 'Needs your answer', tone: 'warning' })
    expect(m.defaultExpanded).toBe(true)
    // the trip's clock (London in November = UTC); the zone is named only when the device's clock differs
    expect(m.subtitle).toMatch(/^Group choice · Rank your top choices · 1 of 4 answered · answer by Sat 21 Nov, 12:00$/)
    expect(m.strip?.map((s) => [s.key, s.state])).toEqual([['open', 'current'], ['decided', 'todo'], ['booked', 'todo']])
    expect(m.answersClosed).toBe(false)
  })

  it('Open, answered: success chip, collapsed', () => {
    const m = card({ section: tripDates, votes: [vote('v1', 'd-aug1', 'sam')] })
    expect(m.chip).toEqual({ label: 'Answered', tone: 'success' })
    expect(m.defaultExpanded).toBe(false)
    expect(m.counts).toEqual({ answered: 1, total: 4, label: '1 of 4 answered' })
  })

  it('a pass counts as answered on the chip and in "N of M"', () => {
    const m = card({ section: rankedStay, passes: [{ section_id: 's-stay', user_id: 'sam', kind: 'no_preference' }] })
    expect(m.chip?.label).toBe('Answered')
    expect(m.counts.answered).toBe(1)
  })

  it('Decided: chip, winner, strip at step 2, answers closed', () => {
    const decided = { ...rankedStay, status: 'completed', metadata: { decided_option_id: 'o-granvia' } }
    const m = card({ section: decided, votes: [vote('v1', 'o-airbnb', 'sam', 1)] })
    expect(m.stage).toBe('decided')
    expect(m.chip).toEqual({ label: 'Decided', tone: 'success' })
    expect(m.decided).toEqual({ optionId: 'o-granvia', title: 'Hotel Granvia' })
    expect(m.strip?.map((s) => s.state)).toEqual(['done', 'current', 'todo'])
    expect(m.answersClosed).toBe(true)
    expect(m.deadline).toBeNull()
    expect(m.defaultExpanded).toBe(false)
    expect(m.subtitle).toBe('Group choice · 1 of 4 answered')
  })

  it('Decided with nobody having answered (legacy): no "0 of 4 answered"', () => {
    const decided = { ...rankedStay, status: 'completed', metadata: { decided_option_id: 'o-granvia' } }
    const m = card({ section: decided, votes: [] })
    expect(m.subtitle).toBe('Group choice')
    expect(m.counts.label).toBe('')
  })

  it('Booked: a live booking on the decided option', () => {
    const decided = { ...rankedStay, status: 'completed', metadata: { decided_option_id: 'o-granvia' } }
    const m = card({ section: decided, bookedOptionIds: new Set(['o-granvia']) })
    expect(m.stage).toBe('booked')
    expect(m.chip).toEqual({ label: 'Booked', tone: 'success' })
    expect(m.strip?.map((s) => s.state)).toEqual(['done', 'done', 'current'])
  })

  it('a booking on a non-winning option does not make the card Booked', () => {
    const decided = { ...rankedStay, status: 'completed', metadata: { decided_option_id: 'o-granvia' } }
    expect(card({ section: decided, bookedOptionIds: new Set(['o-ryokan']) }).stage).toBe('decided')
  })

  it('legacy: a booked option on a never-stamped open question shows Booked with that option', () => {
    const legacy = section('s-acc', { title: 'Accommodation', options: [option('a', 'Chalet', { status: 'booked' }), option('b', 'Hotel')] })
    const m = card({ section: legacy })
    expect(m.stage).toBe('booked')
    expect(m.decided).toEqual({ optionId: 'a', title: 'Chalet' })
    expect(m.answersClosed).toBe(true)
  })

  it('Finished trip, never decided: muted, no chip, no strip, no controls', () => {
    const m = card({ section: rankedStay, trip: { ...trip, status: 'trip_completed' } })
    expect(m).toMatchObject({ stage: 'closed', muted: true, chip: null, strip: null, closedNote: 'Closed with no answer', answersClosed: true })
  })

  it('someone who is not coming gets no chip', () => {
    const out = [...people.slice(1), { user_id: 'sam', active: true, confirmation_status: 'declined' }]
    const m = card({ section: rankedStay, participants: out })
    expect(m.chip).toBeNull()
    expect(m.counts.total).toBe(3)
  })

  it('past deadline: the subtitle says so and the card is still Open (answers are still accepted)', () => {
    const m = card({ section: { ...tripDates, vote_deadline: '2026-11-01T12:00:00Z' } })
    expect(m.stage).toBe('open')
    expect(m.deadline).toMatchObject({ label: 'answer-by time has passed', passed: true })
  })

  describe('automatic decision note', () => {
    const on = { ...trip, chase_settings: { enabled: true } }
    const future = '2026-11-21T12:00:00Z'
    it('says when it decides and how many answers it needs (half of four people = 2)', () => {
      const m = card({ section: { ...rankedStay, vote_deadline: future }, trip: on })
      expect(m.autoDecideNote).toMatch(/^Decides automatically on Sat 21 Nov, 12:00 if there's a clear leader and at least 2 people have answered\.$/)
    })
    it('is measured against the same people as "N of M answered": somebody still to reply to the invitation is in neither', () => {
      const invited = [...people, ...['ivy', 'jo', 'kit', 'lee', 'mo', 'nat'].map((id) => ({ user_id: id, active: true, confirmation_status: 'pending' }))]
      const votes = ['sam', 'tim', 'amy', 'bo'].map((u, i) => vote(`v${i}`, 'o-granvia', u, 1))
      const m = card({ section: { ...rankedStay, vote_deadline: future }, participants: invited, votes, trip: { ...on, confirmation_enabled: true } })
      expect(m.counts.label).toBe('4 of 4 answered')
      expect(m.autoDecideNote).toContain('at least 2 people have answered')
      // replies off: all ten are asked, so half of ten
      expect(card({ section: { ...rankedStay, vote_deadline: future }, participants: invited, votes, trip: on }).autoDecideNote).toContain('at least 5 people have answered')
    })
    const note = (n: number, extra: Partial<CardInput> = {}, quorum: number | null = null) =>
      card({ section: { ...rankedStay, vote_deadline: future, quorum }, participants: people.slice(0, n), trip: on, ...extra }).autoDecideNote
    const decides = (needed: string) => `Decides automatically on Sat 21 Nov, 12:00 if there's a clear leader and at least ${needed} answered.`
    const nobody = people.map((p) => ({ ...p, confirmation_status: 'pending' }))
    const replies = { ...on, confirmation_enabled: true }

    it('two asked need two answers', () => {
      expect(note(2)).toBe(decides('2 people have'))
    })
    it('one asked: it waits, and says so even once that person has answered', () => {
      const m = card({ section: { ...rankedStay, vote_deadline: future }, participants: people.slice(0, 1), trip: on, votes: [vote('v1', 'o-granvia', 'sam', 1)] })
      expect(m.counts.label).toBe('1 of 1 answered')
      expect(m.autoDecideNote).toBe("Won't decide automatically yet: at least 2 people must answer, and only 1 person is being asked so far.")
    })
    it('nobody asked', () => {
      expect(note(4, { participants: nobody, trip: replies })).toBe("Won't decide automatically yet: at least 2 people must answer, and nobody is being asked so far.")
      expect(note(4, { participants: nobody, trip: replies }, 1)).toBe("Won't decide automatically yet: at least 1 person must answer, and nobody is being asked so far.")
    })
    it('a typed 1 with one person asked decides', () => {
      expect(note(1, {}, 1)).toBe(decides('1 person has'))
    })
    it('says so when it needs more answers than there are people being asked', () => {
      expect(note(4, {}, 5)).toBe("Won't decide automatically yet: at least 5 people must answer, and only 4 people are being asked so far.")
    })
    it('uses the question\'s own quorum', () => {
      const m = card({ section: { ...rankedStay, vote_deadline: future, quorum: 3 }, trip: on })
      expect(m.autoDecideNote).toContain('at least 3 people have answered')
      expect(card({ section: { ...rankedStay, vote_deadline: future, quorum: 1 }, trip: on }).autoDecideNote).toContain('at least 1 person has answered')
    })
    it('counts only people who are still in when it works out the half', () => {
      const m = card({ section: { ...rankedStay, vote_deadline: future }, trip: on, participants: [...people, { user_id: 'x', active: true, confirmation_status: 'declined' }, { user_id: 'y', active: false, confirmation_status: 'confirmed' }] })
      expect(m.autoDecideNote).toContain('at least 2 people')
    })
    it('is silent on the dates question (an organiser decides that one)', () => {
      expect(card({ section: { ...tripDates, vote_deadline: future }, trip: on }).autoDecideNote).toBeNull()
    })
    it('is silent when chase is off, auto-decide is switched off, there is no deadline or it has passed', () => {
      expect(card({ section: { ...rankedStay, vote_deadline: future }, trip }).autoDecideNote).toBeNull()
      expect(card({ section: { ...rankedStay, vote_deadline: future }, trip: { ...trip, chase_settings: { enabled: true, auto_decide: false } } }).autoDecideNote).toBeNull()
      expect(card({ section: { ...rankedStay, vote_deadline: null }, trip: on }).autoDecideNote).toBeNull()
      expect(card({ section: { ...rankedStay, vote_deadline: '2026-11-01T12:00:00Z' }, trip: on }).autoDecideNote).toBeNull()
    })
  })
})

describe('QuestionCard model: own choice', () => {
  it('open own choice speaks "done" and "Choose your own"', () => {
    const m = card({ section: legacySkiRental('tim') })
    expect(m.shape).toBe('own')
    expect(m.chip?.label).toBe('Needs your answer')
    expect(m.subtitle).toBe('Own choice · Choose your own · 1 of 4 done')
  })
  it('with the passes table unavailable, a no-deadline own choice is not owed (no chip, collapsed)', () => {
    const m = card({ section: legacySkiRental('tim'), passes: undefined })
    expect(m.chip).toBeNull()
    expect(m.defaultExpanded).toBe(false)
  })
  it('a closed own choice says "Answers closed" and has no winner', () => {
    const m = card({ section: { ...legacySkiRental('tim'), status: 'completed' } })
    expect(m.stage).toBe('decided')
    expect(m.decided).toBeNull()
    expect(m.ownClosedLabel).toBe('Answers closed')
  })
  it('"None for me" counts as done', () => {
    const m = card({ section: legacySkiRental('tim'), passes: [{ section_id: 's-ski', user_id: 'sam', kind: 'none_for_me' }] })
    expect(m.chip?.label).toBe('Answered')
    expect(m.counts.answered).toBe(2)
  })
})

describe('QuestionCard model: the Ideas question', () => {
  // Add > An idea saved the idea but the card stayed closed behind "Change my answer", so no idea could be seen or liked.
  const ideas = (options: ReturnType<typeof option>[]) => section('s-ideas', { title: 'Ideas', voting_method: 'approval', metadata: { decision_shape: 'vote', ideas_bucket: true }, options })

  it('shows its list from the start, with no "Needs your answer"', () => {
    const m = card({ section: ideas([option('i1', 'Night skiing')]) })
    expect([m.defaultExpanded, m.chip]).toEqual([true, null])
  })

  it('stays open after this person has liked one', () => {
    const m = card({ section: ideas([option('i1', 'Night skiing')]), votes: [vote('v1', 'i1', 'sam')] })
    expect(m.defaultExpanded).toBe(true)
  })
})
