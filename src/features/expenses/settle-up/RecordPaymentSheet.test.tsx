// @vitest-environment happy-dom
// The "Record a payment" sheet: pick a person, type an amount, one tap records it once; "more than you owe" warns and then records on a second yes; frozen closes it.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useTrip: () => ({ data: { name: 'Japow 2027' } }),
  useParticipants: () => ({
    data: [
      { user_id: 'me', active: true, user: { full_name: 'Ada Lovelace' } },
      { user_id: 'sam', active: true, user: { full_name: 'Sam Jones' } },
    ],
  }),
}))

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
    expect(args).toMatchObject({ p_trip_id: 't1', p_to_user: 'sam', p_amount: 40, p_from_user: null, p_confirm_over: false, p_method: 'Cash' })
    expect(typeof args.p_client_id).toBe('string')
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

describe('RecordPaymentSheet: the other person recorded it too', () => {
  const theirs = { id: 'other', recorded_by: 'sam', recorded_by_name: 'Sam Jones' }
  const mine = { id: 's9', status: 'marked_paid', amount: 8, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 4000, possible_duplicate: theirs }
  const record = () => {
    fireEvent.change(screen.getByLabelText('Who did you pay?'), { target: { value: 'sam' } })
    fireEvent.change(screen.getByLabelText('Amount (GBP)'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record that I paid Sam £8.00' }))
  }
  const rpcNames = () => supabaseMock.rpc.mock.calls.map((c) => c[0])

  it('"It’s the same one" takes mine off again and sends no email', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: mine, error: null }).mockResolvedValueOnce({ data: { removed: true, already: false }, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    record()
    expect(await screen.findByText('Sam Jones already recorded this payment.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'It’s the same one' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(rpcNames()).toEqual(['record_payment', 'delete_recorded_payment'])
    expect(supabaseMock.rpc.mock.calls[1][1]).toEqual({ p_settlement_id: 's9' })
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it('"Record anyway" keeps both and then asks the receiver', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: mine, error: null })
    const onClose = vi.fn()
    ui(false, onClose)
    record()
    await screen.findByText('Sam Jones already recorded this payment.')
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Record anyway' }))
    await waitFor(() => expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1))
    expect(onClose).toHaveBeenCalled()
    expect(rpcNames()).toEqual(['record_payment'])
  })

  it('refused as more than is owed: "It’s the same one" writes nothing, "Record anyway" insists', async () => {
    const refusal = { data: null, error: { message: 'x', code: 'P0001', hint: 'over_debt', details: JSON.stringify({ owes_minor: 0, amount_minor: 800, possible_duplicate: theirs }) } }
    supabaseMock.rpc.mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: mine, error: null })
    ui()
    record()
    await screen.findByText('Sam Jones already recorded this payment.')
    fireEvent.click(screen.getByRole('button', { name: 'Record anyway' }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(2))
    expect(supabaseMock.rpc.mock.calls[1][1]).toMatchObject({ p_confirm_over: true })
    expect((supabaseMock.rpc.mock.calls[1][1] as { p_client_id: string }).p_client_id).toBe((supabaseMock.rpc.mock.calls[0][1] as { p_client_id: string }).p_client_id)
  })
})
