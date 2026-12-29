/**
 * Pure wording and detection for the freeze refusals that come from the ledger check (W1-D): expenses with no exchange rate
 * (hint `missing_rates`) and balances that moved since the screen was loaded (hint `stale_ledger`). No React, no Supabase.
 */
export const MISSING_RATES_HINT = 'missing_rates'
export const STALE_LEDGER_HINT = 'stale_ledger'

export const STALE_LEDGER_MESSAGE = 'Balances changed since you opened this. Refreshed. Check them and freeze again.'

/** "1 expense has no exchange rate yet. Open it and add one" / "3 expenses have no exchange rate yet. Open them and add one". */
export function missingRatesMessage(count: number): string {
  const n = Math.max(1, count)
  return n === 1 ? '1 expense has no exchange rate yet. Open it and add one.' : `${n} expenses have no exchange rate yet. Open them and add one.`
}

function hintOf(err: unknown): { hint?: unknown; message?: unknown } {
  return err && typeof err === 'object' ? (err as { hint?: unknown; message?: unknown }) : {}
}

export function isMissingRatesError(err: unknown): boolean {
  const { hint, message } = hintOf(err)
  if (hint === MISSING_RATES_HINT) return true
  return typeof message === 'string' && /missing_rates|no exchange rate yet/i.test(message)
}

export function isStaleLedgerError(err: unknown): boolean {
  const { hint, message } = hintOf(err)
  if (hint === STALE_LEDGER_HINT) return true
  return typeof message === 'string' && /stale_ledger/i.test(message)
}

/** The count the server reported in its DETAIL (a JSON list of expenses), or null. */
export function missingRatesCountFromError(err: unknown): number | null {
  const detail = err && typeof err === 'object' ? (err as { details?: unknown; detail?: unknown }).details ?? (err as { detail?: unknown }).detail : null
  if (typeof detail !== 'string') return null
  try {
    const parsed = JSON.parse(detail)
    return Array.isArray(parsed) ? parsed.length : null
  } catch {
    return null
  }
}

/**
 * Who sees what in the carried-over lists, from the VIEWER's own case. A carryover row is a debt: `from` owes `to`.
 * Returns the sentence part ("you owe Sam", "Sam owes you", "Sam owes Kim") so a person not in the pair is never told "you".
 */
export function carryoverSentence(viewerId: string | undefined, fromId: string, toId: string, nameOf: (id: string) => string): string {
  if (viewerId && fromId === viewerId) return `You owe ${nameOf(toId)}`
  if (viewerId && toId === viewerId) return `${nameOf(fromId)} owes you`
  return `${nameOf(fromId)} owes ${nameOf(toId)}`
}

/** The "Unsettled from other trips" line for a candidate (net > 0 means the other person owes the viewer). Always about the viewer: candidates are the viewer's own. */
export function carryoverCandidateLine(sourceTripName: string, netAmount: number, formattedAmount: string): string {
  return `Carried from ${sourceTripName}: ${netAmount >= 0 ? 'owed to you' : 'you owe'} ${formattedAmount}, not in this trip's balances yet`
}
