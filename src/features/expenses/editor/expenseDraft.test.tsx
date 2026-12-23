// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { hasDraftContent, emptyWizardDraft, type ExpenseWizardDraft } from './wizardState'
import { saveDraft, loadDraft } from '../../../lib/forms'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { Trip } from '../../../types'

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
    createExpenseWithSplits: vi.fn(),
    invalidateAfterCreateExpense: vi.fn(),
    refreshAfterCreateExpenseError: vi.fn(),
    useUpdateExpense: mutation,
    useCreateItemizedExpense: mutation,
    useConvertFromItemizedExpense: mutation,
    useDeleteExpense: mutation,
  }
})
vi.mock('./useReitemizeExpense', () => ({ useReitemizeExpense: () => ({ mutateAsync: vi.fn() }), previewReitemizeExpense: vi.fn() }))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/receiptUpload', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptUpload')>()),
  uploadReceipt: vi.fn(async () => ({ path: 'u1/scan.pdf' })),
  getReceiptUrl: vi.fn(async () => 'blob:receipt'),
}))

const scan: ParsedReceiptData = {
  vendor_name: 'Izakaya Hana',
  total: 4200,
  currency: 'JPY',
  receipt_date: '2026-03-02',
  expense_category: 'food',
  line_items: [
    { name: 'Ramen', quantity: 2, total: 2400 },
    { name: 'Gyoza', quantity: 1, total: 1800 },
  ],
} as unknown as ParsedReceiptData

vi.mock('../../../lib/receiptParsing', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptParsing')>()),
  parseReceipt: vi.fn(async () => scan),
}))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const participants = [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }] as unknown as ParticipantWithUser[]
// read and written through the hook's own helpers, so these tests do not care where drafts are kept
const KEY = 'expense-draft:u1:t1:new'
const stored = (key = KEY) => loadDraft<ExpenseWizardDraft>(key)
const keysOf = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i))
const storedKeys = () => [...keysOf(sessionStorage), ...keysOf(localStorage)]
/** This test environment has no localStorage of its own. */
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

const storedDraft = (patch: Partial<ExpenseWizardDraft>): ExpenseWizardDraft => ({
  ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1'] }),
  ...patch,
})
const oldTaxi = () => saveDraft(KEY, storedDraft({ description: 'Old taxi', amount: '12' }))

/** MoneySpace's arrangement: an editor that stays mounted while closed. */
const editor = (props: Partial<Parameters<typeof ExpenseEditorWizard>[0]> = {}) => (
  <ExpenseEditorWizard isOpen={false} onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} draftOwnerId="u1" {...props} />
)
const ui = (el: React.ReactNode) => renderWithProviders(<ToastProvider>{el}</ToastProvider>)
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)))
const amountBox = () => screen.getByRole('textbox', { name: /amount/i }) as HTMLInputElement
const what = () => screen.getByLabelText(/what was it for/i) as HTMLInputElement

async function scanFromAddExpense() {
  await settle() // the closed editor has had every chance to write
  fireEvent.click(screen.getByText('Scan or attach a receipt'))
  const input = document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1]
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'r.pdf', { type: 'application/pdf' })] } })
  await settle()
}

const addExpense = (
  <>
    {editor()}
    <QuickCaptureSheet isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[]} />
  </>
)

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  vi.stubGlobal('localStorage', memoryStorage())
  // the exchange-rate preview must not reach the network
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('expense drafts', () => {
  it('a closed editor writes nothing', async () => {
    ui(editor())
    await settle()
    expect(storedKeys()).toEqual([])
  })

  it('an untouched open form stores nothing', async () => {
    ui(editor({ isOpen: true }))
    await settle()
    expect(storedKeys()).toEqual([])
  })

  it.each([
    ['with no stored draft', () => {}],
    ['over an older stored draft', oldTaxi],
  ])('a scan fills the form and attaches the receipt %s', async (_name, seed) => {
    seed()
    saveDraft(`${KEY}:itemized`, { stale: true })
    ui(addExpense)
    await scanFromAddExpense()

    expect(what().value).toBe('Izakaya Hana')
    expect(amountBox().value).toBe('4200')
    // The stored file is a PDF, which has no picture: the row says what it is.
    expect(screen.getByRole('button', { name: /^View receipt ?PDF/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /2 items/i })).toBeTruthy()
    expect(screen.queryByText('Restored your unsaved expense')).toBeNull()
    expect(loadDraft(`${KEY}:itemized`)).toBeNull()
    // what was scanned is what is now kept
    await settle()
    expect(stored()).toMatchObject({ amount: '4200', receiptPath: 'u1/scan.pdf' })
  })

  it('a new blank expense restores the unsaved one and can discard it', async () => {
    oldTaxi()
    ui(editor({ isOpen: true }))
    expect(what().value).toBe('Old taxi')
    expect(screen.getByText('Restored your unsaved expense')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await settle()

    expect(what().value).toBe('')
    expect(amountBox().value).toBe('')
    expect(screen.queryByText('Restored your unsaved expense')).toBeNull()
    expect(stored()).toBeNull()
  })

  it("never offers another person's or another trip's draft", () => {
    oldTaxi()
    ui(editor({ isOpen: true, draftOwnerId: 'u2' }))
    expect(what().value).toBe('')
    cleanup()
    ui(editor({ isOpen: true, trip: { ...trip, id: 't2' } }))
    expect(what().value).toBe('')
  })

  it('editing a saved expense ignores a stored draft and leaves it alone', async () => {
    const saved = {
      id: 'e1', description: 'Lift passes', vendor_name: null, amount: 90, currency: 'GBP', payment_date: '2026-03-02', category: 'activities',
      participant_ids: ['u1'], receipt_url: 'u1/old.pdf', paid_by: 'u1', splits: [], line_items: [], claims: [], rate_source: null, fx_rate: null,
    } as unknown as ExpenseWithDetails
    oldTaxi()
    saveDraft('expense-draft:u1:t1:e1', storedDraft({ description: 'Stale edit', amount: '1' }))
    const before = storedKeys()
    ui(editor({ isOpen: true, editingExpense: saved }))
    await settle()
    expect(what().value).toBe('Lift passes')
    expect(amountBox().value).toBe('90')
    expect(screen.queryByText('Restored your unsaved expense')).toBeNull()
    expect(storedKeys()).toEqual(before)
    expect(stored('expense-draft:u1:t1:e1')).toMatchObject({ description: 'Stale edit' })
    expect(stored()).toMatchObject({ description: 'Old taxi' })
  })

  it('only a form with something in it counts as a draft', () => {
    const blank = emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1'] })
    expect(hasDraftContent(blank)).toBe(false)
    expect(hasDraftContent({ ...blank, receiptPath: 'u1/a.pdf' })).toBe(true)
    expect(hasDraftContent({ ...blank, amount: '3' })).toBe(true)
  })
})
