/**
 * Money reads: get_my_money, get_balances, and the digest one-liner.
 *
 * Where a person stands comes from `positions` (_shared/money/position.ts, a
 * mirror of the client's), over the SAME id set Settle up uses: the ledger plus
 * the payments still waiting to be confirmed, in both directions (review 115
 * section 1). Suggested settlements are NOT paid. The ledger parts (paid,
 * share, received payments) come from `computeBalances`. Every word about where
 * the person stands (headline, why, what next, the rows of the sum) comes from
 * `positionWords` (_shared/money/positionWords.ts, a mirror of the app's).
 */
import type { ToolCtx, ToolModule } from '../types.ts'
import {
  BALANCE_EPSILON_MINOR,
  computeBalances,
  expenseLedgerLines,
  carryoversToPseudoSettlements,
  partitionCarryovers,
  frozenDriftToleranceMinor,
  settleFrozenDrift,
  splitOwedAmounts,
  withMoneyParticipants,
  type BalanceComputationResult,
} from '../../../_shared/money/balances.ts'
import { fromMinorUnits, toMinorExact, toMinorUnits } from '../../../_shared/money/minorUnits.ts'
import { countWaiting, countedOfGroup, findDuplicatePayments, positions, receivedUnlisted } from '../../../_shared/money/position.ts'
import { confirmWords, heldWhy, notListedSentence, positionSums, positionWords, holdWords, saysTheySent, shareNoteWords, type LookAlike, type PositionWordsInput, type Waiting } from '../../../_shared/money/positionWords.ts'
import type { ExpenseWithDetails, Settlement } from '../../../_shared/money/balanceTypes.ts'
import { snapshotGate, type SnapshotData } from '../../../_shared/todos/snapshot.ts'
import { S, dateWords, failed, loadData, moneyExact, nameOf, personName, readTool, settlementStatusWords, z } from './shared.ts'
import { wrap } from './questions.ts'
import { boundedResult } from './budget.ts'
import { TOOL_RESULT_BUDGET_CHARS } from '../../toolBudget.ts'

export interface MoneyComputation {
  data: SnapshotData
  base: string
  ledgerIds: string[]
  /** The ledger alone: expenses, received payments, money carried over. */
  result: BalanceComputationResult
  /** Where each person stands, waiting payments counted (minor units; below zero = owes). */
  position: Map<string, number>
}

export function computeMoney(data: SnapshotData): MoneyComputation {
  const base = data.trip.base_currency
  const ledgerIds = withMoneyParticipants(
    data.participants.map((p) => p.user_id),
    data.expenses,
    countWaiting(data.settlements, base),
    base,
    data.carryovers
  )
  const raw = computeBalances(data.expenses, data.settlements, ledgerIds, base, data.carryovers)
  // Frozen trip: a few pence of old rounding is "settled", never "owes £0.02" (see settleFrozenDrift).
  const result = data.trip.settlement_snapshot != null ? { ...raw, balances: settleFrozenDrift(raw.balances, data.expenses, data.settlements, base) } : raw
  const position = positions({ expenses: data.expenses, settlements: data.settlements, participantIds: ledgerIds, baseCurrency: base, carryovers: data.carryovers, frozen: data.trip.settlement_snapshot != null })
  return { data, base, ledgerIds, result, position }
}

// ---------------------------------------------------------------------------
// Per-person breakdown (port of computePairwiseBreakdown, moneyPosition.ts)
// ---------------------------------------------------------------------------

/** For each other person: minor units they owe ME (negative = I owe them). Same rules as the Money header's expander. */
export function pairwiseBreakdown(
  expenses: ExpenseWithDetails[],
  settlements: Settlement[],
  participantUserIds: string[],
  currentUserId: string,
  baseCurrency: string
): Array<{ userId: string; netMinor: number }> {
  const net = new Map<string, number>()
  for (const id of participantUserIds) if (id !== currentUserId) net.set(id, 0)

  for (const expense of expenses) {
    // The same per-expense shares the balances use (ledger rule), so the pairs add up to the headline exactly.
    const lines = expenseLedgerLines(expense, baseCurrency)
    if (!lines) continue
    for (const [userId, amountMinor] of lines.owed) {
      if (userId === expense.paid_by) continue
      if (expense.paid_by === currentUserId && net.has(userId)) net.set(userId, (net.get(userId) ?? 0) + amountMinor)
      else if (userId === currentUserId && net.has(expense.paid_by)) net.set(expense.paid_by, (net.get(expense.paid_by) ?? 0) - amountMinor)
    }
  }

  for (const s of settlements) {
    if (s.status === 'suggested' || s.status === 'marked_paid') continue
    if ((s.currency || baseCurrency) !== baseCurrency) continue // only base-currency payments count
    const amountMinor = toMinorExact(s.amount, baseCurrency)
    if (s.from_user_id === currentUserId && net.has(s.to_user_id)) net.set(s.to_user_id, (net.get(s.to_user_id) ?? 0) + amountMinor)
    else if (s.to_user_id === currentUserId && net.has(s.from_user_id)) net.set(s.from_user_id, (net.get(s.from_user_id) ?? 0) - amountMinor)
  }

  return Array.from(net.entries())
    .filter(([, m]) => Math.abs(m) >= BALANCE_EPSILON_MINOR)
    .map(([userId, netMinor]) => ({ userId, netMinor }))
    .sort((a, b) => Math.abs(b.netMinor) - Math.abs(a.netMinor))
}

// ---------------------------------------------------------------------------
// Headline (compact port of explainMoneyPosition's headline rules)
// ---------------------------------------------------------------------------

export type HeadlineKind = 'owe' | 'owed' | 'settled' | 'sent_waiting' | 'confirm_receipt' | 'overpaid'

export interface MyMoneyHeadline {
  kind: HeadlineKind
  /** Major units in the headline. */
  amount: number
  text: string
  /** Why the figure is what it is, what to do next, and for a payment waiting for this person what each answer would leave: one paragraph, or null. */
  note: string | null
  ledgerKind: 'owe' | 'owed' | 'settled'
  ledgerAmount: number
  paid: number
  share: number
  sentConfirmed: number
  receivedConfirmed: number
  sentWaiting: number
  receivedWaiting: number
  waitingFor: string[]
  /** `countingSentence`, where the figure counts money they have not confirmed. */
  check: string | null
  /** Frozen: money sent to them after the list was made, which no listed amount counts. */
  unlisted: string | null
  /** Marked-paid money in another currency: not in any figure above (no exchange rate in the ledger). */
  excludedForeign: number
  /** What the words were made from: the rows of the sum use the same figures. */
  words: PositionWordsInput
}

/** First name; the full name only where two people on the trip share it. */
export function firstNames(roster: ToolCtx['roster']): (id: string) => string {
  const full = new Map(roster.map((p) => [p.userId, p.name?.trim() ?? '']))
  const first = (n: string) => n.split(/\s+/)[0] ?? ''
  return (id) => {
    const name = full.get(id)
    if (!name) return 'someone'
    const shared = [...full.values()].filter((n) => first(n).toLowerCase() === first(name).toLowerCase()).length > 1
    return shared ? name : first(name)
  }
}

/**
 * Where one person stands, in the app's own words: the figure is their position,
 * the status of a payment only changes the words beside it. Left out on purpose
 * (the full UI covers them): foreign-currency marked-paid money (counted in
 * `excludedForeign`) and the frozen "balances changed" warning.
 */
export function myMoneyHeadline(m: MoneyComputation, ctx: Pick<ToolCtx, 'userId' | 'roster'>): MyMoneyHeadline {
  const { base, result, data } = m
  const major = (minor: number) => fromMinorUnits(minor, base)
  const nameFor = firstNames(ctx.roster)
  const mine = result.balances.find((b) => b.userId === ctx.userId)
  const net = mine?.netBalanceMinor ?? 0
  const { youOwe, owedToYou } = splitOwedAmounts(net, base)
  const ledgerKind: 'owe' | 'owed' | 'settled' = !mine || mine.isBalanced ? 'settled' : net > 0 ? 'owed' : 'owe'
  const ledgerAmount = ledgerKind === 'owed' ? owedToYou : ledgerKind === 'owe' ? youOwe : 0
  const position = m.position.get(ctx.userId) ?? 0

  const inBase = (s: Settlement) => (s.currency || base) === base
  // the waiting payments the figure counts (a look-alike pair once)
  const counted = new Set(countWaiting(data.settlements, base).filter((s, i) => s.status !== data.settlements[i].status).map((s) => s.id))
  const sentRows = data.settlements.filter((s) => s.from_user_id === ctx.userId && counted.has(s.id))
  const receivedRows = data.settlements.filter((s) => s.to_user_id === ctx.userId && counted.has(s.id))
  const sum = (list: Settlement[]) => list.reduce((acc, s) => acc + toMinorUnits(s.amount, base), 0)

  const usable = partitionCarryovers(data.carryovers, base, m.ledgerIds).usable
  const carryCredit = usable.filter((c) => c.to_user_id === ctx.userId).reduce((a, c) => a + toMinorUnits(c.amount, base), 0)
  const carryDebt = usable.filter((c) => c.from_user_id === ctx.userId).reduce((a, c) => a + toMinorUnits(c.amount, base), 0)

  const waiting: Waiting[] = [...sentRows, ...receivedRows].map((s) => {
    const sent = s.from_user_id === ctx.userId
    const personId = sent ? s.to_user_id : s.from_user_id
    return { direction: sent ? 'sent' : 'received', personId, name: nameFor(personId), minor: toMinorUnits(s.amount, base), disputed: !!s.receipt_disputed_at }
  })
  const lookAlikes: LookAlike[] = findDuplicatePayments(data.settlements, base)
    .filter((g) => (g.from === ctx.userId || g.to === ctx.userId) && g.currency === base && g.rows.some((r) => r.status === 'marked_paid'))
    .map((g) => ({
      direction: g.from === ctx.userId ? 'sent' : 'received',
      name: nameFor(g.from === ctx.userId ? g.to : g.from),
      minor: toMinorUnits(g.amount, base),
      count: g.rows.length,
      counted: countedOfGroup(g),
    }))
  // without the waiting payments, so that what is printed adds up to the figure
  const ledgerMinor = position - sum(sentRows) + sum(receivedRows)
  const words: PositionWordsInput = { currency: base, ledgerMinor, positionMinor: position, waiting, lookAlikes, held: snapshotGate(data, ctx.userId).kind === 'held' }
  const said = positionWords(words)
  // frozen: money that came after the list was made is in no listed amount (review 166 M1)
  const later = frozen(data) && !words.held ? receivedUnlisted(data.settlements, ctx.userId, base) : []
  const listedPayees = data.settlements.filter((s) => s.from_user_id === ctx.userId && s.status === 'suggested').map((s) => s.to_user_id)
  const youPay = listedPayees.length > 0 && snapshotGate(data, ctx.userId).kind === 'pay'
  const unlisted = later.length > 0 ? notListedSentence(later.map((s) => ({ personId: s.from_user_id, name: nameFor(s.from_user_id), minor: toMinorUnits(s.amount, base) })), base, youPay) : null

  // The one payment waiting for this person has its own card in the app: what each answer to it would leave (M20 to M24).
  const only = waiting.length === 1 && lookAlikes.length === 0 && waiting[0]!.direction === 'received' && !waiting[0]!.disputed ? waiting[0]! : null
  const card = only
    ? confirmWords({ sender: only.name, currency: base, paymentMinor: only.minor, beforeMinor: position + only.minor, nowMinor: position, expectedNothing: false, canDispute: true }).outcome
    : null

  const kind: HeadlineKind =
    position > 0 && ledgerMinor <= 0 && sentRows.length > 0 ? 'overpaid'
    : position < 0 ? 'owe'
    : position > 0 ? 'owed'
    : sentRows.length > 0 ? 'sent_waiting'
    : receivedRows.length > 0 ? 'confirm_receipt'
    : 'settled'
  const amount = major(kind === 'sent_waiting' ? sum(sentRows) : kind === 'confirm_receipt' ? sum(receivedRows) : Math.abs(position))

  return {
    kind,
    amount,
    text: said.headline,
    note: [said.check, unlisted, said.why, said.next, card].filter(Boolean).join(' ') || null,
    ledgerKind,
    ledgerAmount,
    paid: major(mine?.totalPaidMinor ?? 0),
    share: major(mine?.totalOwedMinor ?? 0),
    sentConfirmed: major((mine?.settlementsPaidMinor ?? 0) - carryCredit),
    receivedConfirmed: major((mine?.settlementsReceivedMinor ?? 0) - carryDebt),
    sentWaiting: major(sum(sentRows)),
    receivedWaiting: major(sum(receivedRows)),
    check: said.check ?? null,
    unlisted,
    waitingFor: sentRows.map((s) => nameFor(s.to_user_id)),
    excludedForeign: data.settlements.filter((s) => s.status === 'marked_paid' && !inBase(s) && (s.from_user_id === ctx.userId || s.to_user_id === ctx.userId)).length,
    words,
  }
}

/**
 * What to say to somebody who owes only because of money not yet confirmed (`heldPayers`): the app offers them no way to pay, so the assistant tells
 * nobody to. Null for everybody else. The first sentence is the one the app's confirm card prints.
 */
export function heldSentence(m: MoneyComputation, userId: string): string | null {
  if (snapshotGate(m.data, userId).kind !== 'held') return null
  const mine = m.data.settlements.filter((s) => s.to_user_id === userId && s.status === 'marked_paid')
  return heldWhy(mine.length, mine.every((s) => !!s.receipt_disputed_at))
}

/** What to say to somebody whose ask is on hold (`payGate`): whose payments are being looked at and who sorts that out. Null for everybody else. */
export function holdSentence(m: MoneyComputation, userId: string, roster: ToolCtx['roster']): string | null {
  const gate = snapshotGate(m.data, userId)
  return gate.kind === 'onHold' ? holdWords(gate.hold, userId, userId, firstNames(roster)) : null
}

/** A listed payment whose payer is held or on hold is not asked for yet: its state says so instead of "to pay". */
const NOT_YET = 'nothing to pay until a payment is confirmed'
const ON_HOLD_STATE = 'waiting while payments that look the same are checked'
function stateWords(s: Settlement, data: SnapshotData): string {
  if (s.status !== 'suggested') return settlementStatusWords(s.status)
  const gate = snapshotGate(data, s.from_user_id)
  return gate.kind === 'held' ? NOT_YET : gate.kind === 'onHold' ? ON_HOLD_STATE : settlementStatusWords(s.status)
}

/** The names of the trips money was carried to or from, as far as this person may read them. */
async function tripNames(ctx: ToolCtx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { data } = await ctx.client.from('trips').select('id, name').in('id', ids)
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map((t) => [t.id, t.name]))
}

/** "How this adds up", as the app prints it: one sum, or two when something is waiting. */
async function sumLines(ctx: ToolCtx, m: MoneyComputation, h: MyMoneyHeadline): Promise<string[]> {
  const { base, data } = m
  const nameFor = firstNames(ctx.roster)
  const mine = m.result.balances.find((b) => b.userId === ctx.userId)
  const usable = partitionCarryovers(data.carryovers, base, m.ledgerIds).usable.filter((c) => c.from_user_id === ctx.userId || c.to_user_id === ctx.userId)
  const tripOf = (c: (typeof usable)[number]) => (c as { movedTo?: string }).movedTo ?? (c as { source_trip_id?: string }).source_trip_id ?? ''
  const names = await tripNames(ctx, [...new Set(usable.map(tripOf).filter(Boolean))])
  const items = m.result.unclaimedReceipts.filter((r) => r.paidBy === ctx.userId).reduce((a, r) => a + r.unclaimedMinor, 0)
  const sections = positionSums({
    ...h.words,
    paidMinor: mine?.totalPaidMinor ?? 0,
    shareMinor: mine?.totalOwedMinor ?? 0,
    paidBackMinor: toMinorUnits(h.sentConfirmed, base),
    receivedBackMinor: toMinorUnits(h.receivedConfirmed, base),
    shareNote: items > 0 ? shareNoteWords(base, items, mine?.pendingUnclaimedMinor ?? 0) : undefined,
    carried: usable.map((c, i) => ({
      id: String(i),
      trip: names.get(tripOf(c)) ?? 'another trip',
      person: nameFor(c.from_user_id === ctx.userId ? c.to_user_id : c.from_user_id),
      minor: (c.from_user_id === ctx.userId ? -1 : 1) * toMinorUnits(c.amount, base),
      moved: !!(c as { movedTo?: string }).movedTo,
    })),
  })
  return sections.flatMap((section) => [
    ...(section.heading ? [section.heading] : []),
    ...section.rows.map((r) => `${r.sign ? `${r.sign} ` : ''}${r.label}: ${r.amount}${r.note ? ` (${r.note})` : ''}`),
  ])
}

/** Short plain-words money line for the per-turn digest, e.g. "You owe £12.50 overall". null on any failure. Never throws. */
export async function computeMyMoneyLine(ctx: ToolCtx): Promise<string | null> {
  try {
    const data = await loadData(ctx)
    if (!data) return null
    const m = computeMoney(data)
    const h = myMoneyHeadline(m, ctx)
    const line = h.kind === 'owe' || h.kind === 'owed' ? `${h.text} overall` : h.text
    const held = heldSentence(m, ctx.userId) ?? holdSentence(m, ctx.userId, ctx.roster)
    const also = held ?? ([h.check, h.unlisted].filter(Boolean).join(' ') || null)
    return also ? `${line}. ${also}` : line
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Shared bits of money output
// ---------------------------------------------------------------------------

const FROZEN_NOTE = "Balances are frozen: nobody can add or change an expense, and who pays whom is listed in Settle up. A listed payment isn't paid until the payer says they sent it and the other person confirms."

function frozen(data: SnapshotData): boolean {
  return data.trip.settlement_snapshot != null
}

function unclaimedNotes(m: MoneyComputation, onlyPaidBy?: string): Array<Record<string, unknown>> {
  return m.result.unclaimedReceipts
    .filter((r) => !onlyPaidBy || r.paidBy === onlyPaidBy)
    .map((r) => ({
      receipt: wrap(r.description),
      unclaimed: moneyExact(fromMinorUnits(r.unclaimedOwnMinor, r.currency), r.currency),
      note: "Nobody has picked this yet. Until it's shared it counts as the payer's own share.",
    }))
}

// ---------------------------------------------------------------------------
// get_my_money
// ---------------------------------------------------------------------------

export const getMyMoneyTool: ToolModule = readTool({
  name: 'get_my_money',
  description:
    'What the signed-in person owes or is owed on this trip: the same headline as the Money page ("You owe £12.50", "£5.00 sent to Sam, not confirmed yet", "All square"), how it adds up (paid, share, payments sent and received), who they owe or are owed by, payments not confirmed yet, and receipts they paid for that nobody has claimed. Payments marked as sent count in the figure at once, in both directions, even before the receiver confirms (or when they say it has not arrived). Suggested payments are not paid and are not counted.',
  statusLabel: 'Checking your money…',
  access: 'money',
  inputSchema: S.object({}),
  schema: z.object({}).passthrough(),
  run: async (_args, ctx) => {
    const data = await loadData(ctx)
    if (!data) return failed()
    const m = computeMoney(data)
    const h = myMoneyHeadline(m, ctx)
    const base = m.base
    const money = (v: number) => moneyExact(v, base)
    const rows = await sumLines(ctx, m, h)
    const iAmHeld = snapshotGate(data, ctx.userId).kind === 'held'
    const notYet = heldSentence(m, ctx.userId)
    const onHold = holdSentence(m, ctx.userId, ctx.roster)
    // Frozen and square (a few pence of old rounding): pair figures within the same tolerance are not listed.
    const pairTolerance = frozen(data) && h.kind === 'settled' ? frozenDriftToleranceMinor(data.expenses, ctx.userId, base) : 0
    const perPerson = pairwiseBreakdown(data.expenses, mergeSettlements({ ...data, settlements: countWaiting(data.settlements, base) }, m), m.ledgerIds, ctx.userId, base).filter((p) => Math.abs(p.netMinor) > pairTolerance).map((p) => {
      const amount = money(fromMinorUnits(Math.abs(p.netMinor), base))
      const name = personName(ctx, p.userId)
      if (p.netMinor > 0) return `${name} owes you ${amount}`
      return iAmHeld ? `${amount} would go back to ${name}` : `You owe ${name} ${amount}`
    })
    const waiting = data.settlements
      .filter((s) => (s.from_user_id === ctx.userId || s.to_user_id === ctx.userId) && s.status !== 'confirmed')
      .map((s) => ({
        payment: s.from_user_id === ctx.userId ? `You to ${personName(ctx, s.to_user_id)}` : `${personName(ctx, s.from_user_id)} to you`,
        amount: moneyExact(s.amount, s.currency || base),
        state: stateWords(s, data),
        ...(s.status === 'marked_paid' && s.receipt_disputed_at ? { note: `${firstNames(ctx.roster)(s.to_user_id)} says it hasn't arrived.` } : {}),
      }))
    // Headline and the "how it adds up" lines are never cut; the lists after them are listed row by row within the budget.
    return {
      content: boundedResult(
        {
          headline: h.text,
          ...(h.note ? { also: h.note } : {}),
          ...(notYet ? { nothing_to_pay_yet: `${notYet} Do not tell them to pay or how to pay.` } : {}),
          ...(onHold ? { hold_off: `${onHold} Do not tell them to pay or how to pay.` } : {}),
          currency: base,
          how_it_adds_up: rows,
          ...(h.excludedForeign > 0 ? { not_counted: `${h.excludedForeign} payment(s) in another currency are not included in these figures.` } : {}),
          ...(m.result.expensesMissingRate.length > 0 ? { warning: `${m.result.expensesMissingRate.length} expense(s) have no exchange rate yet and are left out of the figures.` } : {}),
          ...(frozen(data) ? { frozen: FROZEN_NOTE } : {}),
        },
        [
          { key: 'payments', rows: waiting, truncatedKey: 'payments_truncated', noun: 'payments', share: 0.4 },
          { key: 'per_person', rows: perPerson, truncatedKey: 'per_person_truncated', noun: 'people', share: 0.7 },
          { key: 'unclaimed_receipts_you_paid_for', rows: unclaimedNotes(m, ctx.userId), truncatedKey: 'unclaimed_truncated', noun: 'receipts', rest: 'open each receipt with get_receipt' },
        ]
      ),
    }
  },
})

export function mergeSettlements(data: SnapshotData, m: MoneyComputation): Settlement[] {
  const { usable } = partitionCarryovers(data.carryovers, m.base, m.ledgerIds)
  return usable.length > 0 ? [...data.settlements, ...carryoversToPseudoSettlements(usable)] : data.settlements
}

// ---------------------------------------------------------------------------
// get_balances (group view = Settle up)
// ---------------------------------------------------------------------------

export const getBalancesTool: ToolModule = readTool({
  name: 'get_balances',
  description:
    'Everyone\'s balance on this trip: the same numbers as the Settle up page. For each person what they paid, their share, payments sent and received, and whether they owe money or are owed. Payments sent and not confirmed yet are counted in a balance, in both directions; payments that are only suggested are not. Also lists receipts nobody has claimed yet (counted as the payer\'s own share until shared).',
  statusLabel: 'Checking who owes what…',
  access: 'money',
  inputSchema: S.object({}),
  schema: z.object({}).passthrough(),
  run: async (_args, ctx) => {
    const data = await loadData(ctx)
    if (!data) return failed()
    const m = computeMoney(data)
    const base = m.base
    const money = (v: number) => moneyExact(v, base)
    // the waiting payments each balance already counts, shown beside it
    const counted = countWaiting(data.settlements, base).filter((s, i) => s.status !== data.settlements[i].status)
    const waitingSum = (id: string, side: 'from_user_id' | 'to_user_id') => counted.filter((s) => s[side] === id).reduce((a, s) => a + toMinorExact(s.amount, base), 0)
    const stands = (id: string) => m.position.get(id) ?? 0
    const held = new Set(m.result.balances.filter((b) => snapshotGate(data, b.userId).kind === 'held').map((b) => b.userId))
    // a held person is worded as their own screen words it, never as owing
    const nameFor = firstNames(ctx.roster)
    const mineNow = myMoneyHeadline(m, ctx)
    const myCheck = [mineNow.check, mineNow.unlisted].filter(Boolean).join(' ')
    const heldBalance = (id: string) => {
      const received = counted.filter((s) => s.to_user_id === id).map((s) => ({ personId: s.from_user_id, name: s.from_user_id === ctx.userId ? 'you' : nameFor(s.from_user_id), minor: toMinorExact(s.amount, base) }))
      return saysTheySent(received, base, id === ctx.userId ? 'you' : nameFor(id))
    }
    const fullBalances = [...m.result.balances]
      .sort((a, b) => stands(b.userId) - stands(a.userId))
      .map((b) => {
        const at = stands(b.userId)
        const net = fromMinorUnits(Math.abs(at), base)
        const sentWaiting = waitingSum(b.userId, 'from_user_id')
        const toThemWaiting = waitingSum(b.userId, 'to_user_id')
        const left = !data.participants.some((p) => p.user_id === b.userId)
        return {
          person: nameOf(ctx, b.userId),
          ...(left ? { left_the_trip: true } : {}),
          paid: money(fromMinorUnits(b.totalPaidMinor, base)),
          share: money(fromMinorUnits(b.totalOwedMinor, base)),
          payments_sent: money(fromMinorUnits(b.settlementsPaidMinor, base)),
          payments_received: money(fromMinorUnits(b.settlementsReceivedMinor, base)),
          ...(sentWaiting > 0 ? { sent_waiting: money(fromMinorUnits(sentWaiting, base)) } : {}),
          ...(toThemWaiting > 0 ? { sent_to_them_waiting: money(fromMinorUnits(toThemWaiting, base)) } : {}),
          ...(held.has(b.userId) ? { nothing_to_pay_yet: true } : {}),
          ...(snapshotGate(data, b.userId).kind === 'onHold' ? { on_hold: ON_HOLD_STATE } : {}),
          ...(b.userId === ctx.userId && myCheck ? { note: myCheck } : {}),
          balance: held.has(b.userId) ? heldBalance(b.userId) : at === 0 ? 'All square' : at > 0 ? `Is owed ${money(net)}` : `Owes ${money(net)}`,
        }
      })
    // Everyone's balance is the point of this tool: on a big trip the rows are written compactly (name and balance only)
    // rather than cut; paid / share / payments per person are then left out, and the answer says so.
    const compact = JSON.stringify(fullBalances).length > TOOL_RESULT_BUDGET_CHARS * 0.5
    const balances: unknown[] = compact ? fullBalances.map((b) => `${b.person}${b.left_the_trip ? ' (left the trip)' : ''}: ${b.balance}${b.nothing_to_pay_yet ? ` (${NOT_YET})` : ''}${b.on_hold ? ` (${b.on_hold})` : ''}`) : fullBalances
    const payments = [...data.settlements]
      // Payments still open first (a suggested or unconfirmed one matters more than a confirmed one when space runs out).
      .sort((x, y) => Number(x.status === 'confirmed') - Number(y.status === 'confirmed'))
      .map((s) => ({
      from: personName(ctx, s.from_user_id),
      to: personName(ctx, s.to_user_id),
      amount: moneyExact(s.amount, s.currency || base),
      state: stateWords(s, data),
      ...(s.settled_at && s.status === 'confirmed' ? { on: dateWords(s.settled_at.slice(0, 10)) } : {}),
    }))
    return {
      content: boundedResult(
        {
          currency: base,
          group_total_spent: money(fromMinorUnits(m.result.groupTotalMinor, base)),
          ...(compact ? { detail_omitted: `With ${balances.length} people only each balance is listed (not what each paid, their share or their payments). get_my_money has the breakdown for the signed-in person.` } : {}),
          ...(m.result.expensesMissingRate.length > 0 ? { warning: `${m.result.expensesMissingRate.length} expense(s) have no exchange rate yet and are left out of these numbers.` } : {}),
          ...(frozen(data) ? { frozen: FROZEN_NOTE } : {}),
        },
        [
          { key: 'balances', rows: balances, truncatedKey: 'balances_truncated', noun: 'balances', share: 0.8 },
          { key: 'payments', rows: payments, truncatedKey: 'payments_truncated', noun: 'payments', share: 0.7 },
          { key: 'unclaimed_receipts', rows: unclaimedNotes(m), truncatedKey: 'unclaimed_truncated', noun: 'receipts', rest: 'open each receipt with get_receipt' },
        ]
      ),
    }
  },
})
