// @vitest-environment happy-dom
/** The receipt scan through the real form: what a scan brings goes when the receipt goes, and the items' currency is what is saved. */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { emptyWizardDraft, type ExpenseWizardDraft } from './wizardState'
import { saveDraft } from '../../../lib/forms'
import { parseReceipt, type ParsedReceiptData } from '../../../lib/receiptParsing'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Trip } from '../../../types'
import { newItemisedWrite } from './testWrites'
import { preloadExpenseEditor } from './loadExpenseEditor'

const writes = vi.hoisted(() => ({ itemised: vi.fn(async () => ({ id: 'e9', code: 'c', description: 'x' })), plain: vi.fn(async () => ({ id: 'e9', description: 'x' })) }))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'u1' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ isTripOrganizer: false, isSiteAdmin: false }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useExpenses', () => {
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    createExpenseWithSplits: writes.plain,
    invalidateAfterCreateExpense: vi.fn(),
    refreshAfterCreateExpenseError: vi.fn(),
    useUpdateExpense: mutation,
    useCreateItemizedExpense: () => ({ mutateAsync: async (i: never) => (writes.itemised as (v: unknown) => unknown)(newItemisedWrite(i)), isPending: false }),
    useConvertFromItemizedExpense: mutation,
    useDeleteExpense: mutation,
  }
})
vi.mock('./useReitemizeExpense', () => ({ useReitemizeExpense: () => ({ mutateAsync: vi.fn() }), previewReitemizeExpense: vi.fn() }))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/fx/resolveExpenseFxFields', async (original) => ({
  ...(await original<typeof import('../../../lib/fx/resolveExpenseFxFields')>()),
  resolveExpenseFxFields: vi.fn(async () => ({ fx_rate: 1, fx_rate_date: '2026-03-02', base_currency_amount: 1, rate_source: 'auto', lookupFailed: false })),
}))
vi.mock('../../../lib/receiptUpload', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptUpload')>()),
  uploadReceipt: vi.fn(async () => ({ path: 'u1/scan.pdf' })),
  getReceiptUrl: vi.fn(async () => 'blob:receipt'),
}))
vi.mock('../../../lib/receiptParsing', async (original) => ({ ...(await original<typeof import('../../../lib/receiptParsing')>()), parseReceipt: vi.fn() }))

const receipt = {
  vendor_name: 'Izakaya Hana', currency: 'JPY', total: 2000, subtotal: 2000, tip: null, rounding_adjustment: null, tax: [], discounts: [], service_charge: null,
  line_items: [{ name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 2000, line_total: 2000, discounts: [], printed_field: 'both' }],
}
const scan = (patch: Partial<ParsedReceiptData> = {}) =>
  ({ vendor_name: 'Izakaya Hana', total: 2000, currency: 'JPY', receipt_date: '2026-03-02', expense_category: 'food', v2: { receipt, reconciliation: { reconciled: true } }, ...patch }) as unknown as ParsedReceiptData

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
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)))
const open = () => renderWithProviders(<ToastProvider><QuickCaptureSheet isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} /></ToastProvider>)
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const pdf = () => new File(['%PDF'], 'r.pdf', { type: 'application/pdf' })
async function scanNow(result: ParsedReceiptData | Error) {
  const read = vi.mocked(parseReceipt)
  if (result instanceof Error) read.mockRejectedValueOnce(result)
  else read.mockResolvedValueOnce(result)
  fireEvent.click(screen.getByText('Scan or attach a receipt'))
  fireEvent.change(document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1], { target: { files: [pdf()] } })
  await settle()
}
const amountBox = () => screen.getByRole('textbox', { name: /^amount/i }) as HTMLInputElement
const what = () => screen.getByLabelText(/what was it for/i) as HTMLInputElement
const type = async (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
  await settle()
}
async function chooseCurrency(code: string) {
  await click(/^Currency: /)
  await type(screen.getByRole('textbox', { name: 'Search currency' }), code)
  const found = screen.getAllByRole('button', { name: new RegExp(`^${code}`) })
  fireEvent.click(found[found.length - 1])
  await settle()
}
const itemiseButtons = () => screen.queryAllByRole('button', { name: /Itemise · \d+ items? read/ })

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  writes.itemised.mockClear()
  writes.plain.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// The form is a chunk of its own: here before any test opens it.
beforeAll(() => preloadExpenseEditor())

describe('forgetting a scan (N1)', () => {
  const scanned = async () => {
    open()
    await settle()
    await type(amountBox(), '20')
    await scanNow(scan())
    expect(itemiseButtons()).toHaveLength(1)
  }

  it('Remove takes the items with it', async () => {
    await scanned()
    await click('Remove receipt')
    expect(itemiseButtons()).toHaveLength(0)
    expect(amountBox().value).toBe('20')
  })

  it('Replace takes the items with it, before the new photo is uploaded', async () => {
    await scanned()
    fireEvent.change(screen.getByLabelText('Receipt', { selector: 'input' }), { target: { files: [pdf()] } })
    await settle()
    expect(itemiseButtons()).toHaveLength(0)
  })

  it('a second scan that fails leaves no items behind', async () => {
    await scanned()
    await click('Remove receipt')
    await scanNow(new Error('no'))
    await click('Enter it yourself instead')
    expect(itemiseButtons()).toHaveLength(0)
  })

  it('after Remove, itemising by hand starts blank in the form’s currency', async () => {
    await scanned()
    await click('Remove receipt')
    await click(/^Split equally/)
    await click(/^Itemised/)
    expect(screen.queryByDisplayValue('Ramen')).toBeNull()
    expect(document.body.textContent).not.toContain('¥')
  })
})

describe('a scan that read only part (N3)', () => {
  it('leaves a restored amount and title alone', async () => {
    saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1'] }), description: 'Lift passes', amount: '55.20' } satisfies ExpenseWizardDraft)
    open()
    await settle()
    await scanNow(scan({ vendor_name: '', total: 0, receipt_date: '', v2: undefined }))
    expect(amountBox().value).toBe('55.20')
    expect(what().value).toBe('Lift passes')
    expect(screen.getByRole('button', { name: /^Currency: GBP/ })).toBeTruthy()
    expect(screen.getByText('Restored your unsaved expense')).toBeTruthy()
  })
})

describe('the currency of the items (N11)', () => {
  const save = () => screen.getByRole('button', { name: 'Save, then who had what' })
  async function changedToPounds() {
    open()
    await settle()
    await scanNow(scan())
    await chooseCurrency('GBP')
    await click(/Itemise · 1 item read/)
  }

  const question = () => screen.queryByText('The receipt was read as ¥2,000. You chose pounds.')

  it('asks, and opens and saves nothing until one is chosen', async () => {
    await changedToPounds()
    expect(question()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save, then who had what' })).toBeNull()
    fireEvent.submit(amountBox().closest('form')!)
    await settle()
    expect(writes.itemised).not.toHaveBeenCalled()
    expect(writes.plain).not.toHaveBeenCalled()
  })

  it.each([
    [/^Use ¥.*currency changes back to yen/, 'JPY'],
    [/^Use £.*receipt is in pounds/, 'GBP'],
  ])('"%s" saves what the screen shows', async (choice, currency) => {
    await changedToPounds()
    await click(choice)
    expect(question()).toBeNull()
    await click(/Itemise · 1 item read/)
    expect(screen.getByRole('dialog').textContent).toContain(currency === 'JPY' ? '¥2,000' : '£2,000.00')
    fireEvent.click(save())
    await settle()
    expect(writes.itemised).toHaveBeenCalledTimes(1)
    expect((writes.itemised.mock.calls[0] as unknown as [{ expense: object }])[0].expense).toMatchObject({ amount: 2000, currency })
  })
})
