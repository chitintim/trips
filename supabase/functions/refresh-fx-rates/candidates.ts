// Which expenses the nightly job may re-rate, and how a fetched rate is labelled. Pure, so it is unit tested.
//
// THE RULE (conservative on purpose): the job fills what is MISSING and finishes what it, or the app on the day, left PROVISIONAL.
// It never overwrites a rate an expense has carried since it was entered, and never a rate a person set by hand.
//
//   fx_rate is null                       a rate was never found (MON-4): fill it, whatever the age of the expense
//   rate_source = 'latest'                this job's own provisional label (a rate with no date of its own: today's, awaiting a dated one)
//   rate_source = 'frankfurter' or        a dated ECB rate stored when the expense was entered: re-rated ONLY while it is still recent
//     'historical', and its rate date       (payment date within the last PROVISIONAL_WINDOW_DAYS) and the rate on record predates the
//     is before the payment date's          payment date's business day, i.e. the payment-date rate was not published yet at entry.
//     business day                          This is exactly what the job did before this release.
//   'manual'                              typed in by a person: never touched
//   'resolved'                            final: never touched again
//   'open_er_api', anything else, NULL    the rate the expense has carried since it was entered (the app stores today's rate for currencies
//   with a rate present                     the ECB does not publish): left alone, so old balances do not move overnight
//
// A trip is FROZEN while people settle up (trips.settlement_snapshot is not null). Its balances must never move, so the query
// skips those trips and the apply_fx_rate RPC re-checks it at write time.

// A trip is FROZEN while people settle up (trips.settlement_snapshot is not null). Its balances must never move, so the query
// skips those trips and the apply_fx_rate RPC re-checks it at write time.

export interface FxCandidateRow {
  id: string
  currency?: string
  fx_rate?: number | null
  rate_source?: string | null
  fx_rate_date?: string | null
  payment_date: string
  // PostgREST returns an embedded to-one relation as an object (or, from some
  // client versions, a one-element array); accept both.
  trips?: TripEmbed | TripEmbed[] | null
}

interface TripEmbed {
  base_currency?: string | null
  settlement_snapshot?: unknown
}

export const CANDIDATE_PAGE_SIZE = 500

export function tripOf(row: Pick<FxCandidateRow, 'trips'>): TripEmbed | null {
  const t = row.trips
  return Array.isArray(t) ? (t[0] ?? null) : (t ?? null)
}

/** True when the expense's trip has a settlement snapshot. A missing trip counts as frozen (fail safe). */
export function isFrozenRow(row: Pick<FxCandidateRow, 'trips'>): boolean {
  const trip = tripOf(row)
  if (!trip) return true
  return trip.settlement_snapshot !== null && trip.settlement_snapshot !== undefined
}

/** YYYY-MM-DD date arithmetic without Date-object timezone drift. */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().split('T')[0]
}

/** The business day a payment date resolves to: Saturday and Sunday go back to Friday (holidays are caught by the age rule below). */
export function resolvedBusinessDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return dow === 6 ? addDays(dateStr, -1) : dow === 0 ? addDays(dateStr, -2) : dateStr
}

export type FxSourceLabel = 'resolved' | 'latest' | 'frankfurter'

/**
 * What to store as rate_source for a fetched rate. 'latest' for a rate that is not dated (never passed off as the payment-date rate).
 * 'resolved' when the dated rate is the payment date's business day, or (holidays) when the payment is over 5 days old and the ECB
 * rate comes from the 5 days before it, which is final. Anything else stays 'frankfurter' so tomorrow's run tries again.
 */
export function labelFor(result: { date: string; source: 'frankfurter' | 'latest' }, paymentDate: string, today: string): FxSourceLabel {
  if (result.source === 'latest') return 'latest'
  if (result.date === resolvedBusinessDay(paymentDate)) return 'resolved'
  if (result.date <= paymentDate && result.date >= addDays(paymentDate, -5) && addDays(paymentDate, 5) <= today) return 'resolved'
  return 'frankfurter'
}

/** How long after the payment date a dated rate on record may still be "provisional". Older ones are final as entered. */
export const PROVISIONAL_WINDOW_DAYS = 7

/** Dated rate sources the app/this job store for an ECB rate. */
const DATED_SOURCES = ['frankfurter', 'historical']

/**
 * PostgREST `or` filter for the rows the rule above allows: no rate, this job's own 'latest', or a recent dated rate.
 * (The date comparison "rate date before the business day" cannot be written in PostgREST: selectFxCandidates finishes the job in code.)
 */
export function candidateOrFilter(today: string): string {
  const since = addDays(today, -PROVISIONAL_WINDOW_DAYS)
  return `fx_rate.is.null,rate_source.eq.latest,and(rate_source.in.(${DATED_SOURCES.join(',')}),fx_rate_date.not.is.null,payment_date.gte.${since})`
}

/** The rule above for one row. `today` is YYYY-MM-DD. */
export function mayReRate(row: Pick<FxCandidateRow, 'fx_rate' | 'rate_source' | 'fx_rate_date' | 'payment_date'>, today: string): boolean {
  if (row.rate_source === 'manual' || row.rate_source === 'resolved') return false
  if (row.fx_rate == null) return true
  if (row.rate_source === 'latest') return true
  if (row.rate_source && DATED_SOURCES.includes(row.rate_source) && row.fx_rate_date) {
    if (row.payment_date < addDays(today, -PROVISIONAL_WINDOW_DAYS)) return false
    return row.fx_rate_date < resolvedBusinessDay(row.payment_date)
  }
  return false
}

export function selectFxCandidates<T extends FxCandidateRow>(rows: T[], today: string): { candidates: T[]; skippedFrozen: number; skippedFinal: number } {
  let skippedFrozen = 0
  let skippedFinal = 0
  const candidates: T[] = []
  for (const e of rows) {
    if (!mayReRate(e, today)) { skippedFinal++; continue } // manual, resolved, or a rate the expense carries from entry
    if (isFrozenRow(e)) {
      skippedFrozen++
      continue
    }
    candidates.push(e)
  }
  return { candidates, skippedFrozen, skippedFinal }
}
