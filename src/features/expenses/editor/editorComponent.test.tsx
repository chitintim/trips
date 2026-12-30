// @vitest-environment happy-dom
/**
 * What the component does around the state module, through the real editor: the faults of the adversarial review, then each save path and each child with
 * state of its own.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import { QuickCaptureSheet } from '../quick-capture/QuickCaptureSheet'
import { emptyWizardDraft, type ExpenseWizardDraft } from './wizardState'
import { saveDraft, loadDraft } from '../../../lib/forms'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import type { Trip } from '../../../types'
import { updateWrite, convertWrite, newItemisedWrite, reitemiseWrite } from './testWrites'

const writes = vi.hoisted(() => ({ plain: vi.fn(), itemised: vi.fn(), update: vi.fn(), convert: vi.fn(), reitemise: vi.fn(), preview: vi.fn(), send: vi.fn(), remove: vi.fn() }))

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
  useDeleteExpense: () => ({ mutateAsync: writes.remove, isPending: false }),
}))
vi.mock('./useReitemizeExpense', () => ({ useReitemizeExpense: () => ({ mutateAsync: async (i: never) => writes.reitemise(reitemiseWrite(i)) }), previewReitemizeExpense: async (i: never) => writes.preview(reitemiseWrite(i)) }))
vi.mock('../../../lib/queries/useReceiptTable', () => ({ useSendToTable: () => ({ mutateAsync: writes.send }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/fx/resolveExpenseFxFields', async (original) => {
  const real = await original<typeof import('../../../lib/fx/resolveExpenseFxFields')>()
  const fields = vi.fn(async (input: { manualRate: number | null; currency?: string; baseCurrency?: string }) => input.currency === input.baseCurrency ? { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, lookupFailed: false } : ({ fx_rate: input.manualRate ?? 1, fx_rate_date: '2026-03-02', base_currency_amount: 1, rate_source: input.manualRate ? 'manual' : 'auto', lookupFailed: false }))
  // As the real one: rate fields are sent only when the currency, amount, date or manual rate changed.
  const edit = vi.fn(async (input: Parameters<typeof real.fxForExpenseEdit>[0]) => {
    const { stored } = input
    const same = input.currency === stored.currency && Math.round(input.amountMajor * (input.currency === 'JPY' ? 1 : 100)) === stored.amountMinor && input.paymentDate === stored.payment_date && !input.manualRate
    const next = await fields(input)
    return { send: same ? null : next, forSplits: same ? { fx_rate: stored.fx_rate, fx_rate_date: stored.fx_rate_date, base_currency_amount: stored.base_currency_amount, rate_source: stored.rate_source } : next }
  })
  return { ...real, resolveExpenseFxFields: fields, fxForExpenseEdit: edit }
})
vi.mock('../../../lib/receiptUpload', async (original) => ({
  ...(await original<typeof import('../../../lib/receiptUpload')>()),
  // Every upload gets its own path, as the real one does.
  uploadReceipt: vi.fn(async () => ({ path: `u1/scan-${++uploads.n}.pdf` })),
  getReceiptUrl: vi.fn(async () => 'blob:receipt'),
}))

const line = { name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 2000, line_total: 2000, discounts: [], printed_field: 'both' }
const receipt = { vendor_name: 'Izakaya Hana', currency: 'JPY', total: 2000, subtotal: 2000, tip: null as number | null, rounding_adjustment: null, tax: [], discounts: [], service_charge: null, line_items: [line] }
const uploads = vi.hoisted(() => ({ n: 0 }))
/** Everyone with a record on the trip, those who have left included. */
const records = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('../../../lib/queries/useTrip', () => ({ useAllParticipants: () => ({ data: records.list }) }))
/** The database at this moment: the expense as opened, unless a test says somebody else has since acted. */
const server = vi.hoisted(() => ({ opened: null as unknown, now: null as null | Record<string, unknown>, reads: 0, broken: false, early: false, gone: false }))
vi.mock('./freshReceipt', () => ({
  CANNOT_CHECK: "We couldn't check what this changes for others. Check your connection and try again.",
  readFresh: vi.fn(async () => {
    if (server.broken) throw new Error("We couldn't check what this changes for others. Check your connection and try again.")
    const people = [{ user_id: 'u1', active: true }, { user_id: 'u2', active: true }]
    // The first read is made as the form opens.
    const later = server.reads++ > 0 || server.early ? server.now : null
    if (server.gone && server.reads > 1) return null
    const expense = { line_items: [], claims: [], splits: [], ...(server.opened as object), ...((later?.expense as object) ?? {}) }
    return { expense, people: (later?.people as never) ?? people, done: (later?.done as never) ?? [], notThere: [] }
  }),
}))
const reading = vi.hoisted(() => ({ next: null as unknown }))
const scanOf = (patch: Partial<typeof receipt> = {}) => {
  const r = { ...receipt, ...patch }
  return { vendor_name: r.vendor_name, total: r.total, currency: r.currency, receipt_date: '2026-03-02', expense_category: 'food', v2: { receipt: r, reconciliation: { reconciled: true } } } as unknown as ParsedReceiptData
}
vi.mock('../../../lib/receiptParsing', async (original) => ({ ...(await original<typeof import('../../../lib/receiptParsing')>()), parseReceipt: vi.fn(async () => reading.next) }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const participants = [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }, { user_id: 'u2', user: { id: 'u2', full_name: 'Sam' } }] as unknown as ParticipantWithUser[]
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
  const found = screen.getAllByRole('button', { name })
  fireEvent.click(found[found.length - 1])
  await settle()
}
const type = async (box: HTMLElement, value: string) => {
  fireEvent.change(box, { target: { value } })
  await settle()
}
/** Every row of the open dialog, as read: "what others owe", or what the other person changed. */
const owedRows = () => screen.getAllByRole('listitem').map((li) => li.textContent!.replace(/\s+/g, ' ').trim())
const theirChange = (name: string) => owedRows().find((t) => t!.startsWith(`${name} `))?.slice(name.length + 1)
/** The card of a conflict for what this person entered, or for what was saved. */
const chooseSide = async (side: 'mine' | 'theirs') => {
  fireEvent.click(screen.getByRole('radio', { name: side === 'mine' ? /(Entered|Deleted) by you/ : /(Saved|Deleted) by someone else/ }))
  await settle()
}
const amountBox = () => screen.getByRole('textbox', { name: /^amount$/i }) as HTMLInputElement
const submit = async () => {
  fireEvent.submit(amountBox().closest('form')!)
  await settle()
}
const pickCurrency = async (from: string, to: string) => {
  await click(new RegExp(`^Currency: ${from}`))
  await type(screen.getByRole('textbox', { name: 'Search currency' }), to)
  await click(new RegExp(`^${to}`))
}
const openSplit = async () => {
  if (!screen.queryByText('Itemised')) await click(/^(Split|Itemised between)/)
}
const chooseItemised = async () => {
  await openSplit()
  fireEvent.click(screen.getByText('Itemised'))
  await settle()
}
const itemNames = () => screen.getAllByRole('textbox', { name: 'Item name' }).map((i) => (i as HTMLInputElement).value)
const question = () => screen.queryByRole('group', { name: /^(Is this expense in|This can't be in|Use the amount you typed)/ })
const answers = () => [...question()!.querySelectorAll('button')].map((b) => b.textContent)

const closed = vi.fn()
const editor = (props: Partial<Parameters<typeof ExpenseEditorWizard>[0]> = {}) => {
  server.opened = props.editingExpense ?? null
  server.reads = 0
  return ui(<ExpenseEditorWizard isOpen onClose={closed} trip={trip} participants={participants} allExpenses={props.editingExpense ? [props.editingExpense] : []} draftOwnerId="u1" {...props} />)
}

const savedDinner = (patch: Record<string, unknown> = {}) =>
  ({
    id: 'e1', description: 'Dinner', vendor_name: null, amount: 3000, currency: 'JPY', payment_date: '2026-03-02', category: 'food',
    participant_ids: null, receipt_url: 'u1/dinner.pdf', paid_by: 'u1', splits: [], claims: [], rate_source: null, fx_rate: null, fx_rate_date: null, base_currency_amount: null,
    updated_at: 'x', allocation_link: { code: 'c' },
    line_items: [{ id: 'l1', line_number: 1, name_original: 'Saved ramen', name_english: null, quantity: 1, unit_price: 3000, subtotal: 3000, tax_amount: 0, service_amount: 0, total_amount: 3000 }],
    ...patch,
  }) as unknown as ExpenseWithDetails
const savedTaxi = (patch: Record<string, unknown> = {}) =>
  savedDinner({ description: 'Taxi', amount: 12, currency: 'GBP', line_items: [], receipt_url: null, splits: [{ user_id: 'u1', split_type: 'equal', amount: 6 }, { user_id: 'u2', split_type: 'equal', amount: 6 }], ...patch })

const openCapture = async () => {
  ui(<QuickCaptureSheet isOpen onClose={closed} trip={trip} participants={participants} allExpenses={[]} />)
  await settle()
}
/** A scan from the form that is open. */
async function scanHere(result: ParsedReceiptData) {
  reading.next = result
  fireEvent.click(screen.getByText('Scan or attach a receipt'))
  const input = document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1]
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'r.pdf', { type: 'application/pdf' })] } })
  await settle()
}
async function scan(result: ParsedReceiptData = scanOf()) {
  await openCapture()
  await scanHere(result)
}

const restoredDraft = (patch: Partial<ExpenseWizardDraft> = {}) =>
  saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1', 'u2'] }), description: 'Lift passes', amount: '55.20', ...patch })

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  closed.mockReset()
  records.list = []
  server.now = null
  server.broken = false
  server.early = false
  server.gone = false
  for (const w of Object.values(writes)) w.mockReset().mockResolvedValue({ id: 'e9', description: 'x', code: 'c', clearedUserIds: [], reconfirmUserIds: [], userIds: [] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('faults found in review', () => {
  it.each(['Remove receipt', 'Replace receipt'])('a saved itemised expense keeps its items and their ids through "%s"', async (how) => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    if (how === 'Remove receipt') await click(how)
    else {
      fireEvent.change(screen.getByLabelText('Receipt'), { target: { files: [new File(['%PDF'], 'new.pdf', { type: 'application/pdf' })] } })
      await settle()
    }
    await chooseItemised()
    expect(itemNames()).toEqual(['Saved ramen'])
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[0][0]).toMatchObject({ expense: { amount: 3000 }, lineItems: [{ name_original: 'Saved ramen', total_amount: 3000, keepFromLineItemId: 'l1' }] })
  })

  it('removing the last item of a receipt with a tip leaves the screen standing', async () => {
    await scan(scanOf({ total: 2100, tip: 100 }))
    await click(/^Itemise · /)
    await click('Remove line item')
    expect(screen.getByRole('button', { name: 'Save, then who had what' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save, then who had what' }).matches('[data-incomplete], [data-blocked]')).toBe(true)
  })

  it('after "keep the numbers", the next question does not say the receipt was read that way', async () => {
    await scan()
    await pickCurrency('JPY', 'GBP')
    await click(/^Use .*Choose this if (the (receipt is|items are|amounts are) in|you paid in)(?!.*changes back)/)
    await pickCurrency('GBP', 'EUR')
    expect(question()!.textContent).toContain('You said these amounts are in pounds. You have now chosen euros.')
    expect(question()!.textContent).not.toContain('read as')
  })

  it('a removed receipt takes its figures with it: no question, and what is typed is what is saved', async () => {
    await scan()
    await pickCurrency('JPY', 'GBP')
    await click('Remove receipt')
    expect(question()).toBeNull()
    expect(amountBox().value).toBe('')
    await type(amountBox(), '15')
    expect(question()).toBeNull()
    await click('Split the total equally').catch(() => {})
    await submit()
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ amountMajor: 15 })
  })

  it('Undo after removing the receipt puts its amount and its question back', async () => {
    await scan()
    await pickCurrency('JPY', 'GBP')
    await click('Remove receipt')
    await click('Undo')
    expect(amountBox().value.replace(',', '')).toBe('2000')
    expect(question()!.textContent).toContain('The receipt was read as ¥2,000. You chose pounds.')
  })

  it('Discard, Undo, Close asks first and keeps the draft', async () => {
    restoredDraft()
    editor()
    await click('Discard')
    await click('Undo')
    await click('Close')
    expect(closed).not.toHaveBeenCalled()
    await click('Keep editing')
    expect(loadDraft<ExpenseWizardDraft>(KEY)?.amount).toBe('55.20')
  })

  it('the discarded expense can be brought back after something else was typed, and that is set aside, not lost', async () => {
    restoredDraft()
    editor()
    await click('Discard')
    await type(amountBox(), '7')
    await click('Undo')
    expect(amountBox().value).toBe('55.20')
    await click('Undo')
    expect(amountBox().value).toBe('7')
  })
})

describe('what the component saves, path by path', () => {
  it('a new plain expense', async () => {
    editor()
    await type(amountBox(), '9.50')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Coffee')
    await submit()
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ amountMajor: 9.5, draft: { currency: 'GBP' } })
    expect(loadDraft(KEY)).toBeNull()
  })

  it('a saved itemised expense, details only: no amount or currency is sent', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Ramen night')
    await submit()
    const sent = writes.update.mock.calls[0][0]
    expect(sent).toMatchObject({ skipSplits: true, expectedUpdatedAt: 'x', expense: { description: 'Ramen night' } })
    expect(Object.keys(sent.expense)).not.toContain('amount')
    expect(Object.keys(sent.expense)).not.toContain('currency')
  })

  it('a saved itemised expense split equally instead: converted, and it says the items go', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    await openSplit()
    await click('Equal')
    expect(screen.getByText('Saving like this removes the 1 item saved on this expense.')).toBeTruthy()
    await submit()
    // It gives the others a share they did not have: said first.
    expect(owedRows()).toContain('Sam was ¥0, now ¥1,500')
    await click('Save anyway')
    expect(writes.convert.mock.calls[0][0]).toMatchObject({ expense: { amount: 3000 }, splits: [{ amount: 1500 }, { amount: 1500 }] })
    // The database sets these two itself and refuses them from the app.
    expect(Object.keys(writes.convert.mock.calls[0][0].expense)).not.toEqual(expect.arrayContaining(['status']))
    expect(writes.convert.mock.calls[0][0].expense).not.toHaveProperty('ai_parsed')
  })

  it('a saved itemised expense with claims cannot leave "Itemised"', async () => {
    editor({ editingExpense: savedDinner({ claims: [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1 }] }) })
    await click('Back')
    await openSplit()
    await click('Equal')
    expect(screen.getByRole('button', { name: /^Itemised between/ })).toBeTruthy()
    expect(screen.queryByText(/removes the 1 item/)).toBeNull()
  })

  it('a saved plain expense: updated with its splits', async () => {
    editor({ editingExpense: savedTaxi() })
    await type(amountBox(), '20')
    await submit()
    expect(owedRows()).toContain('Sam was £6.00, now £10.00')
    await click('Save anyway')
    expect(writes.update.mock.calls[0][0]).toMatchObject({ expense: { amount: 20 }, splits: [{ amount: 10 }, { amount: 10 }] })
  })

  it('a manual rate goes with its own currency: gone when another is chosen, back with it', async () => {
    editor({ editingExpense: savedTaxi({ currency: 'EUR', rate_source: 'manual', fx_rate: 0.8 }) })
    await pickCurrency('EUR', 'USD')
    expect(screen.queryByDisplayValue('0.8')).toBeNull()
    await pickCurrency('USD', 'EUR')
    expect(screen.getByDisplayValue('0.8')).toBeTruthy()
  })

  it('a re-itemise that would clear claims is shown first, then saved, and the person told is emailed', async () => {
    writes.preview.mockResolvedValue({ clearedUserIds: ['u2'], reconfirmUserIds: [], clearedClaims: 1, leftoversCleared: false })
    writes.reitemise.mockResolvedValue({ code: 'c', clearedUserIds: ['u2'], reconfirmUserIds: [] })
    writes.send.mockResolvedValue({ ok: true, sent: 1, failed: 0 })
    editor({ editingExpense: savedDinner({ claims: [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1, amount_owed: 3000, leftover_quantity: 0, leftover_amount: 0 }], claims_sent_at: 'y', claim_deadline: null, claims_closed_at: null }) })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3100')
    await click('Save, then who had what')
    expect(writes.reitemise).not.toHaveBeenCalled()
    expect(screen.getByText(/Sam will have to pick what they had again/)).toBeTruthy()
    await click('Save, and they pick again')
    expect(writes.reitemise).toHaveBeenCalledTimes(1)
    expect(writes.send).toHaveBeenCalledWith({ expenseId: 'e1', resendUserIds: ['u2'] })
  })

  it('who was at the meal goes with an itemised save; untouched, the stored "everyone" stays', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Save, then who had what')
    // Nothing about who was there was changed, so no list is sent and the stored "everyone" stands.
    expect(writes.reitemise.mock.calls[0][0].expense).not.toHaveProperty('participant_ids')
    cleanup()
    editor({ editingExpense: savedDinner() })
    await click(/^Sam/)
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[1][0].expense.participant_ids).toEqual(['u1'])
  })

  it('unticking somebody on the items screen is something to lose', async () => {
    editor({ editingExpense: savedDinner() })
    await click(/^Sam/)
    await click('Close')
    expect(screen.getByText('Discard changes?')).toBeTruthy()
  })

  it('a refused save because the expense changed shows theirs, and saves only mine on top', async () => {
    editor({ editingExpense: savedTaxi() })
    writes.update.mockImplementationOnce(async () => {
      server.now = { expense: { updated_at: 'z', description: 'Cab' } }
      throw Object.assign(new Error('changed'), { hint: 'stale' })
    })
    await type(amountBox(), '20')
    await submit()
    await click('Save anyway')
    expect(theirChange('What it was for')).toBe('was Taxi, now Cab')
    await click('Update my form')
    expect((screen.getByRole('textbox', { name: 'What was it for?' }) as HTMLInputElement).value).toBe('Cab')
    await submit()
    await click('Save anyway')
    const sent = writes.update.mock.calls[1][0]
    expect(sent).toMatchObject({ expectedUpdatedAt: 'z', expense: { amount: 20 } })
    expect(Object.keys(sent.expense)).toEqual(['amount'])
  })

  it('a frozen trip saves details only', async () => {
    editor({ editingExpense: savedDinner(), trip: { ...trip, settlement_snapshot: {} } as unknown as Trip })
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Ramen night')
    await click('Save details')
    expect(Object.keys(writes.update.mock.calls[0][0].expense).sort()).toEqual(['description'])
  })
})

describe('children with state of their own', () => {
  it('an adjustment that cannot be read is kept as typed and stops the save', async () => {
    await scan()
    await click(/^Itemise · /)
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await type(screen.getByRole('textbox', { name: 'Tip' }), '-5')
    expect(screen.getByRole('button', { name: 'Save, then who had what' }).matches('[data-incomplete], [data-blocked]')).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: 'Line items' }))
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    expect((screen.getByRole('textbox', { name: 'Tip' }) as HTMLInputElement).value).toBe('-5')
  })

  it('a category the person picked survives a title that would guess another', async () => {
    editor()
    await click(/^(Other|Food)/)
    await click('Transport')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Dinner')
    expect(screen.getByRole('button', { name: /^Transport/ })).toBeTruthy()
  })

  it('choosing one reading of an ambiguous amount fills the box with it', async () => {
    editor()
    await type(amountBox(), '12.505')
    await click(/^£12,505\.00/)
    expect(amountBox().value.replace(',', '')).toBe('12505.00')
  })

  it('a rounding of the amount alone is said on the card and takes one tap', async () => {
    editor()
    await type(amountBox(), '12.50')
    await pickCurrency('GBP', 'JPY')
    expect(screen.getByRole('button', { name: /^Use ¥13/ }).textContent).toContain('Choose this if you paid in yen. Rounded from £12.50.')
    await click(/^Use ¥13/)
    expect(amountBox().value).toBe('13')
    expect(question()).toBeNull()
  })

  it('a double tap on Add saves once', async () => {
    let done: (v: unknown) => void = () => {}
    writes.plain.mockReturnValue(new Promise((resolve) => (done = resolve)))
    editor()
    await type(amountBox(), '9')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Coffee')
    const form = amountBox().closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
    await act(async () => done({ id: 'e9', description: 'Coffee' }))
    expect(writes.plain).toHaveBeenCalledTimes(1)
  })
})

describe('second review: each of the six', () => {
  it('Undo after a second receipt brings back the first with its own amount, and keeps the second to hand', async () => {
    await scan()
    await click('Remove receipt')
    await scanHere(scanOf({ total: 900, line_items: [] }))
    expect(amountBox().value.replace(',', '')).toBe('900')
    await click('Undo')
    expect(amountBox().value.replace(',', '')).toBe('2000')
    // The newer receipt is set aside, not lost.
    await click('Undo')
    expect(amountBox().value.replace(',', '')).toBe('900')
  })

  it('Undo of the receipt amount leaves shares typed since', async () => {
    await openCapture()
    await type(amountBox(), '20')
    await openSplit()
    await click('Custom')
    await scanHere(scanOf())
    await click(/^Itemise · /)
    await click('Back')
    await openSplit()
    await click('Custom')
    await type(screen.getByRole('textbox', { name: 'Amount for Alex' }), '1200')
    await chooseItemised()
    await click('Undo')
    await openSplit()
    expect((screen.getByRole('textbox', { name: 'Amount for Alex' }) as HTMLInputElement).value.replace(',', '')).toBe('1200')
  })

  it('a draft typed in the live app is not said to have been read off a receipt', async () => {
    restoredDraft({ amount: '12' })
    saveDraft(`${KEY}:itemized`, { vendorName: '', currency: 'JPY', lineItems: [{ lineNumber: 1, nameOriginal: 'Fare', nameEnglish: '', quantity: '1', unitPrice: '', lineTotal: '500', printedField: 'ambiguous' }], adjustments: { tax: { mode: 'none', percent: 0 }, service: { mode: 'none', percent: 0 }, tipMinor: 0, discountMinor: 0 }, printedTotal: '' })
    editor()
    await settle()
    await chooseItemised()
    expect(question()!.textContent).toContain('The items were entered as ¥500. You chose pounds.')
  })

  it('"Weight by nights" on a claimed receipt says why it cannot be used', async () => {
    editor({ editingExpense: savedDinner({ category: 'accommodation', claims: [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1 }] }) })
    await click('Back')
    await openSplit()
    expect((screen.getByRole('button', { name: /Weight by nights/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('People have picked items, so this stays split by its items.')).toBeTruthy()
  })

  it('an item removed in yen cannot be put back into a form in pounds', async () => {
    editor()
    await pickCurrency('GBP', 'JPY')
    await type(amountBox(), '2000')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '2000')
    await click('Remove line item')
    await click('Back')
    await pickCurrency('JPY', 'GBP')
    await chooseItemised()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(screen.getByText('Removed Udon. To put it back, change the expense to yen.')).toBeTruthy()
  })

  it('Back from a new expense\'s items discards nothing, so asks nothing', async () => {
    editor()
    await type(amountBox(), '9')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await click('Back')
    expect(screen.queryByText('Discard changes?')).toBeNull()
    await chooseItemised()
    expect(itemNames()).toEqual(['Udon'])
  })

  it('Back from a saved receipt asks only when something would go, and then it goes', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    expect(screen.queryByText('Discard changes?')).toBeNull()
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Other')
    await click('Back')
    await click('Discard draft')
    await chooseItemised()
    expect(itemNames()).toEqual(['Saved ramen'])
  })
})

describe('third review', () => {
  it('somebody unticked at the meal stays unticked through Back, Itemised and a reload, and is not saved', async () => {
    editor()
    await type(amountBox(), '30')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '30')
    await click(/^Sam/)
    await click('Back')
    await chooseItemised()
    cleanup()
    editor()
    await settle()
    await chooseItemised()
    await click('Save, then who had what')
    expect(writes.itemised.mock.calls[0][0].expense.participant_ids).toEqual(['u1'])
  })

  it('an ambiguous price stays unread when the currency changes, until it is answered', async () => {
    editor()
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '12.505')
    await click('Back')
    await pickCurrency('GBP', 'JPY')
    await chooseItemised()
    expect(screen.getByRole('button', { name: 'Save, then who had what' }).matches('[data-incomplete], [data-blocked]')).toBe(true)
    expect(screen.getByRole('group', { name: 'Which line total did you mean for Udon?' })).toBeTruthy()
    await click(/^¥12,505/)
    expect((screen.getByRole('textbox', { name: 'Line total' }) as HTMLInputElement).value).toBe('12505')
  })

  it('an ambiguous amount stays unread when the currency changes, until it is answered', async () => {
    editor()
    await type(amountBox(), '12.505')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await pickCurrency('GBP', 'JPY')
    expect(screen.queryByRole('button', { name: /Add ¥/ })).toBeNull()
    await submit()
    expect(writes.plain).not.toHaveBeenCalled()
    expect(screen.getByRole('group', { name: 'Which amount did you mean?' })).toBeTruthy()
    await click(/^¥12,505/)
    await submit()
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ amountMajor: 12505, draft: { currency: 'JPY' } })
  })

  it('after Undo and Undo over items from the live app, there is no question with nothing to ask about', async () => {
    restoredDraft({ amount: '12' })
    saveDraft(`${KEY}:itemized`, { vendorName: '', currency: 'JPY', lineItems: [{ lineNumber: 1, nameOriginal: 'Fare', nameEnglish: '', quantity: '1', unitPrice: '', lineTotal: '500', printedField: 'ambiguous' }], adjustments: { tax: { mode: 'none', percent: 0 }, service: { mode: 'none', percent: 0 }, tipMinor: 0, discountMinor: 0 }, printedTotal: '' })
    editor()
    await settle()
    await chooseItemised()
    cleanup()
    // The same stored form, from the capture sheet: a photo that is not read ("Enter it yourself instead").
    await openCapture()
    await chooseItemised()
    await scanHere(Promise.reject(new Error('no')) as unknown as ParsedReceiptData)
    await click('Enter it yourself instead')
    await click('Undo')
    await click('Undo')
    expect(question()).toBeNull()
  })

  it('a line pushed below nothing says why it cannot be saved', async () => {
    editor()
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    for (const [i, total] of ['10', '0.01', '0.01'].entries()) {
      if (i > 0) await click('Add item')
      await type(screen.getAllByRole('textbox', { name: 'Item name' })[i], `Dish ${i}`)
      await type(screen.getAllByRole('textbox', { name: 'Line total' })[i], total)
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await type(screen.getByRole('textbox', { name: 'Discount' }), '5')
    await type(screen.getByRole('textbox', { name: 'Rounding' }), '-3.34')
    expect(screen.getByText("A discount can't be bigger than the items it applies to.")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save, then who had what' }).matches('[data-incomplete], [data-blocked]')).toBe(true)
  })
})

describe('fourth review: who is charged', () => {
  const three = [...participants, { user_id: 'u3', user: { id: 'u3', full_name: 'Cy' } }] as unknown as ParticipantWithUser[]
  const items = () => screen.getByRole('button', { name: 'Save, then who had what' }) as HTMLButtonElement

  it('somebody who has left is shown ticked, stays through other ticks, and goes only when unticked', async () => {
    editor({ editingExpense: savedDinner({ participant_ids: ['u1', 'u2', 'u3'] }) })
    await click(/^Sam/)
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[0][0].expense.participant_ids).toEqual(['u1', 'u3'])
    cleanup()
    editor({ editingExpense: savedDinner({ participant_ids: ['u1', 'u2', 'u3'] }) })
    await click(/left the trip/)
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[1][0].expense.participant_ids).toEqual(['u1', 'u2'])
  })

  it('the only person ticked leaves, the form is reloaded: nothing saves', async () => {
    editor({ participants: three })
    await type(amountBox(), '30')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '30')
    await click(/^Alex/)
    await click(/^Sam/)
    await click('Back')
    cleanup()
    editor()
    await settle()
    await chooseItemised()
    expect(items().matches('[data-incomplete], [data-blocked]')).toBe(true)
    expect(screen.getByText('Choose at least one person.')).toBeTruthy()
    expect(writes.itemised).not.toHaveBeenCalled()
  })

  it('a new plain split leaves out somebody who has left, and says so', async () => {
    restoredDraft({ participantIds: ['u1', 'u2', 'u3'] })
    editor()
    await settle()
    expect(screen.getByText(/is no longer on this trip and is left out\./)).toBeTruthy()
    await submit()
    expect(writes.plain.mock.calls[0][1].draft.participantIds).toEqual(['u1', 'u2'])
  })

  it('a plain split with nobody on the trip ticked is not saved', async () => {
    restoredDraft({ participantIds: ['u3'] })
    editor()
    await settle()
    await submit()
    expect(writes.plain).not.toHaveBeenCalled()
  })

  it('an emptied amount with shares the currency cannot hold still has an answer', async () => {
    editor()
    await type(amountBox(), '12.50')
    await openSplit()
    await click('Custom')
    await type(screen.getByRole('textbox', { name: 'Amount for Alex' }), '6.25')
    await type(screen.getByRole('textbox', { name: 'Amount for Sam' }), '6.25')
    await type(amountBox(), '0')
    await pickCurrency('GBP', 'JPY')
    expect(answers().length).toBeGreaterThan(0)
  })

  it('an ambiguous tip offers its two readings after a change of currency', async () => {
    editor()
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await type(screen.getByRole('textbox', { name: 'Tip' }), '1.234')
    await click('Back')
    await pickCurrency('GBP', 'JPY')
    await chooseItemised()
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await click(/^¥1,234/)
    expect((screen.getByRole('textbox', { name: 'Tip' }) as HTMLInputElement).value).toBe('1234')
  })

  it('one set of choices for an ambiguous amount in a currency that finds it ambiguous too', async () => {
    editor()
    await type(amountBox(), '12.505')
    await pickCurrency('GBP', 'EUR')
    expect(screen.getAllByRole('group', { name: 'Which amount did you mean?' })).toHaveLength(1)
  })
})

describe('fifth review: people who have left keep their charge', () => {
  const sam = (i = 0) => writes.update.mock.calls[i][0]
  const onlyCy = (patch: Record<string, unknown> = {}) => savedTaxi({ participant_ids: ['u3'], splits: [{ user_id: 'u3', split_type: 'equal', amount: 12 }], ...patch })

  it('the form chip for somebody else leaves them in, and says who they are', async () => {
    editor({ editingExpense: savedDinner({ participant_ids: ['u1', 'u2', 'u3'] }) })
    await click('Back')
    await openSplit()
    await click(/^Sam/)
    expect(screen.getAllByText(/left the trip/).length).toBeGreaterThan(0)
    await submit()
    expect(sam().expense.participant_ids).toEqual(['u1', 'u3'])
  })

  it('a plain split only with them can still have its title changed, and they keep the share', async () => {
    editor({ editingExpense: onlyCy() })
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Cab')
    await submit()
    // The title is all that is sent: the split stands as stored.
    expect(sam()).toMatchObject({ skipSplits: true, expense: { description: 'Cab' } })
  })

  it('their share of a plain split is shown', async () => {
    editor({ editingExpense: savedTaxi({ participant_ids: ['u1', 'u2', 'u3'], splits: ['u1', 'u2', 'u3'].map((user_id) => ({ user_id, split_type: 'equal', amount: 4 })) }) })
    await openSplit()
    expect(screen.getAllByText('£4.00')).toHaveLength(3)
  })

  it('a save that would only reset shared leftovers says whose, and by how much, first', async () => {
    const share = (user_id: string) => ({ line_item_id: 'l1', user_id, quantity_claimed: 0.5, amount_owed: 1500, leftover_quantity: 0.5, leftover_amount: 1500 })
    writes.preview.mockResolvedValue({ clearedUserIds: [], reconfirmUserIds: [], clearedClaims: 0, leftoversCleared: true })
    editor({ editingExpense: savedDinner({ claims: [share('u1'), share('u2')] }) })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3100')
    await click('Save, then who had what')
    expect(writes.reitemise).not.toHaveBeenCalled()
    expect(screen.getByText("Sam's share of the leftovers will be taken off.")).toBeTruthy()
    expect(owedRows()).toContain('Sam was ¥1,500, now ¥0')
    await click('Save anyway')
    expect(writes.reitemise).toHaveBeenCalledTimes(1)
  })
})

describe('fifth review: what cannot be kept is said', () => {
  const cy = { user_id: 'u3', active: false, user: { id: 'u3', full_name: 'Cy' } }

  it('somebody with no record on the trip is shown as a former member, and the screen says what unticking does', async () => {
    records.list = [...participants]
    editor({ editingExpense: savedDinner({ participant_ids: ['u1', 'u3'] }) })
    expect(screen.getByRole('button', { name: /Former member/ })).toBeTruthy()
    expect(screen.getByText(/Unticking them moves their share of anything shared to the others\./)).toBeTruthy()
    await click(/^Sam/)
    expect(screen.getByText(/Former member is no longer in this trip's records\. Untick them to save\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save, then who had what' }).matches('[data-incomplete], [data-blocked]')).toBe(true)
    await click(/Former member/)
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[0][0].expense.participant_ids).toEqual(['u1', 'u2'])
  })

  it('a receipt with somebody who left cannot become a split that still has them, and says why', async () => {
    records.list = [...participants, cy]
    editor({ editingExpense: savedDinner({ participant_ids: ['u1', 'u3'] }) })
    await click('Back')
    await openSplit()
    await click('Equal')
    expect(screen.getByText("Cy has left the trip and can't be put in a new split. Untick them to save.")).toBeTruthy()
    await submit()
    expect(writes.convert).not.toHaveBeenCalled()
    await click(/^Cy \(left the trip\)/)
    await submit()
    expect(writes.convert).toHaveBeenCalledTimes(1)
  })
})

describe('sixth review', () => {
  const claim = (user_id: string, amount: number, extra: Record<string, unknown> = {}) => ({ line_item_id: 'l1', user_id, quantity_claimed: 1, amount_owed: amount, leftover_quantity: 0, leftover_amount: 0, ...extra })
  const tip = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await type(screen.getByRole('textbox', { name: 'Tip' }), '300')
    await click('Save, then who had what')
  }

  it('leftovers shared by somebody else while the form is open are named before anything is written', async () => {
    editor({ editingExpense: savedDinner() })
    server.now = { expense: { claims: [claim('u2', 3000, { leftover_quantity: 1, leftover_amount: 3000 })] } }
    writes.preview.mockResolvedValue({ clearedUserIds: [], reconfirmUserIds: [], clearedClaims: 0, leftoversCleared: true })
    await tip()
    expect(screen.getByText('The leftovers were shared out again while you were editing.')).toBeTruthy()
    expect(owedRows()).toContain('Sam was ¥3,000, now ¥0')
    expect(writes.reitemise).not.toHaveBeenCalled()
  })

  it('a claim made while the form is open is said, with what it now becomes', async () => {
    editor({ editingExpense: savedDinner() })
    server.now = { expense: { claims: [claim('u2', 3000)] } }
    await tip()
    expect(screen.getByText('Sam picked an item while you were editing.')).toBeTruthy()
    expect(owedRows()).toContain('Sam was ¥3,000, now ¥3,300')
    expect(writes.reitemise).not.toHaveBeenCalled()
    await click('Save anyway')
    expect(writes.reitemise).toHaveBeenCalledTimes(1)
  })

  it('a claim that lands between the check and the write is told afterwards', async () => {
    editor({ editingExpense: savedDinner() })
    writes.reitemise.mockImplementation(async () => {
      server.now = { expense: { claims: [claim('u2', 3300)] } }
      return { code: 'c', clearedUserIds: [], reconfirmUserIds: [] }
    })
    await tip()
    expect(screen.getByText(/Somebody else changed this receipt as you saved\. Sam now owes ¥3,300, not ¥0\./)).toBeTruthy()
  })

  it('a change while the dialog is open sends nothing; the next Save shows it', async () => {
    editor({ editingExpense: savedDinner() })
    server.now = { expense: { claims: [claim('u2', 3000)], updated_at: 'later' } }
    await tip()
    server.now = { expense: { claims: [claim('u2', 3000)], updated_at: 'later still' } }
    await click('Save anyway')
    expect(writes.reitemise).not.toHaveBeenCalled()
    expect(screen.getAllByText(/Something on this receipt changed a moment ago\./).length).toBeGreaterThan(0)
  })

  it('a claim made and cleared between the check and the write is told', async () => {
    editor({ editingExpense: savedDinner() })
    writes.reitemise.mockResolvedValue({ code: 'c', clearedUserIds: ['u2'], reconfirmUserIds: [] })
    await tip()
    expect(screen.getByText(/What Sam had on it was cleared/)).toBeTruthy()
  })

  it('an edit by somebody else stops the save', async () => {
    editor({ editingExpense: savedDinner() })
    server.now = { expense: { description: 'Lunch' } }
    await tip()
    expect(theirChange('What it was for')).toBe('was Dinner, now Lunch')
    expect(writes.reitemise).not.toHaveBeenCalled()
  })

  it('a check that cannot be made stops the save', async () => {
    editor({ editingExpense: savedDinner() })
    server.broken = true
    await tip()
    expect(screen.getAllByText(/We couldn't check what this changes for others/).length).toBeGreaterThan(0)
    expect(writes.reitemise).not.toHaveBeenCalled()
  })

  it.each([['equal', null, '£20.00 becomes £22.00'], ['shares', [1, 1, 2], '£15.00 becomes £16.50'], ['percentage', [25, 25, 50], '£15.00 becomes £16.50']])(
    'a saved %s split given a new total says each new share first',
    async (mode, weights, words) => {
      const splits = ['u1', 'u2', 'u3'].map((user_id, i) => ({ user_id, split_type: mode, amount: weights ? (mode === 'shares' ? [15, 15, 30][i] : [15, 15, 30][i]) : 20, shares: mode === 'shares' ? weights![i] : null, percentage: mode === 'percentage' ? weights![i] : null }))
      editor({ editingExpense: savedTaxi({ amount: 60, participant_ids: ['u1', 'u2', 'u3'], splits }), participants: [...participants, { user_id: 'u3', user: { id: 'u3', full_name: 'Cy' } }] as unknown as ParticipantWithUser[] })
      await type(amountBox(), '66')
      await submit()
      expect(writes.update).not.toHaveBeenCalled()
      expect(owedRows()).toContain(`Sam was ${words.replace(' becomes ', ', now ')}`)
      await click('Save anyway')
      expect(writes.update).toHaveBeenCalledTimes(1)
    },
  )

  it('a new date on a foreign expense says what the new rate does to what others owe, in the trip\'s currency', async () => {
    editor({ editingExpense: savedTaxi({ currency: 'EUR', fx_rate: 0.5, base_currency_amount: 6, rate_source: 'auto', splits: [{ user_id: 'u1', split_type: 'equal', amount: 6, base_currency_amount: 3 }, { user_id: 'u2', split_type: 'equal', amount: 6, base_currency_amount: 3 }] }) })
    await click(/Mar|Today/)
    await type(screen.getByLabelText('Date'), '2026-03-05')
    await submit()
    expect(screen.getByText(/The exchange rate changes/)).toBeTruthy()
    expect(owedRows()).toContainEqual(expect.stringContaining('Sam was £3.00, now £6.00'))
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('a new date on a yen receipt, saved from its items, says the same', async () => {
    const eaten = { ...claim('u2', 3000), id: 'c1' }
    editor({ editingExpense: savedDinner({ fx_rate: 0.005, fx_rate_date: '2026-03-01', rate_source: 'auto', claims: [eaten] }) })
    await click('Back')
    await click(/Mar|Today/)
    await type(screen.getByLabelText('Date'), '2026-03-05')
    await chooseItemised()
    await click('Save, then who had what')
    expect(screen.getByText(/The exchange rate changes/)).toBeTruthy()
    expect(owedRows()).toContain('Sam was £15.00, now £3,000.00 Still ¥3,000 on the expense')
    expect(writes.reitemise).not.toHaveBeenCalled()
  })

  it('a payer who has left is named, and can be chosen back', async () => {
    records.list = [...participants, { user_id: 'u3', active: false, user: { id: 'u3', full_name: 'Cy' } }]
    editor({ editingExpense: savedTaxi({ paid_by: 'u3' }) })
    const line = () => screen.getByRole('button', { name: /^Paid by/ })
    expect(line().textContent).toContain('Paid by Cy (left the trip)')
    fireEvent.click(line())
    await settle()
    fireEvent.click(screen.getByRole('radio', { name: /Sam/ }))
    await settle()
    fireEvent.click(line())
    await settle()
    fireEvent.click(screen.getByRole('radio', { name: /Cy \(left the trip\)/ }))
    await settle()
    expect(line().textContent).toContain('Paid by Cy (left the trip)')
  })
})

describe('seventh review: a save writes only what this person changed, relative to what is stored', () => {
  const split = (a: number, b: number, c: number, type = 'equal') => [['u1', a], ['u2', b], ['u3', c]].map(([user_id, amount]) => ({ user_id, split_type: type, amount, percentage: null, shares: null }))
  const three = [...participants, { user_id: 'u3', user: { id: 'u3', full_name: 'Cy' } }] as unknown as ParticipantWithUser[]
  const sixty = (patch: Record<string, unknown> = {}) => savedTaxi({ amount: 60, participant_ids: ['u1', 'u2', 'u3'], splits: split(20, 20, 20), ...patch })
  const theirs = { amount: 60, splits: split(30, 10, 20, 'custom'), updated_at: 'z' }
  const rename = async (to: string) => type(screen.getByRole('textbox', { name: 'What was it for?' }), to)
  const refuseOnce = (change: Record<string, unknown>) =>
    writes.update.mockImplementationOnce(async () => {
      server.now = { expense: change }
      throw Object.assign(new Error('changed'), { hint: 'stale' })
    })

  it('after a stale refusal a rename never writes the old split back', async () => {
    editor({ editingExpense: sixty(), participants: three })
    refuseOnce(theirs)
    await rename('Cab')
    await submit()
    expect(theirChange('Amount and split')).toBe('Still £60.00, shared differentlyAlex £30.00Sam £10.00Cy £20.00')
    await click('Update my form')
    await submit()
    const sent = writes.update.mock.calls[1][0]
    expect(sent).toMatchObject({ skipSplits: true, expectedUpdatedAt: 'z' })
    expect(sent.splits).toBeUndefined()
    expect(sent.expense).toEqual({ description: 'Cab' })
  })

  it('both changed the amount: nothing goes on until one is chosen, and "was" is what is stored', async () => {
    editor({ editingExpense: sixty(), participants: three })
    server.early = true
    server.now = { expense: theirs }
    await type(amountBox(), '66')
    await submit()
    expect(writes.update).not.toHaveBeenCalled()
    await click('Update my form')
    expect(screen.getByText('Someone else changed this expense')).toBeTruthy()
    await chooseSide('mine')
    await click('Update my form')
    await submit()
    expect(owedRows()).toContain('Sam was £10.00, now £22.00')
    await click('Save anyway')
    expect(writes.update.mock.calls[0][0]).toMatchObject({ expectedUpdatedAt: 'z', expense: { amount: 66 } })
  })

  it('their payer stands through my rename', async () => {
    editor({ editingExpense: sixty(), participants: three })
    server.early = true
    server.now = { expense: { paid_by: 'u2' } }
    await rename('Cab')
    await submit()
    expect(theirChange('Who paid')).toBe('was Alex, now Sam')
    await click('Update my form')
    await submit()
    expect(writes.update.mock.calls[0][0].expense).toEqual({ description: 'Cab' })
  })

  const ramen = savedDinner().line_items[0]
  const dessert = { ...ramen, id: 'l2', line_number: 2, name_original: 'Dessert', unit_price: 900, subtotal: 900, total_amount: 900 }
  const tipAndSave = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }))
    await settle()
    await type(screen.getByRole('textbox', { name: 'Tip' }), '300')
    await click('Save, then who had what')
  }

  it.each([
    ['a line they added is kept', { amount: 3900, line_items: [ramen, dessert] }, ['Dessert', 'Added at ¥900'], ['Saved ramen', 'Dessert']],
    ['a price they changed is kept', { amount: 4000, line_items: [{ ...ramen, unit_price: 4000, subtotal: 4000, total_amount: 4000 }] }, ['Saved ramen', 'was ¥3,000, now ¥4,000'], ['Saved ramen']],
    ['their payer is kept', { paid_by: 'u2' }, ['Who paid', 'was Alex, now Sam'], ['Saved ramen']],
  ])('items, changed before the first read: %s', async (_name, change, [what, rows], names) => {
    editor({ editingExpense: savedDinner() })
    server.early = true
    server.now = { expense: change }
    await tipAndSave()
    expect(theirChange(what as string)).toBe(rows)
    expect(writes.reitemise).not.toHaveBeenCalled()
    await click('Update my form')
    await click('Save, then who had what')
    const sent = writes.reitemise.mock.calls[0][0]
    expect(sent.lineItems.map((l: { name_original: string }) => l.name_original)).toEqual(names)
    expect(sent.headerKeys).not.toContain('paid_by')
    const stored = (change as { amount?: number }).amount ?? 3000
    expect(sent.expense.amount).toBe(stored + 300)
  })

  it('a deleted expense is said to be deleted, and nothing is written', async () => {
    editor({ editingExpense: sixty(), participants: three })
    server.gone = true
    await rename('Cab')
    await submit()
    expect(screen.getByText(/This expense has been deleted since you opened it\./)).toBeTruthy()
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('an amount that is not the one agreed to stays up, with a way to the expense', async () => {
    editor({ editingExpense: savedDinner() })
    writes.reitemise.mockResolvedValue({ code: 'c', clearedUserIds: ['u2'], reconfirmUserIds: [] })
    await tipAndSave()
    expect(screen.getByRole('button', { name: 'Open the expense' })).toBeTruthy()
  })
})

describe('eighth review', () => {
  const typeItems = async () => {
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Cab there')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '12')
  }
  const sentNames = () => writes.reitemise.mock.calls[0][0].lineItems.map((l: { name_original: string }) => l.name_original)
  const save = () => click('Save, then who had what')
  const confirmIfAsked = async () => {
    if (screen.queryByRole('button', { name: 'Save anyway' })) await click('Save anyway')
  }

  it.each([
    ['a rename', { description: 'Cab' }],
    ['the payer', { paid_by: 'u2' }],
    ['the date', { payment_date: '2026-03-05' }],
  ])('a split being turned into items keeps the typed items through %s by somebody else', async (_what, change) => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = { expense: { ...change, updated_at: 'z' } }
    await typeItems()
    await save()
    await click('Update my form')
    expect(itemNames()).toEqual(['Cab there'])
    await save()
    await confirmIfAsked()
    expect(sentNames()).toEqual(['Cab there'])
    expect(writes.reitemise.mock.calls[0][0]).toMatchObject({ expectedUpdatedAt: 'z' })
  })

  const theirAmount = { expense: { amount: 20, splits: [{ user_id: 'u1', split_type: 'equal', amount: 10 }, { user_id: 'u2', split_type: 'equal', amount: 10 }], updated_at: 'z' } }

  it('their new amount against my typed items is a choice; keeping mine writes the items', async () => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = theirAmount
    await typeItems()
    await save()
    await chooseSide('mine')
    await click('Update my form')
    await save()
    await confirmIfAsked()
    expect(sentNames()).toEqual(['Cab there'])
  })

  it('choosing theirs drops my items, and nothing is then called saved', async () => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = theirAmount
    await typeItems()
    await save()
    await chooseSide('theirs')
    await click('Update my form')
    await submit()
    expect(screen.getByText('Nothing to change')).toBeTruthy()
    expect(screen.queryByText('Expense updated')).toBeNull()
    expect(writes.update).not.toHaveBeenCalled()
  })

  it('a split turned into items is written against the version it was checked on', async () => {
    editor({ editingExpense: savedTaxi({ updated_at: 'v1' }) })
    await typeItems()
    await save()
    await confirmIfAsked()
    expect(writes.reitemise.mock.calls[0][0]).toMatchObject({ expectedUpdatedAt: 'v1' })
  })

  it('refused by the database at the write: what they saved is put up, and nothing is called saved', async () => {
    editor({ editingExpense: savedDinner() })
    writes.reitemise.mockImplementationOnce(async () => {
      server.now = { expense: { description: 'Lunch', updated_at: 'z' } }
      throw Object.assign(new Error('stale'), { hint: 'stale' })
    })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await save()
    expect(theirChange('What it was for')).toBe('was Dinner, now Lunch')
    expect(screen.queryByText('Itemised expense updated')).toBeNull()
  })

  it('refused at the preview by a claim: Save is asked for again, then goes through', async () => {
    editor({ editingExpense: savedDinner({ claims: [{ line_item_id: 'l1', user_id: 'u1', quantity_claimed: 1, amount_owed: 3000 }] }) })
    writes.preview.mockRejectedValueOnce(Object.assign(new Error('stale'), { hint: 'stale' }))
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await save()
    expect(screen.getAllByText(/Press Save again/).length).toBeGreaterThan(0)
    expect(writes.reitemise).not.toHaveBeenCalled()
    await save()
    expect(writes.reitemise).toHaveBeenCalledTimes(1)
  })

  it('my own write followed by a failure is not then called somebody else\'s', async () => {
    editor({ editingExpense: savedDinner() })
    const mine = { line_items: [{ ...savedDinner().line_items[0], unit_price: 3300, subtotal: 3300, total_amount: 3300 }], amount: 3300, updated_at: 'mine' }
    writes.reitemise.mockImplementationOnce(async (args: { onWritten?: (at: string) => void }) => {
      server.now = { expense: mine }
      args.onWritten?.('mine')
      throw new Error("The receipt was saved, but we couldn't open its share link. Try again.")
    })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await save()
    await save()
    expect(screen.queryByText('Someone else changed this expense')).toBeNull()
    expect(writes.reitemise.mock.calls[1][0]).toMatchObject({ expectedUpdatedAt: 'mine' })
  })
})

describe('ninth review', () => {
  const theirAmount = { expense: { amount: 20, splits: [{ user_id: 'u1', split_type: 'equal', amount: 10 }, { user_id: 'u2', split_type: 'equal', amount: 10 }], updated_at: 'z' } }
  const keepMine = async () => {
    await chooseSide('mine')
    await click('Update my form')
  }
  const typeItems = async (total: string) => {
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Cab there')
    await type(screen.getByRole('textbox', { name: 'Line total' }), total)
  }

  it('"keep yours" was about the items: after Back the choice is asked again, and theirs stands', async () => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = theirAmount
    await typeItems('12')
    await click('Save, then who had what')
    await keepMine()
    await click('Back')
    if (screen.queryByRole('button', { name: /^Discard/ })) await click(/^Discard/)
    await submit()
    expect(screen.getByText('Someone else changed this expense')).toBeTruthy()
    expect(theirChange('Amount and split')).toBe('was £12.00, now £20.00£10.00 each for 2 people')
    expect(writes.update).not.toHaveBeenCalled()
    await click('Update my form')
    await submit()
    expect(writes.update).not.toHaveBeenCalled()
    expect(screen.getByText('Nothing to change')).toBeTruthy()
  })

  it('"keep yours" on an amount: changing that amount afterwards is asked again', async () => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = theirAmount
    await type(amountBox(), '30')
    await submit()
    await keepMine()
    await type(amountBox(), '34')
    await submit()
    expect(screen.getByText('Someone else changed this expense')).toBeTruthy()
    expect(screen.getByRole('radio', { name: /^£34\.00.*Entered by you/ })).toBeTruthy()
    await keepMine()
    await submit()
    await click('Save anyway')
    expect(writes.update.mock.calls[0][0]).toMatchObject({ expense: { amount: 34 } })
  })

  it('what my own saved write did to a claim is never put down to somebody else', async () => {
    editor({ editingExpense: savedDinner() })
    writes.reitemise.mockImplementationOnce(async (args: { onWritten?: (at: string) => void }) => {
      server.now = {
        expense: {
          line_items: [{ ...savedDinner().line_items[0], unit_price: 3300, subtotal: 3300, total_amount: 3300 }],
          amount: 3300,
          claims: [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1, amount_owed: 3300 }],
          updated_at: 'mine',
        },
      }
      args.onWritten?.('mine')
      throw new Error("The receipt was saved, but we couldn't open its share link. Try again.")
    })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await click('Save, then who had what')
    await click('Save, then who had what')
    expect(screen.queryByText(/while you were editing/)).toBeNull()
    expect(writes.reitemise).toHaveBeenCalledTimes(2)
  })

  const askDelete = async () => {
    await click(/^Delete$/)
    await click(/^Delete expense$/)
  }

  it.each([
    ['a claim', { expense: { claims: [{ line_item_id: 'l1', user_id: 'u2', quantity_claimed: 1, amount_owed: 3000 }], updated_at: 'z' } }, /Sam picked an item/],
    ['an edit', { expense: { description: 'Lunch', updated_at: 'z' } }, /What it was for: was "Dinner", now "Lunch"\./],
  ])('deleting after %s by somebody else says so and asks again', async (_what, change, words) => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    server.now = change
    await askDelete()
    expect(writes.remove).not.toHaveBeenCalled()
    expect(screen.getByText(words)).toBeTruthy()
    await click(/^Delete expense$/)
    expect(writes.remove).toHaveBeenCalledTimes(1)
  })

  it('deleting an unchanged expense asks once', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    await askDelete()
    expect(writes.remove).toHaveBeenCalledTimes(1)
  })
})

describe('the four questions, word for word', () => {
  const group = (name: string | RegExp) => screen.getByRole('group', { name })
  const titles = (name: string | RegExp) => [...group(name).querySelectorAll('button > span:first-child')].map((n) => n.textContent)
  const ambiguous = 'Which amount did you mean?'
  const toYen = async (text: string) => {
    editor()
    await type(amountBox(), text)
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await pickCurrency('GBP', 'JPY')
  }

  it('12.505, pounds to yen: three exact amounts, and no red line repeating the question', async () => {
    await toYen('12.505')
    expect(titles(ambiguous)).toEqual(['¥12,505', '¥13', '£12.51'])
    expect(group(ambiguous).textContent).toContain('"12.505" can be read three ways. You typed it in pounds, and this is now in yen.')
    expect(group(ambiguous).textContent).toContain('If the dot is a decimal point. Rounded from 12.51, because amounts in yen have no decimals.')
    expect(group(ambiguous).textContent).toContain('If the dot is a decimal point. The currency changes back to pounds.')
    expect(screen.queryByText(/^Choose which amount you meant\.$/, { selector: '[role="alert"]' })).toBeNull()
    expect(amountBox().getAttribute('aria-describedby')).toBe(group(ambiguous).id)
    expect(question()).toBeNull()
  })

  it('one tap on ¥13 leaves ¥13 and no question; one tap on £12.51 leaves pounds', async () => {
    await toYen('12.505')
    await click(/^¥13/)
    expect([amountBox().value, question(), screen.queryByRole('group', { name: ambiguous })]).toEqual(['13', null, null])
    await submit()
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ amountMajor: 13, draft: { currency: 'JPY' } })
    cleanup()
    localStorage.clear()
    await toYen('12.505')
    await click(/^£12\.51/)
    expect([amountBox().value, question(), screen.queryByRole('button', { name: /^Currency: GBP/ }) !== null]).toEqual(['12.51', null, true])
  })

  it('500.125 typed in yen asks which amount, and saves only the one tapped', async () => {
    editor()
    await pickCurrency('GBP', 'JPY')
    await type(amountBox(), '500.125')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    expect(screen.getAllByRole('group', { name: ambiguous })).toHaveLength(1)
    expect(titles(ambiguous)).toEqual(['¥500,125', '¥500'])
    await submit()
    expect(writes.plain).not.toHaveBeenCalled()
    await click(/^¥500(?!,)/)
    expect(amountBox().value).toBe('500')
    await submit()
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ amountMajor: 500, draft: { currency: 'JPY' } })
  })

  it('a currency that holds the decimal reading: one group, two amounts', async () => {
    editor()
    await type(amountBox(), '12.505')
    await pickCurrency('GBP', 'EUR')
    expect(screen.getAllByRole('group', { name: ambiguous })).toHaveLength(1)
    expect(titles(ambiguous)).toEqual(['€12,505.00', '€12.51'])
  })

  it('a rounding of more than the amount is listed first, and nothing changes until it is agreed', async () => {
    editor()
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '11.20')
    await click('Back')
    await pickCurrency('GBP', 'JPY')
    const asked = /^Is this expense in yen or pounds\?$/
    expect(titles(asked).every((t) => /^Use [¥£]\d/.test(t!))).toBe(true)
    expect(group(asked).textContent).toContain('Choose this if the items are in yen.')
    expect(group(asked).textContent).toContain('amounts are rounded. You see them before you agree.')
    expect(group(asked).textContent).not.toMatch(/keep the numbers|The receipt is in/)
    await click(/^Use ¥11/)
    expect(screen.getByRole('group', { name: 'These amounts are rounded' }).textContent).toContain('was £11.20, now ¥11')
    expect(screen.getByRole('button', { name: /^Currency: JPY/ })).toBeTruthy()
    await click('Back to the choices')
    await click(/^Use ¥11/)
    await click('Round them and use ¥11')
    expect(screen.queryByRole('group', { name: 'These amounts are rounded' })).toBeNull()
  })

  it('"what others owe": the change first, then the payer and whoever left, names without emoji', async () => {
    const splits = ['u1', 'u2', 'u3'].map((user_id) => ({ user_id, split_type: 'equal', amount: 20, percentage: null, shares: null }))
    records.list = [...participants, { user_id: 'u3', active: false, user: { id: 'u3', full_name: 'Cy ❄️' } }]
    server.early = true
    server.now = { people: [{ user_id: 'u1', active: true }, { user_id: 'u2', active: true }, { user_id: 'u3', active: false }] }
    editor({ editingExpense: savedTaxi({ amount: 60, paid_by: 'u2', participant_ids: ['u1', 'u2', 'u3'], splits }) })
    await type(amountBox(), '66')
    await submit()
    const dialog = screen.getByRole('dialog', { name: 'This changes what others owe' })
    const text = dialog.textContent!
    expect(text.indexOf('The total goes from £60.00 to £66.00.')).toBeLessThan(text.indexOf("Each person's share"))
    expect(owedRows()).toEqual(['Sam Paid for this expense. This is their own share. was £20.00, now £22.00', 'Cy Has left the trip. was £20.00, now £22.00'])
    expect(text).toContain('Your own share goes from £20.00 to £22.00.')
    expect(text).not.toMatch(/❄|→|\(paid\)/)
  })

  it('something to know and nobody\'s money moving: "Save", not in red', async () => {
    editor({ editingExpense: savedDinner() })
    server.now = { done: ['u2'] }
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Ramen')
    await click('Save, then who had what')
    const dialog = screen.getByRole('dialog', { name: 'Something changed while you were editing' })
    expect(dialog.textContent).toContain('Sam said "That\'s everything" while you were editing.')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save.className).not.toContain('--danger')
  })

  it('somebody else changed it: nothing chosen, a tick on the one tapped, and nothing written from here', async () => {
    editor({ editingExpense: savedTaxi() })
    server.early = true
    server.now = { expense: { amount: 20, splits: [{ user_id: 'u1', split_type: 'equal', amount: 10 }, { user_id: 'u2', split_type: 'equal', amount: 10 }], payment_date: '2026-03-05', updated_at: 'z' } }
    await type(amountBox(), '30')
    await submit()
    const dialog = screen.getByRole('dialog', { name: 'Someone else changed this expense' })
    expect(dialog.textContent).toContain('Someone else changed this expenseNothing is saved until you save the form.')
    expect(dialog.textContent).toContain('You both changed the amount and split. Which one do you want?Before, it was £12.00.')
    expect(dialog.textContent).toContain('Also changed, and already in the new version')
    expect(dialog.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    const radios = () => screen.getAllByRole('radio')
    expect(radios().map((r) => r.textContent)).toEqual(['£20.00Saved by someone else£10.00 each for 2 people', '£30.00Entered by you£15.00 each for 2 people'])
    expect(radios().filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(0)
    expect(screen.getByText('Make the choice above first.')).toBeTruthy()
    await click('Update my form')
    expect(screen.getByRole('dialog', { name: 'Someone else changed this expense' })).toBeTruthy()
    expect(document.activeElement).toBe(radios()[0])
    await chooseSide('mine')
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    expect(radios()[1].querySelector('svg')).not.toBeNull()
    expect(owedRows()).toEqual(['Date was 2 Mar 2026, now 5 Mar 2026'])
    expect(screen.getByText('Then check it and save.')).toBeTruthy()
    await click('Keep my form as it is')
    expect([writes.update.mock.calls.length, amountBox().value]).toEqual([0, '30'])
  })

  it('none of the old words are left in the screens that ask', () => {
    const files = ['./WhichAmount.tsx', './CurrencyQuestion.tsx', './OwedList.tsx', './RebaseSheet.tsx']
    for (const file of files) {
      const text = readFileSync(`${process.cwd()}/src/features/expenses/editor/${file}`, 'utf8')
      expect(text, file).not.toMatch(/keep the numbers['"<]|can't hold this|\(paid\)|You both changed:|Continue editing|Not now|No exchange rate is applied|on the receipt, as before|→/)
    }
  })
})

describe('tenth review: nothing saves before the people list has loaded', () => {
  const none = [] as unknown as ParticipantWithUser[]
  const rename = () => type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Cab')

  it('a saved expense, on the one-screen form', async () => {
    editor({ editingExpense: savedTaxi(), participants: none })
    await rename()
    await submit()
    expect([writes.update.mock.calls.length, writes.convert.mock.calls.length]).toEqual([0, 0])
  })

  it('a new expense, on the one-screen form', async () => {
    editor({ participants: none })
    await type(amountBox(), '10')
    await rename()
    await submit()
    expect(writes.plain).not.toHaveBeenCalled()
  })

  it('a frozen trip\'s details form', async () => {
    editor({ editingExpense: savedDinner(), participants: none, trip: { ...trip, settlement_snapshot: {} } as unknown as Trip })
    await rename()
    await click('Save details')
    expect(writes.update).not.toHaveBeenCalled()
  })
})

describe('tenth review: what the screen hands to the save', () => {
  // A yen share of ¥501 at 0.005 is £2.51 in the trip's pounds, and ¥3 if the screen passed the expense's own currency as the trip's.
  const yenTaxi = (patch: Record<string, unknown> = {}) =>
    savedTaxi({ currency: 'JPY', amount: 1000, fx_rate: 0.005, rate_source: 'manual', base_currency_amount: 5, splits: [{ user_id: 'u1', split_type: 'equal', amount: 500, base_currency_amount: 2.5 }, { user_id: 'u2', split_type: 'equal', amount: 500, base_currency_amount: 2.5 }], ...patch })
  const bases = (call: { splits: Array<{ base_currency_amount: number }> }) => call.splits.map((s) => s.base_currency_amount)
  const agree = async () => {
    if (screen.queryByRole('button', { name: 'Save anyway' })) await click('Save anyway')
  }
  const untickSam = async () => {
    await click(/^(Split|Itemised between)/)
    fireEvent.click(screen.getByRole('button', { name: /^Sam/ }))
    await settle()
  }

  it("an edited split is converted into the trip's own currency", async () => {
    editor({ editingExpense: yenTaxi() })
    await type(amountBox(), '1001')
    await submit()
    await agree()
    expect(bases(writes.update.mock.calls[0][0])).toEqual([2.51, 2.5])
  })

  it('items turned back into a split are converted into it too', async () => {
    editor({ editingExpense: savedDinner({ amount: 1001, fx_rate: 0.005, rate_source: 'manual', line_items: [{ ...savedDinner().line_items[0], unit_price: 1001, subtotal: 1001, total_amount: 1001 }] }) })
    await click('Back')
    await openSplit()
    await click('Equal')
    await submit()
    await agree()
    expect(bases(writes.convert.mock.calls[0][0])).toEqual([2.51, 2.5])
  })

  it("a new expense is made in the trip's currency, under the id the form opened with", async () => {
    editor()
    await pickCurrency('GBP', 'JPY')
    await type(amountBox(), '1000')
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Cab')
    await submit()
    expect(writes.plain.mock.calls[0][0]).toBe('t1')
    expect(writes.plain.mock.calls[0][1]).toMatchObject({ baseCurrency: 'GBP', amountMajor: 1000, clientId: expect.any(String), draft: { currency: 'JPY' } })
  })

  it("the rate for a saved receipt's items is asked for into the trip's currency", async () => {
    const { fxForExpenseEdit } = await import('../../../lib/fx/resolveExpenseFxFields')
    editor({ editingExpense: savedDinner({ fx_rate: 0.005, rate_source: 'auto' }) })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await click('Save, then who had what')
    expect(vi.mocked(fxForExpenseEdit).mock.calls.slice(-1)[0][0]).toMatchObject({ currency: 'JPY', baseCurrency: 'GBP', amountMajor: 3300 })
  })

  it("and for a new receipt's", async () => {
    const { resolveExpenseFxFields } = await import('../../../lib/fx/resolveExpenseFxFields')
    editor()
    await type(screen.getByRole('textbox', { name: 'What was it for?' }), 'Lunch')
    await pickCurrency('GBP', 'JPY')
    await chooseItemised()
    await type(screen.getByRole('textbox', { name: 'Item name' }), 'Udon')
    await type(screen.getByRole('textbox', { name: 'Line total' }), '900')
    await click('Save, then who had what')
    expect(vi.mocked(resolveExpenseFxFields).mock.calls.slice(-1)[0][0]).toMatchObject({ currency: 'JPY', baseCurrency: 'GBP', amountMajor: 900 })
    expect(writes.itemised).toHaveBeenCalledTimes(1)
  })

  it('somebody unticked on a saved split is written, and so is the split', async () => {
    editor({ editingExpense: savedTaxi() })
    await untickSam()
    await submit()
    await agree()
    const sent = writes.update.mock.calls[0][0]
    expect(sent.expense.participant_ids).toEqual(['u1'])
    expect(sent.splits.map((s: { user_id: string }) => s.user_id)).toEqual(['u1'])
  })

  it('somebody unticked on the form of a saved receipt is written', async () => {
    editor({ editingExpense: savedDinner() })
    await click('Back')
    await untickSam()
    await submit()
    expect(writes.update.mock.calls[0][0].expense.participant_ids).toEqual(['u1'])
  })

  it('a re-itemised receipt keeps its own link code, id and version', async () => {
    editor({ editingExpense: savedDinner({ updated_at: 'v7' }) })
    await type(screen.getByRole('textbox', { name: 'Line total' }), '3300')
    await click('Save, then who had what')
    await agree()
    expect(writes.reitemise.mock.calls[0][0]).toMatchObject({ expenseId: 'e1', allocationCode: 'c', expectedUpdatedAt: 'v7' })
  })
})
