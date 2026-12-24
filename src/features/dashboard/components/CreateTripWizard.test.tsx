// @vitest-environment happy-dom
// The create-trip wizard (W2-E): one all-or-nothing call with one id, "Next" says why it is off, editing is one page that saves only what changed.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { CreateTripWizard } from './CreateTripWizard'
import type { Trip } from '../../../types'

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
function renderWizard(props: Partial<React.ComponentProps<typeof CreateTripWizard>> = {}) {
  const onClose = vi.fn()
  renderWithProviders(
    <ToastProvider>
      <Routes>
        <Route path="/" element={<CreateTripWizard isOpen onClose={onClose} {...props} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </ToastProvider>
  )
  return onClose
}
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const next = () => fireEvent.click(screen.getByRole('button', { name: /^next$/i }))

beforeEach(() => resetSupabaseMock())

describe('CreateTripWizard (create)', () => {
  it('"Next" stays solid, says what is missing when tapped, and goes on once the basics are in', () => {
    renderWizard()
    const button = () => screen.getByRole('button', { name: /^next$/i }) as HTMLButtonElement
    expect(button().disabled).toBe(false)
    next()
    expect(screen.getByRole('alert').textContent).toMatch(/name/i)
    expect(document.activeElement?.id).toBe('trip-name')
    type(/trip name/i, 'Chamonix 2027')
    next()
    expect(screen.getByRole('alert').textContent).toBe('Say where the trip is.')
    type(/location/i, 'Chamonix, France')
    expect(screen.queryByRole('alert')).toBeNull()
    next()
    expect(screen.getByLabelText(/start date/i)).toBeTruthy()
  })

  it('two quick taps on "Create trip" make ONE create_trip_v2 call with one id and the trip zone, then open the trip', async () => {
    let release!: (v: unknown) => void
    supabaseMock.rpc.mockReturnValue(new Promise((res) => { release = res }))
    renderWizard()
    type(/trip name/i, 'Chamonix 2027')
    type(/location/i, 'Chamonix, France')
    next()
    type(/start date/i, '2027-03-01')
    type(/end date/i, '2027-03-05')
    fireEvent.change(screen.getByLabelText(/time zone of the trip/i), { target: { value: 'Europe/Paris' } })
    next()
    const create = screen.getByRole('button', { name: /create trip/i })
    fireEvent.click(create)
    fireEvent.click(create)
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(1))
    const [fn, args] = supabaseMock.rpc.mock.calls[0]
    expect(fn).toBe('create_trip_v2')
    expect(args.p_trip).toMatchObject({ name: 'Chamonix 2027', location: 'Chamonix, France', start_date: '2027-03-01', end_date: '2027-03-05', status: 'gathering_interest', time_zone: 'Europe/Paris' })
    expect(args.p_date_poll).toBeNull()
    release({ data: args.p_client_id, error: null })
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/${args.p_client_id}`))
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
  })

  it('a failure leaves the wizard open with everything typed, and the retry sends the SAME id (so no orphan trip and no second trip)', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Pick a start date and an end date that is the same day or later.', code: '22023', hint: 'bad_dates' } })
    renderWizard()
    type(/trip name/i, 'Chamonix')
    type(/location/i, 'France')
    next()
    type(/start date/i, '2027-03-01')
    type(/end date/i, '2027-03-05')
    next()
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    expect(await screen.findByText(/couldn't create the trip/i)).toBeTruthy()
    supabaseMock.rpc.mockResolvedValueOnce({ data: 'whatever', error: null })
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(2))
    expect(supabaseMock.rpc.mock.calls[1][1].p_client_id).toBe(supabaseMock.rpc.mock.calls[0][1].p_client_id)
  })

  it('"let the group choose" sends the date choices inside the same call', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: 'id', error: null })
    renderWizard()
    type(/trip name/i, 'Chamonix')
    type(/location/i, 'France')
    next()
    fireEvent.click(screen.getByRole('tab', { name: /let the group choose/i }))
    next()
    expect(screen.getByRole('alert').textContent).toMatch(/at least two/i)
    const dates = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[]
    ;[['2027-04-05', '2027-04-09'], ['2027-03-01', '2027-03-05']].forEach(([from, to], i) => {
      fireEvent.change(dates[i * 2], { target: { value: from } })
      fireEvent.change(dates[i * 2 + 1], { target: { value: to } })
    })
    next()
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(1))
    const args = supabaseMock.rpc.mock.calls[0][1]
    expect(args.p_date_poll.ranges).toEqual([
      { start: '2027-03-01', end: '2027-03-05', title: '1–5 Mar 2027' },
      { start: '2027-04-05', end: '2027-04-09', title: '5–9 Apr 2027' },
    ])
    expect(args.p_trip).toMatchObject({ start_date: '2027-03-01', end_date: '2027-03-05' })
  })
})

describe('CreateTripWizard (edit)', () => {
  const trip = { id: 'trip-1', name: 'Chamonix', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', status: 'confirming_participants', is_public: false, time_zone: null } as unknown as Trip

  /** supabase.from('trips').update(x).eq().select() records x and answers one row. */
  function recordUpdate() {
    const updates: unknown[] = []
    const chain: Record<string, unknown> = {}
    chain.update = vi.fn((x: unknown) => { updates.push(x); return chain })
    chain.eq = vi.fn(() => chain)
    chain.select = vi.fn(() => Promise.resolve({ data: [{ id: 'trip-1' }], error: null }))
    supabaseMock.from.mockReturnValue(chain)
    return updates
  }

  it('is ONE page (no steps) and lists the five stage names once each', () => {
    renderWizard({ editTrip: trip })
    expect(screen.queryByRole('button', { name: /^next$/i })).toBeNull()
    for (const label of [/trip name/i, /location/i, /start date/i, /end date/i, /time zone of the trip/i, /trip stage/i]) expect(screen.getByLabelText(label)).toBeTruthy()
    const options = Array.from(screen.getByLabelText(/trip stage/i).querySelectorAll('option')).map((o) => o.textContent)
    expect(options).toEqual(["Who's coming", 'Planning', 'Ready to go', 'On the trip', 'Finished'])
  })

  it('saves ONLY what changed: a name change does not send the dates, the stage ("Getting replies" stays) or anything else', async () => {
    const updates = recordUpdate()
    renderWizard({ editTrip: trip })
    type(/trip name/i, 'Chamonix 2027')
    const save = screen.getByRole('button', { name: /save changes/i })
    fireEvent.click(save)
    fireEvent.click(save)
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toEqual({ name: 'Chamonix 2027' })
  })

  it('moving the stage back past what the dates say needs a tick first', async () => {
    const updates = recordUpdate()
    // the trip is on its dates "today" (the test clock is pinned to 2026-11-16)
    const underway = { ...trip, status: 'trip_ongoing', start_date: '2026-11-14', end_date: '2026-11-20' } as unknown as Trip
    renderWizard({ editTrip: underway })
    fireEvent.change(screen.getByLabelText(/trip stage/i), { target: { value: 'booking_details' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    expect(screen.getByText(/tick the box to move the trip back/i)).toBeTruthy()
    expect(updates).toHaveLength(0)
    fireEvent.click(screen.getByRole('checkbox', { name: /move it back anyway/i }))
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toEqual({ status: 'booking_details' })
  })

  it('a zone change is saved as time_zone alone', async () => {
    const updates = recordUpdate()
    renderWizard({ editTrip: trip })
    fireEvent.change(screen.getByLabelText(/time zone of the trip/i), { target: { value: 'Asia/Tokyo' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toEqual({ time_zone: 'Asia/Tokyo' })
  })
})

describe('a main currency with three decimals', () => {
  const sentence = 'Trips can\'t use KWD as the main currency yet — pick another, and add costs in KWD as you go.'
  const kuwait = { id: 'old', name: 'Kuwait', location: 'Kuwait City', start_date: '2025-01-01', end_date: '2025-01-05', base_currency: 'KWD', accommodation_cost_currency: null, capacity_limit: null, confirmation_enabled: false, time_zone: 'Asia/Kuwait' } as unknown as Trip
  const toExtras = () => {
    type(/trip name/i, 'Kuwait again')
    next()
    type(/start date/i, '2027-03-01')
    type(/end date/i, '2027-03-05')
    next()
  }

  it('copied from the last trip: the form says so, refuses, and takes another', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: 'x', error: null })
    supabaseMock.from.mockReturnValue({ update: () => ({ eq: () => ({ select: async () => ({ data: [{ id: 'x' }], error: null }) }) }), select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }) }) } as never)
    renderWizard({ fromTrip: kuwait })
    toExtras()
    expect(screen.getByText(sentence)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    expect(supabaseMock.rpc.mock.calls.filter(([fn]) => fn === 'create_trip_v2')).toHaveLength(0)
    const main = screen.getByLabelText(/main currency/i) as HTMLSelectElement
    expect([...main.options].map((o) => o.value)).not.toContain('KWD')
    fireEvent.change(main, { target: { value: 'EUR' } })
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    await waitFor(() => expect(supabaseMock.rpc.mock.calls.filter(([fn]) => fn === 'create_trip_v2')).toHaveLength(1))
  })

  it('refused by the server: the same sentence', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no', code: 'P0001', hint: 'three_decimal_base' } })
    renderWizard({ fromTrip: { ...kuwait, base_currency: 'GBP' } as Trip })
    toExtras()
    expect(screen.queryByLabelText(/main currency/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /create trip/i }))
    expect(await screen.findByText(/can't use GBP as the main currency yet/)).toBeTruthy()
  })
})
