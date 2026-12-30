// @vitest-environment happy-dom
/**
 * A held person (owes only because of money not yet confirmed) is never asked to pay, on any money screen, and is told there is a payment to confirm.
 * Every case is run beside a person who really owes, who is still asked as before. Findings M1, M2, S2 to S5 of the money review of release 3.
 */
import { PERMIT } from '../../../test/payPermit'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: 'anna', expenses: [] as unknown[], settlements: [] as unknown[], trip: {} as Record<string, unknown> }))
const people = vi.hoisted(() => ['anna', 'ben', 'cat'].map((id) => ({ user_id: id, role: id === 'cat' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false }) }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useParticipants: () => ({ data: people }),
  useAllParticipants: () => ({ data: people }),
  useTrip: () => ({ data: state.trip }),
  useTrips: () => ({ data: [] }),
}))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses, settlements: state.settlements } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => ({ data: state.settlements }),
  useSettlementCarryovers: () => ({ data: [] }),
  useUpdateSettlementStatus: () => ({ mutate: () => {}, isPending: false }),
}))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => {} }))

import { useMoneyPosition } from '../../today/lib/useMoneyPosition'
import { payLine } from '../../today/lib/costSoFar'
import { MoneyNowSection, SettleStatusCard } from '../../today/components/SettleStatusCard'
import { MoneyPositionHeader } from '../money-space/MoneyPositionHeader'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { receiverWords } from '../settle-up/confirmPayments'
import { buildSettleAllList } from '../settle-up/settleOnBehalf'
import { settleStatement } from '../settle-up/settleStatement'
import { planDeepLink, type DeepLinkContext } from '../../../pages/tripDeepLinks'
import { blockerSentences, type LeaveBlocker } from '../../trip-lifecycle/lib/lifecycle'
import { removalReason } from '../../people/lib/removalReason'
import { evaluateRemovalGuard } from '../../people/lib/removalGuard'
import { unblocksLabel } from '../../../lib/todos/copy'
import { heldPayers, positions } from '../../../lib/money/position'
import { payGate } from '../../../lib/money/payGate'
import { StatementSheet } from '../settle-up/statement/StatementSheet'
import { MarkPaidSheet } from '../settle-up/MarkPaidSheet'
import { recordPaymentModule } from '../../chat/actions/recordPayment'
import { ToastProvider } from '../../../components/ui'
import type { Settlement } from '../../../lib/queries/useSettlements'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Trip } from '../../../types'

afterEach(cleanup)

const CONFIRM = "Nothing to pay back until you've confirmed it."
const DISPUTED = "Nothing to pay back while you're saying it hasn't arrived."
const ASKS_TO_PAY = /You can pay now|to pay from the list|pay when you|Settle up first|Settle up while|still owe|has something to pay|still has .* to pay/

const pay = (id: string, from: string, to: string, amount: number, status: string, over: Record<string, unknown> = {}) =>
  ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: '2027-02-01T10:00:00Z', settled_at: '2027-02-01T10:00:00Z', receipt_disputed_at: null, notes: null, payment_method: null, ...over }) as unknown as Settlement
/** Anna paid £100 for Ben. */
const roomForBen = { id: 'e', trip_id: 't', description: 'Room', amount: 100, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'ben', amount: 100 }] } as unknown as ExpenseWithDetails

const SCENES = {
  /** Money sent in advance, before any cost is written down. */
  advance: { me: 'anna', expenses: [] as ExpenseWithDetails[], settlements: [pay('w', 'ben', 'anna', 40, 'marked_paid')], frozen: false, owes: 4000 },
  /** Ben sent more than he owed; the frozen list asks Anna for the difference. */
  tooMuch: { me: 'anna', expenses: [roomForBen], settlements: [pay('w', 'ben', 'anna', 150, 'marked_paid'), pay('row', 'anna', 'ben', 50, 'suggested')], frozen: true, owes: 5000 },
  /** A real debt. */
  debtor: { me: 'ben', expenses: [roomForBen], settlements: [pay('row', 'ben', 'anna', 100, 'suggested')], frozen: true, owes: 10000 },
}
type Scene = (typeof SCENES)[keyof typeof SCENES]

const tripOf = (frozen: boolean, status = 'trip_completed') =>
  ({ id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status, confirmation_enabled: false, settlement_snapshot: frozen ? {} : null }) as unknown as Trip

function show(scene: Scene) {
  state.me = scene.me
  state.expenses = scene.expenses
  state.settlements = scene.settlements
  state.trip = tripOf(scene.frozen) as unknown as Record<string, unknown>
}
const equation = (scene: Scene) =>
  explainMoneyPosition({ expenses: scene.expenses, settlements: scene.settlements, participantUserIds: ['anna', 'ben', 'cat'], currentUserId: scene.me, baseCurrency: 'GBP', frozen: scene.frozen, names: { anna: 'Anna', ben: 'Ben', cat: 'Cat' } })
const view = (scene: Scene) => buildMoneyPositionView(equation(scene))
const held = (scene: Scene) => heldPayers({ expenses: scene.expenses, settlements: scene.settlements, participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen: scene.frozen })

it('the scenes are what they say', () => {
  for (const [name, scene] of Object.entries(SCENES)) {
    expect(held(scene).has(scene.me), name).toBe(name !== 'debtor')
    expect(-positions({ expenses: scene.expenses, settlements: scene.settlements, participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen: scene.frozen }).get(scene.me)!).toBe(scene.owes)
  }
})

describe('M1: Today, "Your cost"', () => {
  const line = (scene: Scene, frozen = scene.frozen) => payLine({ position: { kind: equation(scene).headline.kind, view: view(scene), hasExpenses: scene.expenses.length > 0, gate: payGate({ expenses: scene.expenses, settlements: scene.settlements, participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen }, scene.me) }, frozen })

  it('tells a held person there is a payment to confirm, not that they owe, and leads to Money', () => {
    for (const frozen of [false, true]) expect(line(SCENES.advance, frozen)).toEqual({ text: `Ben says they sent you £40.00. ${CONFIRM}`, owes: false })
  })

  it('says why nothing is asked once they have said it has not arrived', () => {
    const scene = { ...SCENES.advance, settlements: [pay('w', 'ben', 'anna', 40, 'marked_paid', { receipt_disputed_at: '2027-02-02T00:00:00Z' })] }
    expect(line(scene)).toEqual({ text: `Ben says they sent you £40.00. ${DISPUTED}`, owes: false })
  })

  it('still tells a person who really owes that they can pay', () => {
    expect(line(SCENES.debtor, false)).toEqual({ text: 'You owe £100.00. You can pay now, and if expenses change later, only the difference is left.', owes: true })
  })
})

describe('a payment of your own that looks recorded twice (triage A3)', () => {
  const twice = { ...SCENES.debtor, frozen: false, settlements: [pay('a', 'ben', 'anna', 30, 'marked_paid'), pay('b', 'ben', 'anna', 30, 'marked_paid')] }
  const drawn = (frozen: boolean, draw: (trip: Trip, p: NonNullable<ReturnType<typeof useMoneyPosition>>) => React.ReactNode) => {
    show({ ...twice, frozen })
    const Card = () => {
      const trip = state.trip as unknown as Trip
      const p = useMoneyPosition(trip)
      return p ? <>{draw(trip, p)}</> : null
    }
    return render(
      <MemoryRouter>
        <Card />
      </MemoryRouter>
    ).container.textContent!
  }

  it('the finished trip’s card does not say they can pay now', () => {
    const said = drawn(false, (trip, p) => <SettleStatusCard trip={trip} position={p} onNavigate={() => {}} filled waiting />)
    expect(said).toContain('You owe £70.00')
    expect(said).not.toContain('You can pay now')
  })

  it('nor does "Your cost", frozen or not', () => {
    for (const frozen of [false, true]) {
      const said = drawn(frozen, (_t, p) => payLine({ position: p, frozen }).text)
      expect(said).toBe("You owe £70.00. Your two £30.00 payments to Anna look the same, so hold off paying. Anna sorts that out, and there's nothing for you to do until then.")
      cleanup()
    }
  })
})

describe.each([
  ['the finished trip’s card', (trip: Trip, p: NonNullable<ReturnType<typeof useMoneyPosition>>) => <SettleStatusCard trip={trip} position={p} onNavigate={() => {}} filled waiting />],
  ['the row under "Money"', (trip: Trip, p: NonNullable<ReturnType<typeof useMoneyPosition>>) => <MoneyNowSection trip={trip} position={p} onNavigate={() => {}} />],
])('Today, %s', (_name, draw) => {
  const text = (scene: Scene) => {
    show(scene)
    const Card = () => {
      const trip = state.trip as unknown as Trip
      const p = useMoneyPosition(trip)
      return p ? draw(trip, p) : null
    }
    return render(
      <MemoryRouter>
        <Card />
      </MemoryRouter>
    ).container.textContent!
  }

  it('says nothing is to be paid back yet to a held person', () => {
    const said = text(SCENES.advance)
    expect(said).toContain(CONFIRM)
    expect(said).not.toMatch(ASKS_TO_PAY)
  })

  it('says no such thing to a person who really owes', () => {
    expect(text(SCENES.debtor)).not.toContain('Nothing to pay back')
  })
})

describe('Money header', () => {
  const header = (scene: Scene, tripOver = true) => {
    show(scene)
    return render(
      <MemoryRouter>
        <MoneyPositionHeader expenses={scene.expenses} settlements={scene.settlements} participants={people as never} currentUserId={scene.me} baseCurrency="GBP" frozen={scene.frozen} tripOver={tripOver} onSettleUp={() => {}} onRecordPayment={() => {}} onSeeMyBreakdown={() => {}} />
      </MemoryRouter>
    )
  }

  it('M2: "How this adds up" sends a held person to no list, and says what Settle up does', () => {
    expect(view(SCENES.tooMuch).footnote).toBe(CONFIRM)
    expect(view(SCENES.debtor).footnote).toBe('You still have £100.00 to pay from the list in Settle up.')
  })

  it('S3: a held person on a finished trip is not told to settle up, and Settle up is not the filled button', () => {
    const scene = { ...SCENES.advance }
    const said = header(scene).container.textContent!
    expect(said).not.toContain('Settle up while everyone remembers')
    expect(screen.getByRole('button', { name: 'Settle up' }).className).not.toContain('bg-[var(--action)]')
  })

  it('S3: a person who really owes is', () => {
    const scene = { ...SCENES.debtor, frozen: false, settlements: [] }
    const said = header(scene).container.textContent!
    expect(said).toContain('The trip is over. Settle up while everyone remembers.')
    expect(screen.getByRole('button', { name: 'Settle up' }).className).toContain('bg-[var(--action)]')
  })
})

describe('Settle up’s statement', () => {
  const lines = (scene: Scene) => settleStatement({ equation: equation(scene), view: view(scene), frozen: scene.frozen, paymentsDone: false }).lines.join(' ')
  it('says nothing is to be paid back while a held person says it has not arrived (the confirm card says it otherwise)', () => {
    const scene = { ...SCENES.advance, settlements: [pay('w', 'ben', 'anna', 40, 'marked_paid', { receipt_disputed_at: '2027-02-02T00:00:00Z' })] }
    expect(lines(scene)).toContain(DISPUTED)
    expect(lines(SCENES.debtor)).not.toContain('Nothing to pay back')
  })
})

describe('the confirm card when two people’s payments are waiting', () => {
  const two = [pay('w1', 'ben', 'anna', 20, 'marked_paid'), pay('w2', 'cat', 'anna', 20, 'marked_paid')]
  it('does not say a held person "already owed" what is only the other unconfirmed payment', () => {
    const w = receiverWords({ expenses: [], settlements: two, participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', me: 'anna', payment: two[0]!, sender: 'Ben', expectedNothing: false, canDispute: true })!
    expect(w.first ?? '').not.toContain('already owed')
    expect(w.outcome).toContain(CONFIRM)
  })
})

describe('S2: an old reminder link ?open=payment:<id>', () => {
  const ctx = (scene: Scene) => ({ userId: scene.me, settlements: scene.settlements, gate: payGate({ expenses: scene.expenses, settlements: scene.settlements, participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen: scene.frozen }, scene.me) }) as unknown as DeepLinkContext

  it('opens the confirm step for a held person, never "Mark as paid"', () => {
    expect(planDeepLink({ kind: 'payment', id: 'row' }, ctx(SCENES.tooMuch))).toEqual({ space: 'money', open: { sheet: 'confirm-payment', settlementId: 'w' }, toast: "Nothing to pay back until you've confirmed the money sent to you." })
  })

  it('says plainly why when they have already answered that it has not arrived', () => {
    const scene = { ...SCENES.tooMuch, settlements: [pay('w', 'ben', 'anna', 150, 'marked_paid', { receipt_disputed_at: '2027-02-02T00:00:00Z' }), pay('row', 'anna', 'ben', 50, 'suggested')] }
    expect(planDeepLink({ kind: 'payment', id: 'row' }, ctx(scene))).toEqual({ space: 'money', open: { sheet: 'settle-up' }, toast: "Nothing to pay back while you're saying money sent to you hasn't arrived." })
  })

  it('still opens "Mark as paid" for a person who really owes', () => {
    expect(planDeepLink({ kind: 'payment', id: 'row' }, ctx(SCENES.debtor))).toEqual({ space: 'money', open: { sheet: 'mark-paid', settlementId: 'row' } })
  })
})

describe('S4: the Leave trip sheet', () => {
  const rows = [{ from: 'anna', to: 'ben', fromName: 'Anna', toName: 'Ben', minor: 5000 }]
  /** The same where the gate would ask Anna. */
  const asked = [{ ...rows[0]!, permit: PERMIT }]
  const blockers: LeaveBlocker[] = [
    { code: 'open_payment', direction: 'receive', status: 'marked_paid', other_name: 'Ben', amount: 150, currency: 'GBP' },
    { code: 'open_payment', direction: 'pay', status: 'suggested', other_name: 'Ben', amount: 50, currency: 'GBP' },
    { code: 'balance', net_minor: -5000, currency: 'GBP' },
  ]
  const anna = [{ userId: 'anna', name: 'Anna', netBalanceMinor: -5000 }]

  it('tells a held person once to confirm the payment', () => {
    expect(blockerSentences(blockers, anna, 'anna', rows, { ids: new Set(['anna']), disputed: false })).toEqual(['Ben says they sent you £150.00. Confirm it first.'])
  })

  it('tells a held person who has said it has not arrived that nothing is to be paid', () => {
    expect(blockerSentences(blockers, anna, 'anna', rows, { ids: new Set(['anna']), disputed: true })).toEqual([`Ben says they sent you £150.00. ${DISPUTED}`])
  })

  it('tells the person a held one is listed as paying that a payment is waiting, not that they still owe', () => {
    const ben = [{ userId: 'ben', name: 'Ben', netBalanceMinor: 5000 }]
    const own: LeaveBlocker[] = [{ code: 'balance', net_minor: 5000, currency: 'GBP' }]
    expect(blockerSentences(own, ben, 'ben', rows, { ids: new Set(['anna']), disputed: false })).toEqual(["A payment to Anna isn't confirmed yet."])
  })

  // review 166 S1: nobody can settle a held person's listed payment yet, so the receiver is not told to
  const waitsFor: LeaveBlocker[] = [
    { code: 'open_payment', direction: 'receive', status: 'suggested', other_name: 'Anna', amount: 50, currency: 'GBP' },
    { code: 'balance', net_minor: 5000, currency: 'GBP' },
  ]
  const ben = [{ userId: 'ben', name: 'Ben', netBalanceMinor: 5000 }, { userId: 'anna', name: 'Anna', netBalanceMinor: -5000 }]

  it('tells the receiver of a held person’s listed payment what it waits for and who can do it', () => {
    expect(blockerSentences(waitsFor, ben, 'ben', rows, { ids: new Set(['anna']), disputed: false })).toEqual(["Anna is listed to pay you £50.00, once they've confirmed a payment sent to them. Ask Anna to confirm it."])
    // the same when Settle up's rows are not read yet
    expect(blockerSentences(waitsFor, ben, 'ben', [], { ids: new Set(['anna']), disputed: false })[0]).toBe("Anna is listed to pay you £50.00, once they've confirmed a payment sent to them. Ask Anna to confirm it.")
  })

  it('says so too when the held person has answered that it has not arrived', () => {
    expect(blockerSentences(waitsFor, ben, 'ben', rows, { ids: new Set(['anna']), disputed: false, disputedIds: new Set(['anna']) })).toEqual(["Anna is listed to pay you £50.00, but says a payment sent to them hasn't arrived. It needs sorting out first."])
  })

  it('still asks to settle up where the payer really owes', () => {
    expect(blockerSentences(waitsFor, ben, 'ben', asked, { ids: new Set(), disputed: false })[0]).toBe('Anna is due to pay you £50.00. Settle up first.')
  })

  it('says a debt once, not twice, to a person who really owes', () => {
    const own: LeaveBlocker[] = [
      { code: 'open_payment', direction: 'pay', status: 'suggested', other_name: 'Anna', amount: 100, currency: 'GBP' },
      { code: 'balance', net_minor: -10000, currency: 'GBP' },
    ]
    const debt = [{ userId: 'ben', name: 'Ben', netBalanceMinor: -10000 }]
    expect(blockerSentences(own, debt, 'ben', [{ from: 'ben', to: 'anna', fromName: 'Ben', toName: 'Anna', minor: 10000, permit: PERMIT }], { ids: new Set(), disputed: false })).toEqual(['You still owe Anna £100.00. Settle up first.'])
  })
})

describe('S5: sentences to organisers', () => {
  const guard = { blocked: true, loading: false, hasBalance: true, netBalanceMinor: -5000, hasUnconvertedExpenses: false, hasOpenSettlement: true, heldDisputed: false } as const
  const reason = ({ held, firstName = 'Anna' }: { held: boolean; firstName?: string }) => removalReason({ isSoleOrganizer: false, guard: { ...guard, held, gate: PERMIT }, firstName, currency: 'GBP', rows: [{ name: 'Ben', minor: 5000 }] })

  it('removal: a held person has a payment waiting, and nothing to pay', () => {
    expect(reason({ held: true })).toBe("A payment to Anna isn't confirmed yet. Once that's settled you can remove them.")
    expect(reason({ held: true, firstName: '' })).toBe("A payment to you isn't confirmed yet.")
    expect(reason({ held: false })).toBe("Anna still has £50.00 to pay Ben. Once that's settled you can remove them.")
  })

  it('the removal guard says who is held', () => {
    const of = (scene: Scene) => evaluateRemovalGuard({ userId: scene.me, expenses: scene.expenses, settlements: scene.settlements, carryovers: [], activeUserIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen: scene.frozen })
    expect(of(SCENES.tooMuch)).toMatchObject({ held: true, blocked: true })
    expect(of(SCENES.debtor)).toMatchObject({ held: false, blocked: true })
  })

  it('the freeze to-do counts both kinds truthfully', () => {
    expect(unblocksLabel(1, 0)).toBe('1 person has something to pay')
    expect(unblocksLabel(1, 1)).toBe('1 person has a payment not confirmed yet')
    expect(unblocksLabel(2, 2)).toBe('2 people have a payment not confirmed yet')
    expect(unblocksLabel(3, 1)).toBe('2 people have something to pay, 1 has a payment not confirmed yet')
    expect(unblocksLabel(3, 2)).toBe('1 person has something to pay, 2 have a payment not confirmed yet')
  })
})

describe('"Mark everything as settled" records nothing for a held person', () => {
  it('leaves out the listed payment of a held person, and keeps the waiting one and a real debt', () => {
    const ids = (s: Scene) => buildSettleAllList(s.settlements, (id) => id, 'GBP', (id) => payGate({ expenses: s.expenses, settlements: s.settlements, carryovers: [], participantIds: ['anna', 'ben', 'cat'], baseCurrency: 'GBP', frozen: s.frozen }, id)).rows.map((r) => r.id)
    expect(ids(SCENES.tooMuch)).toEqual(['w'])
    expect(ids(SCENES.debtor)).toEqual(['row'])
  })
})

describe('"Mark as paid", however it was opened', () => {
  const sheet = (scene: Scene) => {
    show(scene)
    render(
      <ToastProvider>
        <MarkPaidSheet isOpen onClose={() => {}} settlement={scene.settlements.find((s) => s.status === 'suggested')!} tripId="t" toName="Ben" />
      </ToastProvider>
    )
    return screen.getByRole('dialog').textContent!
  }

  it('asks a held person nothing', () => {
    const said = sheet(SCENES.tooMuch)
    expect(said).toContain("Nothing to pay back until you've confirmed the money sent to you.")
    expect(screen.queryByRole('button', { name: 'Mark as paid' })).toBeNull()
  })

  it('is the form for a person who really owes', () => {
    expect(sheet(SCENES.debtor)).toContain('How and when did you pay Ben?')
  })
})

describe('the assistant’s "Record a payment" card', () => {
  const recheck = (scene: Scene) => {
    const other = scene.me === 'anna' ? 'ben' : 'anna'
    const action = { params: { direction: 'i_paid', other_user_id: other, amount_minor: scene.owes, currency: 'GBP', paid_on: '2027-03-09', method: null, note: null, client_id: 'c' }, basis: {} }
    const live = { userId: scene.me, baseCurrency: 'GBP', frozen: false, now: new Date('2027-03-10T12:00:00Z'), roster: people.map((p) => ({ user_id: p.user_id, active: true, name: p.user.full_name })), money: { expenses: scene.expenses, settlements: scene.settlements.filter((s) => s.status !== 'suggested'), carryovers: [] } }
    return recordPaymentModule.recheck(action as never, live as never)
  }

  it('records no payment for a held person, and says why', () => {
    expect(recheck(SCENES.advance)).toBe(CONFIRM)
  })

  it('records one for a person who really owes', () => {
    expect(recheck({ ...SCENES.debtor, frozen: false })).toBeNull()
  })
})

describe('"My statement"', () => {
  const said = (scene: Scene) => {
    show(scene)
    render(<StatementSheet isOpen onClose={() => {}} trip={state.trip as unknown as Trip} forUserId={scene.me} forName="Me" />)
    return screen.getByRole('dialog').textContent!
  }

  it('says under a held person’s figure that nothing is to be paid back yet', () => {
    expect(said(SCENES.advance)).toContain(`Ben says they sent you £40.00${CONFIRM}`)
  })

  it('says only the figure to a person who really owes', () => {
    const text = said(SCENES.debtor)
    expect(text).toContain('You owe £100.00')
    expect(text).not.toContain('Nothing to pay back')
  })
})
