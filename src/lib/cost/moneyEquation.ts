/**
 * The money position explains itself (redesign proposal 4.6, R5): a pure
 * function that turns a person's ledger into an explained equation and a
 * headline that never calls money "owed" when it has already been sent.
 *
 *   You paid £11,563.80 − your share £5,719.28 − paid back to you £10,543.13
 *   = you owe £4,698.61
 *
 * Reuses `computeBalances` / `splitOwedAmounts` (balances.ts) for every
 * ledger figure and `positions` (lib/money/position.ts) for where the person
 * stands; the maths of those files is untouched. This file only arranges
 * their results and words them.
 *
 *   suggested     a proposed payment; not money yet
 *   marked_paid   the payer says they paid; waiting for the receiver to confirm.
 *                 Not in the ledger; in the position, in both directions.
 *   confirmed     counted in the ledger (also folded carryovers)
 *
 * The headline's figure is the position (review 115 section 1): what the
 * ledger says plus payments sent and waiting, minus payments received and
 * waiting. The status of a payment changes the words beside it, never the
 * figure.
 *
 * Three honesty rules (phase 3 review):
 *  - Carryovers are described as what they are ("carried over from <trip>"),
 *    never as a payment sent or received. They reach the ledger as reversed
 *    pseudo-settlements, so they are split back out of sent / received here.
 *  - Frozen trips: the pay to-dos come from the 'suggested' settlement rows
 *    (lib/todos/computeTodos moneyTodos). If rows to or from you exist and net
 *    to something other than the position (a direct payment landed after the
 *    freeze), the header cannot say "square": it says the balances changed and
 *    the organizer should refresh.
 *  - Marked-paid money in another currency is never counted: it is listed in
 *    `excludedForeign`.
 */
import { settleUnavailable } from '../money/settleSupport'
import { computeBalances, frozenDriftToleranceMinor, partitionCarryovers, splitOwedAmounts } from '../../features/expenses/lib/balances'
import { computeMoneyPosition, type MoneyPositionKind } from '../../features/expenses/money-space/moneyPosition'
import { withMoneyParticipants } from '../../features/expenses/lib/balances'
import { formatMoney } from '../money/format'
import { fromMinorUnits, toMinorUnits } from '../money/minorUnits'
import { countWaiting, findDuplicatePayments, positions } from '../money/position'
import { lookAlikeSentence, positionWords, type LookAlike, type Waiting } from '../money/positionWords'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../queries/useSettlements'

export type PaymentStatus = 'suggested' | 'marked_paid' | 'confirmed'

export interface PositionPayment {
  id: string
  /** The other person. */
  counterpartyId: string
  counterpartyName: string
  amount: number
  currency: string
  status: PaymentStatus
  /** Marked paid and the receiver has said it hasn't arrived (receipt_disputed_at). */
  disputed?: boolean
  /** Waiting, and in the position: the trip's currency, and a look-alike pair only once. */
  counted?: boolean
}

export interface EquationTerm {
  key: 'paid' | 'share' | 'sent' | 'received' | 'carried'
  /** Unique within `terms` (carryovers each get their own). */
  id: string
  label: string
  /** Always a positive amount; `sign` says how it enters the sum. */
  amount: number
  sign: '+' | '−'
}

export type PositionHeadlineKind =
  | 'owe' // you still owe
  | 'sent_waiting' // everything you owe has been sent; waiting for confirmation
  | 'overpaid' // what you have sent (waiting for confirmation) is MORE than you owe
  | 'owed' // you're still owed
  | 'confirm_receipt' // others say they've paid you; confirm
  | 'settled'
  | 'stale' // frozen: suggested payments from you still exist but the live ledger no longer matches them

export const STALE_BALANCES_NOTE = 'Balances changed since they were frozen — ask the organiser to refresh'

/** A debt or credit brought in from another trip (settlement_carryovers). */
export interface CarriedOver {
  id: string
  /** "Sicily" or "another trip". */
  tripLabel: string
  amount: number
  /** 'owed_by_you': you owe it; 'owed_to_you': you are owed it. */
  direction: 'owed_by_you' | 'owed_to_you'
  otherPartyName: string
  /** Carried OUT of this trip into the trip named by `tripLabel`: it is owed there now. `direction` is already the one it counts with here. */
  moved?: boolean
}

export interface PositionHeadline {
  kind: PositionHeadlineKind
  /** The amount in the headline (0 for settled). */
  amount: number
  /** "You owe £120" | "£120.00 sent, waiting for Sam to confirm" | "You're owed £84" | "Sam says they sent you £84.00" | "All square" (lib/money/positionWords). */
  text: string
  /** What the figure is made of while something is waiting ("That's the £100.00 you owed, less …"), else null. */
  why: string | null
  /** What happens next, for somebody with no card to act on, else null. */
  next: string | null
  /** Second line when something is also waiting ("£50 sent — waiting for Sam to confirm"), else null. */
  note: string | null
}

/** A receipt you paid for that has value nobody has claimed yet (counted as yours until it is shared). */
export interface UnclaimedReceiptRef {
  expenseId: string
  description: string
  /** Unclaimed value in the receipt's own currency. */
  amount: number
  /** The receipt's own currency. */
  currency: string
  /** The claim page is /claim/<claimCode>; null when the receipt has no claim link. */
  claimCode: string | null
}

/**
 * Unclaimed value on receipts YOU paid for. It sits inside `share` (the payer's
 * own share, never a second cost), so `paid − share` already reflects it.
 */
export interface UnclaimedForYou {
  /** Real unclaimed value, base currency. > 0 whenever this object exists. */
  amount: number
  /** Everything in your share that is pending rather than claimed (unclaimed value plus rounding dust), base currency. */
  pendingInShare: number
  receipts: UnclaimedReceiptRef[]
}

export interface MoneyEquation {
  currency: string
  /** What you paid out of pocket (confirmed expenses, base currency). */
  paid: number
  /** Your share of all expenses. */
  share: number
  /** Payments you sent / received that are confirmed. Carryovers are NOT included (see `carriedOver`). */
  sentConfirmed: number
  receivedConfirmed: number
  /** Net from the ledger: positive = owed to you, negative = you owe. Confirmed payments only. */
  net: number
  kind: MoneyPositionKind
  /** Where the person stands (lib/money/position, review 115): below zero = you owe, above = you are owed, waiting payments counted both ways. THE figure for every "owe" and "owed". */
  position: number
  /** What the ledger says before pending payments are considered (amount for 'owe' / 'owed', else 0). */
  ledgerAmount: number
  /** Debts / credits carried in from other trips, described as such. */
  carriedOver: CarriedOver[]
  /** Marked-paid / suggested payments in another currency: not in any figure above. */
  excludedForeign: PositionPayment[]
  /** The trip's balances are frozen (echo of the input). */
  frozen: boolean
  /** Frozen trip whose suggested payments to and from you no longer net to the position. */
  stale: boolean
  /** Payments by status, from your side. Carryovers are not listed here. */
  sentPayments: PositionPayment[]
  receivedPayments: PositionPayment[]
  /** Totals of the waiting payments that are counted in the position. */
  sentWaiting: number
  receivedWaiting: number
  /** Suggested (not yet paid) totals. */
  sentSuggested: number
  receivedSuggested: number
  /** What you have sent (waiting) beyond what you owed: the position, when it is above 0 and the ledger was not. */
  overpaid: number
  /** Payments involving you that look recorded twice (same pair, amount, currency; see findDuplicatePayments). */
  hasDuplicatePayments: boolean
  /** The two sides of `position`. */
  remainingToPay: number
  remainingToReceive: number
  headline: PositionHeadline
  /** The terms of "paid − share + sent − received = net", zero terms of sent/received omitted. */
  terms: EquationTerm[]
  /** "You paid £11,563.80 − your share £5,719.28 − paid back to you £10,543.13 = you owe £4,698.61". */
  equationText: string
  expensesMissingRate: string[]
  /** Set only when you paid for itemised receipts with unclaimed value; others never see it. */
  unclaimed: UnclaimedForYou | null
}

export interface ExplainMoneyInput {
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  /** Active participant user ids (the ledger adds anyone else who appears in the money). */
  participantUserIds: string[]
  currentUserId: string
  baseCurrency: string
  carryovers?: SettlementCarryover[]
  /** The trip's balances are frozen (trips.settlement_snapshot is set): the pay to-dos come from the suggested rows. */
  frozen?: boolean
  /**
   * False while any input (expenses and claims, settlements, carryovers, the trip's freeze state) is still loading or refetching.
   * The "balances changed since they were frozen" claim needs a stable mismatch from inputs of one generation, so it is never made
   * from half-refreshed data. Default true.
   */
  inputsSettled?: boolean
  /** carryover.source_trip_id -> trip name, for "carried over from Sicily". */
  carryoverTripNames?: Readonly<Record<string, string | null | undefined>>
  /** user id -> display name; unknown ids print as "someone". */
  names?: Readonly<Record<string, string | null | undefined>>
}

function nameList(names: string[]): string {
  const unique = [...new Set(names)]
  if (unique.length === 0) return 'them'
  if (unique.length === 1) return unique[0]
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} other${unique.length - 2 === 1 ? '' : 's'}`
}

export { frozenDriftToleranceMinor }

/** The second line: parts that are not full sentences are set apart by a dot. */
function joinNotes(...parts: Array<string | false | null | undefined>): string | null {
  return parts.filter((p): p is string => !!p).reduce<string | null>((out, p) => (out === null ? p : `${out}${out.endsWith('.') ? ' ' : ' · '}${p}`), null)
}

export function explainMoneyPosition(input: ExplainMoneyInput): MoneyEquation {
  const { expenses, settlements, participantUserIds, currentUserId, baseCurrency } = input
  const carryovers = input.carryovers ?? []
  const money = (v: number) => formatMoney(v, baseCurrency, { mode: 'exact' })
  const nameOf = (id: string) => input.names?.[id]?.trim() || 'someone'

  // The same people as `positions`: somebody known only from a waiting payment is one of them.
  const counted = countWaiting(settlements, baseCurrency)
  const ledgerIds = withMoneyParticipants(participantUserIds, expenses, counted, baseCurrency, carryovers)
  const countedIds = new Set(counted.filter((s, i) => s.status !== settlements[i].status).map((s) => s.id))
  const { balances, expensesMissingRate, receipts } = computeBalances(expenses, settlements, ledgerIds, baseCurrency, carryovers)
  const mine = balances.find((b) => b.userId === currentUserId)
  const position = computeMoneyPosition(expenses, settlements, participantUserIds, currentUserId, baseCurrency, carryovers)

  const myUnclaimed = receipts.filter((r) => r.paidBy === currentUserId && r.unclaimedMinor > 0)
  const unclaimed: UnclaimedForYou | null =
    myUnclaimed.length === 0
      ? null
      : {
          amount: fromMinorUnits(
            myUnclaimed.reduce((acc, r) => acc + r.unclaimedMinor, 0),
            baseCurrency
          ),
          pendingInShare: fromMinorUnits(mine?.pendingUnclaimedMinor ?? 0, baseCurrency),
          receipts: myUnclaimed.map((r) => ({
            expenseId: r.expenseId,
            description: r.description,
            amount: fromMinorUnits(r.unclaimedOwnMinor, r.currency),
            currency: r.currency,
            claimCode: r.claimCode,
          })),
        }

  const standsMinor = positions({ expenses, settlements, participantIds: participantUserIds, baseCurrency, carryovers, frozen: input.frozen }).get(currentUserId) ?? 0

  const paid = fromMinorUnits(mine?.totalPaidMinor ?? 0, baseCurrency)
  const share = fromMinorUnits(mine?.totalOwedMinor ?? 0, baseCurrency)

  // Carryovers arrive as reversed pseudo-settlements: the creditor "sent", the debtor "received".
  // Split them back out so they are never described as payments.
  const usableCarryovers = partitionCarryovers(carryovers, baseCurrency, ledgerIds).usable
  const carriedOver: CarriedOver[] = usableCarryovers
    .filter((c) => c.from_user_id === currentUserId || c.to_user_id === currentUserId)
    .map((c) => ({
      id: c.id,
      tripLabel: input.carryoverTripNames?.[c.movedTo ?? c.source_trip_id]?.trim() || 'another trip',
      ...(c.movedTo ? { moved: true } : {}),
      amount: c.amount,
      direction: c.from_user_id === currentUserId ? ('owed_by_you' as const) : ('owed_to_you' as const),
      otherPartyName: nameOf(c.from_user_id === currentUserId ? c.to_user_id : c.from_user_id),
    }))
  const carryCreditMinor = usableCarryovers.filter((c) => c.to_user_id === currentUserId).reduce((acc, c) => acc + toMinorUnits(c.amount, baseCurrency), 0)
  const carryDebtMinor = usableCarryovers.filter((c) => c.from_user_id === currentUserId).reduce((acc, c) => acc + toMinorUnits(c.amount, baseCurrency), 0)
  const sentConfirmed = fromMinorUnits((mine?.settlementsPaidMinor ?? 0) - carryCreditMinor, baseCurrency)
  const receivedConfirmed = fromMinorUnits((mine?.settlementsReceivedMinor ?? 0) - carryDebtMinor, baseCurrency)
  const netMinor = mine?.netBalanceMinor ?? 0
  const { youOwe, owedToYou } = splitOwedAmounts(netMinor, baseCurrency)
  const net = owedToYou > 0 ? owedToYou : youOwe > 0 ? -youOwe : 0 // never -0

  // Payments by status (real settlements only; carryovers are described separately).
  const toPayment = (s: Settlement, counterpartyId: string): PositionPayment => ({
    id: s.id,
    counterpartyId,
    counterpartyName: nameOf(counterpartyId),
    amount: s.amount,
    currency: s.currency || baseCurrency,
    status: s.status === 'suggested' ? 'suggested' : s.status === 'marked_paid' ? 'marked_paid' : 'confirmed',
    // Only meaningful while marked paid; a stale flag on any other status is ignored.
    disputed: s.status === 'marked_paid' && !!s.receipt_disputed_at,
    counted: countedIds.has(s.id),
  })
  const sentPayments = settlements.filter((s) => s.from_user_id === currentUserId).map((s) => toPayment(s, s.to_user_id))
  const receivedPayments = settlements.filter((s) => s.to_user_id === currentUserId).map((s) => toPayment(s, s.from_user_id))

  const inBase = (p: PositionPayment) => p.currency === baseCurrency
  const minorOf = (list: PositionPayment[]) => list.reduce((acc, p) => acc + toMinorUnits(p.amount, baseCurrency), 0)
  const sumOf = (list: PositionPayment[]) => fromMinorUnits(minorOf(list), baseCurrency)
  const excludedForeign = [...sentPayments, ...receivedPayments].filter((p) => p.status !== 'confirmed' && !inBase(p))
  const sentRows = sentPayments.filter((p) => p.counted)
  const receivedRows = receivedPayments.filter((p) => p.counted)
  const sentWaiting = sumOf(sentRows)
  const receivedWaiting = sumOf(receivedRows)
  const suggestedOf = (list: PositionPayment[]) => list.filter((p) => p.status === 'suggested' && inBase(p))
  const sentSuggested = sumOf(suggestedOf(sentPayments))
  const receivedSuggested = sumOf(suggestedOf(receivedPayments))
  const suggestedRows = suggestedOf(sentPayments).length + suggestedOf(receivedPayments).length

  // A trip frozen BEFORE the one ledger rule (lib/money/ledger.ts) was frozen on maths that drifted by up to one minor unit per
  // foreign-currency expense a person is in. Its stored snapshot and payments never change, so on a frozen trip a balance within that
  // drift is "settled", not a phantom penny (same tolerance as the database's freeze check). Never applies to an unfrozen trip.
  const frozenDriftMinor = input.frozen ? frozenDriftToleranceMinor(expenses, currentUserId, baseCurrency) : 0
  const withinFrozenDrift = frozenDriftMinor > 0 && Math.abs(netMinor) <= frozenDriftMinor && suggestedRows === 0
  const kind = withinFrozenDrift ? 'settled' : position.kind
  const ledgerAmount = withinFrozenDrift ? 0 : position.amount
  const remainingToPay = fromMinorUnits(Math.max(-standsMinor, 0), baseCurrency)
  const remainingToReceive = fromMinorUnits(Math.max(standsMinor, 0), baseCurrency)

  // Money sent beyond the debt: never "nothing more to pay".
  const overpaid = standsMinor > 0 && kind !== 'owed' && sentRows.length > 0 ? remainingToReceive : 0
  const lookAlikes = findDuplicatePayments(settlements, baseCurrency).filter((g) => g.from === currentUserId || g.to === currentUserId)
  const hasDuplicatePayments = lookAlikes.length > 0

  // The words beside the figure (review 115 section 1.2). A payment the receiver says hasn't arrived still counts; only the words change.
  const plain = (list: PositionPayment[]) => list.filter((p) => !p.disputed)
  const flagged = (list: PositionPayment[]) => list.filter((p) => p.disputed)
  const names = (list: PositionPayment[]) => nameList(list.map((p) => p.counterpartyName))
  const sentSentence = (list: PositionPayment[]) => `${money(sumOf(list))} sent, waiting for ${names(list)} to confirm`
  const paidYou = (list: PositionPayment[]) =>
    `${names(list)} ${new Set(list.map((p) => p.counterpartyId)).size > 1 ? 'say' : 'says'} they've paid you ${money(sumOf(list))}`
  const notArrived =
    flagged(sentRows).length > 0 &&
    `${names(flagged(sentRows))} ${new Set(flagged(sentRows).map((p) => p.counterpartyId)).size > 1 ? 'say' : 'says'} ${money(sumOf(flagged(sentRows)))} hasn't arrived`
  const alike: LookAlike[] = lookAlikes
    .filter((g) => g.currency === baseCurrency && g.rows.some((r) => r.status === 'marked_paid'))
    .map((g) => ({
      direction: g.from === currentUserId ? 'sent' : 'received',
      name: nameOf(g.from === currentUserId ? g.to : g.from),
      minor: toMinorUnits(g.amount, baseCurrency),
      count: g.rows.length,
    }))
  const twice = alike.map((l) => lookAlikeSentence(l, baseCurrency))
  const waiting: Waiting[] = [...sentRows, ...receivedRows].map((p) => ({
    direction: sentRows.includes(p) ? 'sent' : 'received',
    personId: p.counterpartyId,
    name: p.counterpartyName,
    minor: toMinorUnits(p.amount, baseCurrency),
    disputed: !!p.disputed,
  }))
  const words = positionWords({
    currency: baseCurrency,
    // without the waiting payments, so that what is printed adds up to the figure (also where old pennies were settled by a freeze)
    ledgerMinor: standsMinor - minorOf(sentRows) + minorOf(receivedRows),
    positionMinor: standsMinor,
    waiting,
    lookAlikes: alike,
  })
  const said = { text: words.headline, why: words.why, next: words.next }
  const mySentPlain = plain(sentRows)
  const theirsPlain = plain(receivedRows)
  const theirsFlagged = flagged(receivedRows)

  let headline: PositionHeadline
  if (overpaid > 0) {
    headline = {
      kind: 'overpaid',
      amount: overpaid,
      ...said,
      note: joinNotes(mySentPlain.length > 0 && sentSentence(mySentPlain), notArrived, ...twice),
    }
  } else if (standsMinor < 0) {
    headline = {
      kind: 'owe',
      amount: remainingToPay,
      ...said,
      note: joinNotes(
        mySentPlain.length > 0 && sentSentence(mySentPlain),
        notArrived,
        theirsPlain.length > 0 && `${paidYou(theirsPlain)}, ${netMinor >= 0 ? 'more than they owed' : 'and that is in this figure'}. Confirm it first.`,
        theirsFlagged.length > 0 && `This includes ${money(sumOf(theirsFlagged))} you said hasn't arrived. Wait for ${names(theirsFlagged)} before you pay that part.`,
        ...twice
      ),
    }
  } else if (standsMinor > 0) {
    headline = {
      kind: 'owed',
      amount: remainingToReceive,
      ...said,
      note: joinNotes(
        mySentPlain.length > 0 && `${money(sumOf(mySentPlain))} of this is money you sent ${names(mySentPlain)}, waiting for them to confirm`,
        notArrived,
        theirsPlain.length > 0 && `${money(sumOf(theirsPlain))} more is waiting for you to confirm.`,
        theirsFlagged.length > 0 && `You said ${money(sumOf(theirsFlagged))} from ${names(theirsFlagged)} hasn't arrived. It is still counted as sent.`,
        ...twice
      ),
    }
  } else if (sentRows.length > 0) {
    headline = {
      kind: 'sent_waiting',
      amount: sentWaiting,
      ...said,
      note: joinNotes(notArrived, receivedRows.length > 0 && `${paidYou(receivedRows)} — confirm receipt`, ...twice),
    }
  } else if (receivedRows.length > 0) {
    headline = { kind: 'confirm_receipt', amount: receivedWaiting, ...said, note: joinNotes(...twice) }
  } else {
    headline = { kind: 'settled', amount: 0, ...said, note: joinNotes(...twice) }
  }

  // Frozen: the pay to-dos are the suggested rows. If those to and from you no longer net to where you stand, the headline must not
  // contradict them (and never says "square").
  const suggestedNet = minorOf(suggestedOf(receivedPayments)) - minorOf(suggestedOf(sentPayments))
  // (A three-decimal currency's frozen rows were stored to two: their difference is not a change, and there is no settling up to redo.)
  const stale = !!input.frozen && !settleUnavailable(baseCurrency) && input.inputsSettled !== false && suggestedRows > 0 && Math.abs(suggestedNet - standsMinor) > Math.max(1, frozenDriftMinor)
  if (stale) {
    if (headline.kind === 'settled') {
      headline = { kind: 'stale', amount: fromMinorUnits(Math.abs(suggestedNet), baseCurrency), text: STALE_BALANCES_NOTE, why: null, next: null, note: null }
    } else {
      headline = { ...headline, note: headline.note ? `${headline.note} · ${STALE_BALANCES_NOTE}` : STALE_BALANCES_NOTE }
    }
  }

  const terms: EquationTerm[] = [
    { key: 'paid', id: 'paid', label: 'You paid', amount: paid, sign: '+' },
    { key: 'share', id: 'share', label: 'your share', amount: share, sign: '−' },
  ]
  if (sentConfirmed > 0) terms.push({ key: 'sent', id: 'sent', label: 'you paid back', amount: sentConfirmed, sign: '+' })
  if (receivedConfirmed > 0) terms.push({ key: 'received', id: 'received', label: 'paid back to you', amount: receivedConfirmed, sign: '−' })
  for (const c of carriedOver) {
    terms.push({
      key: 'carried',
      id: `carried:${c.id}`,
      label: c.moved ? `moved to ${c.tripLabel}` : `carried over from ${c.tripLabel}`,
      amount: c.amount,
      sign: c.direction === 'owed_to_you' ? '+' : '−',
    })
  }

  const result = kind === 'owe' ? `you owe ${money(ledgerAmount)}` : kind === 'owed' ? `you're owed ${money(ledgerAmount)}` : 'all square'
  const equationText =
    terms
      .map((t, i) => (i === 0 ? `${t.label} ${money(t.amount)}` : `${t.sign} ${t.label} ${money(t.amount)}`))
      .join(' ') + ` = ${result}`

  return {
    currency: baseCurrency,
    paid,
    share,
    sentConfirmed,
    receivedConfirmed,
    net,
    position: fromMinorUnits(standsMinor, baseCurrency),
    kind,
    ledgerAmount,
    carriedOver,
    excludedForeign,
    stale,
    frozen: !!input.frozen,
    sentPayments,
    receivedPayments,
    sentWaiting,
    receivedWaiting,
    sentSuggested,
    receivedSuggested,
    overpaid,
    hasDuplicatePayments,
    remainingToPay,
    remainingToReceive,
    headline,
    terms,
    equationText,
    expensesMissingRate,
    unclaimed,
  }
}
