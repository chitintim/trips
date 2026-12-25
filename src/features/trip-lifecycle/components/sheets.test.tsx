// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../components/ui/Toast', async (orig) => ({ ...(await orig<object>()), useToast: () => ({ showToast: vi.fn() }) }))
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
const money = vi.hoisted(() => ({ data: { expenses: [], settlements: [] } as unknown, people: [] as unknown[], carried: [] as unknown[] | undefined }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: money.data }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlementCarryovers: () => ({ data: money.carried, isError: money.carried === undefined }),
  useSettlements: () => ({ data: (money.data as { settlements?: unknown[] } | undefined)?.settlements ?? [] }),
}))
vi.mock('../../../lib/queries/useTrip', () => ({
  useTrip: () => ({ data: { id: 't1', base_currency: 'GBP', settlement_snapshot: null } }),
  useParticipants: () => ({ data: money.people }),
  useAllParticipants: () => ({ data: money.people }),
}))

import { resetSupabaseMock, supabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ArchiveTripSheet } from './ArchiveTripSheet'
import { DeleteTripSheet } from './DeleteTripSheet'
import { LeaveTripSheet } from './LeaveTripSheet'

afterEach(() => {
  cleanup()
  resetSupabaseMock()
  money.data = { expenses: [], settlements: [] }
  money.carried = []
  money.people = []
})

const answer = (by: Record<string, unknown>) => supabaseMock.rpc.mockImplementation(async (fn: string) => ({ data: by[fn] ?? {}, error: null }))
const calls = (fn: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1])

describe('ArchiveTripSheet', () => {
  it('says what archiving does and archives once', async () => {
    answer({})
    const onClose = vi.fn()
    renderWithProviders(<ArchiveTripSheet tripId="t1" tripName="Ski" archived={false} onClose={onClose} />)
    expect(screen.getByText(/No reminder emails are sent/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls('set_trip_archived')).toEqual([{ p_trip_id: 't1', p_archived: true }])
  })
})

// review 171 M1, S2 and S3: the sentences about money wait for all of it, and name whose payment is waiting
describe('LeaveTripSheet and the money', () => {
  const who = (id: string, name: string) => ({ user_id: id, active: true, role: 'participant', user: { full_name: name } })
  const props = { tripId: 't1', tripName: 'Ski', userId: 'me', baseCurrency: 'GBP', participants: [who('me', 'Ada Person'), who('pat', 'Pat Person')] as never, onLeft: vi.fn() }
  const blocked = { can_leave: false, blockers: [{ code: 'balance', net_minor: -5000, currency: 'GBP' }] }
  const open = () => renderWithProviders(<LeaveTripSheet {...props} onClose={vi.fn()} />)

  it('with the carried balances unreadable: no amount and no "Settle up", and it says so with "Try again"', async () => {
    money.people = props.participants as never
    money.carried = undefined
    answer({ trip_leave_check: blocked })
    open()
    expect(await screen.findByText("Couldn't load the balances from other trips")).toBeTruthy()
    expect(document.body.textContent).not.toContain('£')
    expect(screen.queryByRole('button', { name: 'Settle up' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('a held payer’s line names the reader’s own payment and its amount', async () => {
    const row = (id: string, from: string, to: string, amount: number, status: string) => ({ id, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: '2027-02-01T00:00:00Z', receipt_disputed_at: null })
    money.people = props.participants as never
    money.data = { expenses: [{ id: 'e', paid_by: 'pat', amount: 200, currency: 'GBP', status: 'confirmed', claims: [], line_items: [], splits: [{ user_id: 'me', amount: 100 }, { user_id: 'pat', amount: 100 }] }], settlements: [row('w', 'me', 'pat', 150, 'marked_paid'), row('l', 'pat', 'me', 50, 'suggested')] }
    const line = { can_leave: false, blockers: [{ code: 'open_payment', direction: 'receive', status: 'suggested', other_name: 'Pat Person', amount: 50, currency: 'GBP' }] }
    answer({ trip_leave_check: line })
    open()
    expect(await screen.findByText(/once they've confirmed the £150\.00 you sent them/)).toBeTruthy()
  })
})

describe('ArchiveTripSheet when somebody else did it first (P57)', () => {
  it.each([
    [false, 'Already archived'],
    [true, 'Already back on the list'],
  ])('retitles itself (opened with archived=%s)', (archived, title) => {
    const view = renderWithProviders(<ArchiveTripSheet tripId="t1" tripName="Ski" archived={archived} onClose={vi.fn()} />)
    view.rerender(<ArchiveTripSheet tripId="t1" tripName="Ski" archived={!archived} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: title }).textContent).toContain("Somebody did it just before you. There's nothing left to do.")
    expect(screen.queryByRole('button', { name: /^(Archive|Unarchive)$/ })).toBeNull()
  })
})

describe('ArchiveTripSheet with money still owed', () => {
  const who = (id: string, name: string) => ({ user_id: id, user: { id, full_name: name } }) as never
  const dinner = { id: 'e1', trip_id: 't1', paid_by: 'a', amount: 30, currency: 'GBP', fx_rate: null, splits: [{ user_id: 'a', amount: 15 }, { user_id: 'b', amount: 15 }], line_items: [], claims: [], ai_parsed: false, status: 'confirmed' }
  const sheet = <ArchiveTripSheet tripId="t1" tripName="Ski" archived={false} onClose={vi.fn()} />
  beforeEach(() => {
    money.people = [who('a', 'Ann'), who('b', 'Bob')]
  })

  it('counts a payment that is waiting, as Money and Settle up do', () => {
    money.data = { expenses: [dinner], settlements: [{ id: 's1', trip_id: 't1', from_user_id: 'b', to_user_id: 'a', amount: 5, currency: 'GBP', status: 'marked_paid' }] }
    renderWithProviders(sheet)
    expect(screen.getByRole('alert').textContent).toContain('Bob pays Ann £10.00')
    expect(screen.getByRole('alert').textContent).not.toContain('not counted')
  })

  it('says who pays whom (P56) and that no payment can be recorded until it is unarchived', () => {
    money.data = { expenses: [dinner], settlements: [] }
    renderWithProviders(sheet)
    const warning = screen.getByRole('alert').textContent
    expect(warning).toContain("Some money isn't settled yet")
    expect(warning).toContain('Bob pays Ann £15.00')
    expect(warning).toContain('nobody can record a payment until the trip is unarchived')
  })
  it('says nothing when everyone is square', () => {
    money.data = { expenses: [], settlements: [] }
    renderWithProviders(sheet)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('LeaveTripSheet', () => {
  const props = { tripId: 't1', tripName: 'Ski', userId: 'me', baseCurrency: 'GBP', participants: [], onClose: vi.fn() }
  it('shows what is in the way and offers no leave button', async () => {
    answer({ trip_leave_check: { can_leave: false, blockers: [{ code: 'last_organiser' }] } })
    renderWithProviders(<LeaveTripSheet {...props} onLeft={vi.fn()} />)
    expect(await screen.findByText(/You’re the only organiser/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Leave trip' })).toBeNull()
  })
  it.each([
    [['balance'], 'Settle up'],
    [['open_payment'], 'Settle up'],
    [['missing_rates'], 'Open Money'],
    [['last_organiser'], 'Open People'],
    [['last_organiser', 'missing_rates', 'balance'], 'Settle up'],
    [['last_organiser', 'missing_rates'], 'Open Money'],
  ])('offers the next step for %s', async (codes, label) => {
    answer({ trip_leave_check: { can_leave: false, blockers: codes.map((code) => ({ code, net_minor: -100, amount: 1, currency: 'GBP' })) } })
    const onClose = vi.fn()
    renderWithProviders(<LeaveTripSheet {...props} onClose={onClose} onLeft={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: label }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(calls('leave_trip')).toEqual([])
  })
  it('leaves after one confirm', async () => {
    answer({ trip_leave_check: { can_leave: true, blockers: [] }, leave_trip: { left: true } })
    const onLeft = vi.fn()
    renderWithProviders(<LeaveTripSheet {...props} onLeft={onLeft} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Leave trip' }))
    await waitFor(() => expect(onLeft).toHaveBeenCalled())
    expect(calls('leave_trip')).toEqual([{ p_trip_id: 't1' }])
  })
})

describe('DeleteTripSheet', () => {
  it('will not delete until the name is typed', async () => {
    answer({ trip_delete_check: { can_delete: true, reason: null, override_available: false, counts: { people: 1, expenses: 0, payments: 0 } } })
    const onDeleted = vi.fn()
    renderWithProviders(<DeleteTripSheet tripId="t1" tripName="Ski" onClose={vi.fn()} onDeleted={onDeleted} />)
    const button = (await screen.findByRole('button', { name: 'Delete for ever' })) as HTMLButtonElement
    expect(screen.getByText(/can’t be undone/)).toBeTruthy()
    expect(button.disabled).toBe(false)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'sk' } })
    fireEvent.click(button)
    fireEvent.submit(document.querySelector('form')!)
    expect(screen.getByText("Type the trip's name to confirm.")).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
    expect(calls('delete_trip')).toEqual([])
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ski' } })
    // looked up again: the line under the button goes once nothing is missing, and the button is drawn afresh
    fireEvent.click(screen.getByRole('button', { name: 'Delete for ever' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(calls('delete_trip')).toEqual([{ p_trip_id: 't1', p_confirm_name: 'ski', p_test_override: false }])
  })
  it('offers no confirm when what is on the trip could not be read', async () => {
    answer({ trip_delete_check: { can_delete: true, reason: null, override_available: false } })
    renderWithProviders(<DeleteTripSheet tripId="t1" tripName="Ski" onClose={vi.fn()} onDeleted={vi.fn()} />)
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't check what's on this trip")
    expect(screen.queryByRole('button', { name: 'Delete for ever' })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByText(/0 expenses/)).toBeNull()
  })
  it('offers no confirm when the check fails', async () => {
    supabaseMock.rpc.mockImplementation(async () => ({ data: null, error: { message: 'fixture failure' } }))
    renderWithProviders(<DeleteTripSheet tripId="t1" tripName="Ski" onClose={vi.fn()} onDeleted={vi.fn()} />)
    expect((await screen.findByRole('alert', undefined, { timeout: 10_000 })).textContent).toContain("Couldn't check what's on this trip")
    expect(screen.queryByRole('button', { name: 'Delete for ever' })).toBeNull()
    expect(screen.queryByText(/On it now/)).toBeNull()
  })
  it('says why and offers archiving instead', async () => {
    answer({ trip_delete_check: { can_delete: false, reason: 'has_money', override_available: false } })
    const archive = vi.fn()
    renderWithProviders(<DeleteTripSheet tripId="t1" tripName="Ski" onClose={vi.fn()} onDeleted={vi.fn()} onArchiveInstead={archive} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Archive instead' }))
    expect(archive).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Delete for ever' })).toBeNull()
  })
})

// Somebody who owes only because of money not yet confirmed (release 3 review, S4 and S5): Ben says he paid Anna £40 and nothing else is on the trip.
describe('held people on the lifecycle sheets', () => {
  const person = (user_id: string, name: string) => ({ user_id, active: true, role: 'participant', user: { id: user_id, full_name: name } })
  const set = () => {
    money.people = [person('anna', 'Anna Able'), person('ben', 'Ben Best')]
    money.data = { expenses: [], settlements: [{ id: 'w', trip_id: 't1', from_user_id: 'ben', to_user_id: 'anna', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2027-01-01T00:00:00Z', receipt_disputed_at: null }] }
  }

  it('Leave: told once to confirm, and sent to Money', async () => {
    set()
    answer({ trip_leave_check: { can_leave: false, blockers: [{ code: 'open_payment', direction: 'receive', status: 'marked_paid', other_name: 'Ben', amount: 40, currency: 'GBP' }, { code: 'balance', net_minor: -4000, currency: 'GBP' }] } })
    renderWithProviders(<LeaveTripSheet tripId="t1" tripName="Ski" userId="anna" baseCurrency="GBP" participants={money.people as never} onClose={vi.fn()} onLeft={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).toBe('You can’t leave Ski yet.Ben says they sent you £40.00. Confirm it first.')
    expect(screen.getByRole('button', { name: 'Open Money' })).toBeTruthy()
  })

  it('Archive: a payment waiting, not a payment to make', () => {
    set()
    renderWithProviders(<ArchiveTripSheet tripId="t1" tripName="Ski" archived={false} onClose={vi.fn()} />)
    const said = screen.getByRole('dialog').textContent!
    expect(said).toContain("A payment to Anna isn't confirmed yet")
    expect(said).not.toContain('Anna pays Ben')
  })
})
