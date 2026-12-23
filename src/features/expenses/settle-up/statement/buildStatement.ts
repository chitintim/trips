/**
 * A per-person statement, built ONLY on the shared ledger (balances.ts / lib/money): what the person paid, their share of each expense,
 * the payments that count, and the net. The net equals computeBalances' figure for that person to the minor unit (`matchesBalance`).
 * Integer minor units throughout.
 */
import {
  carryoversToPseudoSettlements,
  computeBalances,
  expenseLedgerLines,
  partitionCarryovers,
  settleFrozenDrift,
  withMoneyParticipants,
} from '../../lib/balances'
import { toMinorExact } from '../../../../lib/money/ledger'
import type { ExpenseWithDetails } from '../../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../../lib/queries/useSettlements'

export interface StatementExpenseLine {
  expenseId: string
  date: string
  description: string
  paidById: string
  paidByName: string
  /** What this person paid (base minor): the whole expense if they paid it, else 0. */
  paidMinor: number
  /** This person's share of it (base minor). */
  shareMinor: number
  /** Set for an expense in another currency: the whole expense as paid, the rate, and what it came to (base minor). */
  converted?: { amount: number; currency: string; rate: number; baseMinor: number }
}

export interface StatementMissingRateLine {
  expenseId: string
  date: string
  description: string
  currency: string
}

export interface StatementPaymentLine {
  id: string
  date: string
  direction: 'sent' | 'received'
  otherId: string
  otherName: string
  amountMinor: number
  /** 'carryover' = a debt folded in from an earlier trip. */
  kind: 'payment' | 'carryover'
  note: string | null
}

export interface StatementPendingPayment {
  id: string
  date: string
  direction: 'sent' | 'received'
  otherId: string
  otherName: string
  amountMinor: number
  currency: string
}

export interface Statement {
  userId: string
  currency: string
  expenses: StatementExpenseLine[]
  missingRate: StatementMissingRateLine[]
  /** Confirmed payments (and usable carryovers): these are in the net. */
  payments: StatementPaymentLine[]
  /** Marked paid, not confirmed yet: listed, NOT in the net (balances count only confirmed payments). */
  waitingForConfirmation: StatementPendingPayment[]
  totalPaidMinor: number
  totalShareMinor: number
  paymentsSentMinor: number
  paymentsReceivedMinor: number
  /** paid - share + sent - received. Positive = owed money, negative = owes. */
  netMinor: number
  /** The figure to show as the headline: on a frozen trip a few pence of old rounding shows as settled. */
  headlineNetMinor: number
  matchesBalance: boolean
}

export interface BuildStatementInput {
  userId: string
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  carryovers?: SettlementCarryover[]
  participantIds: string[]
  baseCurrency: string
  nameOf: (userId: string) => string
  frozen?: boolean
}

export function buildStatement(input: BuildStatementInput): Statement {
  const { userId, expenses, settlements, baseCurrency, nameOf } = input
  const carryovers = input.carryovers ?? []
  const ids = withMoneyParticipants([...new Set([...input.participantIds, userId])], expenses, settlements, baseCurrency, carryovers)

  const lines: StatementExpenseLine[] = []
  const missingRate: StatementMissingRateLine[] = []
  let totalPaid = 0
  let totalShare = 0
  const sorted = [...expenses].sort((a, b) => (a.payment_date ?? '').localeCompare(b.payment_date ?? '') || a.id.localeCompare(b.id))
  for (const e of sorted) {
    const l = expenseLedgerLines(e, baseCurrency)
    if (!l) {
      missingRate.push({ expenseId: e.id, date: e.payment_date ?? '', description: e.description, currency: e.currency })
      continue
    }
    const paid = e.paid_by === userId ? l.totalBaseMinor : 0
    const share = l.owed.get(userId) ?? 0
    totalPaid += paid
    totalShare += share
    if (paid !== 0 || share !== 0) {
      const converted = e.currency !== baseCurrency && e.fx_rate != null ? { amount: Number(e.amount), currency: e.currency, rate: Number(e.fx_rate), baseMinor: l.totalBaseMinor } : undefined
      lines.push({ expenseId: e.id, date: e.payment_date ?? '', description: e.description, paidById: e.paid_by, paidByName: nameOf(e.paid_by), paidMinor: paid, shareMinor: share, ...(converted && { converted }) })
    }
  }

  const usable = partitionCarryovers(carryovers, baseCurrency, ids).usable
  const carry = new Set(usable.map((c) => `carryover:${c.id}`))
  const counted = (usable.length > 0 ? [...settlements, ...carryoversToPseudoSettlements(usable)] : settlements).filter(
    (s) => s.status !== 'suggested' && s.status !== 'marked_paid' && (s.currency || baseCurrency) === baseCurrency
  )
  const payments: StatementPaymentLine[] = []
  let sent = 0
  let received = 0
  for (const s of counted) {
    const amountMinor = toMinor(s.amount, baseCurrency)
    const base = { id: s.id, date: s.settled_at ?? s.created_at ?? '', amountMinor, kind: (carry.has(s.id) ? 'carryover' : 'payment') as 'payment' | 'carryover', note: s.notes ?? null }
    if (s.from_user_id === userId) {
      sent += amountMinor
      payments.push({ ...base, direction: 'sent', otherId: s.to_user_id, otherName: nameOf(s.to_user_id) })
    }
    if (s.to_user_id === userId) {
      received += amountMinor
      payments.push({ ...base, direction: 'received', otherId: s.from_user_id, otherName: nameOf(s.from_user_id) })
    }
  }
  payments.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

  const waiting: StatementPendingPayment[] = settlements
    .filter((s) => s.status === 'marked_paid' && (s.from_user_id === userId || s.to_user_id === userId))
    .map((s) => {
      const sentByMe = s.from_user_id === userId
      const otherId = sentByMe ? s.to_user_id : s.from_user_id
      return {
        id: s.id,
        date: s.settled_at ?? s.created_at ?? '',
        direction: sentByMe ? ('sent' as const) : ('received' as const),
        otherId,
        otherName: nameOf(otherId),
        amountMinor: toMinor(s.amount, s.currency || baseCurrency),
        currency: s.currency || baseCurrency,
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

  const netMinor = totalPaid - totalShare + sent - received
  const balances = computeBalances(expenses, settlements, ids, baseCurrency, carryovers).balances
  const mine = balances.find((b) => b.userId === userId)
  const matchesBalance = !!mine && mine.netBalanceMinor === netMinor && mine.totalPaidMinor === totalPaid && mine.totalOwedMinor === totalShare
  const shown = input.frozen ? settleFrozenDrift(balances, expenses, settlements, baseCurrency).find((b) => b.userId === userId) : mine

  return {
    userId,
    currency: baseCurrency,
    expenses: lines,
    missingRate,
    payments,
    waitingForConfirmation: waiting,
    totalPaidMinor: totalPaid,
    totalShareMinor: totalShare,
    paymentsSentMinor: sent,
    paymentsReceivedMinor: received,
    netMinor,
    headlineNetMinor: shown?.netBalanceMinor ?? netMinor,
    matchesBalance,
  }
}

const toMinor = (amount: number, currency: string): number => toMinorExact(amount, currency)
