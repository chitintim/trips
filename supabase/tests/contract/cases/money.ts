/** Expenses: add, edit (every split mode), itemised create / re-itemise / back to plain, delete and undo, claims, "That's everything", leftovers, the receipt table. */
import { describe, expect, it } from 'vitest'
import { emptyWizardDraft, type ExpenseWizardDraft } from '../../../../src/features/expenses/editor/wizardState'
import { buildExpensePayload } from '../../../../src/features/expenses/editor/expenseSavePayload'
import {
  createExpenseWithSplits, useConvertFromItemizedExpense, useCreateExpense, useCreateItemizedExpense, useDeleteExpense, useSetMyReceiptClaims, useSetReceiptClaims, useShareLeftovers,
  useUpdateExpense, useLeftoversPreview,
} from '../../../../src/lib/queries/useExpenses'
import { previewReitemizeExpense, useReitemizeExpense } from '../../../../src/features/expenses/editor/useReitemizeExpense'
import { useRestoreExpense } from '../../../../src/lib/queries/useExpenseUndo'
import { useApplyDeadline, useApplyPreview, useExtendDeadline, useReopenClaims, useReplyToReceipt, useSetReceiptNotices } from '../../../../src/lib/queries/useReceiptTable'
import { resolveExpenseFxFields } from '../../../../src/lib/fx/resolveExpenseFxFields'
import { useMoneyLock } from '../../../../src/features/expenses/editor/useMoneyLock'
import { waitFor } from '@testing-library/react'
import type { ItemizedSaveLine } from '../../../../src/features/expenses/itemized/itemizedState'
import { ANNA, BEN, CAT, ORG, one, sb, seedTrip, uuid, iso } from '../world'
import { mutate, refused, render } from '../harness'
import { moneyOf } from '../live'

export const draftFor = (payer: string, people: string[], over: Partial<ExpenseWizardDraft> = {}): ExpenseWizardDraft => ({
  ...emptyWizardDraft({ today: iso(0), baseCurrency: 'GBP', currentUserId: payer, allParticipantIds: people }),
  description: 'Dinner', amount: '60', vendorName: 'Cafe', participantIds: people, ...over,
})

export async function addPlain(trip: string, payer = ANNA, people = [ANNA, BEN, CAT], over: Partial<ExpenseWizardDraft> = {}) {
  const draft = draftFor(payer, people, over)
  return createExpenseWithSplits(trip, { draft, amountMajor: Number(draft.amount), receiptUrl: null, baseCurrency: 'GBP', clientId: uuid() })
}

export const line = (name: string, qty: number, total: number, keep: string | null = null): ItemizedSaveLine => ({
  keepFromLineItemId: keep, name_original: name, name_english: null, quantity: qty, unit_price: total / qty, subtotal: total, tax_amount: 0, service_amount: 0, line_discount_amount: 0, total_amount: total,
}) as ItemizedSaveLine

export const code = () => Math.random().toString(36).slice(2, 10).padEnd(8, 'x')

/** What the items screen hands to the save. */
export const itemisedInput = (draft: ExpenseWizardDraft, lineItems: ItemizedSaveLine[], totalMajor: number, people: string[]) =>
  ({ draft, items: { currency: draft.currency, totalMajor, lineItems }, fx: null, participantIds: people, receiptUrl: null })

/** A saved itemised receipt, made as the items screen makes it. */
export async function addItemised(trip: string, payer = ANNA, people: string[] = [ANNA, BEN, CAT]) {
  const lines = [line('Pizza', 2, 24), line('Wine', 1, 18)]
  const draft = draftFor(payer, people, { splitMode: 'itemized', amount: '42' })
  return mutate(() => useCreateItemizedExpense(trip), { ...itemisedInput(draft, lines, 42, people), allocationCode: code(), clientId: uuid() })
}

const row = (id: string) => one<Record<string, unknown>>(`select * from public.expenses where id = $1`, [id])
const splits = (id: string) => sb.admin<{ user_id: string; amount: string; split_type: string }>(`select user_id, amount, split_type from public.expense_splits where expense_id = $1 order by user_id`, [id])
const lines = (id: string) => sb.admin<{ id: string; name_original: string }>(`select id, name_original from public.expense_line_items where expense_id = $1 order by line_number`, [id])
const stamp = async (id: string) => ((await one<{ s: string }>(`select to_jsonb(updated_at) #>> '{}' as s from public.expenses where id = $1`, [id])).s)

describe('expenses: plain splits', () => {
  const modes: Array<[string, Partial<ExpenseWizardDraft>, number[]]> = [
    ['equal', { splitMode: 'equal' }, [20, 20, 20]],
    ['custom', { splitMode: 'custom', splitEntries: [{ userId: ANNA, value: '30' }, { userId: BEN, value: '20' }, { userId: CAT, value: '10' }] }, [30, 20, 10]],
    ['percentage', { splitMode: 'percentage', splitEntries: [{ userId: ANNA, value: '50' }, { userId: BEN, value: '25' }, { userId: CAT, value: '25' }] }, [30, 15, 15]],
    ['shares', { splitMode: 'shares', splitEntries: [{ userId: ANNA, value: '3' }, { userId: BEN, value: '2' }, { userId: CAT, value: '1' }] }, [30, 20, 10]],
  ]
  it.each(modes)('adds and edits a %s split', async (mode, over, want) => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip, ANNA, [ANNA, BEN, CAT], over)
    expect((await splits(made.id)).map((s) => [Number(s.amount), s.split_type])).toEqual(want.map((a) => [a, mode]))
    // the edit form's save
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { ...over, description: 'Supper' })
    const fx = await resolveExpenseFxFields({ amountMajor: 60, currency: 'GBP', baseCurrency: 'GBP', paymentDate: draft.paymentDate })
    await mutate(() => useUpdateExpense(trip), {
      kind: 'plain', expenseId: made.id, draft, amountMajor: 60, receiptUrl: null, fx: { send: fx, forSplits: fx }, baseCurrency: 'GBP', includeParticipantIds: true, expectedUpdatedAt: await stamp(made.id),
    })
    expect((await row(made.id)).description).toBe('Supper')
  })

  it('adds a foreign-currency expense with a typed rate, edits it without touching the rate, and the booking editor create path works', async () => {
    const trip = await seedTrip()
    sb.signIn(BEN)
    const made = await addPlain(trip, BEN, [BEN, CAT], { currency: 'EUR', fxRateOverride: '0.85' })
    expect(Number((await row(made.id)).base_currency_amount)).toBe(51)
    const draft = draftFor(BEN, [BEN, CAT], { currency: 'EUR' })
    await mutate(() => useUpdateExpense(trip), {
      kind: 'plain', expenseId: made.id, draft, amountMajor: 60, receiptUrl: null, fx: { send: null, forSplits: { fx_rate: 0.85, fx_rate_date: null, base_currency_amount: 51, rate_source: 'manual' } }, baseCurrency: 'GBP', includeParticipantIds: false, expectedUpdatedAt: await stamp(made.id),
    })
    expect(Number((await row(made.id)).fx_rate)).toBe(0.85)
    await mutate(() => useCreateExpense(trip), { expense: buildExpensePayload(draftFor(BEN, [BEN]), 10, null, null) as never, splits: [{ user_id: BEN, amount: 10, split_type: 'equal' }], clientId: uuid() })
  })

  it('deletes and puts back', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip)
    await mutate(() => useDeleteExpense(trip), made.id)
    expect(await row(made.id)).toBeUndefined()
    await mutate(() => useRestoreExpense(trip), made.id)
    expect((await splits(made.id)).length).toBe(3)
    sb.signIn(ORG) // an organiser may delete someone else's
    await mutate(() => useDeleteExpense(trip), made.id)
  })

  it('corrects the details while balances are frozen', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip)
    await sb.admin(`update public.trips set settlement_snapshot = '{}'::jsonb, settlement_snapshot_at = now() where id = $1`, [trip])
    await mutate(() => useUpdateExpense(trip), { kind: 'details', expenseId: made.id, draft: draftFor(ANNA, [ANNA], { description: 'Fixed words' }), receiptUrl: null, expectedUpdatedAt: await stamp(made.id) })
    expect((await row(made.id)).description).toBe('Fixed words')
  })

  it('asks whether a participant may change the money (the money lock)', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip)
    sb.signIn(BEN)
    const h = render(() => useMoneyLock({ id: made.id, paid_by: ANNA }, { userId: BEN, isTripOrganizer: false, isSiteAdmin: false }))
    await waitFor(() => expect(h.result.current).toBe(true))
    await refused(() => mutate(() => useDeleteExpense(trip), made.id), 'not_allowed')
  })
})

/** The editor's own extras: it hands the hooks the copy stored now (only what differs is sent) and says whether the split was touched. */
describe('expenses: the editor sends only what changed', () => {
  const stored = async (trip: string, id: string) => (await moneyOf(trip)).expenses.find((e) => e.id === id)!
  const same = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }

  it('a title: that column alone, and the shares stay as they are', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip)
    const was = await stored(trip, made.id)
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { description: 'Supper', paymentDate: was.payment_date! })
    await mutate(() => useUpdateExpense(trip), { kind: 'plain', expenseId: made.id, draft, amountMajor: 60, receiptUrl: null, fx: { send: null, forSplits: same }, baseCurrency: 'GBP', includeParticipantIds: false, expectedUpdatedAt: was.updated_at, stored: was, sharing: false })
    expect(sb.calls.filter((c) => c.name === 'save_expense').at(-1)!.args).toMatchObject({ p_expense: { description: 'Supper' } })
    expect((await row(made.id)).description).toBe('Supper')
    expect((await splits(made.id)).map((s) => Number(s.amount))).toEqual([20, 20, 20])
  })

  it('a new rate with the shares untouched: the stored shares are converted again', async () => {
    const trip = await seedTrip()
    sb.signIn(BEN)
    const made = await addPlain(trip, BEN, [BEN, CAT], { currency: 'EUR', fxRateOverride: '0.85' })
    const was = await stored(trip, made.id)
    const draft = draftFor(BEN, [BEN, CAT], { currency: 'EUR', paymentDate: was.payment_date! })
    const next = { fx_rate: 0.9, fx_rate_date: null, base_currency_amount: 54, rate_source: 'manual' as const }
    await mutate(() => useUpdateExpense(trip), { kind: 'plain', expenseId: made.id, draft, amountMajor: 60, receiptUrl: null, fx: { send: next, forSplits: next }, baseCurrency: 'GBP', includeParticipantIds: false, expectedUpdatedAt: was.updated_at, stored: was, sharing: false })
    expect(Number((await row(made.id)).fx_rate)).toBe(0.9)
    expect((await splits(made.id)).map((s) => Number(s.amount))).toEqual([30, 30])
  })

  it('an itemised receipt\'s header and details, then its items with only the changed header keys', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    let was = await stored(trip, made.id)
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { splitMode: 'itemized', description: 'New title', paymentDate: was.payment_date!, vendorName: was.vendor_name!, category: was.category })
    await mutate(() => useUpdateExpense(trip), { kind: 'itemizedHeader', expenseId: made.id, draft, receiptUrl: null, includeParticipantIds: false, expectedUpdatedAt: was.updated_at, stored: was })
    expect(sb.calls.filter((c) => c.name === 'save_expense').at(-1)!.args).toMatchObject({ p_expense: { description: 'New title' } })
    was = await stored(trip, made.id)
    await mutate(() => useUpdateExpense(trip), { kind: 'details', expenseId: made.id, draft: { ...draft, description: 'Words' }, receiptUrl: null, expectedUpdatedAt: was.updated_at, stored: was })
    was = await stored(trip, made.id)
    const changed = [line('Pizza', 2, 30, was.line_items![0].id)]
    const input = { ...itemisedInput({ ...draft, description: 'Words' }, changed, 30, []), participantIds: 'keep' as const }
    await previewReitemizeExpense({ expenseId: made.id, input, lineItems: changed, stored: was, expectedUpdatedAt: was.updated_at })
    await mutate(() => useReitemizeExpense(trip), { expenseId: made.id, input, lineItems: changed, stored: was, allocationCode: code(), expectedUpdatedAt: was.updated_at })
    expect(Number((await row(made.id)).amount)).toBe(30)
  })
})

describe('expenses: itemised receipts', () => {
  it('creates one', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    expect(Number((await row(made.id)).amount)).toBe(42)
    expect((await lines(made.id)).map((l) => l.name_original)).toEqual(['Pizza', 'Wine'])
  })

  it('creates one in another currency, with the rate the items screen sends', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const lines = [line('Fondue', 1, 60)]
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { splitMode: 'itemized', currency: 'EUR', fxRateOverride: '0.85' })
    const fx = await resolveExpenseFxFields({ amountMajor: 60, currency: 'EUR', baseCurrency: 'GBP', paymentDate: draft.paymentDate, manualRate: 0.85 })
    const made = await mutate(() => useCreateItemizedExpense(trip), { ...itemisedInput(draft, lines, 60, [ANNA, BEN, CAT]), fx, allocationCode: code(), clientId: uuid() })
    expect(Number((await row(made.id)).base_currency_amount)).toBe(51)
  })

  it('saves changed items with no people list sent, and the stored list stands', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip, ANNA, [ANNA, BEN])
    const draft = draftFor(ANNA, [ANNA, BEN], { splitMode: 'itemized', description: 'Dinner' })
    const changed = [line('Pizza', 2, 30, (await lines(made.id))[0].id)]
    const input = { ...itemisedInput(draft, changed, 30, []), participantIds: 'keep' as const }
    const at = await stamp(made.id)
    await previewReitemizeExpense({ expenseId: made.id, input, lineItems: changed, expectedUpdatedAt: at })
    await mutate(() => useReitemizeExpense(trip), { expenseId: made.id, input, lineItems: changed, allocationCode: code(), expectedUpdatedAt: at })
    const sent = sb.calls.filter((c) => c.name === 'reitemize_expense').at(-1)!.args as { p_header: Record<string, unknown> }
    expect(sent.p_header).toHaveProperty('description', 'Dinner')
    expect(sent.p_header).not.toHaveProperty('participant_ids')
    const saved = await row(made.id)
    expect(Number(saved.amount)).toBe(30)
    expect(saved.participant_ids).toEqual([ANNA, BEN])
  })

  it('creates a foreign-currency one, edits its header only, previews and saves changed items', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    const ids = (await lines(made.id)).map((l) => l.id)
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { splitMode: 'itemized', description: 'New title' })
    await mutate(() => useUpdateExpense(trip), { kind: 'itemizedHeader', expenseId: made.id, draft, receiptUrl: null, includeParticipantIds: true, expectedUpdatedAt: await stamp(made.id) })
    const changed = [line('Pizza', 2, 26, ids[0]), line('Cake', 1, 6)]
    const input = itemisedInput(draft, changed, 32, [ANNA, BEN])
    const at = await stamp(made.id)
    await previewReitemizeExpense({ expenseId: made.id, input, lineItems: changed, expectedUpdatedAt: at })
    await mutate(() => useReitemizeExpense(trip), { expenseId: made.id, input, lineItems: changed, allocationCode: code(), expectedUpdatedAt: at })
    expect(Number((await row(made.id)).amount)).toBe(32)
  })

  it('turns a plain expense into an itemised one (and gets its claim link)', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addPlain(trip)
    const items = [line('Food', 1, 60)]
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { splitMode: 'itemized' })
    const input = itemisedInput(draft, items, 60, [ANNA, BEN, CAT])
    const out = await mutate(() => useReitemizeExpense(trip), { expenseId: made.id, input, lineItems: items, allocationCode: code(), expectedUpdatedAt: await stamp(made.id) })
    expect(out.code).toHaveLength(8)
  })

  it.each([['the payer', ANNA], ['an organiser', ORG]])('goes back to a plain split (%s)', async (_who, actor) => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    sb.signIn(actor)
    const draft = draftFor(ANNA, [ANNA, BEN, CAT], { splitMode: 'equal', amount: '42' })
    const fx = await resolveExpenseFxFields({ amountMajor: 42, currency: 'GBP', baseCurrency: 'GBP', paymentDate: draft.paymentDate })
    await mutate(() => useConvertFromItemizedExpense(trip), {
      expenseId: made.id, draft, amountMajor: 42, receiptUrl: null, fx: { send: fx, forSplits: fx }, baseCurrency: 'GBP', includeParticipantIds: false, expectedUpdatedAt: await stamp(made.id),
    })
    expect(await row(made.id)).toMatchObject({ ai_parsed: false, status: null })
    expect(await lines(made.id)).toEqual([])
    expect((await splits(made.id)).map((s) => Number(s.amount))).toEqual([14, 14, 14])
  })

  it('claims, unclaims, "That\'s everything", the deadline, leftovers, reopen and the notices switch', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    const [pizza, wine] = (await lines(made.id)).map((l) => l.id)
    // "Who had what" (the payer)
    await mutate(() => useSetReceiptClaims(), { expenseId: made.id, claims: [{ line_item_id: wine, user_ids: [ANNA, BEN] }] })
    await mutate(() => useSetReceiptClaims(), { expenseId: made.id, claims: [{ line_item_id: wine, shared_by_all: true }] })
    await mutate(() => useSetReceiptClaims(), { expenseId: made.id, claims: [{ line_item_id: wine, user_ids: [] }] })
    // the claim page (own steppers), then "That's everything", undo, "I wasn't there", undo
    sb.signIn(BEN)
    await mutate(() => useSetMyReceiptClaims(), { expenseId: made.id, lineItemIds: [pizza], claims: [{ line_item_id: pizza, quantity_claimed: 1 }] })
    await mutate(() => useReplyToReceipt(trip), { expenseId: made.id, response: 'done' })
    await mutate(() => useReplyToReceipt(trip), { expenseId: made.id, response: null })
    await mutate(() => useSetMyReceiptClaims(), { expenseId: made.id, lineItemIds: [pizza], claims: [] })
    sb.signIn(CAT)
    await mutate(() => useReplyToReceipt(trip), { expenseId: made.id, response: 'not_there' })
    await mutate(() => useReplyToReceipt(trip), { expenseId: made.id, response: null })
    sb.signIn(ANNA)
    await mutate(() => useSetReceiptClaims(), { expenseId: made.id, claims: [{ line_item_id: pizza, user_ids: [BEN] }] })
    const deadline = new Date(Date.now() + 3 * 86_400_000).toISOString()
    // "Send to the table" runs in an edge function; here its mark is set directly
    await sb.admin(`update public.expenses set claims_sent_at = now(), claim_deadline = now() + interval '2 days' where id = $1`, [made.id])
    await mutate(() => useExtendDeadline(trip), { expenseId: made.id, deadline })
    for (const mode of ['everyone', 'payer', 'person'] as const) {
      const h = render(() => useLeftoversPreview({ expenseId: made.id, mode, userId: mode === 'person' ? BEN : null }))
      await waitFor(() => expect(h.result.current.status).not.toBe('pending'))
      expect(h.result.current.error).toBeNull()
    }
    await mutate(() => useShareLeftovers(), { expenseId: made.id, mode: 'everyone' })
    const p = render(() => useApplyPreview({ expenseId: made.id, currency: 'GBP' }))
    await waitFor(() => expect(p.result.current.status).not.toBe('pending'))
    expect(p.result.current.error).toBeNull()
    await mutate(() => useApplyDeadline(trip), { expenseId: made.id })
    await mutate(() => useReopenClaims(trip), { expenseId: made.id, deadline })
    await mutate(() => useApplyDeadline(trip), { expenseId: made.id })
    await mutate(() => useReopenClaims(trip), { expenseId: made.id, deadline: null })
    sb.signIn(ORG) // the switch is the organiser's
    await mutate(() => useSetReceiptNotices(trip), false)
    expect((await one<{ n: boolean }>(`select receipt_notices_enabled as n from public.trips where id = $1`, [trip])).n).toBe(false)
  })
})
