import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Todo, TodoKind } from '../../../lib/todos/types'
import { nextThing, ordinal, remindersReach, standingLine, type NextInput, type StandingInput } from './whereYouStand'

const at = new Date('2027-01-08T09:30:00Z')
const base: StandingInput = { trackingOn: true, status: 'confirmed', waitlistPosition: null, offerEndsAt: null, tripZone: 'Europe/London', now: at }
const todo = (kind: TodoKind, id = kind as string, extra: Partial<Todo> = {}) =>
  ({ id: `${kind}:${id}`, kind, group: 'personal', title: `${kind} ${id}`, subtitle: null, overdue: false, link: `?open=${kind}:${id}`, actionLabel: 'Go', ...extra }) as Todo
const none: NextInput = { todos: [], offer: false, justJoined: false, daysToStart: 60, organiser: null, willEmail: false }
const kind = (input: Partial<NextInput>) => nextThing({ ...none, ...input }).kind

// a deadline is worded for the reader's clock: here, somebody on the trip's own
beforeAll(() => { vi.stubEnv('TZ', 'Europe/London') })
afterAll(() => { vi.unstubAllEnvs() })

describe('line 1: how you stand', () => {
  it.each<[Partial<StandingInput>, string | null]>([
    [{}, "You're going"],
    [{ status: 'interested' }, "You're not sure yet"],
    [{ status: 'conditional' }, "You're not sure yet"],
    [{ status: 'declined' }, "You're not going"],
    [{ status: 'waitlist', waitlistPosition: 2 }, "You're 2nd on the waitlist"],
    [{ status: 'pending' }, null],
    [{ trackingOn: false }, null],
    [{ status: 'waitlist', offerEndsAt: '2027-01-23T14:00:00Z' }, "There's a place for you until Sat 23 Jan, 14:00"],
  ])('%o', (input, words) => expect(standingLine({ ...base, ...input })).toBe(words))

  it("gives the reader's own time first when their clock differs", () => {
    vi.stubEnv('TZ', 'Asia/Hong_Kong')
    expect(standingLine({ ...base, status: 'waitlist', offerEndsAt: '2027-01-23T14:00:00Z' })).toBe("There's a place for you until Sat 23 Jan, 22:00 your time (14:00 in the UK)")
    vi.stubEnv('TZ', 'Europe/London')
  })

  it('counts in words people use', () => expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']))
})

describe('line 2: the next thing', () => {
  const all = [todo('rsvp'), todo('task', 'late', { overdue: true, link: '?open=todo:late' }), todo('claim'), todo('answer', 'a'), todo('pay'), todo('confirm_payment'), todo('travel'), todo('waitlist_offer')]

  it('takes the first that applies, in order', () => {
    expect(kind({ todos: all, offer: true, daysToStart: 10 })).toBe('offer')
    let left = all.filter((t) => t.kind !== 'waitlist_offer')
    for (const [expected, taken] of [['confirm', 'confirm_payment'], ['pay', 'pay'], ['questions', 'answer'], ['claim', 'claim'], ['overdue', 'task'], ['travel', 'travel'], ['reply', 'rsvp']] as const) {
      expect(kind({ todos: left, daysToStart: 10 })).toBe(expected)
      left = left.filter((t) => t.kind !== taken)
    }
    expect(kind({ todos: left })).toBe('nothing')
  })

  it('a payment to confirm has the engine\'s own button word (147 HP 2)', () => {
    for (const actionLabel of ['Answer', 'Look']) expect(nextThing({ ...none, todos: [todo('confirm_payment', 'p', { actionLabel })] }).button).toBe(actionLabel)
  })

  it('names every question it stands for, with the time', () => {
    const next = nextThing({ ...none, todos: [todo('answer', 'a'), todo('answer', 'b'), todo('answer', 'c')] })
    expect(next).toMatchObject({ button: 'Answer 3 questions', meta: 'About 2 minutes', link: '?open=answer-all', ids: ['answer:a', 'answer:b', 'answer:c'] })
  })

  it('asks for travel only within 30 days, and leaves organiser jobs and the payer’s receipts alone', () => {
    expect(kind({ todos: [todo('travel')], daysToStart: 31 })).toBe('nothing')
    expect(kind({ todos: [todo('travel')], daysToStart: 30 })).toBe('travel')
    expect(kind({ todos: [todo('claim', 'x:payer'), todo('org_book', 'o', { group: 'organiser' })] })).toBe('nothing')
  })

  it('never says nothing needs you over a to-do that is still listed', () => {
    const everyone = todo('task', 'passports', { subtitle: 'Everyone · due Fri 5 Mar' })
    for (const todos of [[everyone], [todo('travel')], [todo('claim', 'x:payer')]]) {
      expect(nextThing({ ...none, todos, willEmail: true })).toEqual({ kind: 'nothing', title: 'Nothing is late.', meta: 'Your to-do is below.', ids: [] })
    }
    expect(nextThing({ ...none, todos: [everyone, todo('task', 'kit')] }).meta).toBe('Your 2 to-dos are below.')
    // Somebody else's list is not theirs.
    expect(nextThing({ ...none, todos: [todo('org_book', 'o', { group: 'organiser' })] }).title).toBe('Nothing needs you right now.')
    // A late one is the card's own step.
    expect(nextThing({ ...none, todos: [{ ...everyone, overdue: true }] }).kind).toBe('overdue')
  })

  it('shows the organiser’s job only with nothing of their own to do', () => {
    const organiser = { id: 'cancel:b', title: 'Villa: free cancellation ends', button: 'Open bookings' }
    expect(kind({ organiser })).toBe('organiser')
    expect(kind({ organiser, todos: [todo('pay')] })).toBe('pay')
  })

  it('after "I\'m in", asks for travel next', () => {
    expect(nextThing({ ...none, justJoined: true, todos: [todo('answer'), todo('travel')] })).toMatchObject({ title: "You're in. Next: add when you arrive.", ids: ['travel:travel'] })
  })

  it('promises an email only where one would be sent', () => {
    expect(nextThing(none).meta).toBeUndefined()
    expect(nextThing({ ...none, willEmail: true }).meta).toBe("We'll email you if that changes.")
    expect(remindersReach({ enabled: true, paused: false }, { reminders_muted: false }, true)).toBe(true)
    expect(remindersReach({ enabled: false, paused: false }, {}, true)).toBe(false)
    expect(remindersReach({ enabled: true, paused: true }, {}, true)).toBe(false)
    expect(remindersReach({ enabled: true, paused: false }, { reminders_muted: true }, true)).toBe(false)
    expect(remindersReach({ enabled: true, paused: false }, {}, false)).toBe(false)
  })
})
