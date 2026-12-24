/**
 * Money reads: get_my_money, get_balances, and the digest one-liner.
 *
 * Where a person stands comes from `positions` (_shared/money/position.ts, a
 * mirror of the client's), over the SAME id set Settle up uses: the ledger plus
 * the payments still waiting to be confirmed, in both directions (review 115
 * section 1). Suggested settlements are NOT paid. The ledger parts (paid,
 * share, received payments) come from `computeBalances`. The headline wording
 * follows review 115 section 1.2; see `myMoneyHeadline` for what is left out.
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
import { countWaiting, findDuplicatePayments, positions } from '../../../_shared/money/position.ts'
import type { ExpenseWithDetails, Settlement } from '../../../_shared/money/balanceTypes.ts'
import type { SnapshotData } from '../../../_shared/todos/snapshot.ts'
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
  /** Marked-paid money in another currency: not in any figure above (no exchange rate in the ledger). */
  excludedForeign: number
}

function nameList(names: string[]): string {
  const unique = [...new Set(names)]
  if (unique.length === 0) return 'them'
  if (unique.length === 1) return unique[0]
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} other${unique.length - 2 === 1 ? '' : 's'}`
}

/**
 * The headline for one person, by review 115 section 1.2: the figure is their
 * position, the status of a payment only changes the words beside it. Left out
 * on purpose (the full UI covers them): foreign-currency marked-paid money
 * (counted in `excludedForeign`) and the frozen "balances changed" warning.
 */
export function myMoneyHeadline(m: MoneyComputation, ctx: Pick<ToolCtx, 'userId' | 'roster'>): MyMoneyHeadline {
  const { base, result, data } = m
  const money = (v: number) => moneyExact(v, base)
  const major = (minor: number) => fromMinorUnits(minor, base)
  const nameFor = (id: string) => ctx.roster.find((p) => p.userId === id)?.name?.trim() || 'someone'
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
  const disputed = (list: Settlement[]) => list.filter((s) => !!s.receipt_disputed_at)
  const plain = (list: Settlement[]) => list.filter((s) => !s.receipt_disputed_at)
  const to = (list: Settlement[]) => nameList(list.map((s) => nameFor(s.to_user_id)))
  const from = (list: Settlement[]) => nameList(list.map((s) => nameFor(s.from_user_id)))
  const says = (list: Settlement[]) => (new Set(list.map((s) => s.from_user_id)).size > 1 ? 'say' : 'says')
  const paidYou = (list: Settlement[]) => `${from(list)} ${says(list)} they've paid you ${money(major(sum(list)))}`

  const sentWaiting = major(sum(sentRows))
  const receivedWaiting = major(sum(receivedRows))
  const excludedForeign = data.settlements.filter((s) => s.status === 'marked_paid' && !inBase(s) && (s.from_user_id === ctx.userId || s.to_user_id === ctx.userId)).length
  const waitingFor = sentRows.map((s) => nameFor(s.to_user_id))

  const usable = partitionCarryovers(data.carryovers, base, m.ledgerIds).usable
  const carryCredit = usable.filter((c) => c.to_user_id === ctx.userId).reduce((a, c) => a + toMinorUnits(c.amount, base), 0)
  const carryDebt = usable.filter((c) => c.from_user_id === ctx.userId).reduce((a, c) => a + toMinorUnits(c.amount, base), 0)
  const sentConfirmed = major((mine?.settlementsPaidMinor ?? 0) - carryCredit)
  const receivedConfirmed = major((mine?.settlementsReceivedMinor ?? 0) - carryDebt)

  const sentSentence = (list: Settlement[]) => `${money(major(sum(list)))} sent, waiting for ${to(list)} to confirm`
  // One sentence for every payment of mine that has not arrived, as the app says it (moneyEquation).
  const lost = disputed(sentRows)
  const notArrived = lost.length > 0 && `${to(lost)} ${new Set(lost.map((s) => s.to_user_id)).size > 1 ? 'say' : 'says'} ${money(major(sum(lost)))} hasn't arrived`
  const lookAlike = findDuplicatePayments(data.settlements, base)
    .filter((g) => (g.from === ctx.userId || g.to === ctx.userId) && g.currency === base && g.rows.some((r) => r.status === 'marked_paid'))
    .map((g) => `${g.rows.length === 2 ? 'Two' : g.rows.length} payments of ${money(g.amount)} ${g.from === ctx.userId ? `to ${nameFor(g.to)}` : `from ${nameFor(g.from)}`} look like the same one, so one is counted.`)
  // A part that does not end a sentence is set apart from the next with " · ".
  const join = (...parts: Array<string | false | null | undefined>) =>
    parts.filter((p): p is string => !!p).reduce<string | null>((out, p) => (out === null ? p : `${out}${out.endsWith('.') ? ' ' : ' · '}${p}`), null)

  let kind: HeadlineKind
  let amount: number
  let text: string
  let note: string | null
  if (position > 0 && net <= 0 && sentRows.length > 0) {
    kind = 'overpaid'
    amount = major(position)
    text = `You've sent ${money(amount)} more than you owe`
    note = join(plain(sentRows).length > 0 && sentSentence(plain(sentRows)), notArrived, ...lookAlike)
  } else if (position < 0) {
    kind = 'owe'
    amount = major(-position)
    text = `You owe ${money(amount)}`
    const theirs = plain(receivedRows)
    const flagged = disputed(receivedRows)
    note = join(
      plain(sentRows).length > 0 && sentSentence(plain(sentRows)),
      notArrived,
      theirs.length > 0 && `${paidYou(theirs)}, ${net >= 0 ? 'more than they owed' : 'and that is in this figure'}. Confirm it first.`,
      flagged.length > 0 && `This includes ${money(major(sum(flagged)))} you said hasn't arrived. Wait for ${from(flagged)} before you pay that part.`,
      ...lookAlike,
    )
  } else if (position > 0) {
    kind = 'owed'
    amount = major(position)
    text = `You're owed ${money(amount)}`
    const theirs = plain(receivedRows)
    const flagged = disputed(receivedRows)
    note = join(
      plain(sentRows).length > 0 && `${money(major(sum(plain(sentRows))))} of this is money you sent ${to(plain(sentRows))}, waiting for them to confirm`,
      notArrived,
      theirs.length > 0 && `${money(major(sum(theirs)))} more is waiting for you to confirm.`,
      flagged.length > 0 && `You said ${money(major(sum(flagged)))} from ${from(flagged)} hasn't arrived. It is still counted as sent.`,
      ...lookAlike,
    )
  } else if (sentRows.length > 0) {
    kind = 'sent_waiting'
    amount = sentWaiting
    text = sentSentence(sentRows)
    note = join(notArrived, receivedRows.length > 0 && `${paidYou(receivedRows)} — confirm receipt`, ...lookAlike)
  } else if (receivedRows.length > 0) {
    kind = 'confirm_receipt'
    amount = receivedWaiting
    text = `${paidYou(receivedRows)} — confirm receipt`
    note = join(...lookAlike)
  } else {
    kind = 'settled'
    amount = 0
    text = 'All square'
    note = join(...lookAlike)
  }

  return { kind, amount, text, note, ledgerKind, ledgerAmount, paid: major(mine?.totalPaidMinor ?? 0), share: major(mine?.totalOwedMinor ?? 0), sentConfirmed, receivedConfirmed, sentWaiting, receivedWaiting, waitingFor, excludedForeign }
}

/** Short plain-words money line for the per-turn digest, e.g. "You owe £12.50 overall". null on any failure. Never throws. */
export async function computeMyMoneyLine(ctx: ToolCtx): Promise<string | null> {
  try {
    const data = await loadData(ctx)
    if (!data) return null
    const h = myMoneyHeadline(computeMoney(data), ctx)
    if (h.kind === 'owe' || h.kind === 'owed') return `${h.text} overall`
    return h.text
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Shared bits of money output
// ---------------------------------------------------------------------------

const FROZEN_NOTE = 'Balances are frozen: expenses are locked and the payments to make have been suggested. Suggested payments are not paid until the payer marks them paid and the receiver confirms.'

function frozen(data: SnapshotData): boolean {
  return data.trip.settlement_snapshot != null
}

function unclaimedNotes(m: MoneyComputation, onlyPaidBy?: string): Array<Record<string, unknown>> {
  return m.result.unclaimedReceipts
    .filter((r) => !onlyPaidBy || r.paidBy === onlyPaidBy)
    .map((r) => ({
      receipt: wrap(r.description),
      unclaimed: moneyExact(fromMinorUnits(r.unclaimedOwnMinor, r.currency), r.currency),
      note: "Nobody has claimed this yet. Until it's shared it counts as the payer's own share.",
    }))
}

// ---------------------------------------------------------------------------
// get_my_money
// ---------------------------------------------------------------------------

export const getMyMoneyTool: ToolModule = readTool({
  name: 'get_my_money',
  description:
    'What the signed-in person owes or is owed on this trip: the same headline as the Money page ("You owe £12.50", "£5.00 sent, waiting for Sam to confirm", "All square"), how it adds up (paid, share, payments sent and received), who they owe or are owed by, payments waiting to be confirmed, and receipts they paid for that nobody has claimed. Payments marked as sent count in the figure at once, in both directions, even before the receiver confirms (or when they say it has not arrived). Suggested payments are not paid and are not counted.',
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
    const rows: string[] = []
    if (h.paid > 0 || h.share > 0 || h.sentConfirmed > 0 || h.receivedConfirmed > 0) {
      rows.push(`You paid for the group: ${money(h.paid)}`)
      rows.push(`Your share of everything: ${money(h.share)}`)
      if (h.sentConfirmed > 0) rows.push(`Payments you sent (confirmed): ${money(h.sentConfirmed)}`)
      if (h.receivedConfirmed > 0) rows.push(`Payments you received (confirmed): ${money(h.receivedConfirmed)}`)
    }
    if (h.sentWaiting > 0) rows.push(`Payments you sent, waiting to be confirmed (counted): ${money(h.sentWaiting)}`)
    if (h.receivedWaiting > 0) rows.push(`Payments sent to you, waiting for you to confirm (counted): ${money(h.receivedWaiting)}`)
    // Frozen and square (a few pence of old rounding): pair figures within the same tolerance are not listed.
    const pairTolerance = frozen(data) && h.kind === 'settled' ? frozenDriftToleranceMinor(data.expenses, ctx.userId, base) : 0
    const perPerson = pairwiseBreakdown(data.expenses, mergeSettlements({ ...data, settlements: countWaiting(data.settlements, base) }, m), m.ledgerIds, ctx.userId, base).filter((p) => Math.abs(p.netMinor) > pairTolerance).map((p) =>
      p.netMinor > 0 ? `${personName(ctx, p.userId)} owes you ${money(fromMinorUnits(p.netMinor, base))}` : `You owe ${personName(ctx, p.userId)} ${money(fromMinorUnits(-p.netMinor, base))}`
    )
    const waiting = data.settlements
      .filter((s) => (s.from_user_id === ctx.userId || s.to_user_id === ctx.userId) && s.status !== 'confirmed')
      .map((s) => ({
        payment: s.from_user_id === ctx.userId ? `You to ${personName(ctx, s.to_user_id)}` : `${personName(ctx, s.from_user_id)} to you`,
        amount: moneyExact(s.amount, s.currency || base),
        state: settlementStatusWords(s.status),
        ...(s.status === 'marked_paid' && s.receipt_disputed_at ? { note: 'The receiver says it has not arrived yet.' } : {}),
      }))
    // Headline and the "how it adds up" lines are never cut; the lists after them are listed row by row within the budget.
    return {
      content: boundedResult(
        {
          headline: h.text,
          ...(h.note ? { also: h.note } : {}),
          ...(findDuplicatePayments(data.settlements, base).some((g) => g.from === ctx.userId || g.to === ctx.userId) ? { counted_once: 'A payment that looks recorded twice is counted once.' } : {}),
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
    'Everyone\'s balance on this trip: the same numbers as the Settle up page. For each person what they paid, their share, payments sent and received, and whether they owe money or are owed. Payments marked as sent and waiting to be confirmed are counted in a balance, in both directions; payments that are only suggested are not. Also lists receipts nobody has claimed yet (counted as the payer\'s own share until shared).',
  statusLabel: 'Checking the balances…',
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
          balance: at === 0 ? 'All square' : at > 0 ? `Is owed ${money(net)}` : `Owes ${money(net)}`,
        }
      })
    // Everyone's balance is the point of this tool: on a big trip the rows are written compactly (name and balance only)
    // rather than cut; paid / share / payments per person are then left out, and the answer says so.
    const compact = JSON.stringify(fullBalances).length > TOOL_RESULT_BUDGET_CHARS * 0.5
    const balances: unknown[] = compact ? fullBalances.map((b) => `${b.person}${b.left_the_trip ? ' (left the trip)' : ''}: ${b.balance}`) : fullBalances
    const payments = [...data.settlements]
      // Payments still open first (a suggested or unconfirmed one matters more than a confirmed one when space runs out).
      .sort((x, y) => Number(x.status === 'confirmed') - Number(y.status === 'confirmed'))
      .map((s) => ({
      from: personName(ctx, s.from_user_id),
      to: personName(ctx, s.to_user_id),
      amount: moneyExact(s.amount, s.currency || base),
      state: settlementStatusWords(s.status),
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
