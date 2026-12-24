// @vitest-environment happy-dom
/** Fix round 2: the day an expense is saved with, who is asked about, and a save that fails. Through the real editor. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Trip } from '../../../types'

const writes = vi.hoisted(() => ({ plain: vi.fn() }))
const timeline = vi.hoisted(() => ({ events: [] as unknown[] }))

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => vi.fn() }))
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'u1' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ isTripOrganizer: false, isSiteAdmin: false }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: timeline.events }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({
  createExpenseWithSplits: writes.plain,
  invalidateAfterCreateExpense: vi.fn(),
  refreshAfterCreateExpenseError: vi.fn(),
  useUpdateExpense: () => ({ mutateAsync: vi.fn() }),
  useCreateItemizedExpense: () => ({ mutateAsync: vi.fn() }),
  useConvertFromItemizedExpense: () => ({ mutateAsync: vi.fn() }),
  useDeleteExpense: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('./useReitemizeExpense', () => ({ useReitemizeExpense: () => ({ mutateAsync: vi.fn() }), previewReitemizeExpense: vi.fn() }))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', () => ({ useAllParticipants: () => ({ data: [] }) }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10', time_zone: 'Asia/Tokyo' } as unknown as Trip
const participants = [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }, { user_id: 'u2', user: { id: 'u2', full_name: 'Tom' } }] as unknown as ParticipantWithUser[]
const arrives = (who: string, date: string) => ({ id: `t-${who}`, category: 'flight', event_date: date, participant_ids: [who], metadata: { travel_details: true, direction: 'arrival' }, title: 'Arrives', updated_at: '1' })

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  }
}

const ui = (el: React.ReactNode) => renderWithProviders(<ToastProvider>{el}</ToastProvider>)
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)))
const click = async (name: string | RegExp) => {
  const found = screen.getAllByRole('button', { name })
  fireEvent.click(found[found.length - 1])
  await settle()
}
const type = async (box: HTMLElement, value: string) => {
  fireEvent.change(box, { target: { value } })
  await settle()
}
const amountBox = () => screen.getByRole('textbox', { name: /^amount$/i }) as HTMLInputElement
const open = async () => {
  ui(<ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} draftOwnerId="u1" />)
  await settle()
}
const fill = async () => {
  await type(amountBox(), '12')
  await type(screen.getByLabelText(/^What was it for/), 'Dinner')
}
const submit = async () => {
  fireEvent.submit(amountBox().closest('form')!)
  await settle()
}
const savedDay = () => writes.plain.mock.calls[writes.plain.mock.calls.length - 1][1].draft.paymentDate

const zone = process.env.TZ
beforeEach(() => {
  process.env.TZ = 'America/Los_Angeles'
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', memoryStorage())
  writes.plain.mockReset().mockResolvedValue({ id: 'e1', description: 'Dinner', replayed: false })
  timeline.events = []
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  process.env.TZ = zone
})

describe("an expense's date is the trip's day (a phone in Los Angeles, a trip in Tokyo)", () => {
  it.each([
    ['just before midnight in Tokyo', '2026-03-03T14:30:00Z', '2026-03-03'],
    ['just after it', '2026-03-03T15:30:00Z', '2026-03-04'],
  ])('%s', async (_when, now, day) => {
    vi.setSystemTime(new Date(now))
    await open()
    await fill()
    await submit()
    expect(savedDay()).toBe(day)
  })

  it('shows the date it will save where the phone is on another day', async () => {
    vi.setSystemTime(new Date('2026-03-03T15:30:00Z'))
    await open()
    expect(screen.getByRole('button', { name: /Wed 4 Mar/ })).toBeTruthy()
  })

  it('follows the day turning over while the form is open', async () => {
    vi.setSystemTime(new Date('2026-03-03T14:58:00Z'))
    await open()
    await fill()
    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * 60_000)))
    expect(screen.getByRole('button', { name: /Wed 4 Mar/ })).toBeTruthy()
    await submit()
    expect(savedDay()).toBe('2026-03-04')
  })

  it('never moves a date that was chosen', async () => {
    vi.setSystemTime(new Date('2026-03-03T14:58:00Z'))
    await open()
    await fill()
    await click(/(Today|Tue 3 Mar)/)
    await type(screen.getByLabelText('Date'), '2026-03-02')
    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * 60_000)))
    await submit()
    expect(savedDay()).toBe('2026-03-02')
  })
})

describe('"Were they part of it?"', () => {
  const question = /Tom's travel says they arrive on 8 Mar, after this\. Were they part of it\?/
  it('asks, and "They were part of it" keeps them ticked and does not ask again', async () => {
    vi.setSystemTime(new Date('2026-03-03T03:00:00Z'))
    timeline.events = [arrives('u2', '2026-03-08')]
    await open()
    await fill()
    expect(screen.getByText(question)).toBeTruthy()
    await click('They were part of it')
    expect(screen.queryByText(question)).toBeNull()
    await submit()
    expect(writes.plain.mock.calls[0][1].draft.participantIds).toEqual(['u1', 'u2'])
  })

  it('"Leave Tom out" takes them off', async () => {
    vi.setSystemTime(new Date('2026-03-03T03:00:00Z'))
    timeline.events = [arrives('u2', '2026-03-08')]
    await open()
    await fill()
    await click('Leave Tom out')
    await submit()
    expect(writes.plain.mock.calls[0][1].draft.participantIds).toEqual(['u1'])
  })

  it('never asks about the person filling in the form', async () => {
    vi.setSystemTime(new Date('2026-03-03T03:00:00Z'))
    timeline.events = [arrives('u1', '2026-03-08')]
    await open()
    await fill()
    expect(screen.queryByText(/Were they part of it|Leave them out/)).toBeNull()
  })
})

describe('a save that fails', () => {
  it.each(['internal error', 'Internal Server Error'])('never shows "%s", and keeps what was typed', async (message) => {
    vi.setSystemTime(new Date('2026-03-03T03:00:00Z'))
    writes.plain.mockReset().mockRejectedValue(new Error(message))
    await open()
    await fill()
    await submit()
    expect(screen.getByText("Couldn't save the expense")).toBeTruthy()
    expect(screen.getByText('Something went wrong on our side. What you typed is still here, so try again in a minute.')).toBeTruthy()
    expect(screen.queryByText(new RegExp(message, 'i'))).toBeNull()
    expect(amountBox().value).toBe('12')
  })

  it('keeps the words of a refusal we wrote', async () => {
    vi.setSystemTime(new Date('2026-03-03T03:00:00Z'))
    writes.plain.mockReset().mockRejectedValue(new Error('Tom is no longer on this trip.'))
    await open()
    await fill()
    await submit()
    expect(screen.getByText('Tom is no longer on this trip.')).toBeTruthy()
  })
})
