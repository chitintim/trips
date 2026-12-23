// @vitest-environment happy-dom
/** The third round's behaviour of the expense form, on the real component. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { convertWrite, reitemiseWrite, updateWrite } from './testWrites'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Trip } from '../../../types'

const writes = vi.hoisted(() => ({ plain: vi.fn(), itemised: vi.fn(), update: vi.fn(), convert: vi.fn(), reitemise: vi.fn() }))
/** The expense as the database holds it at the save: nobody else has touched it. */
const server = vi.hoisted(() => ({ expense: null as unknown }))
vi.mock('./freshReceipt', () => ({
  CANNOT_CHECK: '',
  readFresh: vi.fn(async () => ({ expense: server.expense, people: [...['u1', 'u2', 'u3'].map((user_id) => ({ user_id, active: true })), { user_id: 'gone', active: false }], done: [], notThere: [] })),
}))

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => vi.fn() }))
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'u1' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ isTripOrganizer: false, isSiteAdmin: false }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({
  createExpenseWithSplits: writes.plain,
  invalidateAfterCreateExpense: vi.fn(),
  refreshAfterCreateExpenseError: vi.fn(),
  useUpdateExpense: () => ({ mutateAsync: async (i: never) => writes.update(updateWrite(i)) }),
  useCreateItemizedExpense: () => ({ mutateAsync: writes.itemised }),
  useConvertFromItemizedExpense: () => ({ mutateAsync: async (i: never) => writes.convert(convertWrite(i)) }),
  useDeleteExpense: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('./useReitemizeExpense', () => ({
  useReitemizeExpense: () => ({ mutateAsync: async (i: never) => writes.reitemise(reitemiseWrite(i)) }),
  previewReitemizeExpense: vi.fn(async () => ({ clearedUserIds: [], reconfirmUserIds: [], clearedClaims: 0, leftoversCleared: false })),
}))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useAllParticipants: () => ({ data: [{ user_id: 'gone', active: false, user: { id: 'gone', full_name: 'Gus' } }] }),
}))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const person = (id: string, name: string) => ({ user_id: id, active: true, confirmation_status: 'confirmed', user: { id, full_name: name } }) as unknown as ParticipantWithUser
/** 'gone' (Gus) has left the trip, so is not among the active people the editor is given. */
const roster = [person('u1', 'Alex'), person('u2', 'Bea'), person('u3', 'Cal')]
const saved = (over: Record<string, unknown>) =>
  ({
    id: 'e1', description: 'Dinner', vendor_name: null, amount: 20, currency: 'GBP', base_currency_amount: 20, payment_date: '2026-03-02', category: 'food',
    participant_ids: null, receipt_url: null, paid_by: 'u1', splits: [], claims: [], line_items: [], rate_source: null, fx_rate: null, updated_at: 'x', allocation_link: { code: 'c' },
    ...over,
  }) as unknown as ExpenseWithDetails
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

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)))
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  for (const w of Object.values(writes)) w.mockReset().mockResolvedValue({ id: 'e9', description: 'x', code: 'c', clearedUserIds: [], reconfirmUserIds: [] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const submitForm = async () => {
  fireEvent.submit(screen.getByRole('textbox', { name: /amount/i }).closest('form')!)
  await settle()
}

describe('the currency you are in', () => {
  const underWay = { ...trip, start_date: '2020-01-01', end_date: '2099-01-01' }
  const add = async (over: { trip?: Trip; expenses?: ExpenseWithDetails[] } = {}) => {
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={over.trip ?? trip} participants={roster} allExpenses={over.expenses ?? []} draftOwnerId="u1" />
      </ToastProvider>
    )
    await settle()
  }
  const fill = async (amount: string) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } })
    fireEvent.change(screen.getByRole('textbox', { name: 'What was it for?' }), { target: { value: 'Ramen' } })
    await settle()
    await submitForm()
  }
  const inCurrency = (code: string) => screen.getByRole('button', { name: `Currency: ${code}` })

  it('the next expense opens in the currency last saved, with a chip back to the trip\'s', async () => {
    await add()
    expect(inCurrency('GBP')).toBeTruthy()
    fireEvent.click(inCurrency('GBP'))
    await settle()
    await click('JPY')
    await fill('4800')
    expect(writes.plain).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('trips.expense.currency.u1.t1')).toBe('JPY')
    cleanup()
    await add()
    expect(inCurrency('JPY')).toBeTruthy()
    await click('Use GBP')
    expect(inCurrency('GBP')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Use JPY' })).toBeTruthy()
  })

  it('while the trip is on, the newest expense\'s currency', async () => {
    await add({ trip: underWay as Trip, expenses: [saved({ currency: 'EUR', created_at: '1' }), saved({ id: 'e2', currency: 'JPY', created_at: '2' })] })
    expect(inCurrency('JPY')).toBeTruthy()
  })
})

describe('who was in it', () => {
  const add = async (over: { people?: ParticipantWithUser[]; expenses?: ExpenseWithDetails[] } = {}) => {
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={{ ...trip, confirmation_enabled: true } as Trip} participants={over.people ?? roster} allExpenses={over.expenses ?? []} draftOwnerId="u1" />
      </ToastProvider>
    )
    await settle()
  }
  const chip = (name: RegExp) => screen.getByRole('button', { name })

  it('people going come first, the others under their own heading with a status word; Clear and Everyone going', async () => {
    const unsure = { ...person('u3', 'Cal'), confirmation_status: 'interested' } as ParticipantWithUser
    await add({ people: [unsure, roster[0], roster[1]] })
    await click(/^Split equally between 2 people/)
    expect(screen.getByText('Not going, or not sure yet')).toBeTruthy()
    expect(chip(/Cal · Not sure/).getAttribute('aria-pressed')).toBe('false')
    await click('Clear')
    expect(screen.getByText('Pick at least one person to split it with')).toBeTruthy()
    await click('Everyone going')
    expect(chip(/Alex/).getAttribute('aria-pressed')).toBe('true')
    expect(chip(/Cal/).getAttribute('aria-pressed')).toBe('false')
  })

  it('same as last time names them and sets their shares, and only on a tap', async () => {
    const last = saved({ splits: [{ user_id: 'u1', split_type: 'shares', shares: 1, amount: 10 }, { user_id: 'u2', split_type: 'shares', shares: 0.5, amount: 5 }] })
    await add({ expenses: [last] })
    expect(screen.getByRole('button', { name: /^Split equally between 3 people/ })).toBeTruthy()
    await click('Same as last time: You and Bea')
    expect(screen.getByRole('button', { name: /^Split by shares between 2 people/ })).toBeTruthy()
    await click(/^Split by shares/)
    expect(screen.getByText('half')).toBeTruthy()
    expect(screen.getByText('Paying for a guest as well? Give yourself 2 shares.')).toBeTruthy()
  })
})
