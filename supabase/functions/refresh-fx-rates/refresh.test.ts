import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { labelFor, resolvedBusinessDay, CANDIDATE_OR_FILTER, type FxCandidateRow } from './candidates.ts'
import { refreshExpenseRates, type ApplyOutcome, type RateResult, type RefreshDeps } from './refresh.ts'

const trip = { base_currency: 'GBP', settlement_snapshot: null }
const exp = (id: string, extra: Partial<FxCandidateRow> = {}): FxCandidateRow => ({ id, currency: 'EUR', fx_rate: 0.85, payment_date: '2026-11-10', fx_rate_date: '2026-11-09', rate_source: 'frankfurter', trips: trip, ...extra })

function deps(rows: FxCandidateRow[], over: Partial<RefreshDeps> = {}) {
  const applied: Array<[string, number, string, string]> = []
  const d: RefreshDeps = {
    today: '2026-12-21',
    listCandidates: (after, limit) => Promise.resolve(rows.filter((r) => !after || r.id > after).slice(0, limit)),
    cachedRate: () => Promise.resolve(null),
    fetchRate: (date) => Promise.resolve({ date, rate: 0.9, source: 'frankfurter' } as RateResult),
    storeRate: () => Promise.resolve(),
    applyRate: (id, rate, date, source) => { applied.push([id, rate, date, source]); return Promise.resolve({ updated: true } as ApplyOutcome) },
    ...over,
  }
  return { d, applied }
}

Deno.test('weekend payment dates resolve to Friday', () => {
  assertEquals(resolvedBusinessDay('2026-11-07'), '2026-11-06') // Saturday
  assertEquals(resolvedBusinessDay('2026-11-08'), '2026-11-06') // Sunday
  assertEquals(resolvedBusinessDay('2026-11-09'), '2026-11-09') // Monday
})

Deno.test('a Saturday expense whose Friday rate arrives is marked resolved, so it is not a candidate again', async () => {
  const { d, applied } = deps([exp('a', { payment_date: '2026-11-07' })], { fetchRate: () => Promise.resolve({ date: '2026-11-06', rate: 0.88, source: 'frankfurter' }) })
  const r = await refreshExpenseRates(d)
  assertEquals(applied, [['a', 0.88, '2026-11-06', 'resolved']])
  assertEquals(r.expensesUpdated, 1)
  assertEquals(labelFor({ date: '2026-11-06', source: 'frankfurter' }, '2026-11-07', '2026-11-08'), 'resolved')
})

Deno.test('a rate published on an earlier day than the business day stays a candidate (until it is 5 days old: holidays)', () => {
  assertEquals(labelFor({ date: '2026-11-05', source: 'frankfurter' }, '2026-11-09', '2026-11-10'), 'frankfurter')
  assertEquals(labelFor({ date: '2026-11-05', source: 'frankfurter' }, '2026-11-09', '2026-11-20'), 'resolved')
})

Deno.test('a latest rate is labelled latest, dated today, never as the payment date', async () => {
  const { d, applied } = deps([exp('a', { fx_rate: null, fx_rate_date: null, rate_source: null, currency: 'AED' })], { fetchRate: () => Promise.resolve({ date: '2026-12-21', rate: 0.21, source: 'latest' }) })
  await refreshExpenseRates(d)
  assertEquals(applied, [['a', 0.21, '2026-12-21', 'latest']])
})

Deno.test('a row with no rate (MON-4) is filled in', async () => {
  const { d, applied } = deps([exp('a', { fx_rate: null, fx_rate_date: null, rate_source: null })])
  const r = await refreshExpenseRates(d)
  assertEquals(applied.length, 1)
  assertEquals(r.candidatesScanned, 1)
  assertStringIncludes(CANDIDATE_OR_FILTER, 'fx_rate.is.null')
})

Deno.test('more than 500 candidates are all processed, in id order, page by page', async () => {
  const rows = Array.from({ length: 1203 }, (_, i) => exp(`id${String(i).padStart(5, '0')}`))
  const seen: number[] = []
  const { d, applied } = deps(rows, { listCandidates: (after, limit) => { seen.push(limit); return Promise.resolve(rows.filter((r) => !after || r.id > after).slice(0, limit)) } })
  const r = await refreshExpenseRates(d)
  assertEquals(applied.length, 1203)
  assertEquals(r.pages, 3)
  assertEquals(seen, [500, 500, 500])
  assertEquals(applied[0][0], 'id00000')
})

Deno.test('a frozen answer from the RPC is counted, and one failing row does not stop the run', async () => {
  const { d, applied } = deps([exp('a'), exp('b'), exp('c')], {
    applyRate: (id, rate, date, source) => {
      applied.push([id, rate, date, source])
      if (id === 'a') return Promise.resolve({ updated: false, reason: 'frozen' })
      if (id === 'b') return Promise.reject(new Error('db down'))
      return Promise.resolve({ updated: true })
    },
  })
  const r = await refreshExpenseRates(d)
  assertEquals(r.skippedFrozen, 1)
  assertEquals(r.failed, 1)
  assertEquals(r.expensesUpdated, 1)
  assertEquals(applied.length, 3)
})

Deno.test('same pair and date hits the rate source once; base-currency and future rows are skipped', async () => {
  let fetches = 0
  const { d, applied } = deps([exp('a'), exp('b'), exp('c', { currency: 'GBP' }), exp('d', { payment_date: '2027-01-01' })], { fetchRate: (date) => { fetches++; return Promise.resolve({ date, rate: 0.9, source: 'frankfurter' }) } })
  await refreshExpenseRates(d)
  assertEquals(fetches, 1)
  assertEquals(applied.map((a) => a[0]), ['a', 'b'])
})
