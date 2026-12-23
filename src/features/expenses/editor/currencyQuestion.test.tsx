// @vitest-environment happy-dom
/**
 * A figure read or typed in one currency must never be saved under another without the person saying which was meant.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { emptyWizardDraft } from './wizardState'
import { emptyItemizedDraft } from '../itemized/itemizedState'
import { saveDraft } from '../../../lib/forms'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { Trip } from '../../../types'
import { updateWrite, convertWrite, newItemisedWrite, reitemiseWrite } from './testWrites'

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
  useUpdateExpense: () => ({ mutateAsync: async (i: never) => writes.update(updateWrite(i)) }),
  useCreateItemizedExpense: () => ({ mutateAsync: async (i: never) => writes.itemised(newItemisedWrite(i)) }),
  useConvertFromItemizedExpense: () => ({ mutateAsync: async (i: never) => writes.convert(convertWrite(i)) }),
  useDeleteExpense: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('./useReitemizeExpense', () => ({ useReitemizeExpense: () => ({ mutateAsync: async (i: never) => writes.reitemise(reitemiseWrite(i)) }), previewReitemizeExpense: vi.fn() }))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/receiptUpload', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptUpload')>()),
  uploadReceipt: vi.fn(async () => ({ path: 'u1/scan.pdf' })),
  getReceiptUrl: vi.fn(async () => 'blob:receipt'),
}))

const receipt = {
  vendor_name: 'Izakaya Hana', currency: 'JPY', receipt_date: '2026-03-02', subtotal: 2000, total: 2000, tax: [], discounts: [], confidence: [],
  line_items: [{ line_number: 1, name_original: 'Ramen', quantity: 1, unit_price: 2000, line_total: 2000, printed_field: 'line_total', discounts: [] }],
}
const scan = {
  vendor_name: 'Izakaya Hana', total: 2000, currency: 'JPY', receipt_date: '2026-03-02', expense_category: 'food',
  line_items: [{ name: 'Ramen', quantity: 1, total: 2000 }],
  v2: { receipt, reconciliation: { reconciled: true } },
} as unknown as ParsedReceiptData

vi.mock('../../../lib/receiptParsing', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptParsing')>()),
  parseReceipt: vi.fn(async () => scan),
}))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const participants = [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }] as unknown as ParticipantWithUser[]
const KEY = 'expense-draft:u1:t1:new'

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
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const amountBox = () => screen.getByRole('textbox', { name: /amount/i }) as HTMLInputElement
const submit = async () => {
  fireEvent.submit(amountBox().closest('form')!)
  await settle()
}
const pickCurrency = async (from: string, to: string) => {
  await click(new RegExp(`^Currency: ${from}`))
  fireEvent.change(screen.getByRole('textbox', { name: 'Search currency' }), { target: { value: to } })
  await settle()
  const found = screen.getAllByRole('button', { name: new RegExp(`^${to}`) })
  fireEvent.click(found[found.length - 1])
  await settle()
}
const currencyButton = (code: string) => screen.queryByRole('button', { name: new RegExp(`^Currency: ${code}`) })
/** The split row opens in place; "Itemised" is one of its choices. */
const chooseItemised = async () => {
  if (!screen.queryByText('Itemised')) await click(/^(Split|Itemised between)/)
  fireEvent.click(screen.getByText('Itemised'))
  await settle()
}
const onItemsScreen = () => screen.queryByRole('button', { name: 'Save, then who had what' }) !== null
const nothingWritten = () => {
  for (const w of Object.values(writes)) expect(w).not.toHaveBeenCalled()
}
const QUESTION = 'The receipt was read as ¥2,000. You chose pounds.'
const KEEP_NUMBERS = /^Use £.*Choose this if the receipt is in pounds/
const KEEP_YEN = /^Use ¥.*The currency changes back to yen/

async function scanThenChoosePounds() {
  ui(<QuickCaptureSheet isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} />)
  await settle()
  fireEvent.click(screen.getByText('Scan or attach a receipt'))
  const input = document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1]
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'r.pdf', { type: 'application/pdf' })] } })
  await settle()
  await pickCurrency('JPY', 'GBP')
  fireEvent.change(amountBox(), { target: { value: '10' } })
  await settle()
}

const savedItemised = () => writes.itemised.mock.calls[0][0]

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

describe('a scanned receipt whose currency is then changed', () => {
  it('asks which was meant, and until then neither Save nor Itemise does anything', async () => {
    await scanThenChoosePounds()
    expect(screen.getByText(QUESTION)).toBeTruthy()
    await click(/Itemise · 1 item read/)
    expect(onItemsScreen()).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('Answer the question above first.')
    await submit()
    nothingWritten()
  })

  it('"keep the numbers" itemises and saves the same figures in pounds', async () => {
    await scanThenChoosePounds()
    await click(KEEP_NUMBERS)
    expect(screen.queryByText(QUESTION)).toBeNull()
    await click(/Itemise · 1 item read/)
    expect(screen.getAllByText(/£2,000\.00/).length).toBeGreaterThan(0)
    await click('Save, then who had what')
    expect(savedItemised().expense).toMatchObject({ amount: 2000, currency: 'GBP' })
    expect(savedItemised().lineItems.map((l: { total_amount: number }) => l.total_amount)).toEqual([2000])
  })

  it('"keep it in yen" puts the currency and the yen amount back', async () => {
    await scanThenChoosePounds()
    await click(KEEP_YEN)
    expect(currencyButton('JPY')).toBeTruthy()
    // The 10 was typed as pounds: it does not stay as yen.
    expect(amountBox().value.replace(',', '')).toBe('2000')
    await click('Split the total equally')
    await submit()
    expect(writes.plain.mock.calls[0][1].draft.currency).toBe('JPY')
    expect(writes.plain.mock.calls[0][1].amountMajor).toBe(2000)
  })

  it('changing back to the scanned currency withdraws the question', async () => {
    await scanThenChoosePounds()
    await pickCurrency('GBP', 'JPY')
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('a restored draft still asks', async () => {
    await scanThenChoosePounds()
    cleanup()
    ui(<ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} draftOwnerId="u1" />)
    await settle()
    expect(screen.getByText('Restored your unsaved expense')).toBeTruthy()
    expect(screen.getByText(QUESTION)).toBeTruthy()
    await submit()
    nothingWritten()
  })
})

describe('items entered in one currency', () => {
  it('a stored items draft in another currency is asked about, not saved under the new one', async () => {
    saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1'] }), description: 'Taxi', amount: '12' })
    const items = emptyItemizedDraft('JPY')
    items.lineItems[0] = { ...items.lineItems[0], nameOriginal: 'Fare', lineTotal: '12' }
    saveDraft(`${KEY}:itemized`, items)
    ui(<ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} draftOwnerId="u1" />)
    await settle()
    await chooseItemised()
    expect(onItemsScreen()).toBe(false)
    expect(screen.getByText('The items were entered as ¥12. You chose pounds.')).toBeTruthy()
    await submit()
    nothingWritten()

    await click(/^Use £.*Choose this if the items are in pounds/)
    await chooseItemised()
    await click('Save, then who had what')
    expect(savedItemised().expense).toMatchObject({ amount: 12, currency: 'GBP' })
  })

  it('editing a saved itemised expense: a changed currency is asked about before the items are saved', async () => {
    const saved = {
      id: 'e1', description: 'Dinner', vendor_name: null, amount: 2000, currency: 'JPY', payment_date: '2026-03-02', category: 'food',
      participant_ids: ['u1'], receipt_url: null, paid_by: 'u1', splits: [], claims: [], rate_source: null, fx_rate: null, updated_at: 'x', allocation_link: { code: 'c' },
      line_items: [{ id: 'l1', line_number: 1, name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 2000, subtotal: 2000, tax_amount: 0, service_amount: 0, total_amount: 2000 }],
    } as unknown as ExpenseWithDetails
    ui(<ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[saved]} draftOwnerId="u1" editingExpense={saved} />)
    // the editor opens on the items; go back to the form and leave the itemised split to unlock the currency
    await click('Back')
    await click(/^Itemised/)
    fireEvent.click(screen.getByText('Equal'))
    await settle()
    await pickCurrency('JPY', 'GBP')
    expect(screen.getByText('The items were entered as ¥2,000. You chose pounds.')).toBeTruthy()
    await chooseItemised()
    expect(onItemsScreen()).toBe(false)
    await submit()
    nothingWritten()
  })
})
