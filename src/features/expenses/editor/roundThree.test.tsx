// @vitest-environment happy-dom
/** The third round's behaviour of the expense form, on the real component. */
import { expenseDay } from '../../../lib/expenseDay'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { LineItemEditor } from '../itemized/LineItemEditor'
import { emptyItemizedDraft } from '../itemized/itemizedState'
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
  vi.restoreAllMocks()
})

const submitForm = async () => {
  fireEvent.submit(screen.getByRole('textbox', { name: /amount/i }).closest('form')!)
  await settle()
}

const splitAmong = (ids: string[], split_type: string) => ids.map((user_id) => ({ user_id, split_type, amount: 189 / ids.length, percentage: null, shares: null }))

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
    await click('Split it like last time: you and Bea')
    expect(screen.getByRole('button', { name: /^Split by shares between 2 people/ })).toBeTruthy()
    await click(/^Split by shares/)
    expect(screen.getByText('half')).toBeTruthy()
    expect(screen.getByText('Paying for a guest as well? Give yourself 2 shares.')).toBeTruthy()
  })
})

describe('the answer was lost: a repeated create is compared, never taken for the new one', () => {
  const stored = (over: Record<string, unknown> = {}) =>
    saved({ id: 'kept', description: 'Ramen', amount: 4800, currency: 'GBP', payment_date: expenseDay(trip), // the trip's day, not the phone's (143 item 11)
      category: 'food', participant_ids: ['u1', 'u2', 'u3'], splits: splitOf(4800), ...over })
  const splitOf = (total: number) => ['u1', 'u2', 'u3'].map((user_id) => ({ user_id, split_type: 'equal', amount: total / 3, percentage: null, shares: null }))
  const send = async (amount: string) => {
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={roster} allExpenses={[]} draftOwnerId="u1" />
      </ToastProvider>
    )
    await settle()
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } })
    fireEvent.change(screen.getByRole('textbox', { name: 'What was it for?' }), { target: { value: 'Ramen' } })
    await settle()
    await submitForm()
  }
  beforeEach(() => writes.plain.mockResolvedValue({ id: 'kept', description: 'Ramen', replayed: true }))

  it('what is stored is what was sent: a normal success', async () => {
    server.expense = stored()
    await send('4800')
    expect(screen.getByText('Expense added')).toBeTruthy()
  })

  it('another amount is stored: the person is asked, and nothing is called added', async () => {
    server.expense = stored()
    await send('5200')
    expect(screen.getByText('This was already added as £4,800.00. Change it to £5,200.00?')).toBeTruthy()
    expect(screen.queryByText('Expense added')).toBeNull()
    await click('Change it')
    expect(writes.update.mock.calls[0][0]).toMatchObject({ expense: { amount: 5200 }, expectedUpdatedAt: 'x' })
    expect(screen.getByText('Expense updated')).toBeTruthy()
  })

  it('"Leave it" writes nothing', async () => {
    server.expense = stored()
    await send('5200')
    await click('Leave it at £4,800.00')
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('somebody else changes it while the question is up: asked again with their figure, nothing overwritten', async () => {
    server.expense = stored()
    await send('5200')
    writes.update.mockRejectedValueOnce(Object.assign(new Error('Someone else changed this expense.'), { hint: 'stale' }))
    server.expense = stored({ amount: 4900, splits: splitOf(4900), updated_at: 'y' })
    await click('Change it')
    expect(screen.getByText('This was already added as £4,900.00. Change it to £5,200.00?')).toBeTruthy()
  })
})

describe('without signal', () => {
  const add = async () => {
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={roster} allExpenses={[]} draftOwnerId="u1" />
      </ToastProvider>
    )
    await settle()
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '48' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'What was it for?' }), { target: { value: 'Ramen' } })
    await settle()
  }
  const kept = () => Object.keys(Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => [localStorage.key(i), 1]))).filter((k) => k.startsWith('trips.kept-expense.u1.t1.'))

  it('offline, the button keeps it on the phone and sends nothing', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await add()
    expect(screen.getByText('You can add it to the trip when you have signal.')).toBeTruthy()
    await click('Keep on this phone')
    expect(writes.plain).not.toHaveBeenCalled()
    expect(kept()).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(kept()[0]!)!)).toMatchObject({ v: 1, draft: { amount: '48', description: 'Ramen' } })
  })

  it('a phone that stores nothing says so and keeps the form', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await add()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {})
    await click('Keep on this phone')
    expect(screen.getByText("This phone couldn't keep it. Write it down somewhere else.")).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Amount' })).toHaveProperty('value', '48')
  })

  it('the phone says it is online and the server never answers: the offer is there within 12 seconds, under the same id', async () => {
    writes.plain.mockReturnValue(new Promise(() => {}))
    await add()
    await submitForm()
    expect(writes.plain).toHaveBeenCalledTimes(1)
    await act(async () => void (await vi.advanceTimersByTimeAsync(11_600)))
    expect(screen.getByText("We couldn't tell if that saved. Keep it on this phone? It won't be added twice.")).toBeTruthy()
    const id = writes.plain.mock.calls[0]![1].clientId
    await click('Try again')
    expect(writes.plain.mock.calls[1]![1].clientId).toBe(id)
    await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)))
    await click('Keep on this phone')
    expect(kept()).toEqual([`trips.kept-expense.u1.t1.${id}`])
  })
})

describe('money back, a minus, and the stored rate', () => {
  const open = async (expense?: ExpenseWithDetails) => {
    server.expense = expense ?? null
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={roster} allExpenses={[]} draftOwnerId="u1" editingExpense={expense} />
      </ToastProvider>
    )
    await settle()
  }
  const plain = () => saved({ amount: 189, splits: splitAmong(['u1', 'u2'], 'equal') })
  const type = async (name: string, value: string) => {
    fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
    await settle()
  }

  it('lowers the amount by what came back, states the sum, and saves only at Save', async () => {
    await open(plain())
    await click('Got some money back?')
    await type('How much came back?', '40')
    expect(screen.getByText('£189.00 − £40.00 = £149.00')).toBeTruthy()
    expect(screen.getByText('Use this when the money went back to whoever paid.')).toBeTruthy()
    expect(writes.update).not.toHaveBeenCalled()
    await submitForm()
    // Others owe less: the ordinary edit asks, as it does for a typed figure.
    await click('Save anyway')
    expect(writes.update.mock.calls[0][0].expense).toMatchObject({ amount: 149 })
  })

  it.each([
    ['189', 'Delete the expense instead. You can undo that.'],
    ['200', 'That is more than the expense was.'],
  ])('refuses %s with words, and writes nothing', async (back, words) => {
    await open(plain())
    await click('Got some money back?')
    await type('How much came back?', back)
    expect(screen.getAllByText(words).length).toBeGreaterThan(0)
    await submitForm()
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('somebody else changes the amount meanwhile: the usual question, and the sum starts from their figure', async () => {
    await open(plain())
    await click('Got some money back?')
    await type('How much came back?', '40')
    server.expense = saved({ amount: 200, splits: splitAmong(['u1', 'u2'], 'equal').map((r) => ({ ...r, amount: 100 })), updated_at: 'y' })
    await submitForm()
    await click('Save anyway').catch(() => {})
    expect(screen.getByText('Someone else changed this expense')).toBeTruthy()
    expect(screen.getAllByText('£160.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Your £160.00 split stays. Nothing is saved yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /£160\.00/ }))
    await settle()
    await click('Update my form')
    expect(screen.getByText('£200.00 − £40.00 = £160.00')).toBeTruthy()
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('a minus on a new expense says where money back goes', async () => {
    await open()
    await type('Amount', '-5')
    expect(screen.getAllByText('For money back, open the expense it belongs to and tap "Got some money back?".').length).toBeGreaterThan(0)
  })

  it('a saved foreign expense shows the rate it is stored with', async () => {
    await open(saved({ currency: 'EUR', fx_rate: 0.8123, rate_source: 'frankfurter', splits: splitAmong(['u1', 'u2'], 'equal') }))
    expect(screen.getByText(/1 EUR = 0\.8123 GBP/)).toBeTruthy()
  })
})

describe('a line added by hand', () => {
  it('is never said to be unclear on a receipt', async () => {
    renderWithProviders(<LineItemEditor draft={emptyItemizedDraft('GBP')} printed={emptyItemizedDraft('GBP')} onChange={() => {}} />)
    expect(screen.queryByText(/Unclear which field was printed/)).toBeNull()
  })
})
