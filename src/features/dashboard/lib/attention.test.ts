import { describe, expect, it } from 'vitest'
import { attentionLine } from './attention'

describe('the line under "Needs you"', () => {
  it('says nothing when the database does not say what', () => {
    expect(attentionLine(undefined)).toBe('')
    expect(attentionLine([])).toBe('')
    expect(attentionLine([{ kind: 'pay', n: 0 }])).toBe('')
  })

  it('names at most two, most urgent first, whatever order they come in, and counts the rest', () => {
    expect(attentionLine([{ kind: 'todos', n: 2 }, { kind: 'offer', n: 1 }])).toBe('A place is offered to you · 2 overdue to-dos')
    expect(
      attentionLine([
        { kind: 'offer_place', n: 1 },
        { kind: 'receipts', n: 4 },
        { kind: 'questions', n: 3 },
        { kind: 'pay', n: 1 },
        { kind: 'reply', n: 1 },
      ])
    ).toBe("Say if you're coming · 1 payment to make · and 3 more")
  })

  it.each([
    ['confirm_payment', 1, 'Confirm a payment'],
    ['confirm_payment', 2, 'Confirm 2 payments'],
    ['respond_payment', 1, 'Answer about a payment'],
    ['respond_payment', 2, 'Answer about 2 payments'],
    ['questions', 1, 'Answer 1 question'],
    ['receipts', 2, 'Say what you had'],
    ['offer_place', 1, 'Offer a free place'],
    ['todos', 1, '1 overdue to-do'],
  ] as const)('%s of %i reads "%s"', (kind, n, words) => {
    expect(attentionLine([{ kind, n }])).toBe(words)
  })
})
