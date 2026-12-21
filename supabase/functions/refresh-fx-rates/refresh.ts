// The nightly re-rate loop, with its I/O injected so it is unit tested. index.ts wires it to Supabase and the rate APIs.
import { CANDIDATE_PAGE_SIZE, labelFor, selectFxCandidates, tripOf, type FxCandidateRow, type FxSourceLabel } from './candidates.ts'

export interface RateResult {
  /** The date the rate was published for (may be earlier than requested on weekends/holidays). For 'latest' it is today's date. */
  date: string
  /** Rate FROM the foreign currency TO the base currency. */
  rate: number
  source: 'frankfurter' | 'latest'
}

export interface ApplyOutcome {
  updated: boolean
  reason?: 'frozen' | 'not_found' | 'base_currency' | 'manual' | 'final' | null
}

export interface RefreshDeps {
  /** Next page of candidate rows after `afterId` (ordered by id, at most `limit`). */
  listCandidates(afterId: string | null, limit: number): Promise<FxCandidateRow[]>
  /** A cached dated rate (frankfurter/historical only) published in the 5 days up to `date`. */
  cachedRate(from: string, to: string, date: string): Promise<RateResult | null>
  fetchRate(date: string, from: string, to: string): Promise<RateResult | null>
  storeRate(from: string, to: string, result: RateResult): Promise<void>
  /** The apply_fx_rate RPC. Throws on a transport/database error. */
  applyRate(expenseId: string, rate: number, rateDate: string, source: FxSourceLabel): Promise<ApplyOutcome>
  today: string
  /** Dry run: look up and label every rate exactly as a real run would, but write nothing (no rate is applied, no rate is cached). */
  dryRun?: boolean
  maxPages?: number
  deadlineMs?: number
  now?: () => number
}

export interface RefreshResult {
  expensesUpdated: number
  candidatesScanned: number
  skippedFrozen: number
  failed: number
  pages: number
  /** Rows the rule leaves alone (manual, resolved, or a rate carried since entry). */
  skippedFinal: number
  dryRun: boolean
  /** Dry run only: how many rows a real run would change, and the first few as plain lines for the log. */
  wouldUpdate: number
  sample: string[]
}

const SAMPLE_LIMIT = 50

export async function refreshExpenseRates(deps: RefreshDeps): Promise<RefreshResult> {
  const maxPages = deps.maxPages ?? 20
  const now = deps.now ?? Date.now
  const stopAt = now() + (deps.deadlineMs ?? 100_000)
  const res: RefreshResult = { expensesUpdated: 0, candidatesScanned: 0, skippedFrozen: 0, failed: 0, pages: 0, skippedFinal: 0, dryRun: deps.dryRun === true, wouldUpdate: 0, sample: [] }
  const cache = new Map<string, RateResult | null>()
  let afterId: string | null = null

  while (res.pages < maxPages && now() < stopAt) {
    const page = await deps.listCandidates(afterId, CANDIDATE_PAGE_SIZE)
    res.pages++
    if (page.length === 0) break
    afterId = page[page.length - 1].id
    const { candidates, skippedFrozen, skippedFinal } = selectFxCandidates(page, deps.today)
    res.skippedFrozen += skippedFrozen
    res.skippedFinal += skippedFinal
    for (const exp of candidates) {
      const base = tripOf(exp)?.base_currency ?? 'GBP'
      const currency = exp.currency ?? ''
      if (!currency || currency === base || exp.payment_date > deps.today) continue
      res.candidatesScanned++
      try {
        const key = `${currency}:${base}:${exp.payment_date}`
        let rr = cache.get(key)
        if (rr === undefined) {
          rr = await deps.cachedRate(currency, base, exp.payment_date)
          if (!rr) {
            rr = await deps.fetchRate(exp.payment_date, currency, base)
            if (rr && rr.source === 'frankfurter' && !deps.dryRun) await deps.storeRate(currency, base, rr)
          }
          cache.set(key, rr ?? null)
        }
        if (!rr) continue
        const label = labelFor(rr, exp.payment_date, deps.today)
        // A 'latest' rate must not replace a dated one already on the row.
        if (label === 'latest' && exp.fx_rate != null && exp.rate_source === 'latest') continue
        if (deps.dryRun) {
          res.wouldUpdate++
          if (res.sample.length < SAMPLE_LIMIT) res.sample.push(`${exp.id} ${currency}->${base} paid ${exp.payment_date}: ${exp.fx_rate ?? 'no rate'} (${exp.rate_source ?? 'no source'}) -> ${rr.rate} (${label}, rate date ${rr.date})`)
          continue
        }
        const out = await deps.applyRate(exp.id, rr.rate, rr.date, label)
        if (out.updated) res.expensesUpdated++
        else if (out.reason === 'frozen') res.skippedFrozen++
      } catch (e) {
        res.failed++
        console.error(`[refresh-fx-rates] expense ${exp.id} failed:`, e)
      }
    }
    if (page.length < CANDIDATE_PAGE_SIZE) break
  }
  return res
}
