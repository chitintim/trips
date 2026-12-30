import { describe, expect, it } from 'vitest'
import {
  recordButtonLabel,
  recordHint,
  recordPaymentErrorMessage,
  recordedToast,
  overDebtWarning,
  removePaymentErrorMessage,
  validateRecordPayment,
  type RecordPaymentForm,
} from './recordPaymentLogic'
import { overDebtFigures } from '../../../lib/queries/useRecordPayment'

const form = (over: Partial<RecordPaymentForm> = {}): RecordPaymentForm => ({
  direction: 'i_paid', otherUserId: 'u2', amountText: '40', method: 'Cash', customMethod: '', paidOn: '2026-12-20', note: '', ...over,
})
const TODAY = '2026-12-21'

describe('validateRecordPayment', () => {
  it('accepts a normal payment and reads the amount in minor units', () => {
    const r = validateRecordPayment(form({ amountText: '40.5' }), 'GBP', TODAY)
    expect(r).toEqual({ ok: true, amountMajor: 40.5, amountMinor: 4050, method: 'Cash', note: null })
  })
  it('reads European decimals and a note', () => {
    const r = validateRecordPayment(form({ amountText: '12,50', note: '  for the taxi ' }), 'EUR', TODAY)
    expect(r).toMatchObject({ ok: true, amountMinor: 1250, note: 'for the taxi' })
  })
  it('uses the zero-decimal and three-decimal currencies exactly', () => {
    expect(validateRecordPayment(form({ amountText: '5000' }), 'JPY', TODAY)).toMatchObject({ ok: true, amountMinor: 5000 })
    // 143 item 9: the money columns hold two decimal places, so a third is refused in a currency that has three too
    expect(validateRecordPayment(form({ amountText: '1.234' }), 'KWD', TODAY)).toMatchObject({ ok: false, field: 'amount', reason: 'KWD amounts can be saved with at most 2 decimal places.' })
    expect(validateRecordPayment(form({ amountText: '1.230' }), 'KWD', TODAY)).toMatchObject({ ok: true, amountMinor: 1230 })
    expect(validateRecordPayment(form({ amountText: '5.5' }), 'JPY', TODAY)).toMatchObject({ ok: false, field: 'amount' })
  })
  it('stays quiet about a blank field but says what is wrong with a typed one', () => {
    expect(validateRecordPayment(form({ amountText: '' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'amount', quiet: true })
    expect(validateRecordPayment(form({ amountText: 'abc' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'amount', quiet: false })
    expect(validateRecordPayment(form({ amountText: '0' }), 'GBP', TODAY)).toMatchObject({ ok: false, reason: 'Enter an amount above zero.' })
    expect(validateRecordPayment(form({ amountText: '-5' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'amount' })
  })
  it('needs a person, a real day that is not in the future, and a name for "Other"', () => {
    expect(validateRecordPayment(form({ otherUserId: '' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'person' })
    expect(validateRecordPayment(form({ paidOn: '' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'date' })
    expect(validateRecordPayment(form({ paidOn: '2026-12-22' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'date' })
    expect(validateRecordPayment(form({ paidOn: TODAY }), 'GBP', TODAY)).toMatchObject({ ok: true })
    expect(validateRecordPayment(form({ method: 'Other', customMethod: ' ' }), 'GBP', TODAY)).toMatchObject({ ok: false, field: 'method' })
    expect(validateRecordPayment(form({ method: 'Other', customMethod: ' Wise ' }), 'GBP', TODAY)).toMatchObject({ ok: true, method: 'Wise' })
  })
})

describe('wording', () => {
  const ok = validateRecordPayment(form(), 'GBP', TODAY)
  it('the button says the outcome', () => {
    expect(recordButtonLabel(form(), 'GBP', 'Sam', ok)).toBe('Record that I paid Sam £40.00')
    expect(recordButtonLabel(form({ direction: 'they_paid' }), 'GBP', 'Sam', ok)).toBe('Record that Sam paid me £40.00')
    expect(recordButtonLabel(form(), 'GBP', 'Sam', { ok: false, field: 'amount', reason: '', quiet: true })).toBe('Record payment')
  })
  it('says what happens next for each side', () => {
    expect(recordHint('i_paid', 'Sam')).toContain("We'll email Sam")
    expect(recordHint('they_paid', 'Sam')).toContain('straight away')
    expect(recordedToast('marked_paid', 'i_paid', 'Sam', false).description).toBe('Not confirmed yet. Sam is asked to confirm it.')
    expect(recordedToast('confirmed', 'they_paid', 'Sam', false).description).toContain('counted')
    expect(recordedToast('marked_paid', 'i_paid', 'Sam', true).description).toBe('It was already saved.')
  })
  it('the over-debt warning names the figure, or says nothing is owed', () => {
    expect(overDebtWarning(1000, 'GBP', 'i_paid', 'Sam')).toBe('That is more than the £10.00 you owe in total. Record it anyway if it is right.')
    expect(overDebtWarning(1000, 'GBP', 'they_paid', 'Sam')).toContain('Sam owes in total')
    expect(overDebtWarning(0, 'GBP', 'i_paid', 'Sam')).toContain('you owe nothing')
  })
  it('refusals are plain words, never the raw message', () => {
    expect(recordPaymentErrorMessage({ hint: 'frozen', message: 'x' })).toContain('frozen')
    expect(recordPaymentErrorMessage({ hint: 'not_party' })).toContain('you made or one you received')
    expect(recordPaymentErrorMessage({ message: 'duplicate key value violates unique constraint "settlements_trip_client_id_key"' })).not.toContain('constraint')
    expect(removePaymentErrorMessage({ hint: 'not_allowed' })).toContain('Ask an organiser')
    expect(removePaymentErrorMessage({ hint: 'not_allowed' }, 'Sam')).toBe('It has been confirmed. Ask Sam or an organiser to remove it.')
    expect(removePaymentErrorMessage({ hint: 'archived' })).toContain('archived')
    expect(removePaymentErrorMessage({ message: 'boom' })).toBe("Couldn't remove the payment. Check your connection and try again.")
  })
})

describe('overDebtFigures', () => {
  it('reads the figures from the database detail', () => {
    expect(overDebtFigures({ hint: 'over_debt', details: '{"owes_minor": 1000, "amount_minor": 1500}' })).toEqual({ owesMinor: 1000, amountMinor: 1500 })
  })
  it('is null for any other refusal and tolerant of a missing detail', () => {
    expect(overDebtFigures({ hint: 'frozen' })).toBeNull()
    expect(overDebtFigures(new Error('x'))).toBeNull()
    expect(overDebtFigures({ hint: 'over_debt' })).toEqual({ owesMinor: 0, amountMinor: 0 })
  })
})
