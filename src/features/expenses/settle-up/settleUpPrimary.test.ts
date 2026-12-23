import { describe, expect, it } from 'vitest'
import { owesByHeadline, settleUpPrimary, type SettlePrimary, type SettlePrimaryState } from './settleUpPrimary'

const none: SettlePrimaryState = { toConfirm: false, payQuestion: false, iOwe: false, canMarkPaid: false, canSayPaid: false, canRecord: false, canFreezeAfterTrip: false }

describe('the one filled button on Settle up', () => {
  const table: [string, Partial<SettlePrimaryState>, SettlePrimary][] = [
    ['nothing to do', {}, 'none'],
    ['something to confirm beats everything', { toConfirm: true, payQuestion: true, iOwe: true, canMarkPaid: true, canRecord: true, canFreezeAfterTrip: true }, 'confirm'],
    ['the "Did you pay?" question', { payQuestion: true, iOwe: true, canRecord: true }, 'question'],
    ['I owe, frozen', { iOwe: true, canMarkPaid: true }, 'mark_paid'],
    ['I owe, frozen, nothing of mine listed', { iOwe: true }, 'none'],
    ['I owe, not frozen, a suggested payment of mine', { iOwe: true, canSayPaid: true, canRecord: true, canFreezeAfterTrip: true }, 'paid_this'],
    ['the question beats "I\'ve paid this"', { payQuestion: true, iOwe: true, canSayPaid: true }, 'question'],
    ['something to confirm beats "I\'ve paid this"', { toConfirm: true, iOwe: true, canSayPaid: true }, 'confirm'],
    ['a suggested payment but by the balances I owe nothing', { canSayPaid: true }, 'none'],
    ['I owe, not frozen, nothing suggested for me (or offline)', { iOwe: true, canRecord: true }, 'record'],
    ['I owe, organiser after the trip', { iOwe: true, canRecord: true, canFreezeAfterTrip: true }, 'record'],
    ['I do not owe, organiser after the trip', { canRecord: true, canFreezeAfterTrip: true }, 'freeze'],
    ['I do not owe, during the trip', { canRecord: true }, 'none'],
    ['a listed payment but by the balances I owe nothing', { canMarkPaid: true }, 'none'],
    ['archived with nothing to confirm', { iOwe: true }, 'none'],
  ]
  it.each(table)('%s', (_name, state, expected) => {
    expect(settleUpPrimary({ ...none, ...state })).toBe(expected)
  })
})

describe('which headlines mean "I owe"', () => {
  it.each([
    ['owe', 'record'],
    ['overpaid', 'none'],
    ['sent_waiting', 'none'],
    ['owed', 'none'],
    ['confirm_receipt', 'none'],
    ['settled', 'none'],
    ['stale', 'none'],
  ] as const)('%s', (kind, expected) => {
    expect(settleUpPrimary({ ...none, iOwe: owesByHeadline(kind), canRecord: true })).toBe(expected)
  })
})
