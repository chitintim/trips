// @vitest-environment happy-dom
// The pay buttons and the "Did you pay?" question: a tap only opens or copies; nothing is written until the person says yes after coming back.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../../lib/supabase', async () => (await import('../../../../test/supabaseMock')).supabaseModule())
const h = vi.hoisted(() => ({ mutate: vi.fn(), settlements: [] as { id: string; status: string; amount: number }[] }))
vi.mock('../../../../lib/queries/useSettlements', () => ({
  useSettlements: () => ({ data: h.settlements }),
  useUpdateSettlementStatus: () => ({ mutate: h.mutate, isPending: false }),
}))
// whether they may be asked to pay has its own tests (PayReturnPrompt.held.test.tsx): here they may
vi.mock('../../../../lib/queries/useHeld', async () => {
  const { PERMIT } = await import('../../../../test/payPermit')
  return { usePayGate: () => PERMIT }
})
vi.mock('../../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))

import { supabaseMock, resetSupabaseMock } from '../../../../test/supabaseMock'
import { renderWithProviders } from '../../../../test/renderWithProviders'
import { ToastProvider } from '../../../../components/ui'
import { PayOptions } from './PayOptions'
import { PERMIT } from '../../../../test/payPermit'
import { PayReturnPrompt } from './PayReturnPrompt'
import { askAboutPayment, clearPayment, rememberPayment, startPayment } from './pendingPayment'
import { EMPTY_PAYEE, type Payee } from './usePayees'

const payee: Payee = {
  handles: { monzo: 'samj', paypal: 'SamJ', uk_sort_code: '123456', uk_account_number: '12345678' },
  other: { rails: [{ label: 'PayNow', value: '999' }], notes: 'Cash is fine' },
  addedAt: '2026-11-01T10:00:00Z',
  changedAt: '2026-11-01T10:00:00Z',
  visible: true,
}

function ui(p: Payee = payee, settlementId: string | null = null, canPay = true) {
  return renderWithProviders(
    <ToastProvider>
      <PayReturnPrompt tripId="t1" userId="me" />
      <PayOptions
        payee={p}
        payeeName="Sam"
        amountMinor={5200}
        currency="GBP"
        tripName="Japow 2027"
        {...(canPay ? { canPay: true as const, permit: PERMIT } : { canPay: false as const })}
        onStart={(method) => startPayment({ userId: 'me', tripId: 't1', settlementId, toUserId: 'sam', toName: 'Sam', amountMinor: 5200, currency: 'GBP', method, clientId: 'c1' })}
      />
    </ToastProvider>
  )
}
const comeBack = () => act(() => void window.dispatchEvent(new Event('focus')))
const question = () => screen.queryByText('Did you pay Sam £52.00?')

// Node's own experimental localStorage hides happy-dom's here: a plain in-memory one.
const store = new Map<string, string>()
Object.defineProperty(window, 'localStorage', { value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }, configurable: true })

beforeEach(() => {
  clearPayment()
  resetSupabaseMock()
  supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: null })
  h.mutate.mockReset()
  h.settlements = [{ id: 's1', status: 'suggested', amount: 52 }]
})

describe('PayOptions', () => {
  it('shows the saved methods with exact links that leak nothing, and says who moves the money', () => {
    ui()
    const paypal = screen.getByRole('link', { name: 'Pay Sam £52.00 with PayPal' })
    expect(paypal.getAttribute('href')).toBe('https://paypal.me/SamJ/52.00GBP')
    expect(paypal.getAttribute('rel')).toBe('noopener noreferrer')
    expect(paypal.getAttribute('target')).toBe('_blank')
    expect(screen.getByRole('link', { name: 'Pay Sam with Monzo' }).getAttribute('href')).toBe('https://monzo.me/samj')
    // the lines are drawn in parts (so a number never splits): read each line whole
    const lines = screen.getByTestId('pay-options').textContent
    expect(lines).toContain('type £52.00 yourself')
    expect(screen.getByText(/The money goes straight to .*, never through this app/)).toBeTruthy()
    expect(lines).toContain('PayNow: 999')
    expect(lines).toContain('Reference: Japow 2027')
    expect(screen.getByText(/^Sam added how they'd like to be paid on .*Nov/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('warns when the details changed in the last 24 hours', () => {
    ui({ ...payee, changedAt: '2026-11-16T03:00:00Z' })
    expect(screen.getByRole('alert').textContent).toMatch(/changed in the last 24 hours/)
    expect(screen.getByText(/Sam changed how/)).toBeTruthy()
  })

  it('says so when there is nothing saved', () => {
    ui(EMPTY_PAYEE)
    expect(screen.getByText(/Sam hasn't added a way to be paid yet/)).toBeTruthy()
  })

  it('once marked paid there are no pay buttons', () => {
    ui(payee, 's1', false)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy bank details' })).toBeTruthy()
  })

  it('copies from the tap and shows "Copied"', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    ui()
    fireEvent.click(screen.getByRole('button', { name: 'Copy bank details' }))
    expect(writeText).toHaveBeenCalledWith('Sort code 12-34-56\nAccount number 12345678\nAmount GBP 52.00\nReference Japow 2027')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy())
  })
})

describe('the return question', () => {
  it('appears only after coming back, and "Not yet" writes nothing', () => {
    ui()
    fireEvent.click(screen.getByRole('link', { name: 'Pay Sam with Monzo' }))
    expect(question()).toBeNull()
    comeBack()
    expect(question()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }))
    expect(question()).toBeNull()
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
    expect(h.mutate).not.toHaveBeenCalled()
  })

  it('"Yes" on an unfrozen balance records it once with record_payment, waiting for the payee', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 'n1', status: 'marked_paid', replayed: false }, error: null })
    ui()
    fireEvent.click(screen.getByRole('link', { name: 'Pay Sam £52.00 with PayPal' }))
    comeBack()
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
    const yes = screen.getByRole('button', { name: 'Yes, mark as paid' })
    fireEvent.click(yes)
    fireEvent.click(yes)
    await waitFor(() => expect(question()).toBeNull())
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.rpc.mock.calls[0]).toEqual(['record_payment', expect.objectContaining({ p_trip_id: 't1', p_to_user: 'sam', p_amount: 52, p_method: 'PayPal', p_client_id: 'c1', p_from_user: null })])
  })

  const refusal = { data: null, error: { message: 'x', code: 'P0001', hint: 'possible_duplicate', details: JSON.stringify({ id: 'other', status: 'marked_paid', recorded_by: 'me', recorded_by_name: 'Ada', recorded_at: '2026-12-22T10:00:00Z' }) } }
  const onServer = (...rows: Record<string, unknown>[]) =>
    supabaseMock.from.mockImplementation(() => {
      const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: rows, error: null }) }
      return q
    })
  const calls = () => supabaseMock.rpc.mock.calls.map((c) => c[1] as Record<string, unknown>)
  const askedTwice = async () => {
    ui()
    fireEvent.click(screen.getByRole('link', { name: 'Pay Sam with Monzo' }))
    comeBack()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as paid' }))
    await screen.findByText('You already recorded this payment')
  }

  it('already on record: "the same one" sends nothing more', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal)
    onServer({ id: 'other', status: 'marked_paid' })
    await askedTwice()
    fireEvent.click(screen.getByRole('button', { name: 'It’s the same one' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it('already on record: "Record anyway" sends a new id without asking, and the same one on retry', async () => {
    supabaseMock.rpc
      .mockResolvedValueOnce(refusal)
      .mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } })
      .mockResolvedValueOnce({ data: { id: 'n1', status: 'marked_paid', replayed: true }, error: null })
    await askedTwice()
    fireEvent.click(screen.getByRole('button', { name: 'Record anyway' }))
    await screen.findByText(/Couldn't record the payment/)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as paid' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(calls()[0]).toMatchObject({ p_client_id: 'c1', p_ask_duplicate: true })
    expect(calls()[1].p_client_id).not.toBe('c1')
    expect(calls()[1].p_ask_duplicate).toBe(false)
    expect(calls()[2]).toMatchObject({ p_client_id: calls()[1].p_client_id, p_ask_duplicate: false })
  })

  it('already on record but removed since: "the same one" says so, and "Record it" records it', async () => {
    supabaseMock.rpc.mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: { id: 'n1', status: 'marked_paid', replayed: false }, error: null })
    onServer()
    await askedTwice()
    fireEvent.click(screen.getByRole('button', { name: 'It’s the same one' }))
    expect(await screen.findByText('That earlier payment has since been removed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Record it' }))
    await waitFor(() => expect(question()).toBeNull())
    expect(calls()[1]).toMatchObject({ p_client_id: 'c1', p_ask_duplicate: true })
  })

  it('"Yes" on a frozen payment uses the mark-paid flow', () => {
    ui(payee, 's1')
    fireEvent.click(screen.getByRole('link', { name: 'Pay Sam with Monzo' }))
    comeBack()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as paid' }))
    expect(h.mutate).toHaveBeenCalledWith(expect.objectContaining({ settlementId: 's1', status: 'marked_paid', payment_method: 'Monzo' }), expect.anything())
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
  })

  it('is dropped when the payment was already marked from elsewhere', () => {
    h.settlements = [{ id: 's1', status: 'marked_paid', amount: 52 }]
    ui(payee, 's1')
    fireEvent.click(screen.getByRole('link', { name: 'Pay Sam with Monzo' }))
    comeBack()
    expect(question()).toBeNull()
  })

  it('is asked again after the page was reloaded, and only of the same person', () => {
    window.localStorage.setItem('trips:pay-return', JSON.stringify({ userId: 'other', tripId: 't1', settlementId: null, toUserId: 'sam', toName: 'Sam', amountMinor: 5200, currency: 'GBP', method: 'Monzo', clientId: 'c2', startedAt: Date.now() }))
    ui()
    expect(question()).toBeNull()
  })
})

describe('"I\'ve paid this" and the copy buttons', () => {
  const p = { userId: 'me', tripId: 't1', settlementId: null, toUserId: 'sam', toName: 'Sam', currency: 'GBP', method: 'Bank transfer' }
  const show = (nowMinor: number | null = null) =>
    renderWithProviders(
      <ToastProvider>
        <PayReturnPrompt tripId="t1" userId="me" changeable={false} suggestedNowMinor={() => nowMinor} />
      </ToastProvider>
    )

  it('asks at once', () => {
    show()
    act(() => askAboutPayment({ ...p, amountMinor: 5200, clientId: 'a' }))
    expect(question()).toBeTruthy()
  })

  it('a copy does not ask while the person is still here; "I\'ve paid this" then asks about the copied figure and says it moved', () => {
    show(6400)
    act(() => rememberPayment({ ...p, amountMinor: 5200, clientId: 'a' }))
    expect(question()).toBeNull()
    act(() => askAboutPayment({ ...p, amountMinor: 6400, clientId: 'b' }))
    expect(question()).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('The amount has changed to £64.00 since.')
  })

  it('copying the same figure again does not hide a question already showing', () => {
    show()
    act(() => askAboutPayment({ ...p, amountMinor: 5200, clientId: 'a' }))
    act(() => rememberPayment({ ...p, amountMinor: 5200, clientId: 'b' }))
    expect(question()).toBeTruthy()
  })

  it('says when nothing is suggested to them any more', () => {
    show(0)
    act(() => askAboutPayment({ ...p, amountMinor: 5200, clientId: 'a' }))
    expect(screen.getByRole('status').textContent).toBe('Nothing is suggested to Sam any more. Check before you say yes.')
  })
})
