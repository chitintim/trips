import { describe, it, expect } from 'vitest'
import { guessCategory, validateForm, primaryButtonLabel, splitSummary, dateSummary, toggleLine, itemiseChoice, categoryAfterTitle, pickEditorScreen, startsDirty, draftAmountMajor, canDeleteExpense } from './expenseFormLogic'
import { emptyWizardDraft, draftFromParsedReceipt, parsedLineCount } from './wizardState'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'

const blank = (n = 9) =>
  emptyWizardDraft({ today: '2026-11-17', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: Array.from({ length: n }, (_, i) => `u${i + 1}`) })
const none = { title: true, amount: true }

describe('text length limits', () => {
  it('blocks a title over 500 and a vendor over 200', () => {
    const ok = { ...blank(), amount: '60', description: 'Dinner' }
    const longTitle = validateForm({ ...ok, description: 'x'.repeat(501) }, none)
    expect(longTitle.canSubmit).toBe(false)
    expect(longTitle.errors.title).toBeTruthy()
    const longVendor = validateForm({ ...ok, vendorName: 'v'.repeat(201) }, none)
    expect(longVendor.canSubmit).toBe(false)
    expect(longVendor.errors.vendor).toBeTruthy()
    expect(validateForm({ ...ok, description: 'x'.repeat(500), vendorName: 'v'.repeat(200) }, none).canSubmit).toBe(true)
  })
})

describe('one-screen form', () => {
  it('guesses categories from the title', () => {
    expect(guessCategory('Dinner at the izakaya')).toBe('food')
    expect(guessCategory('Taxi to airport')).toBe('transport')
    expect(guessCategory('Lift pass')).toBe('activities')
    expect(guessCategory('Stuff')).toBeNull()
  })

  it('button states the outcome', () => {
    expect(primaryButtonLabel({ ...blank(), amount: '60' }, false)).toBe('Add £60.00 · £6.66 or £6.67 each')
    expect(primaryButtonLabel({ ...blank(), amount: '' }, false)).toBe('Add expense')
    expect(primaryButtonLabel({ ...blank(3), amount: '60', splitMode: 'custom' }, false)).toBe('Add £60.00')
    expect(primaryButtonLabel({ ...blank(3), amount: '60' }, true)).toBe('Save changes · £60.00')
  })

  it('validates inline', () => {
    expect(validateForm(blank(), none).canSubmit).toBe(false)
    const ok = { ...blank(), amount: '60', description: 'Dinner' }
    expect(validateForm(ok, none).canSubmit).toBe(true)
    expect(validateForm(blank(), { title: false, amount: false }).errors).toEqual({})
    expect(validateForm(blank(), none).errors).toEqual({ title: 'Say what it was for', amount: 'Enter an amount greater than 0' })
    expect(validateForm({ ...ok, participantIds: [] }, none).errors.people).toBeTruthy()
    const bad = { ...ok, splitMode: 'percentage' as const, splitEntries: [{ userId: 'u1', value: '50' }] }
    expect(validateForm(bad, none).canSubmit).toBe(false)
    expect(validateForm(bad, none).errors.split).toBe('50% still to share out')
  })

  it('summaries and toggling', () => {
    expect(splitSummary(blank())).toBe('Split equally between 9 people')
    expect(dateSummary('2026-11-17', '2026-11-17')).toBe('Today')
    expect(toggleLine(null, 'payer')).toBe('payer')
    expect(toggleLine('payer', 'payer')).toBeNull()
    expect(toggleLine('payer', 'split')).toBe('split')
  })

  it('scan prefill carries vendor, total, currency, date, category and receipt', () => {
    const parsed = { vendor_name: ' Pizzeria ', total: 58.2, currency: 'EUR', receipt_date: '2026-11-10', expense_category: 'food', line_items: [{}, {}, {}] } as unknown as ParsedReceiptData
    const d = draftFromParsedReceipt(blank(), parsed, 'u1/r.jpg')
    expect(d).toMatchObject({ description: 'Pizzeria', vendorName: 'Pizzeria', amount: '58.2', currency: 'EUR', paymentDate: '2026-11-10', category: 'food', receiptPath: 'u1/r.jpg' })
    expect(parsedLineCount(parsed)).toBe(3)
    expect(itemiseChoice(14).label).toBe('Itemise · 14 items read')
    expect(itemiseChoice(0).show).toBe(false)
  })
})

describe('review fixes', () => {
  it('a title guess overrides the mealtime default, but never a category the person picked', () => {
    // Mealtime default 'food', not picked by the person: "Taxi home" becomes transport.
    expect(categoryAfterTitle('Taxi home', 'food', false)).toBe('transport')
    expect(categoryAfterTitle('Taxi home', 'food', true)).toBe('food')
    // No guess keeps what is there.
    expect(categoryAfterTitle('Stuff', 'food', false)).toBe('food')
  })

  it('shares mode needs at least one positive share', () => {
    const ok = { ...blank(2), amount: '60', description: 'Dinner', splitMode: 'shares' as const }
    const zero = { ...ok, splitEntries: [{ userId: 'u1', value: '0' }, { userId: 'u2', value: '0' }] }
    expect(validateForm(zero, none).canSubmit).toBe(false)
    expect(validateForm(zero, none).errors.split).toBe('Give at least one person a share.')
    expect(validateForm({ ...ok, splitEntries: [{ userId: 'u1', value: '' }, { userId: 'u2', value: '' }] }, none).canSubmit).toBe(false)
    expect(validateForm({ ...ok, splitEntries: [{ userId: 'u1', value: '2' }, { userId: 'u2', value: '0' }] }, none).canSubmit).toBe(true)
  })

  it('a frozen trip shows the frozen notice even when the itemised editor was open', () => {
    expect(pickEditorScreen(true, true)).toBe('frozen')
    expect(pickEditorScreen(true, false)).toBe('frozen')
    expect(pickEditorScreen(false, true)).toBe('itemized')
    expect(pickEditorScreen(false, false)).toBe('form')
    expect(pickEditorScreen(false, true, true)).toBe('closed')
    expect(pickEditorScreen(true, false, true)).toBe('frozen')
  })

  it('a form opened from a scan starts dirty', () => {
    expect(startsDirty({})).toBe(false)
    expect(startsDirty({ parsedData: {} })).toBe(true)
    expect(startsDirty({ parsedReceipt: {} })).toBe(true)
    expect(startsDirty({ receiptPath: 'u1/r.jpg' })).toBe(true)
  })
})

import { withDefaultPayer } from './wizardState'
describe('withDefaultPayer', () => {
  const blank = emptyWizardDraft({ today: '2026-01-01', baseCurrency: 'GBP', currentUserId: '', allParticipantIds: ['a'] })
  it('fills the payer once the user is known', () => {
    expect(withDefaultPayer(blank, 'me').paidBy).toBe('me')
  })
  it('keeps an existing choice and ignores an unknown user', () => {
    expect(withDefaultPayer({ ...blank, paidBy: 'other' }, 'me').paidBy).toBe('other')
    expect(withDefaultPayer(blank, undefined)).toBe(blank)
  })
})

describe('amounts typed with a comma, or not readable (the amount that was meant is the amount saved)', () => {
  const ok = { ...blank(), description: 'Dinner' }
  it('reads "12,50" as 12.50 and "1.234,50" as 1,234.50', () => {
    expect(draftAmountMajor({ amount: '12,50', currency: 'GBP' })).toBe(12.5)
    expect(draftAmountMajor({ amount: '1.234,50', currency: 'GBP' })).toBe(1234.5)
    expect(draftAmountMajor({ amount: '1,234.50', currency: 'EUR' })).toBe(1234.5)
    expect(validateForm({ ...ok, amount: '12,50' }, none).canSubmit).toBe(true)
    expect(primaryButtonLabel({ ...blank(3), amount: '12,50', splitMode: 'custom' }, false)).toBe('Add £12.50')
  })
  it('a number it cannot read blocks the save with a plain reason, instead of saving the digits before the odd character', () => {
    for (const bad of ['1.2.3', '12,5,0', 'twelve', '1,23.4']) {
      const r = validateForm({ ...ok, amount: bad }, { title: true, amount: false })
      expect(r.canSubmit, bad).toBe(false)
      expect(r.errors.amount, bad).toBeTruthy()
    }
  })
  it('more decimals than the currency has is refused in words', () => {
    expect(validateForm({ ...ok, amount: '10.5', currency: 'JPY' }, none).errors.amount).toBe('JPY has no decimal places.')
    // "10.123" could be 10,123 or 10.12: Save stays off until the person taps one of the two readings
    const ambiguous = validateForm({ ...ok, amount: '10.123', currency: 'GBP' }, none)
    expect(ambiguous.canSubmit).toBe(false)
    expect(ambiguous.errors.amount).toBe('Choose which amount you meant.')
    expect(validateForm({ ...ok, amount: '10123.00', currency: 'GBP' }, none).canSubmit).toBe(true)
    expect(validateForm({ ...ok, amount: '10.12', currency: 'GBP' }, none).canSubmit).toBe(true)
    expect(validateForm({ ...ok, amount: '10.1234', currency: 'GBP' }, none).errors.amount).toBe('GBP has 2 decimal places.')
  })
  it('a custom split typed with commas adds up in minor units', () => {
    const d = { ...blank(2), description: 'Dinner', amount: '10,00', splitMode: 'custom' as const, splitEntries: [{ userId: 'u1', value: '6,50' }, { userId: 'u2', value: '3,5' }] }
    expect(validateForm(d, none).canSubmit).toBe(true)
    expect(validateForm({ ...d, splitEntries: [{ userId: 'u1', value: '6,50' }, { userId: 'u2', value: '3,4' }] }, none).errors.split).toBe('£0.10 still to share out')
  })
  it('an unreadable custom amount blocks the save rather than counting as 0', () => {
    const d = { ...blank(2), description: 'Dinner', amount: '10', splitMode: 'custom' as const, splitEntries: [{ userId: 'u1', value: '10' }, { userId: 'u2', value: '1.2.3' }] }
    const r = validateForm(d, none)
    expect(r.canSubmit).toBe(false)
    expect(r.errors.split).toMatch(/can't be read/)
  })
  it('percentages and shares accept comma decimals', () => {
    const pct = { ...blank(2), description: 'Dinner', amount: '10', splitMode: 'percentage' as const, splitEntries: [{ userId: 'u1', value: '33,5' }, { userId: 'u2', value: '66,5' }] }
    expect(validateForm(pct, none).canSubmit).toBe(true)
    const shares = { ...blank(2), description: 'Dinner', amount: '10', splitMode: 'shares' as const, splitEntries: [{ userId: 'u1', value: '1,5' }, { userId: 'u2', value: '1' }] }
    expect(validateForm(shares, none).canSubmit).toBe(true)
  })
})

describe('who is offered Delete', () => {
  const base = { userId: 'me', paidBy: 'other', isTripOrganizer: false, isSiteAdmin: false }
  it('the payer, an organiser and a site admin', () => {
    expect(canDeleteExpense({ ...base, paidBy: 'me' })).toBe(true)
    expect(canDeleteExpense({ ...base, isTripOrganizer: true })).toBe(true)
    expect(canDeleteExpense({ ...base, isSiteAdmin: true })).toBe(true)
  })
  it('nobody else, and nobody who is not signed in', () => {
    expect(canDeleteExpense(base)).toBe(false)
    expect(canDeleteExpense({ ...base, userId: undefined, isTripOrganizer: true })).toBe(false)
  })
})

describe('the expense id', () => {
  it('a fresh form has one, and each fresh form has its own', () => {
    const a = blank(2)
    const b = blank(2)
    expect(a.clientId).toMatch(/^[0-9a-f-]{36}$/)
    expect(a.clientId).not.toBe(b.clientId)
  })
})
