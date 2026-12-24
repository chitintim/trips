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
import { buildItemizedExpensePayload, buildItemizedHeaderEditPayload } from './expenseSavePayload'
import { itemisedPeople, NOBODY_CHOSEN } from './people'
import { convertWrite, reitemiseWrite, updateWrite } from './testWrites'
import { emptyItemizedDraft } from '../itemized/itemizedState'
import { saveDraft } from '../../../lib/forms'
import { previewReitemizeExpense } from './useReitemizeExpense'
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
  server.expense = props.editingExpense ?? null
  renderWithProviders(
    <ToastProvider>
      <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={props.participants ?? roster} allExpenses={props.editingExpense ? [props.editingExpense] : []} draftOwnerId="u1" editingExpense={props.editingExpense} />
    </ToastProvider>
  )
  await settle()
}
const saveButton = () => screen.getByRole('button', { name: 'Save, then who had what' }) as HTMLButtonElement
/** The list the save sends; 'kept' = none, so the database keeps the stored one as it is (see the pglite checks). */
const sent = () => writes.reitemise.mock.calls[0][0].expense.participant_ids ?? 'kept'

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

const gusChip = () => screen.queryByRole('button', { name: /Gus \(left the trip\)/ })
const changePrice = async () => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Line total' }), { target: { value: '30' } })
  await settle()
}
/** Opens the split row unless it is open already. */
const openSplit = async () => {
  if (!screen.queryByText('Itemised')) await click(/^(Split|Itemised between)/)
}
const toForm = async () => {
  await click('Back')
  await openSplit()
}
const chooseItemised = async () => {
  await openSplit()
  fireEvent.click(screen.getByText('Itemised'))
  await settle()
}
const submitForm = async () => {
  fireEvent.submit(screen.getByRole('textbox', { name: /amount/i }).closest('form')!)
  await settle()
}

describe('someone on the expense has since left the trip', () => {
  const receipt = (ids = ['gone', 'u1', 'u2']) => saved({ participant_ids: ids, line_items: [line] })

  it('is shown, marked, and survives open-and-save', async () => {
    await open({ editingExpense: receipt() })
    expect(gusChip()).toBeTruthy()
    await click('Save, then who had what')
    expect(sent()).toBe('kept')
  })

  it('survives a change of price', async () => {
    await open({ editingExpense: receipt() })
    await changePrice()
    await click('Save, then who had what')
    expect(sent()).toBe('kept')
  })

  it('survives unticking somebody else', async () => {
    await open({ editingExpense: receipt() })
    await click(/Bea/)
    await click('Save, then who had what')
    expect(sent()).toEqual(['gone', 'u1'])
  })

  it('is removed only when unticked', async () => {
    await open({ editingExpense: receipt() })
    await click(/Gus/)
    await click('Save, then who had what')
    expect(sent()).toEqual(['u1', 'u2'])
  })

  it('a receipt that lists only them can still be saved', async () => {
    await open({ editingExpense: receipt(['gone']) })
    await changePrice()
    expect(saveButton().matches('[data-incomplete], [data-blocked]')).toBe(false)
    await click('Save, then who had what')
    expect(sent()).toBe('kept')
  })

  it('unticking everyone, them included, turns Save off', async () => {
    await open({ editingExpense: receipt() })
    await click(/Gus/)
    await click(/Alex/)
    await click(/Bea/)
    expect(saveButton().matches('[data-incomplete], [data-blocked]')).toBe(true)
  })

  it('a title-only edit of the header leaves the list alone', async () => {
    await open({ editingExpense: receipt() })
    await toForm()
    expect(gusChip()).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue('Dinner'), { target: { value: 'Supper' } })
    await submitForm()
    expect(writes.update.mock.calls[0][0].expense).toEqual({ description: 'Supper' })
  })

  it('a header edit of who it is for keeps them', async () => {
    await open({ editingExpense: receipt() })
    await toForm()
    await click(/Bea/)
    await submitForm()
    expect(writes.update.mock.calls[0][0].expense.participant_ids).toEqual(['gone', 'u1'])
  })

  it.each([['a stored list', ['gone', 'u1']], ['no stored list', null]])('keeps their share when a plain split is itemised (%s)', async (_label, ids) => {
    await open({ editingExpense: saved({ participant_ids: ids, splits: splitAmong(['gone', 'u1'], 'equal') }) })
    await chooseItemised()
    expect(gusChip()).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Item name'), { target: { value: 'Fare' } })
    await changePrice()
    await click('Save, then who had what')
    await click('Save anyway')
    expect(sent()).toEqual(['gone', 'u1'])
  })

  // The database refuses a NEW split share for somebody who has left, so it is said here, and they are never dropped without an untick.
  it('cannot turn a receipt they are on into a new split without unticking them, and says why', async () => {
    await open({ editingExpense: receipt() })
    await toForm()
    fireEvent.click(screen.getByText('Equal'))
    await settle()
    expect(gusChip()).toBeTruthy()
    await submitForm()
    expect(screen.getAllByText(/Gus has left the trip and can't be put in a new split\. Untick them to save\./).length).toBeGreaterThan(0)
    expect(writes.convert).not.toHaveBeenCalled()
    await click(/Gus/)
    await submitForm()
    await click('Save anyway')
    expect(writes.convert.mock.calls[0][0].splits.map((r: { user_id: string }) => r.user_id)).toEqual(['u1', 'u2'])
  })

  it('is not offered on a new expense, and a draft that only had them cannot be saved', async () => {
    saveDraft(KEY, { ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['gone'] }), description: 'Taxi', amount: '12' })
    const items = emptyItemizedDraft('GBP')
    items.lineItems[0] = { ...items.lineItems[0], nameOriginal: 'Fare', lineTotal: '12' }
    saveDraft(`${KEY}:itemized`, items)
    await open()
    await chooseItemised()
    expect(gusChip()).toBeNull()
    expect(saveButton().matches('[data-incomplete], [data-blocked]')).toBe(true)
  })

  it('Save stays off while the people have not loaded', async () => {
    await open({ editingExpense: receipt(), participants: [] })
    expect(saveButton().matches('[data-incomplete], [data-blocked]')).toBe(true)
  })

  it('a stored empty list is left as it is by an unchanged save', async () => {
    await open({ editingExpense: receipt([]) })
    await click('Save, then who had what')
    expect(writes.reitemise.mock.calls[0][0].expense).not.toHaveProperty('participant_ids')
  })
})

describe('a save that moves what people owe says so first', () => {
  const preview = vi.mocked(previewReitemizeExpense)
  const nothing = { clearedUserIds: [], reconfirmUserIds: [], clearedClaims: 0, leftoversCleared: false, keptClaims: 0, needsLink: false }

  const claim = (user_id: string, over: Record<string, unknown> = {}) => ({ line_item_id: 'l1', user_id, quantity_claimed: 0.5, amount_owed: 10, leftover_quantity: 0, leftover_amount: null, ...over })

  it('when only shared leftovers would be cleared, naming who and how much', async () => {
    preview.mockResolvedValueOnce({ ...nothing, leftoversCleared: true })
    const claims = [claim('u1'), claim('u2', { quantity_claimed: 0.5, leftover_quantity: 0.25, leftover_amount: 5 })]
    await open({ editingExpense: saved({ participant_ids: ['u1', 'u2'], line_items: [line], claims }) })
    await changePrice()
    await click('Save, then who had what')
    expect(screen.getByText("Bea's share of the leftovers will be taken off.")).toBeTruthy()
      expect(screen.getAllByRole('listitem').map((li) => li.textContent!.replace(/\s+/g, ' '))).toContainEqual(expect.stringMatching(/^Bea.* was £10\.00, now £/))
    expect(writes.reitemise).not.toHaveBeenCalled()
    await click('Save anyway')
    expect(writes.reitemise).toHaveBeenCalled()
  })

  it('when items shared by the table would be split again', async () => {
    const claims = ['u1', 'u2', 'u3'].map((id) => claim(id, { quantity_claimed: 1 / 3, amount_owed: id === 'u1' ? 6.68 : 6.66 }))
    await open({ editingExpense: saved({ participant_ids: ['u1', 'u2', 'u3'], line_items: [{ ...line, shared_by_all: true }], claims }) })
    await click(/Cal/)
    await click('Save, then who had what')
    expect(screen.getByText('Items shared by the whole table will be split again.')).toBeTruthy()
      expect(screen.getAllByRole('listitem').map((li) => li.textContent!.replace(/\s+/g, ' '))).toContainEqual(expect.stringMatching(/ was £6\.66, now £/))
    expect(writes.reitemise).not.toHaveBeenCalled()
  })
})

describe('a plain split turned into an itemised receipt', () => {
  it.each(['equal', 'custom', 'shares', 'percentage'])('sends the people on screen, not "everyone" (%s split, no stored list)', async (type) => {
    await open({ editingExpense: saved({ participant_ids: null, splits: splitAmong(['u1', 'u2'], type) }) })
    await chooseItemised()
    fireEvent.change(screen.getByPlaceholderText('Item name'), { target: { value: 'Fare' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Line total' }), { target: { value: '20' } })
    await settle()
    await click('Save, then who had what')
    await click('Save anyway')
    expect(sent()).toEqual(['u1', 'u2'])
  })
})

describe('the saved row never holds an empty list', () => {
  const draft = emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['gone'] })
  const items = { lineItems: [{ unit_price: 1, subtotal: 1, tax_amount: 0, service_amount: 0, total_amount: 1 }] as never, totalMajor: 1, currency: 'GBP' }

  it('refuses an empty list', () => {
    expect(() => buildItemizedExpensePayload(draft, items, null, [])).toThrow(NOBODY_CHOSEN)
    expect(() => buildItemizedHeaderEditPayload({ ...draft, participantIds: [] }, null, { includeParticipantIds: true })).toThrow(NOBODY_CHOSEN)
  })

  it('names only people the screen shows, and leaves a stored "default people" (null) or an empty stored list unwritten', () => {
    const allowed = ['u1']
    expect(itemisedPeople({ ticked: ['gone', 'u1'], allowed, saved: null, defaults: allowed })).toEqual(['u1'])
    for (const stored of [null, []]) {
      const who = itemisedPeople({ ticked: ['u1'], allowed, saved: { seeded: ['u1'], stored }, defaults: allowed })
      expect(who).toBe('keep')
      expect(buildItemizedExpensePayload(draft, items, null, who)).not.toHaveProperty('participant_ids')
    }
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
    await chooseItemised()
    await click('Remove line item')
    expect(screen.getByText('Add at least one item before you save.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /as service|discount$/ })).toBeNull()
    expect(saveButton().matches('[data-incomplete], [data-blocked]')).toBe(true)
  })
})
