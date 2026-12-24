/**
 * The words for a held person (one who owes only because of money not yet confirmed: `heldPayers`). Nothing is asked of them; they are told there is a
 * payment to confirm. The same two sentences as the confirm card and the assistant, so that one state reads the same everywhere.
 */
import type { Settlement } from '../../../lib/queries/useSettlements'

export const HELD_CONFIRM = "Nothing to pay back until you've confirmed it."
/** Once they have answered that none of it arrived, confirming is not what is waited for. */
export const HELD_DISPUTED = "Nothing to pay back while you're saying it hasn't arrived."
/** About somebody else, to a person who cannot confirm it for them. */
export const paymentWaitingFor = (name: string) => `A payment to ${name} is waiting to be confirmed`

/** True when every payment waiting for `userId` has been answered "it hasn't arrived". */
export function heldIsDisputed(settlements: ReadonlyArray<Pick<Settlement, 'to_user_id' | 'status' | 'receipt_disputed_at'>>, userId: string): boolean {
  const waiting = settlements.filter((s) => s.to_user_id === userId && s.status === 'marked_paid')
  return waiting.length > 0 && waiting.every((s) => !!s.receipt_disputed_at)
}

export const heldAsk = (settlements: Parameters<typeof heldIsDisputed>[0], userId: string): string => (heldIsDisputed(settlements, userId) ? HELD_DISPUTED : HELD_CONFIRM)
