// @vitest-environment happy-dom
/** Settle up itself: what it gives the freeze preview and the frozen list (review 166 S2), and who is told they can pay now (triage F1). */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

let canManage = true
let siteAdmin = false
const manage = () => canManage
const admin = () => siteAdmin
const state = vi.hoisted(() => ({ me: 'ben', expenses: [] as unknown[], settlements: [] as unknown[], carriedPending: false }))
const people = vi.hoisted(() => ['anna', 'ben'].map((id) => ({ user_id: id, role: id === 'ben' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person`, deleted_at: null as string | null } })))
/** Every "record on their behalf" the screen makes. */
const behalf = vi.hoisted(() => ({ calls: [] as Array<{ settlement: { id: string; status: string }; to: string }> }))
const { read, write } = vi.hoisted(() => ({
  read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }),
  write: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: (trip: { archived_at?: string | null }) => ({ canManageTrip: !trip.archived_at && (manage() || admin()), isTripOrganizer: manage(), isSiteAdmin: admin() }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read({}), useTrips: () => read([]), useParticipants: () => read(people.filter((p) => p.active)), useAllParticipants: () => read(people) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useShareLeftovers: write, useLeftoversPreview: () => read(undefined), useExpenses: () => read({ expenses: state.expenses, settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements), useSettlementCarryovers: () => (state.carriedPending ? { data: undefined, isLoading: true, isError: false, refetch: async () => ({}) } : read([])), fetchSettlements: async () => state.settlements,
  useUpdateSettlementStatus: write, useFreezeSettlements: write, useUnfreezeSettlements: write, useCreateSettlementCarryover: write, useSettleOnBehalf: () => ({ mutateAsync: async (v: (typeof behalf.calls)[number]) => { behalf.calls.push(v); return { row: v.settlement, logged: true, changed: true } }, isPending: false }),
  useReceiverDisputeReceipt: write, useRetractPayment: write, useAskReceiverAgain: write, useRemoveDuplicateSettlement: write, confirmReceivedPayment: async () => true,
}))
vi.mock('./pay/usePayees', () => ({ PAYEES_KEY: 'payees', EMPTY_PAYEE: { handles: {}, other: { rails: [] } }, usePayees: () => read({}) }))
vi.mock('./useCarryoverCandidates', () => ({ useCarryoverCandidates: () => read([]) }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ useActivityFeed: () => read([]), useLogActivity: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => [] }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui/Toast'
import { SettleUpTab } from './SettleUpTab'
import type { Trip } from '../../../types'

afterEach(() => {
  cleanup()
  state.me = 'ben'
  state.expenses = []
  state.carriedPending = false
  canManage = true
  siteAdmin = false
})

const row = (id: string, from: string, to: string, status: string) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount: 40, currency: 'GBP', status, created_at: '2027-03-10T00:00:00Z', settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null })
/** Ben says nothing is owed by him; Anna owes only because of the £40 he says he sent her: she is held. */
const sent = row('w', 'ben', 'anna', 'marked_paid')
const show = (settlements: unknown[], frozen: boolean, archivedAt: string | null = null) => {
  state.settlements = settlements
  const trip = { id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', archived_at: archivedAt, settlement_snapshot: frozen ? { created_at: '2027-03-10T00:00:00Z', transactions: [], balances: [] } : null }
  renderWithProviders(<ToastProvider><SettleUpTab trip={trip as unknown as Trip} /></ToastProvider>)
}
const WAITS = 'Waits for Anna to confirm your payment.'

describe('a held person’s listed line', () => {
  it('after the freeze, says what it waits for', () => {
    show([sent, row('l', 'anna', 'ben', 'suggested')], true)
    expect(screen.getByText(WAITS, { exact: false })).toBeTruthy()
  })

  it('in the freeze preview, says what it waits for', () => {
    show([sent], false)
    fireEvent.click(screen.getByRole('button', { name: 'Freeze balances' }))
    expect(screen.getByRole('dialog', { name: 'Freeze balances?' }).textContent).toContain(WAITS)
  })
})

describe('"You can pay now"', () => {
  const room = { id: 'e', trip_id: 't', description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'anna', amount: 100 }, { user_id: 'ben', amount: 100 }] }
  const see = (me: string, settlements: unknown[] = []) => {
    state.me = me
    state.expenses = [room]
    show(settlements, false)
    return screen.queryByText(/You can pay now/)
  }

  it('is said to somebody with something to pay', () => {
    expect(see('ben')).toBeTruthy()
  })

  it('is not said to somebody who is owed', () => {
    expect(see('anna')).toBeNull()
    expect(screen.getByText('Who pays whom')).toBeTruthy()
  })

  it('is not said above a payment that looks recorded twice', () => {
    expect(see('ben', [row('a', 'ben', 'anna', 'marked_paid'), row('b', 'ben', 'anna', 'marked_paid')])).toBeNull()
  })
})

describe('a payment of your own on hold (triage A3, A5)', () => {
  const room = { id: 'e', trip_id: 't', description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'anna', amount: 100 }, { user_id: 'ben', amount: 100 }] }
  const twice = [row('a', 'ben', 'anna', 'marked_paid'), row('b', 'ben', 'anna', 'marked_paid')]

  it('is not invited before the freeze either', () => {
    canManage = false
    state.expenses = [room]
    show(twice, false)
    expect(document.body.textContent).toContain('Your two £40.00 payments to Anna look the same, so hold off paying.')
    expect(document.body.textContent).not.toMatch(/You can pay/)
    expect(document.body.textContent).toContain('freezes balances, so the amounts stay put.')
  })

  it('and without a look-alike, is', () => {
    canManage = false
    state.expenses = [room]
    show([], false)
    expect(document.body.textContent).toContain('You can pay before that.')
  })

  it('says how many of three look-alikes are counted when two are confirmed (review 171 M3)', () => {
    state.me = 'cat'
    state.expenses = [room]
    show([row('a', 'ben', 'anna', 'confirmed'), row('b', 'ben', 'anna', 'confirmed'), row('c', 'ben', 'anna', 'marked_paid')], false)
    expect(document.body.textContent).toContain('Only two of these three £40.00 payments are counted, and Ben still owes Anna £20.00.')
    expect(document.body.textContent).not.toContain('Only one of these')
  })

  it('says once what three look-alikes leave, to somebody outside the pair', () => {
    state.me = 'cat'
    state.expenses = [room]
    show([...twice, row('c', 'ben', 'anna', 'marked_paid')], false)
    expect(screen.getAllByText(/is counted, so/)).toHaveLength(1)
    expect(screen.queryByText(/This is part of it/)).toBeNull()
  })
})

describe('the "Freeze balances?" sheet', () => {
  it('says what freezing does and that it can be undone', () => {
    show([sent], false)
    fireEvent.click(screen.getByRole('button', { name: 'Freeze balances' }))
    expect(screen.getByRole('dialog', { name: 'Freeze balances?' }).textContent).toContain('While balances are frozen, nobody can add or change an expense. You can unfreeze them again.')
  })
})

describe('while the balances carried from other trips are being read', () => {
  it('shows no payment and no button', () => {
    state.carriedPending = true
    show([row('l', 'ben', 'anna', 'suggested')], true)
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.body.textContent).not.toContain('£')
  })
})

describe('removing a confirmed payment recorded by hand (ruling 181/2)', () => {
  const recorded = { ...row('h', 'ben', 'anna', 'confirmed'), recorded_adhoc: true, created_by: 'ben', created_at: new Date().toISOString() }
  const see = (me: string, organises: boolean, frozen = false) => {
    state.me = me
    canManage = organises
    show([recorded], frozen)
    return { button: screen.queryAllByRole('button', { name: /^Remove this payment/ }).length, line: document.body.textContent!.includes('Anna Person has received it. Anna Person or an organiser can remove it.') }
  }

  it('the payer, a minute after recording it: no button, and who can is said', () => {
    expect(see('ben', false)).toEqual({ button: 0, line: true })
  })
  it('the receiver: the button, and words that say "you"', () => {
    expect(see('anna', false)).toEqual({ button: 1, line: false })
    fireEvent.click(screen.getByRole('button', { name: /^Remove this payment/ }))
    expect(screen.getByRole('dialog', { name: 'Remove this payment?' }).textContent).toContain('you have already received it')
  })
  it('an organiser, the payer or not: the button', () => {
    expect(see('ben', true)).toEqual({ button: 1, line: false })
  })
  it('frozen: nobody, and no line promising somebody can', () => {
    expect(see('anna', false, true)).toEqual({ button: 0, line: false })
    cleanup()
    expect(see('ben', false, true)).toEqual({ button: 0, line: false })
  })
})

describe('a payment you paid yourself (ruling 182)', () => {
  const twoOrganisers = 'another organiser'
  it('an organiser who is the payer is offered no confirm, and told who does', () => {
    state.me = 'ben'
    show([row('w', 'ben', 'anna', 'marked_paid')], false)
    expect(screen.queryByRole('button', { name: /ben person to anna person/i })).toBeNull()
    expect(screen.queryByText(/Confirm received/)).toBeNull()
    // two people on the trip: nobody else could be made an organiser, so that is not offered
    expect(document.body.textContent).toContain("You can't confirm your own payment. Anna Person can.")
    expect(document.body.textContent).not.toContain('make somebody else an organiser')
    expect(document.body.textContent).not.toContain(twoOrganisers)
  })
  it('on an archived trip only the receiver can confirm, and nothing else is offered', () => {
    state.me = 'ben'
    show([row('w', 'ben', 'anna', 'marked_paid'), row('s', 'ben', 'anna', 'suggested')], false, '2027-04-01T00:00:00Z')
    // said once: not under the payment that can no longer be marked paid
    expect(screen.getAllByText("You can't confirm your own payment. Anna Person can.")).toHaveLength(1)
  })
  it('frozen: "Mark everything as settled" leaves your own out and says so', () => {
    state.me = 'ben'
    show([row('w', 'ben', 'anna', 'marked_paid'), row('o', 'anna', 'ben', 'marked_paid')], true)
    fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
    const dialog = screen.getByRole('dialog', { name: 'Mark everything as settled' })
    expect(dialog.textContent).toContain('1 payment, £40.00 in total')
    expect(dialog.textContent).toContain('Your own payment is left out.')
  })
})

describe('"Mark everything as settled" does no more than its list showed', () => {
  // Frozen. Ben says he sent Anna £40; Anna's own listed £40 waits for that (she is held); the viewer is neither.
  const sent = row('w', 'ben', 'anna', 'marked_paid')
  const held = row('l', 'anna', 'ben', 'suggested')
  const open = () => {
    state.me = 'zed'
    behalf.calls = []
    show([sent, held], true)
    fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
    return screen.getByRole('dialog', { name: 'Mark everything as settled' })
  }
  const press = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Mark \d+ payments? as settled/ }))
    await new Promise((r) => setTimeout(r, 20))
  }
  const recorded = () => behalf.calls.map((c) => c.settlement.id)

  it('records the listed row only: not the held person’s, not one that appeared after the list', async () => {
    const dialog = open()
    expect(dialog.textContent).toContain('1 payment, £40.00 in total')
    expect(dialog.textContent).toContain('1 payment is left out: the app is not asking for it now.')
    state.settlements = [sent, held, row('later', 'ben', 'anna', 'suggested')]
    await press()
    expect(recorded()).toEqual(['w'])
    expect(behalf.calls[0]).toMatchObject({ to: 'confirmed', listed: { amount: 40, disputed: false } })
  })

  it('leaves a row that changed after the list, and says so', async () => {
    const dialog = open()
    state.settlements = [{ ...sent, amount: 55 }, held]
    await press()
    expect(recorded()).toEqual([])
    expect(dialog.textContent).toContain('Not recorded: Ben Person pays Anna Person £40.00. It changed after you saw the list.')
    expect(screen.getByText('Nothing was recorded')).toBeTruthy()
    expect(screen.getByText('2 not recorded: see the list.')).toBeTruthy()
  })

  it('a payment already said not to have arrived is listed apart and never recorded', async () => {
    state.me = 'zed'
    behalf.calls = []
    const no = { ...row('n', 'ben', 'anna', 'marked_paid'), receipt_disputed_at: '2027-03-11T00:00:00Z' }
    const other = row('o', 'anna', 'ben', 'marked_paid')
    show([no, other], true)
    fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
    const dialog = screen.getByRole('dialog', { name: 'Mark everything as settled' })
    expect(dialog.textContent).toContain('Not recorded, because it was marked as not arrived.')
    expect(dialog.textContent).toContain('1 payment, £40.00 in total')
    await press()
    expect(recorded()).toEqual(['o'])
  })
})

describe('what a site admin who does not organise the trip is offered', () => {
  const asAdmin = (me: string) => {
    state.me = me
    canManage = false
    siteAdmin = true
  }
  const mine = () => screen.queryByRole('button', { name: /more actions for ben person to anna person/i })
  it('as the receiver of a payment still to be made: the actions an organiser has, and "Mark everything as settled" lists it', () => {
    asAdmin('anna')
    show([row('l', 'ben', 'anna', 'suggested')], true)
    expect(mine()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
    expect(screen.getByRole('dialog', { name: 'Mark everything as settled' }).textContent).toContain('1 payment, £40.00 in total')
  })
  it('as the receiver of one said not to have arrived: may take it back, as an organiser may', () => {
    asAdmin('anna')
    show([{ ...row('w', 'ben', 'anna', 'marked_paid'), receipt_disputed_at: '2027-03-11T00:00:00Z' }], false)
    expect(screen.getByText(/You said this hasn't arrived/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: "Take it back, I haven't sent it" })).toBeTruthy()
  })
  it('not on the trip: no "Record a payment", which the database refuses from them', () => {
    asAdmin('zed')
    show([], false)
    expect(screen.queryByRole('button', { name: /Record a payment/ })).toBeNull()
    cleanup()
    asAdmin('anna')
    show([], false)
    expect(screen.getByRole('button', { name: /Record a payment/ })).toBeTruthy()
  })
})

describe('a frozen trip offers no removal of a waiting payment recorded by hand', () => {
  const recorded = { ...row('h', 'ben', 'anna', 'marked_paid'), recorded_adhoc: true, created_by: 'ben' }
  it('to its payer: there before the freeze, gone after it', () => {
    canManage = false
    show([recorded], false)
    expect(screen.getByRole('button', { name: "Take it back, I haven't sent it" })).toBeTruthy()
    cleanup()
    show([recorded], true)
    expect(screen.queryByRole('button', { name: "Take it back, I haven't sent it" })).toBeNull()
  })
  it('to an organiser, on one said not to have arrived', () => {
    state.me = 'ben'
    show([{ ...recorded, from_user_id: 'cat', receipt_disputed_at: '2027-03-11T00:00:00Z' }], true)
    expect(screen.getByText(/says this hasn't arrived/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove this payment' })).toBeNull()
  })
})

describe('nobody is named who has left the trip or deleted their account (review 191 S2)', () => {
  const sent = row('w', 'ben', 'anna', 'marked_paid')
  const recorded = { ...row('h', 'ben', 'anna', 'confirmed'), recorded_adhoc: true, created_by: 'ben', created_at: new Date().toISOString() }
  const cat = { user_id: 'cat', role: 'participant', active: true, confirmation_status: 'confirmed', user: { id: 'cat', full_name: 'Cat Person', deleted_at: null as string | null } }
  const anna = people[0]!
  const ben = people[1]!
  afterEach(() => {
    anna.active = true
    anna.user.deleted_at = null
    ben.role = 'organizer'
    people.length = 2
    cat.role = 'participant'
  })
  const gone = {
    'left the trip': () => (anna.active = false),
    'deleted their account': () => (anna.user.deleted_at = '2027-03-12T00:00:00Z'),
  }
  const said = () => document.body.textContent!

  describe.each(Object.entries(gone))('the receiver %s', (_, leave) => {
    it('no other organiser and nobody to make one', () => {
      leave()
      show([sent], false)
      expect(said()).toContain("You can't confirm your own payment. There is no other organiser to confirm it.")
      expect(said()).not.toMatch(/Anna Person( \(left the trip\))? can/)
    })

    it('somebody who could be made an organiser', () => {
      leave()
      people.push(cat)
      show([sent], false)
      expect(said()).toContain("You can't confirm your own payment. Make another person an organiser: that person can confirm it.")
    })

    it('archived: nobody is told to make one', () => {
      leave()
      people.push(cat)
      show([sent], false, '2027-04-01T00:00:00Z')
      expect(said()).toContain("You can't confirm your own payment. There is no other organiser to confirm it.")
    })

    it('another organiser', () => {
      leave()
      cat.role = 'organizer'
      people.push(cat)
      show([sent, row('o', 'anna', 'ben', 'marked_paid')], true)
      expect(said()).toContain("You can't confirm your own payment. Another organiser can.")
      fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
      expect(screen.getByRole('dialog', { name: 'Mark everything as settled' }).textContent).toContain('Your own payment is left out. Another organiser can confirm it.')
    })

    it('frozen with no other organiser: "Mark everything as settled" does not say they confirm it', () => {
      leave()
      show([sent, row('o', 'anna', 'ben', 'marked_paid')], true)
      fireEvent.click(screen.getByRole('button', { name: 'Mark everything as settled…' }))
      const dialog = screen.getByRole('dialog', { name: 'Mark everything as settled' }).textContent!
      expect(dialog).toContain('Your own payment is left out. There is no other organiser to confirm it.')
      expect(dialog).not.toContain('The person you pay confirms it')
    })

    it('the line about removing a confirmed payment names only an organiser', () => {
      leave()
      ben.role = 'participant'
      canManage = false
      cat.role = 'organizer'
      people.push(cat)
      show([recorded], false)
      expect(said()).toContain('has received it. An organiser can remove it.')
      expect(said()).not.toContain('or an organiser can remove it.')
    })

    it('and says so when there is no organiser', () => {
      leave()
      ben.role = 'participant'
      canManage = false
      show([recorded], false)
      expect(said()).toContain('has received it. There is no organiser to remove it.')
    })
  })
})

describe('an archived trip still takes a confirmation on the receiver’s behalf (review 191 note 1)', () => {
  const cat = { user_id: 'cat', role: 'participant', active: true, confirmation_status: 'confirmed', user: { id: 'cat', full_name: 'Cat Person', deleted_at: null as string | null } }
  const offer = "Confirm received on Anna Person's behalf"
  const see = (viewer: { me: string; organiser?: boolean; siteAdmin?: boolean }, from = 'cat') => {
    state.me = viewer.me
    canManage = !!viewer.organiser
    siteAdmin = !!viewer.siteAdmin
    people.push(cat)
    show([row('w', from, 'anna', 'marked_paid')], false, '2027-04-01T00:00:00Z')
    const menu = screen.queryByRole('button', { name: new RegExp(`more actions for ${from} person to anna person`, 'i') })
    if (menu) fireEvent.click(menu)
    return menu
  }
  afterEach(() => {
    people.length = 2
  })

  it.each([
    ['an organiser', { me: 'ben', organiser: true }],
    ['a site admin who does not organise it', { me: 'ben', siteAdmin: true }],
  ])('to %s: offered, and nothing else', (_, viewer) => {
    expect(see(viewer)).toBeTruthy()
    const names = within(screen.getByRole('dialog', { name: 'Cat Person to Anna Person' })).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(names.filter((n) => n !== 'Close')).toEqual([offer])
  })

  it('not to a plain member', () => {
    expect(see({ me: 'ben' })).toBeNull()
    expect(screen.queryByText(offer)).toBeNull()
  })

  it('not to the payer, organiser and site admin though they are', () => {
    expect(see({ me: 'ben', organiser: true, siteAdmin: true }, 'ben')).toBeNull()
    expect(screen.queryByText(offer)).toBeNull()
  })
})

describe('take back on an archived trip, on a payment said not to have arrived (review 191 note 2)', () => {
  const cat = { user_id: 'cat', role: 'participant', active: true, confirmation_status: 'confirmed', user: { id: 'cat', full_name: 'Cat Person', deleted_at: null as string | null } }
  const see = (me: string, organiser: boolean, admin = false) => {
    state.me = me
    canManage = organiser
    siteAdmin = admin
    people.push(cat)
    show([{ ...row('w', 'cat', 'anna', 'marked_paid'), receipt_disputed_at: '2027-03-11T00:00:00Z' }], false, '2027-04-01T00:00:00Z')
    return !!screen.queryByRole('button', { name: "Take it back, I haven't sent it" })
  }
  afterEach(() => {
    people.length = 2
  })

  it('an organiser and a site admin are offered it, as the payer is; a plain member is not', () => {
    expect(see('ben', true)).toBe(true)
    cleanup()
    people.length = 2
    expect(see('ben', false, true)).toBe(true)
    cleanup()
    people.length = 2
    expect(see('cat', false)).toBe(true)
    cleanup()
    people.length = 2
    expect(see('ben', false)).toBe(false)
  })
})
