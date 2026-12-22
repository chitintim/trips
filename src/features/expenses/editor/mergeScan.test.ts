import { describe, expect, it } from 'vitest'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { emptyWizardDraft, type ExpenseWizardDraft } from './wizardState'
import { fieldsChanged, mergeScanIntoDraft, stillOffered, type OwnedField } from './mergeScan'

const blank = emptyWizardDraft({ today: '2026-03-05', baseCurrency: 'GBP', currentUserId: 'me', allParticipantIds: ['me', 'marcus', 'gina'] })
const parsed = { vendor_name: 'Izakaya Hana', total: 1840, currency: 'JPY', receipt_date: '2026-03-02', expense_category: 'food', line_items: [] } as unknown as ParsedReceiptData
const theirs: Partial<ExpenseWizardDraft> = {
  paidBy: 'marcus',
  participantIds: ['me', 'marcus'],
  splitMode: 'custom',
  splitEntries: [{ userId: 'me', value: '5' }, { userId: 'marcus', value: '15' }],
}
const merge = (current: Partial<ExpenseWizardDraft>, changed: OwnedField[] = [], read: ParsedReceiptData = parsed) =>
  mergeScanIntoDraft({ current: { ...blank, ...current }, blank, parsed: read, receiptPath: 'me/r.pdf', changed: new Set(changed) })

describe('mergeScanIntoDraft', () => {
  it('fills an untouched form and keeps the id it is saved under', () => {
    const { draft, offer } = merge({})
    expect(draft).toMatchObject({ clientId: blank.clientId, description: 'Izakaya Hana', vendorName: 'Izakaya Hana', amount: '1840', currency: 'JPY', paymentDate: '2026-03-02', category: 'food', receiptPath: 'me/r.pdf', paidBy: 'me' })
    expect(offer).toBeNull()
  })

  it('never touches payer, people, split or shares', () => {
    expect(merge(theirs).draft).toMatchObject(theirs)
    expect(merge(theirs, ['title', 'amount', 'rate', 'date', 'category']).draft).toMatchObject(theirs)
  })

  const mine: Partial<ExpenseWizardDraft> = { description: 'Our dinner', amount: '20', currency: 'GBP', paymentDate: '2026-03-04', category: 'activities' }
  it.each<[OwnedField, Partial<ExpenseWizardDraft>]>([
    ['title', { description: 'Our dinner' }],
    ['amount', { amount: '20', currency: 'GBP' }],
    ['date', { paymentDate: '2026-03-04' }],
    ['category', { category: 'activities' }],
  ])('keeps a changed %s and fills the rest', (field, kept) => {
    const read = { description: 'Izakaya Hana', amount: '1840', currency: 'JPY', paymentDate: '2026-03-02', category: 'food' }
    expect(merge(mine, [field]).draft).toMatchObject({ ...read, ...kept })
  })

  it('a value that was not changed in this sitting (restored) gives way to the scan', () => {
    expect(merge(mine).draft).toMatchObject({ description: 'Izakaya Hana', amount: '1840', currency: 'JPY', paymentDate: '2026-03-02', category: 'food' })
  })

  it('a box emptied on purpose stays empty, and the receipt is offered', () => {
    const { draft, offer } = merge({ description: '', amount: '' }, ['title', 'amount'])
    expect(draft).toMatchObject({ description: '', amount: '', currency: 'JPY' })
    expect(offer?.values).toMatchObject({ description: 'Izakaya Hana', amount: '1840', currency: 'JPY' })
  })

  it('a chosen currency is not taken over, with or without an amount', () => {
    const { draft, offer } = merge({ currency: 'EUR' }, ['currency'])
    expect(draft).toMatchObject({ currency: 'EUR', amount: '1840' })
    expect(offer?.values).toMatchObject({ amount: '1840', currency: 'JPY' })
  })

  it('a chosen currency is offered back when the receipt has no total', () => {
    const { offer } = merge({ amount: '20', currency: 'GBP' }, ['amount'], { ...parsed, total: 0 })
    expect(offer?.values).toMatchObject({ currency: 'JPY' })
    expect(offer?.values.amount).toBeUndefined()
  })

  it.each([
    ['another amount', '20', 'JPY', true],
    ['another currency', '1840', 'GBP', true],
    ['the same amount, written differently', '1,840', 'JPY', false],
  ])('offers the receipt amount for %s', (_name, amount, currency, offered) => {
    expect(merge({ amount, currency }, ['amount', 'currency']).offer?.values.amount).toBe(offered ? '1840' : undefined)
  })

  it('drops from the offer what the form has since come to say', () => {
    const { draft, offer } = merge(mine, ['title', 'amount', 'date'])
    expect(stillOffered({ ...draft, amount: '1840', currency: 'JPY' }, offer!)).not.toHaveProperty('amount')
    expect(stillOffered(draft, offer!)).toMatchObject({ amount: '1840', description: 'Izakaya Hana', paymentDate: '2026-03-02' })
  })

  it('keeps an own rate only for the currency it was typed for', () => {
    const rate = { currency: 'EUR', fxRateOverride: '0.9' }
    expect(merge({ ...rate, amount: '12' }, ['amount', 'rate']).draft.fxRateOverride).toBe('0.9')
    expect(merge(rate, ['rate']).draft.fxRateOverride).toBeNull()
  })

  it('a title guess does not count as choosing a category', () => {
    expect(fieldsChanged({ description: 'Taxi', category: 'transport' })).toEqual(['title'])
    expect(fieldsChanged({ category: 'transport' })).toEqual(['category'])
    expect(fieldsChanged({ paidBy: 'x', participantIds: [], splitEntries: [] })).toEqual([])
  })
})
