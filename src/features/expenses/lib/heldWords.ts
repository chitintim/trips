/**
 * The words for a held person (one who owes only because of money not yet confirmed: `heldPayers`). Nothing is asked of them; they are told there is a
 * payment to confirm. The same two sentences as the confirm card and the assistant, so that one state reads the same everywhere.
 */
import { HELD_CONFIRM, HELD_DISPUTED } from '../../../lib/money/positionWords'
// (no type from the queries here: the deep-link plan reads this file and is also run by a server test, which cannot load what they import)

export { HELD_CONFIRM, HELD_CONFIRM_ALONE, HELD_DISPUTED, HELD_DISPUTED_ALONE, heldWhy } from '../../../lib/money/positionWords'
/** About somebody else, to a person who cannot confirm it for them. */
export const paymentWaitingFor = (name: string, disputed = false) =>
  !disputed ? `A payment to ${name} isn't confirmed yet` : `${name === 'you' ? "You've said" : `${name} says`} a payment hasn't arrived. It needs sorting out first`

/** True when every payment waiting for `userId` has been answered "it hasn't arrived". */
export function heldIsDisputed(settlements: ReadonlyArray<{ to_user_id: string; status: string | null; receipt_disputed_at?: string | null }>, userId: string): boolean {
  const waiting = settlements.filter((s) => s.to_user_id === userId && s.status === 'marked_paid')
  return waiting.length > 0 && waiting.every((s) => !!s.receipt_disputed_at)
}

export const heldAsk = (settlements: Parameters<typeof heldIsDisputed>[0], userId: string): string => (heldIsDisputed(settlements, userId) ? HELD_DISPUTED : HELD_CONFIRM)

/** Whose payments `userId` has to answer: the people who say they sent them money that is not yet confirmed. */
export function sentTo(settlements: ReadonlyArray<{ from_user_id: string; to_user_id: string; status: string | null }>, userId: string): string[] {
  return settlements.filter((s) => s.to_user_id === userId && s.status === 'marked_paid').map((s) => s.from_user_id)
}

/** "the payment from Ben", "your payment", "the payments from Ben and you". `senders` is one id for each waiting payment. */
function paymentsFrom(senders: string[], viewerId: string | undefined, nameOf: (id: string) => string): string {
  const many = senders.length > 1
  const who = [...new Set(senders)]
  if (who.length === 1 && who[0] === viewerId) return many ? 'your payments' : 'your payment'
  const names = who.map((id) => (id === viewerId ? 'you' : nameOf(id)))
  const list = names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `the ${many ? 'payments' : 'payment'} from ${list}`
}

/** Under a listed payment whose payer is held: what it waits for. */
export const listedWaits = (payerId: string, senders: string[], viewerId: string | undefined, nameOf: (id: string) => string) =>
  `Waits for ${payerId === viewerId ? 'you' : nameOf(payerId)} to confirm ${paymentsFrom(senders, viewerId, nameOf)}.`

/** In the place of "You pay £X." in the freeze preview, to the held person. */
export const yoursWaits = (amount: string, payerId: string, senders: string[], nameOf: (id: string) => string) =>
  `Your ${amount} waits for you to confirm ${paymentsFrom(senders, payerId, nameOf)}.`
