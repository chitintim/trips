// @vitest-environment happy-dom
/**
 * To the database an empty list of people on an itemised expense means EVERYONE on the trip. What is saved must be the people the screen shows.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { emptyWizardDraft } from './wizardState'
import { buildItemizedExpensePayload, buildItemizedHeaderEditPayload, NOBODY_CHOSEN_MESSAGE } from './expenseSavePayload'
import { emptyItemizedDraft } from '../itemized/itemizedState'
import { saveDraft } from '../../../lib/forms'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Trip } from '../../../types'

const writes = vi.hoisted(() => ({ plain: vi.fn(), itemised: vi.fn(), update: vi.fn(), convert: vi.fn(), reitemise: vi.fn() }))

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
  useUpdateExpense: () => ({ mutateAsync: writes.update }),
  useCreateItemizedExpense: () => ({ mutateAsync: writes.itemised }),
  useConvertFromItemizedExpense: () => ({ mutateAsync: writes.convert }),
  useDeleteExpense: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('./useReitemizeExpense', () => ({
  useReitemizeExpense: () => ({ mutateAsync: writes.reitemise }),
  previewReitemizeExpense: vi.fn(async () => ({ clearedUserIds: [], reconfirmUserIds: [], clearedClaims: 0, leftoversCleared: false })),
}))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const person = (id: string, name: string) => ({ user_id: id, active: true, confirmation_status: 'confirmed', user: { id, full_name: name } }) as unknown as ParticipantWithUser
/** 'gone' was removed from the trip, so is not among the people the editor is given. */
const roster = [person('u1', 'Alex'), person('u2', 'Bea'), person('u3', 'Cal')]
const KEY = 'expense-draft:u1:t1:new'

const line = { id: 'l1', line_number: 1, name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 20, subtotal: 20, tax_amount: 0, service_amount: 0, total_amount: 20 }
const saved = (over: Record<string, unknown>) =>
  ({
    id: 'e1', description: 'Dinner', vendor_name: null, amount: 20, currency: 'GBP', base_currency_amount: 20, payment_date: '2026-03-02', category: 'food',
    participant_ids: null, receipt_url: null, paid_by: 'u1', splits: [], claims: [], line_items: [], rate_source: null, fx_rate: null, updated_at: 'x', allocation_link: { code: 'c' },
    ...over,
  }) as unknown as ExpenseWithDetails
const splitAmong = (ids: string[], split_type: string) => ids.map((user_id) => ({ user_id, split_type, amount: 20 / ids.length, percentage: null, shares: null }))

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
const open = async (props: { editingExpense?: ExpenseWithDetails; participants?: ParticipantWithUser[] } = {}) => {
  renderWithProviders(
    <ToastProvider>
      <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={props.participants ?? roster} allExpenses={props.editingExpense ? [props.editingExpense] : []} draftOwnerId="u1" editingExpense={props.editingExpense} />
    </ToastProvider>
  )
  await settle()
}
const saveButton = () => screen.getByRole('button', { name: 'Save, then who had what' }) as HTMLButtonElement
const sent = () => writes.reitemise.mock.calls[0][0].expense.participant_ids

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

describe('someone ticked has since been removed from the trip', () => {
  const receipt = () => saved({ participant_ids: ['gone', 'u1', 'u2'], line_items: [line] })

  it('unticking everyone still shown turns Save off', async () => {
    await open({ editingExpense: receipt() })
    await click(/Alex/)
    await click(/Bea/)
    expect(saveButton().disabled).toBe(true)
  })

  it('an unchanged save drops them from the list', async () => {
    await open({ editingExpense: receipt() })
    await click('Save, then who had what')
    expect(sent()).toEqual(['u1', 'u2'])
  })

  it('a new expense restored after they were removed cannot be saved', async () => {
    saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['gone'] }), description: 'Taxi', amount: '12' })
    const items = emptyItemizedDraft('GBP')
    items.lineItems[0] = { ...items.lineItems[0], nameOriginal: 'Fare', lineTotal: '12' }
    saveDraft(`${KEY}:itemized`, items)
    await open()
    await click(/Split equally/)
    fireEvent.click(screen.getByText('Itemized'))
    await settle()
    expect(saveButton().disabled).toBe(true)
  })

  it('Save stays off while the people have not loaded', async () => {
    await open({ editingExpense: receipt(), participants: [] })
    expect(saveButton().disabled).toBe(true)
  })

  it('a header-only edit does not save just them', async () => {
    await open({ editingExpense: saved({ participant_ids: ['gone', 'u1'], line_items: [line] }) })
    await click('Back')
    await click(/Itemised between/)
    await click(/Alex/)
    fireEvent.submit(screen.getByRole('textbox', { name: /amount/i }).closest('form')!)
    await settle()
    expect(writes.update).not.toHaveBeenCalled()
    expect(screen.getByText(NOBODY_CHOSEN_MESSAGE)).toBeTruthy()
  })
})

describe('a plain split turned into an itemised receipt', () => {
  it.each(['equal', 'custom', 'shares', 'percentage'])('sends the people on screen, not "everyone" (%s split, no stored list)', async (type) => {
    await open({ editingExpense: saved({ participant_ids: null, splits: splitAmong(['u1', 'u2'], type) }) })
    await click(/Split/)
    fireEvent.click(screen.getByText('Itemized'))
    await settle()
    fireEvent.change(screen.getByPlaceholderText('Item name'), { target: { value: 'Fare' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Line total' }), { target: { value: '20' } })
    await settle()
    await click('Save, then who had what')
    expect(sent()).toEqual(['u1', 'u2'])
  })
})

describe('the saved row never holds an empty list', () => {
  const draft = emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['gone'] })
  const items = { lineItems: [{ unit_price: 1, subtotal: 1, tax_amount: 0, service_amount: 0, total_amount: 1 }] as never, totalMajor: 1, currency: 'GBP' }

  it('refuses an empty list, or one with nobody left on the trip', () => {
    expect(() => buildItemizedExpensePayload(draft, items, null, [])).toThrow(NOBODY_CHOSEN_MESSAGE)
    expect(() => buildItemizedExpensePayload(draft, items, null, ['gone'], null, ['u1'])).toThrow(NOBODY_CHOSEN_MESSAGE)
    expect(() => buildItemizedHeaderEditPayload(draft, null, { includeParticipantIds: true, rosterIds: ['u1'] })).toThrow(NOBODY_CHOSEN_MESSAGE)
  })

  it('drops people who have left, and keeps a stored "default people" (null)', () => {
    expect(buildItemizedExpensePayload(draft, items, null, ['gone', 'u1'], null, ['u1']).participant_ids).toEqual(['u1'])
    expect(buildItemizedExpensePayload(draft, items, null, null, null, ['u1']).participant_ids).toBeNull()
  })
})

describe('removing every line of a receipt with a tip', () => {
  it('says an item is needed, with Save off', async () => {
    saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1'] }), description: 'Taxi', amount: '12' })
    const items = emptyItemizedDraft('GBP')
    items.lineItems[0] = { ...items.lineItems[0], nameOriginal: 'Fare', lineTotal: '12' }
    items.adjustments = { ...items.adjustments, tipMinor: 200 }
    items.printedTotal = '14'
    saveDraft(`${KEY}:itemized`, items)
    await open()
    await click(/Split equally/)
    fireEvent.click(screen.getByText('Itemized'))
    await settle()
    await click('Remove line item')
    expect(screen.getByText('Add at least one item before you save.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /as service|discount$/ })).toBeNull()
    expect(saveButton().disabled).toBe(true)
  })
})
