// @vitest-environment happy-dom
/** Money on Today (141 section 4.1, T1 to T3): the amount is in the title, with who it goes to; under it the why line only, then what to do. */
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MoneyNowSection, SettleStatusCard } from './SettleStatusCard'
import type { MoneyPosition } from '../lib/useMoneyPosition'

const payees = vi.hoisted(() => ({ names: [] as string[] }))
import { PERMIT } from '../../../test/payPermit'
vi.mock('../lib/usePayees', () => ({ usePayees: () => payees.names }))
const holding = vi.hoisted(() => ({ held: false, unread: null as null | { pending: boolean; carriedFailed: boolean }, retry: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useHeld', () => {
  const unread = () => holding.unread && { known: false, retry: holding.retry, ...holding.unread }
  return { useMoneyRead: () => unread() ?? { known: true } }
})
afterEach(() => {
  cleanup()
  payees.names = []
  holding.held = false
  holding.unread = null
})

const trip = { id: 't', settlement_snapshot: {}, settlement_snapshot_at: '2027-02-01T10:00:00Z' } as never
const position = (over: Partial<MoneyPosition>) =>
  ({ gate: holding.held ? { kind: 'held', senders: ['priya'], disputed: false } : PERMIT, hold: null, view: { square: false, headline: '', note: 'a note', settleHint: null }, kind: 'owed', amount: 5769.79, currency: 'GBP', hasExpenses: true, why: null, toConfirm: false, ...over }) as unknown as MoneyPosition
const why = "That's the £5,919.79 you were owed, less £150.00 Priya says they sent you."

describe.each([
  ['the finished trip’s card', (p: MoneyPosition) => <SettleStatusCard trip={trip} position={p} onNavigate={() => {}} filled />],
  ['the row under "Money"', (p: MoneyPosition) => <MoneyNowSection trip={trip} position={p} onNavigate={() => {}} />],
])('%s', (_name, draw) => {
  const text = (p: MoneyPosition) => render(<MemoryRouter>{draw(p)}</MemoryRouter>).container.textContent!

  it('says the amount in the title, the why line, what to check and that the balances are frozen', () => {
    const said = text(position({ why, toConfirm: true }))
    expect(said).toContain("You're owed £5,769.79")
    expect(said.indexOf(why)).toBeGreaterThan(-1)
    expect(said.indexOf('Check it in Money.')).toBeGreaterThan(said.indexOf(why))
    expect(said.indexOf('Balances are frozen.')).toBeGreaterThan(said.indexOf('Check it in Money.'))
    expect(said).not.toContain('a note')
    expect(said.match(/5,769\.79/g)).toHaveLength(1)
  })

  it('names who the money goes to, or how many', () => {
    payees.names = ['Olivia']
    expect(text(position({ kind: 'owe', amount: 1205.45 }))).toContain('You owe £1,205.45 to Olivia')
    cleanup()
    payees.names = ['Olivia', 'Marcus']
    expect(text(position({ kind: 'owe', amount: 1205.45 }))).toContain('You owe £1,205.45 to 2 people')
  })
})

describe('held payments (147 HP 1)', () => {
  const owe = () => position({ kind: 'owe', amount: 50, why: "That's money you'd be paying back.", toConfirm: true })
  const card = () => render(<MemoryRouter><SettleStatusCard trip={trip} position={owe()} onNavigate={() => {}} filled waiting /></MemoryRouter>).container.textContent!

  it('offers nothing to pay to somebody who owes only because of money not yet confirmed', () => {
    holding.held = true
    const said = card()
    expect(said).not.toContain('Settle up')
    expect(said).not.toContain('You can pay now')
    expect(said).toContain('Open Money')
    expect(said).toContain('Check it in Money.')
  })

  it('and offers Settle up to anybody else who owes', () => {
    const said = card()
    expect(said).toContain('Settle up')
    expect(said).toContain('You can pay now')
  })
})

describe('while the money is not known (review 171 M1)', () => {
  const owe = position({ kind: 'owe', amount: 50 })
  const draw = {
    'the finished trip’s card': (p: MoneyPosition | null) => <SettleStatusCard trip={trip} position={p} onNavigate={() => {}} filled waiting />,
    'the row under "Money"': (p: MoneyPosition | null) => <MoneyNowSection trip={trip} position={p} onNavigate={() => {}} />,
  }

  it.each(Object.entries(draw))('%s waits: no figure, nothing to press', (_name, card) => {
    holding.unread = { pending: true, carriedFailed: false }
    const { container } = render(<MemoryRouter>{card(owe)}</MemoryRouter>)
    expect(container.textContent).not.toMatch(/£|Settle up|You owe/)
    expect(container.querySelector('[data-skeleton]')).toBeTruthy()
  })

  it.each(Object.entries(draw))('%s says it could not load, with a way to try again', (_name, card) => {
    holding.unread = { pending: false, carriedFailed: true }
    const view = render(<MemoryRouter>{card(owe)}</MemoryRouter>)
    expect(view.container.textContent).toContain("Couldn't load the balances from other trips")
    expect(view.container.textContent).not.toMatch(/£|Settle up|You owe/)
    view.getByRole('button', { name: 'Try again' }).click()
    expect(holding.retry).toHaveBeenCalled()
  })
})
