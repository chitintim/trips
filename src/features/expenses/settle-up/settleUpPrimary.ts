/**
 * Which one button on Settle up is filled. At most one, in this order: confirm a payment that came to you; answer "Did you pay?";
 * mark a listed payment paid (frozen); say "I've paid this" on a suggested one; record a payment you owe; freeze balances (organisers, after the trip).
 */
import type { PositionHeadlineKind } from '../../../lib/cost/moneyEquation'

export type SettlePrimary = 'confirm' | 'question' | 'mark_paid' | 'paid_this' | 'record' | 'freeze' | 'none'

export interface SettlePrimaryState {
  /** A payment marked as paid to me is waiting for my "Confirm received". */
  toConfirm: boolean
  /** The "Did you pay?" question is showing (I came back from a pay button). */
  payQuestion: boolean
  /** By the balances I still owe money. */
  iOwe: boolean
  /** Balances are frozen and one of the listed payments is mine to make (never on an archived trip). */
  canMarkPaid: boolean
  /** Not frozen, and one of the suggested payments is mine to say "I've paid this" on (never archived; with no signal it is shown and says so). */
  canSayPaid: boolean
  /** A payment can be recorded by hand (not frozen, not archived). */
  canRecord: boolean
  /** I can freeze right now, and the trip is over. */
  canFreezeAfterTrip: boolean
}

/** "You owe £X" and nothing else: money sent beyond the debt, or only waiting to be confirmed, is not owing. */
export const owesByHeadline = (kind: PositionHeadlineKind | undefined) => kind === 'owe'

export function settleUpPrimary(s: SettlePrimaryState): SettlePrimary {
  if (s.toConfirm) return 'confirm'
  if (s.payQuestion) return 'question'
  if (s.iOwe && s.canMarkPaid) return 'mark_paid'
  if (s.iOwe && s.canSayPaid) return 'paid_this'
  if (s.iOwe && s.canRecord) return 'record'
  if (s.canFreezeAfterTrip) return 'freeze'
  return 'none'
}
