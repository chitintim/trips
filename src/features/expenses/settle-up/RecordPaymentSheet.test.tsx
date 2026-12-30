// @vitest-environment happy-dom
// The "Record a payment" sheet: pick a person, type an amount, one tap records it once; "more than you owe" warns and then records on a second yes; frozen closes it.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useTrip: () => ({ data: { name: 'Japow 2027', base_currency: 'GBP' } }),
  useAllParticipants: () => ({ data: [] }),
  useParticipants: () => ({
    data: [
      { user_id: 'me', active: true, user: { full_name: 'Ada Lovelace' } },
      { user_id: 'sam', active: true, user: { full_name: 'Sam Jones' } },
    ],
  }),
}))

// what the sheet reads to fill itself in: nothing suggested here (the filling in has its own browser tests)
const h = vi.hoisted(() => ({ expenses: { expenses: [] as unknown[] }, settlements: [] as unknown[], carryovers: [] as unknown[] | undefined, carriedLoading: false }))
vi.mock('../../../lib/queries/useExpenses', async (real) => ({ ...(await real<object>()), useExpenses: () => ({ data: h.expenses }) }))
vi.mock('../../../lib/queries/useSettlements', async (real) => ({ ...(await real<object>()), useSettlements: () => ({ data: h.settlements }), useSettlementCarryovers: () => ({ data: h.carryovers, isLoading: h.carriedLoading, isError: h.carryovers === undefined && !h.carriedLoading }) }))

// whom they pay and how is Settle up's concern; here only the writes may take a queued rpc answer
vi.mock('./pay/usePayees', async (real) => ({ ...(await real<object>()), usePayees: () => ({ data: {} }) }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { RecordPaymentSheet } from './RecordPaymentSheet'

function ui(frozen = false, onClose = vi.fn()) {
  return renderWithProviders(
    <ToastProvider>
      <RecordPaymentSheet isOpen onClose={onClose} tripId="t1" baseCurrency="GBP" frozen={frozen} />
    </ToastProvider>
  )
}

beforeEach(() => {
  resetSupabaseMock()
  supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: null })
})

describe('RecordPaymentSheet', () => {
  it('fills nothing in for somebody who owes only because of money not yet confirmed (147 HP 1)', async () => {
    h.settlements = [{ id: 'w1', from_user_id: 'sam', to_user_id: 'me', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2026-08-02T10:00:00Z' }]
    ui()
    await waitFor(() => expect(screen.getByLabelText('Who did you pay?')).toBeTruthy())
    expect((screen.getByLabelText('Who did you pay?') as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('Amount (GBP)') as HTMLInputElement).value).toBe('')
    h.settlements = []
  })

  it('tells a held person there is nothing to pay back yet, and a person who owes nothing of the kind (release 3 review)', async () => {
    h.settlements = [{ id: 'w1', from_user_id: 'sam', to_user_id: 'me', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2026-08-02T10:00:00Z' }]
    ui()
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain("Sam says they sent you £40.00. Nothing to pay back until you've confirmed it."))
    cleanup()
    h.settlements = []
    ui()
    expect(screen.getByRole('dialog').textContent).not.toContain('Nothing to pay back')
  })

  it.each([
    ['a held person', [{ id: 'w1', from_user_id: 'sam', to_user_id: 'me', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2026-08-02T10:00:00Z' }], "Nothing to pay back until you've confirmed it. Record it anyway if it is right."],
    ['anybody else', [], 'That is more than the £40.00 you owe in total. Record it anyway if it is right.'],
  ])('"more than you owe" to %s', async (_who, settlements, warning) => {
    h.settlements = settlements
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', hint: 'over_debt', message: 'over', details: JSON.stringify({ owes_minor: 4000, amount_minor: 6000 }) } })
    ui()
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: /^Record that I paid/ }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(warning))
    h.settlements = []
  })

  // review 181 ruling 1: the gate withholds the invitation to pay, never the record of money already sent. Keep Save working.
  it('warns somebody on hold, and still records what they say they paid', async () => {
    h.expenses = { expenses: [{ id: 'e1', trip_id: 't1', description: 'Dinner', amount: 100, currency: 'GBP', fx_rate: null, paid_by: 'sam', status: null, ai_parsed: false, payment_date: '2026-08-01', line_items: [], claims: [], splits: [{ user_id: 'me', amount: 100 }] }] }
    h.settlements = ['10:00', '10:01'].map((at, i) => ({ id: `w${i}`, from_user_id: 'me', to_user_id: 'sam', amount: 10, currency: 'GBP', status: 'marked_paid', created_at: `2026-08-02T${at}:00Z` }))
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's3', status: 'marked_paid', amount: 25, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 9000 }, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('hold off paying'))
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '25' } })
    expect(screen.getByRole('dialog').textContent).toContain('hold off paying')
    fireEvent.click(screen.getByRole('button', { name: 'Record that I paid Sam £25.00' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_to_user: 'sam', p_amount: 25, p_from_user: null })
    h.expenses = { expenses: [] }
    h.settlements = []
  })

  it('says what it will record once a person and an amount are chosen, and records it with one tap', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 4000 }, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    // with nothing filled in, a tap says what is missing and writes nothing
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }))
    expect(screen.getByRole('alert').textContent).toBe('Choose who you paid.')
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '40' } })
    const button = screen.getByRole('button', { name: 'Record that I paid Sam £40.00' })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByText(/email Sam to ask them to confirm/)).toBeTruthy()
    fireEvent.click(button)
    fireEvent.click(button) // a double tap
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    const args = supabaseMock.rpc.mock.calls[0][1] as Record<string, unknown>
    expect(args).toMatchObject({ p_trip_id: 't1', p_to_user: 'sam', p_amount: 40, p_from_user: null, p_confirm_over: false, p_method: 'Bank transfer', p_ask_duplicate: true })
    expect(typeof args.p_client_id).toBe('string')
  })

  it('an amount that could be two asks which, and records the tapped one', async () => {
    ui()
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '1,250' } })
    expect(screen.queryByRole('button', { name: /^Record that I paid/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^£1,250\.00/ }))
    expect(screen.getByRole('button', { name: 'Record that I paid Sam £1,250.00' })).toBeTruthy()
  })

  it('a foreign amount that cannot be read takes back the figure worked out from it before', async () => {
    h.expenses = { expenses: [{ id: 'x1', trip_id: 't1', amount: 1000, currency: 'JPY', fx_rate: 0.005, fx_rate_date: '2026-08-01', payment_date: '2026-08-01', paid_by: 'me', splits: [], claims: [], line_items: [] }] }
    ui()
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Paid in another currency?' }))
    const foreign = () => screen.getByLabelText(/^I paid/)
    const amount = () => (screen.getByLabelText('Amount (GBP)') as HTMLInputElement).value
    fireEvent.change(foreign(), { target: { value: '2000' } })
    expect(amount()).not.toBe('')
    fireEvent.change(foreign(), { target: { value: '2.000' } })
    expect(amount()).toBe('')
    expect(screen.getByRole('group', { name: 'Which amount did you mean?' })).toBeTruthy()
    h.expenses = { expenses: [] }
  })

  it('"They paid me" records the other person as the payer', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's2', status: 'confirmed', amount: 5, from_user_id: 'sam', to_user_id: 'me', replayed: false, owes_minor: 500 }, error: null })
    ui()
    fireEvent.click(screen.getByRole('tab', { name: 'They paid me' }))
    fireEvent.change(screen.getByLabelText('Who paid you?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record that Sam paid me £5.00' }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalled())
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_to_user: 'me', p_from_user: 'sam', p_amount: 5 })
  })

  it('warns when it is more than is owed, and only a second yes records it', async () => {
    supabaseMock.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'x', code: 'P0001', hint: 'over_debt', details: '{"owes_minor": 1000, "amount_minor": 4000}' } })
      .mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 1000 }, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record that I paid Sam £40.00' }))
    expect(await screen.findByText(/more than the £10.00 you owe in total/)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Record it anyway' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(supabaseMock.rpc.mock.calls[1][1]).toMatchObject({ p_confirm_over: true })
    expect(supabaseMock.rpc.mock.calls[1][1].p_client_id).toBe(supabaseMock.rpc.mock.calls[0][1].p_client_id)
  })

  it('a refusal is shown in plain words and the sheet stays open', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'RAW DB TEXT', code: 'P0001', hint: 'frozen' } })
    const onClose = vi.fn()
    ui(false, onClose)
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record that I paid Sam £3.00' }))
    expect((await screen.findByRole('alert')).textContent).toContain('frozen')
    expect(screen.queryByText(/RAW DB TEXT/)).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('while frozen it explains and offers no form', () => {
    ui(true)
    expect(screen.getByText(/Balances are frozen while people settle up/)).toBeTruthy()
    expect(screen.queryByLabelText('Amount (GBP)')).toBeNull()
  })
})

describe('RecordPaymentSheet: already on record (nothing is written until the person says)', () => {
  const existing = (p: Record<string, unknown> = {}) => ({ id: 'other', status: 'marked_paid', recorded_by: 'sam', recorded_by_name: 'Sam Jones', recorded_at: '2026-12-22T10:00:00Z', ...p })
  const refusal = (p: Record<string, unknown> = {}) => ({ data: null, error: { message: 'x', code: 'P0001', hint: 'possible_duplicate', details: JSON.stringify(existing(p)) } })
  const saved = (p: Record<string, unknown> = {}) => ({ data: { id: 's9', status: 'marked_paid', amount: 8, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 4000, ...p }, error: null })
  const TITLE = 'Sam Jones already recorded this payment'
  // what the server holds when the payments are read again
  const onServer = (...rows: Record<string, unknown>[]) =>
    supabaseMock.from.mockImplementation(() => {
      const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: rows, error: null }) }
      return q
    })
  beforeEach(() => void onServer({ id: 'other', status: 'marked_paid' }))
  const type = (amount: string) => fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: amount } })
  const record = (theyPaid = false) => {
    if (theyPaid) fireEvent.click(screen.getByRole('tab', { name: 'They paid me' }))
    fireEvent.change(screen.getByLabelText(theyPaid ? 'Who paid you?' : 'Who did you pay?'), { target: { value: 'sam' } })
    type('8')
    fireEvent.click(screen.getByRole('button', { name: theyPaid ? 'Record that Sam paid me £8.00' : 'Record that I paid Sam £8.00' }))
  }
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const calls = () => supabaseMock.rpc.mock.calls.map((c) => [c[0], c[1] as Record<string, unknown>] as const)
  const calledTimes = (n: number) => waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(n))

  it('says who recorded it and where it stands; "It’s the same one" (payer) writes nothing and emails nobody', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal())
    const onClose = vi.fn()
    ui(false, onClose)
    record()
    expect(await screen.findByText(TITLE)).toBeTruthy()
    expect(screen.getByText('Sam hasn’t confirmed it yet.')).toBeTruthy()
    tap('It’s the same one')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls().map((c) => c[0])).toEqual(['record_payment'])
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it('a confirmed one, recorded by me, is said so', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal({ status: 'confirmed', recorded_by: 'me', recorded_by_name: 'Ada Lovelace' }))
    ui()
    record()
    expect(await screen.findByText('You already recorded this payment')).toBeTruthy()
    expect(screen.getByText('It has been received and is counted.')).toBeTruthy()
  })

  it('"It’s the same one" as the receiver of a waiting payment confirms that one, in one tap', async () => {
    Object.assign(supabaseMock.auth, { getUser: vi.fn(async () => ({ data: { user: { id: 'me' } }, error: null })) })
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce({ data: { payment: { id: 'other', status: 'confirmed', to_user_id: 'me' }, changed: true }, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    record(true)
    await screen.findByText(TITLE)
    expect(screen.getByText(/You haven’t confirmed it yet/)).toBeTruthy()
    tap('It’s the same one')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls()[1]).toMatchObject(['set_payment_status', { p_settlement_id: 'other', p_from: 'marked_paid', p_to: 'confirmed' }])
    expect(calls()).toHaveLength(2)
    // the existing "confirmed" notice, as "Confirm received" on Settle up sends it
    await waitFor(() => expect(supabaseMock.functions.invoke).toHaveBeenCalledWith('payment-notice', { body: { settlement_id: 'other', event: 'confirmed' } }))
  })

  it('a confirm that fails leaves the question up; closing then writes and sends nothing', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce({ data: null, error: { message: 'This payment has changed. Reload to see where it stands.', code: 'P0001', hint: 'payment_changed' } })
    const onClose = vi.fn()
    ui(false, onClose)
    record(true)
    await screen.findByText(TITLE)
    tap('It’s the same one')
    expect(await screen.findByText(/This payment has changed/)).toBeTruthy()
    expect(screen.getByText(TITLE)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect(calls().map((c) => c[0])).toEqual(['record_payment', 'set_payment_status'])
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it.each([false, true])('the other payment was removed while the question showed: says so and records it on "Record it" (receiver: %s)', async (theyPaid) => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce(saved())
    const onClose = vi.fn()
    ui(false, onClose)
    record(theyPaid)
    await screen.findByText(TITLE)
    onServer()
    tap('It’s the same one')
    expect(await screen.findByText('That earlier payment has since been removed')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect(calls()).toHaveLength(1)
    tap('Record it')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls()[1][1]).toMatchObject({ p_client_id: calls()[0][1].p_client_id, p_ask_duplicate: true })
  })

  it('already confirmed by the time of "the same one": nothing to do, no second line', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal())
    onServer({ id: 'other', status: 'confirmed' })
    const onClose = vi.fn()
    ui(false, onClose)
    record(true)
    await screen.findByText(TITLE)
    tap('It’s the same one')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls().map((c) => c[0])).toEqual(['record_payment'])
    expect(supabaseMock.from.mock.calls.map((c) => c[0])).not.toContain('activity_feed')
  })

  it('"Record anyway" records under a fresh id without asking, and only then is the receiver asked', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce(saved())
    const onClose = vi.fn()
    ui(false, onClose)
    record()
    await screen.findByText(TITLE)
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
    tap('Record anyway')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [[, first], [, second]] = calls()
    expect(first.p_ask_duplicate).toBe(true)
    expect(second.p_ask_duplicate).toBe(false)
    expect(second.p_client_id).not.toBe(first.p_client_id)
    await waitFor(() => expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1))
  })

  it('a lost reply after "Record anyway" is retried under the same new id', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } }).mockResolvedValueOnce(saved({ replayed: true }))
    ui()
    record()
    await screen.findByText(TITLE)
    tap('Record anyway')
    await screen.findByText(/Couldn't record the payment/)
    tap('Record that I paid Sam £8.00')
    await calledTimes(3)
    expect(calls()[2][1]).toMatchObject({ p_client_id: calls()[1][1].p_client_id, p_ask_duplicate: false })
  })

  it.each([
    ['amount', () => type('18'), 'Record that I paid Sam £18.00'],
    ['date', () => fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: '2026-01-02' } }), 'Record that I paid Sam £8.00'],
  ])('changing the %s after the question clears it and takes a new id, so the change can never be swallowed', async (_what, change, button) => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal()).mockResolvedValueOnce(saved({ amount: 18 }))
    const onClose = vi.fn()
    ui(false, onClose)
    record()
    await screen.findByText(TITLE)
    change()
    expect(screen.queryByText(TITLE)).toBeNull()
    tap(button)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls()[1][1].p_client_id).not.toBe(calls()[0][1].p_client_id)
    expect(calls()[1][1].p_ask_duplicate).toBe(true)
    expect(screen.queryByText('It was already saved.')).toBeNull()
  })

  it('changing the person or direction clears the question too', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal())
    ui()
    record()
    await screen.findByText(TITLE)
    fireEvent.click(screen.getByRole('tab', { name: 'They paid me' }))
    expect(screen.queryByText(TITLE)).toBeNull()
  })

  it('the reviewer’s case: £8 saved but the reply lost, changed to £18: a new id, so £18 is recorded', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } }).mockResolvedValueOnce(saved({ amount: 18 }))
    ui()
    record()
    await screen.findByText(/Couldn't record the payment/)
    type('18')
    tap('Record that I paid Sam £18.00')
    await calledTimes(2)
    expect(calls()[1][1]).toMatchObject({ p_amount: 18 })
    expect(calls()[1][1].p_client_id).not.toBe(calls()[0][1].p_client_id)
  })

  it('"more than you owe" agreed first is still agreed on "Record anyway"', async () => {
    supabaseMock.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'x', code: 'P0001', hint: 'over_debt', details: '{"owes_minor": 0, "amount_minor": 800}' } })
      .mockResolvedValueOnce(refusal())
      .mockResolvedValueOnce(saved())
    ui()
    record()
    await screen.findByText(/you owe nothing/)
    tap('Record it anyway')
    await screen.findByText(TITLE)
    tap('Record anyway')
    await calledTimes(3)
    expect(calls()[2][1]).toMatchObject({ p_confirm_over: true, p_ask_duplicate: false })
  })
})

describe('while the balances carried from other trips are being read', () => {
  const dinner = { id: 'e', paid_by: 'sam', amount: 40, currency: 'GBP', base_currency_amount: 40, status: 'confirmed', split_type: 'equal', splits: ['me', 'sam'].map((user_id) => ({ user_id, amount: 20, base_currency_amount: 20 })) }
  const sheet = () => (
    <ToastProvider>
      <RecordPaymentSheet isOpen onClose={vi.fn()} tripId="t1" baseCurrency="GBP" frozen={false} />
    </ToastProvider>
  )
  const amount = () => (screen.getByLabelText('Amount (GBP)') as HTMLInputElement).value

  it('suggests no amount and records nothing; then fills in the right one', async () => {
    Object.assign(h, { expenses: { expenses: [dinner] }, carryovers: undefined, carriedLoading: true })
    const view = renderWithProviders(sheet())
    expect(amount()).toBe('')
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    expect(amount()).toBe('')
    // a figure typed by hand is kept, and still waits to be recorded
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Record that I paid/ }))
    await new Promise((r) => setTimeout(r, 20))
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
    cleanup()
    view.unmount()

    const second = renderWithProviders(sheet())
    expect(amount()).toBe('')
    Object.assign(h, { carryovers: [], carriedLoading: false })
    second.rerender(sheet())
    await waitFor(() => expect(amount()).toBe('20.00'))
    Object.assign(h, { expenses: { expenses: [] }, carryovers: [] })
  })

  // review 171 M1: whether they may be asked to pay is not known without the carried balances
  it('with the carried balances unreadable, "I paid" cannot be recorded and says so; money received still can', async () => {
    h.carryovers = undefined
    try {
      ui()
      fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
      fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '3' } })
      expect(screen.getByText("Couldn't load the balances from other trips")).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull()
      fireEvent.click(screen.getByText('They paid me'))
      expect(screen.getByRole('button', { name: /^Record/ })).toBeTruthy()
    } finally {
      h.carryovers = []
    }
  })

  it('while they are being read, "I paid" is busy and a tap writes nothing', () => {
    h.carryovers = undefined
    h.carriedLoading = true
    try {
      ui()
      fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
      fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '3' } })
      fireEvent.click(screen.getByRole('button', { name: /Record that I paid Sam/ }))
      expect(supabaseMock.rpc).not.toHaveBeenCalled()
    } finally {
      h.carryovers = []
      h.carriedLoading = false
    }
  })
})

describe('"Paid in another currency?" with a note of the person\'s own (review 184, S1)', () => {
  it.each(['2.000', '1.5'])('a foreign amount that becomes "%s" still takes the converted figure back, and nothing can be saved', (bad) => {
    h.expenses = { expenses: [{ id: 'x1', trip_id: 't1', amount: 1000, currency: 'JPY', fx_rate: 0.005, fx_rate_date: '2026-08-01', payment_date: '2026-08-01', paid_by: 'me', splits: [], claims: [], line_items: [] }] }
    ui()
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Paid in another currency?' }))
    const foreign = () => screen.getByLabelText(/^I paid/)
    const amount = () => (screen.getByLabelText('Amount (GBP)') as HTMLInputElement).value
    fireEvent.change(foreign(), { target: { value: '2000' } })
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'dinner' } })
    expect(amount()).toBe('10.00')
    fireEvent.change(foreign(), { target: { value: bad } })
    expect(amount()).toBe('')
    expect(screen.queryByRole('button', { name: /^Record that I paid Sam £/ })).toBeNull()
    h.expenses = { expenses: [] }
  })

  it('the note written for the figure goes with it, so a figure then typed by hand is not saved with it; a note of the person\'s own stays', () => {
    h.expenses = { expenses: [{ id: 'x1', trip_id: 't1', amount: 1000, currency: 'JPY', fx_rate: 0.005, fx_rate_date: '2026-08-01', payment_date: '2026-08-01', paid_by: 'me', splits: [], claims: [], line_items: [] }] }
    ui()
    fireEvent.click(screen.getByRole('button', { name: 'Paid in another currency?' }))
    const note = () => (screen.getByLabelText('Note (optional)') as HTMLTextAreaElement).value
    const foreign = (value: string) => fireEvent.change(screen.getByLabelText(/^I paid/), { target: { value } })
    foreign('2000')
    expect(note()).toMatch(/2,000 in cash$/)
    foreign('2.000')
    expect(note()).toBe('')
    foreign('2000')
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'dinner' } })
    foreign('1.5')
    expect(note()).toBe('dinner')
    h.expenses = { expenses: [] }
  })

  it('a figure the person has changed themselves stays', () => {
    h.expenses = { expenses: [{ id: 'x1', trip_id: 't1', amount: 1000, currency: 'JPY', fx_rate: 0.005, fx_rate_date: '2026-08-01', payment_date: '2026-08-01', paid_by: 'me', splits: [], claims: [], line_items: [] }] }
    ui()
    fireEvent.click(screen.getByRole('button', { name: 'Paid in another currency?' }))
    fireEvent.change(screen.getByLabelText(/^I paid/), { target: { value: '2000' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '11' } })
    fireEvent.change(screen.getByLabelText(/^I paid/), { target: { value: '2.000' } })
    expect((screen.getByLabelText('Amount (GBP)') as HTMLInputElement).value).toBe('11')
    h.expenses = { expenses: [] }
  })
})
