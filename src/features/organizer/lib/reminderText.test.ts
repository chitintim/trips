import { describe, expect, it } from 'vitest'
import { everybodyMessage, reminderMessage } from './reminderText'
import { remindedToday } from './reminded'
import type { Blocker } from './blockers'

const ctx = { firstName: 'Priya', tripName: 'Japow 2027', tripId: 't', today: '2027-01-10', zone: 'Europe/London', origin: 'https://app.example.test' }
const thing = (over: Partial<Blocker>): Blocker => ({ kind: 'task', userId: 'p', label: 'Thing', nudgeType: null, todoKind: 'task', ...over })
const answer = (q: string, id: string) => thing({ kind: 'unvoted_poll', todoKind: 'answer', label: q, entityId: id, link: `?open=question:${id}` })
const things = [
  answer('Where to stay', 'q1'),
  thing({ kind: 'travel_details', todoKind: 'travel', label: 'Add your flights or travel times', deadline: '2027-02-01' }),
  answer('Which day to ski', 'q2'),
  thing({ label: 'Your passport number for the villa', deadline: '2027-01-07' }),
  answer('Dinner on Friday', 'q3'),
]

describe('reminderMessage', () => {
  it('lists at most four lines, late first, the answers as one, and counts the rest', () => {
    const more = ['Bring: skis', 'Book your lesson', 'Send your shoe size', 'Say your dinner choice', 'Print the voucher', 'Pack a torch'].map((label) => thing({ label, deadline: '2027-03-01' }))
    expect(reminderMessage([...things, ...more], ctx)).toBe(
      [
        'Hi Priya, a few things for Japow 2027 when you have five minutes:',
        '• Your passport number for the villa (3 days late)',
        '• When you arrive',
        '• Bring: skis',
        '• Book your lesson',
        'and 7 more here: https://app.example.test/t?open=todos',
      ].join('\n')
    )
    expect(reminderMessage(things, ctx)).toBe(
      [
        'Hi Priya, a few things for Japow 2027 when you have five minutes:',
        '• Your passport number for the villa (3 days late)',
        '• When you arrive',
        '• Answer 3 questions',
        'All here: https://app.example.test/t?open=todos',
      ].join('\n')
    )
  })

  it('one thing is one sentence with its own link', () => {
    expect(reminderMessage([answer('Where to stay', 'q1')], ctx)).toBe(
      'Hi Priya, one thing for Japow 2027 when you have five minutes: Answer: Where to stay. https://app.example.test/t?open=question:q1'
    )
    // as the question's own sheet hands it over: no link, the label already says "Answer:"
    expect(reminderMessage([thing({ kind: 'unvoted_poll', todoKind: undefined, label: 'Answer: Where to stay', entityId: 'q1' })], ctx)).toContain('minutes: Answer: Where to stay. https://app.example.test/t?open=question:q1')
  })

  it('never says an amount of money or an id', () => {
    const text = reminderMessage(
      [
        thing({ kind: 'unconfirmed_settlement', todoKind: 'pay', label: 'Pay Tom £20' }),
        thing({ kind: 'unconfirmed_settlement', todoKind: 'confirm_payment', label: 'Confirm Elif paid you ¥1,200' }),
        thing({ kind: 'unclaimed_items', todoKind: 'claim', label: 'Say what you had on Izakaya (£40.00)' }),
        thing({ label: 'Pay the deposit EUR 50 3f0c2b4a-1111-4222-8333-444455556666' }),
      ],
      ctx
    )
    expect(text).not.toMatch(/[£¥€]|EUR 50|3f0c2b4a|Everyone/)
    expect(text).toContain('• Say what you had on Izakaya\n')
  })
})

describe('everybodyMessage', () => {
  it('names who it is waiting on and links the thing', () => {
    expect(everybodyMessage(['Priya', 'Elif', 'Tom'], 'Your insurance details', '?open=todo:a1', ctx)).toBe(
      'Still waiting on Priya, Elif and Tom for: your insurance details. https://app.example.test/t?open=todo:a1'
    )
  })
})

describe('remindedToday', () => {
  it('counts only reminders written today', () => {
    const row = (created_at: string, id: string) => ({ verb: 'nudge_drafted', actor: 'o', entity: { type: 'user', id }, created_at })
    const found = remindedToday([row('2027-01-10T12:00:00', 'a'), row('2027-01-09T12:00:00', 'b')], '2027-01-10')
    expect([...found]).toEqual([['a', { by: 'o' }]])
  })
})
