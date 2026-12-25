import { describe, expect, it } from 'vitest'
import { groupMessage, reminderMessage } from './reminderText'
import { remindedToday } from './reminded'
import type { Blocker } from './blockers'
import type { TodoKind } from '../../../lib/todos/types'

const ctx = { firstName: 'Priya', tripName: 'Japow 2027', tripId: 't', today: '2027-01-10', zone: 'Europe/London', origin: 'https://app.example.test', onlyThing: true }
const link = 'https://app.example.test/t'
const thing = (over: Partial<Blocker>): Blocker => ({ kind: 'task', userId: 'p', label: 'Thing', nudgeType: null, todoKind: 'task', ...over })
const rsvp = (deadline?: string) => thing({ kind: 'pending_rsvp', todoKind: 'rsvp', label: 'Are you coming to Japow 2027?', deadline })
const answer = (q: string, id: string, deadline?: string) => thing({ kind: 'unvoted_poll', todoKind: 'answer', label: q, entityId: id, link: `?open=question:${id}`, deadline })
const travel = thing({ kind: 'travel_details', todoKind: 'travel', label: 'Add your flights or travel times' })

describe('the reminder to one person', () => {
  it('P1: one thing, with a day still ahead, and the link alone on the last line', () => {
    expect(reminderMessage([rsvp('2027-01-12')], ctx)).toBe(`Hi Priya, there's one thing left for Japow 2027, when you have a minute: say if you’re coming by Tue 12 Jan.\n${link}`)
  })

  it('P1: a day that has gone by is not mentioned', () => {
    const text = reminderMessage([rsvp('2027-01-07')], ctx)
    expect(text).toBe(`Hi Priya, there's one thing left for Japow 2027, when you have a minute: say if you’re coming.\n${link}`)
  })

  it('P2: one private thing is not repeated', () => {
    expect(reminderMessage([thing({ label: 'Add your passport number', deadline: '2027-01-12' })], ctx)).toBe(
      `Hi Priya, there's one thing left on your list for Japow 2027, when you have a minute. It's a personal one, so it's best done in the app rather than here.\n${link}`
    )
  })

  it('P2: a saved code in a title is private', () => {
    expect(reminderMessage([thing({ label: 'Try the gate with BLUEFIN' })], { ...ctx, secrets: ['BLUEFIN'] })).toContain('personal one')
  })

  it('P3 and P5: several, days still ahead first and soonest first, the private ones one bullet at the end', () => {
    const things = [
      travel,
      answer('Where to stay', 'q1'),
      thing({ label: 'Your passport number for the villa', deadline: '2027-01-07' }),
      answer('Which day to ski', 'q2'),
      answer('Dinner on Friday', 'q3'),
      rsvp('2027-01-11'),
    ]
    expect(reminderMessage(things, ctx)).toBe(
      [
        'Hi Priya, a few things left for Japow 2027, when you have a minute:',
        '• Say if you’re coming by Mon 11 Jan',
        '• Add when you arrive and leave',
        '• Answer 3 questions',
        '• One thing that\'s best done in the app',
        "They're all on your list here:",
        link,
      ].join('\n')
    )
  })

  it('P4: more than four, the rest counted in a last bullet', () => {
    const things = ['Bring: skis', 'Book your lesson', 'Send your shoe size', 'Say your dinner choice', 'Print the voucher', 'Pack a torch', 'Bring a hat', 'Bring gloves', 'Bring socks', 'Bring a map'].map((label) => thing({ label }))
    const lines = reminderMessage(things, ctx).split('\n')
    expect(lines.filter((l) => l.startsWith('• '))).toHaveLength(5)
    expect(lines[lines.length - 3]).toBe('• and 6 more')
    expect(lines[lines.length - 2]).toBe("They're all on your list here:")
    expect(lines[lines.length - 1]).toBe(link)
  })

  it('P5: two private things', () => {
    expect(reminderMessage([thing({ label: 'Your passport' }), thing({ label: 'Your insurance policy' })], ctx)).toContain('• 2 things that are best done in the app\n')
  })

  it.each<[Partial<Blocker>, string]>([
    [{ kind: 'expiring_waitlist_offer', todoKind: 'waitlist_offer', label: 'A spot opened up on Japow' }, "say if you'd like the free place"],
    [{ kind: 'travel_details', todoKind: 'travel' }, 'add when you arrive and leave'],
    [{ kind: 'unconfirmed_settlement', todoKind: 'pay', label: 'Pay Tom £20' }, 'settle up your part'],
    [{ kind: 'unconfirmed_settlement', todoKind: 'confirm_payment', label: 'Confirm Elif paid you ¥1,200' }, 'say if a payment to you has arrived'],
    [{ kind: 'unconfirmed_settlement', todoKind: 'respond_payment', label: "Elif says your £5 hasn't arrived" }, "look at a payment that hasn't arrived"],
    [{ kind: 'unconfirmed_settlement', todoKind: undefined, label: 'Something with Elif' }, 'look at a payment'],
    [{ kind: 'unvoted_poll', todoKind: 'answer', label: 'Where shall we stay?' }, 'answer "Where shall we stay?"'],
    [{ kind: 'unvoted_poll', todoKind: undefined, label: 'Answer: Where to stay' }, 'answer "Where to stay"'],
    [{ kind: 'unclaimed_items', todoKind: 'claim', label: 'Say what you had on Dinner at Kumo (£40.00)' }, 'pick what you had on Dinner at Kumo'],
  ])('P7 to P14: %o', (over, words) => {
    expect(reminderMessage([thing(over)], ctx)).toBe(`Hi Priya, there's one thing left for Japow 2027, when you have a minute: ${words}.\n${link}`)
  })

  it('P14: the person who put them down is not named', () => {
    const put = thing({ kind: 'unclaimed_items', todoKind: 'claim', label: 'Check what Olivia put you down for — £12.00', entityId: 'e1' })
    expect(reminderMessage([put], { ...ctx, receiptNames: new Map([['e1', 'Dinner at Kumo']]) })).toBe(
      `Hi Priya, there's one thing left for Japow 2027, when you have a minute: pick what you had on Dinner at Kumo.\n${link}`
    )
  })
})

/** Every kind of thing through every message: nobody else is named, nothing is called late, no amount, no `?open=`, and the link ends it. */
describe('every message', () => {
  const kinds: Blocker[] = [
    rsvp('2027-01-01'),
    thing({ kind: 'expiring_waitlist_offer', todoKind: 'waitlist_offer', label: 'A spot opened up', deadline: '2027-01-01' }),
    travel,
    thing({ kind: 'unconfirmed_settlement', todoKind: 'pay', label: 'Settle up: you owe £20.00', deadline: '2027-01-01' }),
    thing({ kind: 'unconfirmed_settlement', todoKind: 'confirm_payment', label: 'Confirm Elif paid you £20.00' }),
    thing({ kind: 'unconfirmed_settlement', todoKind: 'respond_payment', label: "Elif says your £20.00 hasn't arrived — 4 days" }),
    answer('Where shall we stay?', 'q1', '2027-01-01'),
    thing({ label: 'Book your ski hire (£30)', deadline: '2027-01-01' }),
    thing({ kind: 'unclaimed_items', todoKind: 'claim', label: 'Say what you had on Izakaya (£40.00)' }),
    thing({ kind: 'unclaimed_items', todoKind: 'claim', label: 'Check what Olivia put you down for — £12.00' }),
    thing({ label: 'Add your passport number' }),
  ]
  const clean = (text: string) => {
    expect(text).not.toMatch(/Elif|Olivia|Tom\b/)
    expect(text).not.toMatch(/\blate\b|overdue/i)
    expect(text).not.toMatch(/[£$€¥]\s?\d/)
    expect(text).not.toContain('?open=')
    expect(text.split('\n').slice(-1)[0]).toBe(link)
  }
  it('to one person, one thing and all of them', () => {
    for (const b of kinds) clean(reminderMessage([b], ctx))
    clean(reminderMessage(kinds, ctx))
  })
  it('to the group', () => {
    for (const b of kinds) {
      for (const repliesOn of [true, false]) {
        const text = groupMessage({ kind: b.todoKind!, title: b.label }, { ...ctx, repliesOn })
        if (text !== null) clean(text)
      }
    }
  })
})

describe('the message to the group', () => {
  const say = (kind: TodoKind, title: string, repliesOn = true) => groupMessage({ kind, title }, { ...ctx, repliesOn })
  const own = "Your own list is in the app, so you can see if there's anything left for you."
  const going = (ask: string) => `Hi all, if you're coming to Japow 2027 and haven't already, could you ${ask} when you get a minute? ${own}\n${link}`
  const anybody = (ask: string) => `Hi all, if you haven't already, could you ${ask} for Japow 2027 when you get a minute? ${own}\n${link}`

  it('P19 and P20 with P21 to P28', () => {
    expect(say('rsvp', 'Are you coming to Japow 2027?')).toBe(`Hi all, if you haven't already, could you say if you're coming to Japow 2027 when you get a minute? ${own}\n${link}`)
    expect(say('answer', 'Where shall we stay?')).toBe(anybody('answer "Where shall we stay?"'))
    expect(say('travel', 'Add your flights or travel times')).toBe(going('add when you arrive and leave'))
    expect(say('travel', 'Add your flights or travel times', false)).toBe(anybody('add when you arrive and leave'))
    expect(say('task', 'Book your ski hire')).toBe(going('have a look at this one: Book your ski hire'))
    expect(say('pay', 'Settle up: you owe £5')).toBe(anybody("settle up what's left"))
    expect(say('confirm_payment', 'Confirm Tom paid you £5')).toBe(anybody('check if a payment to you has arrived'))
    expect(say('claim', 'Say what you had on Dinner at Kumo (£40.00)')).toBe(anybody('pick what you had on Dinner at Kumo'))
  })
  it('P25: a private title is never repeated', () => {
    expect(say('task', 'Add your passport number')).toBe(
      `Hi all, if you're coming to Japow 2027 and haven't already, could you have a look at your list when you get a minute? There's one thing on it that's best done in the app rather than here.\n${link}`
    )
  })
  it('is not offered for what is one person’s business', () => {
    for (const k of ['respond_payment', 'waitlist_offer', 'org_decide', 'org_tie', 'org_book', 'org_setup'] as TodoKind[]) expect(say(k, 'x')).toBeNull()
  })
})

describe('remindedToday', () => {
  it('counts only reminders written today', () => {
    const row = (created_at: string, id: string) => ({ verb: 'nudge_drafted', actor: 'o', entity: { type: 'user', id }, created_at })
    const found = remindedToday([row('2027-01-10T12:00:00', 'a'), row('2027-01-09T12:00:00', 'b')], '2027-01-10')
    expect([...found]).toEqual([['a', { by: 'o' }]])
  })
})
