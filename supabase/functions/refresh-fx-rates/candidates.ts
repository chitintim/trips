// Which expenses the nightly job may re-rate, and how a fetched rate is labelled. Pure, so it is unit tested.
//
// rate_source values this job relies on:
//   'manual'      a user-typed rate: never touched
//   'resolved'    the rate for the payment date's business day is on record: never touched again
//   'latest'      today's rate from open.er-api (a non-ECB currency, no history): replaced as soon as a dated rate exists
//   'frankfurter' / 'open_er_api' / anything else (older rows): a candidate until it is rewritten as 'resolved'
// A row with no fx_rate at all is a candidate too (MON-4: it was never retried before).
//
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

/** PostgREST `or` filter for "needs a rate or a better rate": no rate, or not yet resolved, and never a manual one. */
export const CANDIDATE_OR_FILTER = 'fx_rate.is.null,rate_source.is.null,rate_source.not.in.(resolved,manual)'

export function selectFxCandidates<T extends FxCandidateRow>(rows: T[]): { candidates: T[]; skippedFrozen: number } {
  let skippedFrozen = 0
  const candidates: T[] = []
  for (const e of rows) {
    if (e.rate_source === 'manual' || e.rate_source === 'resolved') continue // a user-overridden rate (plan §11) or one already final
    if (isFrozenRow(e)) {
      skippedFrozen++
      continue
    }
    candidates.push(e)
  }
  return { candidates, skippedFrozen }
}
