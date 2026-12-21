import { assertEquals } from 'jsr:@std/assert@1'
import { isFrozenRow, selectFxCandidates, type FxCandidateRow } from './candidates.ts'

const TODAY = '2026-12-21'
const open = { base_currency: 'GBP', settlement_snapshot: null }
const frozen = { base_currency: 'GBP', settlement_snapshot: { rows: [] } }
const row = (id: string, trips: FxCandidateRow['trips'], extra: Partial<FxCandidateRow> = {}): FxCandidateRow => ({
  id, currency: 'EUR', fx_rate: 0.85, payment_date: '2026-12-18', fx_rate_date: '2026-12-17', rate_source: 'frankfurter', trips, ...extra,
})

Deno.test('frozen trips are skipped and counted; open trips are kept', () => {
  const { candidates, skippedFrozen } = selectFxCandidates([row('a', open), row('b', frozen), row('c', open)], TODAY)
  assertEquals(candidates.map((c) => c.id), ['a', 'c'])
  assertEquals(skippedFrozen, 1)
})

Deno.test('an empty-object snapshot still counts as frozen; only null/absent is open', () => {
  assertEquals(isFrozenRow(row('x', { settlement_snapshot: {} })), true)
  assertEquals(isFrozenRow(row('x', { settlement_snapshot: [] })), true)
  assertEquals(isFrozenRow(row('x', { settlement_snapshot: null })), false)
})

Deno.test('embed as a one-element array works; a missing trip fails safe (skipped)', () => {
  assertEquals(isFrozenRow(row('x', [frozen])), true)
  assertEquals(isFrozenRow(row('x', [open])), false)
  assertEquals(isFrozenRow(row('x', null)), true)
  assertEquals(selectFxCandidates([row('x', undefined)], TODAY).skippedFrozen, 1)
})

// Changed from the old test: candidacy no longer compares fx_rate_date with payment_date (that re-rated every weekend expense each
// night); 'resolved' rows are final and rows with no rate are now candidates (MON-4).
Deno.test('manual and resolved rows are never candidates (and not counted as frozen skips); no-rate and unresolved rows are', () => {
  const { candidates, skippedFrozen } = selectFxCandidates([
    row('manual', frozen, { rate_source: 'manual' }),
    row('resolved', frozen, { rate_source: 'resolved', fx_rate_date: '2026-12-17' }),
    row('norate', open, { fx_rate: null, fx_rate_date: null, rate_source: null }),
    row('ok', open),
  ], TODAY)
  assertEquals(candidates.map((c) => c.id), ['norate', 'ok'])
  assertEquals(skippedFrozen, 0)
})

Deno.test('rows the app stored at entry are left alone: open_er_api, unlabelled, old dated rates', () => {
  const { candidates, skippedFinal } = selectFxCandidates([
    row('er', open, { rate_source: 'open_er_api' }),
    row('nolabel', open, { rate_source: null }),
    row('old', open, { payment_date: '2026-10-01', fx_rate_date: '2026-09-30' }),
    row('latest', open, { rate_source: 'latest', payment_date: '2026-10-01' }),
  ], TODAY)
  assertEquals(candidates.map((c) => c.id), ['latest'])
  assertEquals(skippedFinal, 3)
})
