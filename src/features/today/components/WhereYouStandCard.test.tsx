// @vitest-environment happy-dom
/** A money step has its own card (142 section 6.1 row 7): payments, receipts and debts are not inside "You're going". */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { WhereYouStandCard } from './WhereYouStandCard'
import { todoMeta } from '../lib/todoRows'
import type { NextThing } from '../lib/whereYouStand'

afterEach(cleanup)

const draw = (next: NextThing) => render(<WhereYouStandCard standing="You're going" next={next} loading={false} filled onAct={() => {}} onDeclineOffer={() => {}} />).container
const cards = (root: HTMLElement) => [...root.querySelectorAll('[data-testid="where-you-stand"] > *, [data-testid="where-you-stand"] > div > *')].filter((el) => el.className.includes('rounded-card'))

describe('where you stand', () => {
  it.each(['confirm', 'respond', 'pay', 'claim'] as const)('a %s step is a second card, headed by its own title', (kind) => {
    const root = draw({ kind, title: 'Pay Sam £10', button: 'Pay', ids: [] })
    expect(cards(root)).toHaveLength(2)
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(["You're going", 'Pay Sam £10'])
    expect(cards(root)[0].textContent).toBe("You're going")
    expect(cards(root)[1].querySelector('button')!.textContent).toBe('Pay')
  })

  it.each(['questions', 'travel', 'offer'] as const)('%s stays inside the one card', (kind) => {
    expect(cards(draw({ kind, title: 'Something', button: 'Open', ids: [] }))).toHaveLength(1)
  })
})

describe('a receipt on a to-do (walk C5)', () => {
  it('is named once: the second line leaves out what the title holds', () => {
    expect(todoMeta({ kind: 'claim', title: 'Say what you had on Lunch at the hut (£12)', subtitle: 'Lunch at the hut · Reply by Mon 11 Jan', overdue: false, due: null })).toBe('Reply by Mon 11 Jan')
  })
})
