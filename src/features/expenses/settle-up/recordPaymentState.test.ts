// The record-a-payment sheet's id and question: one id per payment as typed.
import { describe, expect, it } from 'vitest'
import { draftKey, openState, recordPaymentState as next } from './recordPaymentState'
import type { RecordPaymentForm } from './recordPaymentLogic'

const form: RecordPaymentForm = { direction: 'i_paid', otherUserId: 'sam', amountText: '8', method: 'Cash', customMethod: '', paidOn: '2026-12-22', note: '' }
const K = draftKey(form, 'GBP')
const existing = { id: 'p1', status: 'marked_paid' as const, recorded_by: 'sam', recorded_by_name: 'Sam', recorded_at: '' }
const asked = next(openState(K, 'a'), { type: 'refused', key: K, existing, confirmOver: false })

describe('recordPaymentState', () => {
  it('person, direction, amount, currency and day make a new payment; method and note do not', () => {
    for (const p of [{ otherUserId: 'jo' }, { direction: 'they_paid' as const }, { amountText: '18' }, { paidOn: '2026-12-21' }]) expect(draftKey({ ...form, ...p }, 'GBP')).not.toBe(K)
    expect(draftKey(form, 'EUR')).not.toBe(K)
    expect(draftKey({ ...form, method: 'PayPal', note: 'x' }, 'GBP')).toBe(K)
  })
  it('a refusal shows the question and keeps the id', () => {
    expect(asked).toMatchObject({ clientId: 'a', insisted: false, duplicate: { existing } })
  })
  it('a changed payment drops the question and takes the new id; an unchanged one keeps both', () => {
    expect(next(asked, { type: 'draft', key: K, clientId: 'b' })).toBe(asked)
    expect(next(asked, { type: 'draft', key: 'other', clientId: 'b' })).toEqual(openState('other', 'b'))
  })
  it('a late refusal for the payment as it was is ignored', () => {
    const changed = next(openState(K, 'a'), { type: 'draft', key: 'other', clientId: 'b' })
    expect(next(changed, { type: 'refused', key: K, existing, confirmOver: false })).toBe(changed)
  })
  it('"record anyway": a new id, no question, and no asking until the payment changes', () => {
    const anyway = next(asked, { type: 'anyway', clientId: 'c' })
    expect(anyway).toMatchObject({ clientId: 'c', insisted: true, duplicate: null })
    expect(next(anyway, { type: 'draft', key: 'other', clientId: 'd' }).insisted).toBe(false)
  })
  it('opening the sheet again starts clean', () => {
    expect(next(next(asked, { type: 'anyway', clientId: 'c' }), { type: 'open', key: K, clientId: 'e' })).toEqual(openState(K, 'e'))
  })
})
