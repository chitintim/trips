// Run with: node --test scripts/integrity/
import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, expenseDeltas, intendedSplits, toMinor, exponent } from './report.mjs'

const eq = (n, share, extra = {}) => Array.from({ length: n }, (_, i) => ({ u: `u${i}`, n: `P${i}`, amt: share, type: 'equal', at: '2026-01-01T10:00:00.000Z' }))
const base = { id: 'e1', paidBy: 'u0', currency: 'EUR', fxRate: 0.9, lineCount: 0, claimCount: 0, itemised: false }

test('exponent and toMinor follow the app currency table', () => {
  assert.equal(exponent('JPY'), 0)
  assert.equal(exponent('KWD'), 3)
  assert.equal(toMinor('10.005', 'GBP'), 1001)
  assert.equal(toMinor('1200', 'JPY'), 1200)
})

test('equal split rounded per person is bucket b', () => {
  const x = { ...base, amount: '9.58', splits: eq(14, '0.68') }
  assert.equal(classify(x).bucket, 'b')
})

test('equal split with people added later is bucket c', () => {
  const s = eq(5, '94.29')
  s[4].at = '2026-01-02T10:00:00.000Z'
  assert.equal(classify({ ...base, currency: 'GBP', amount: '471.47', splits: s }).bucket, 'c')
})

test('no splits and no lines is bucket d; itemised is bucket a', () => {
  assert.equal(classify({ ...base, amount: '100', splits: [] }).bucket, 'd')
  assert.equal(classify({ ...base, amount: '53.55', splits: [], itemised: true, lineCount: 9 }).bucket, 'a')
})

test('rows missing from an equal split, and custom splits, are bucket e', () => {
  assert.equal(classify({ ...base, amount: '200', splits: eq(2, '50') }).bucket, 'e')
  const custom = [{ u: 'u0', n: 'A', amt: '10', type: 'custom', at: 't' }, { u: 'u1', n: 'B', amt: '80', type: 'custom', at: 't' }]
  assert.equal(classify({ ...base, amount: '100', splits: custom }).bucket, 'e')
})

test('deltas credit the payer in full and charge each split', () => {
  const x = { ...base, currency: 'GBP', fxRate: null, amount: '30', splits: eq(3, '10') }
  const d = expenseDeltas(x, 'GBP')
  assert.equal(d.get('u0'), 3000 - 1000)
  assert.equal(d.get('u1'), -1000)
  assert.equal(expenseDeltas({ ...base, amount: '5', splits: [], fxRate: null }, 'GBP'), null)
})

test('intended splits use largest remainder and add up exactly', () => {
  const s = intendedSplits({ ...base, amount: '10.00', currency: 'GBP', splits: eq(3, '3.33') })
  assert.equal(s.reduce((a, r) => a + toMinor(r.amt, 'GBP'), 0), 1000)
  assert.equal(intendedSplits({ ...base, amount: '1', splits: [] }), null)
})
