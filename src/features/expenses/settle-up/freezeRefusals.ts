/**
 * Pure wording and detection for the freeze refusals that come from the ledger check (W1-D): expenses with no exchange rate
 * (hint `missing_rates`) and balances that moved since the screen was loaded (hint `stale_ledger`). No React, no Supabase.
 */
export const MISSING_RATES_HINT = 'missing_rates'
export const STALE_LEDGER_HINT = 'stale_ledger'

export const STALE_LEDGER_MESSAGE = 'Something changed while you had this open. Here are the new amounts. Check them, then freeze.'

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

/** One debt on another trip, about the viewer (net > 0 means the other person owes them), 141 M126. */
export function carryoverCandidateLine(sourceTripName: string, netAmount: number, formattedAmount: string, name: string): string {
  return netAmount >= 0 ? `${name} owes you ${formattedAmount} from ${sourceTripName}` : `You owe ${name} ${formattedAmount} from ${sourceTripName}`
}

/** Why a balance on another trip cannot be added by the person looking (carryRefusal). */
export function carryoverRefusedLine(refused: 'source_archived' | 'account_deleted' | 'source_frozen' | 'source_list', tripName: string, name: string): string {
  if (refused === 'source_frozen') return `Balances on ${tripName} are frozen, so only somebody who organises both trips can bring this over.`
  if (refused === 'source_list') return `The payments listed on ${tripName} would no longer add up, so an organiser of that trip has to unfreeze it first.`
  if (refused === 'source_archived') return `${tripName} is archived, so nothing can be brought over from it.`
  return `${name} has deleted their account, so this can't be brought over.`
}
