/** Card for "I paid Sam £40" / "Sam paid me": the Record a payment sheet's rules, wording and write. */
import { computeBalances, withMoneyParticipants } from '../../expenses/lib/balances'
import { recordHint, recordPaymentErrorMessage } from '../../expenses/settle-up/recordPaymentLogic'
import { invalidateAfterPaymentChange, overDebtFigures } from '../../../lib/queries/useRecordPayment'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money'
import { todayLocal } from '../../../lib/time/tripToday'
import type { RecordPaymentParams } from '../lib/payload'
import type { ActionModule, LiveData } from './types'
import { formatDay, isDay, isInt, isNonEmptyStr, isStrOrNull, money, personName } from './common'

const FROZEN = 'Balances are frozen, so the payments are the ones listed on Settle up.'
export const ALREADY_RECORDED = 'That payment is already recorded, so nothing new was added.'
const p = (a: { params: Record<string, unknown> }) => a.params as unknown as RecordPaymentParams

const parties = (params: RecordPaymentParams, me: string) =>
  params.direction === 'i_paid' ? { from: me, to: params.other_user_id } : { from: params.other_user_id, to: me }

/** What the payer owes now, as record_payment works it out: the balances less payments already waiting for confirmation. */
function owesMinor(live: LiveData, from: string): number | null {
  if (!live.money) return null
  const { expenses, settlements, carryovers } = live.money
  const base = live.baseCurrency
  const ids = withMoneyParticipants(live.roster.map((r) => r.user_id), expenses, settlements, base, carryovers)
  const net = computeBalances(expenses, settlements, ids, base, carryovers).balances.find((b) => b.userId === from)?.netBalanceMinor ?? 0
  let pending = 0
  for (const s of settlements) {
    if (s.status !== 'marked_paid' || (s.currency || base) !== base) continue
    if (s.from_user_id === from) pending += toMinorUnits(s.amount, base)
    else if (s.to_user_id === from) pending -= toMinorUnits(s.amount, base)
  }
  return Math.max(0, -(net + pending))
}

export const recordPaymentModule: ActionModule = {
  undoInReview: true,

  validate(x) {
    return (
      (x.direction === 'i_paid' || x.direction === 'they_paid') &&
      isNonEmptyStr(x.other_user_id) &&
      isInt(x.amount_minor) &&
      x.amount_minor > 0 &&
      isNonEmptyStr(x.currency) &&
      isDay(x.paid_on) &&
      isStrOrNull(x.method) &&
      isStrOrNull(x.note) &&
      isNonEmptyStr(x.client_id)
    )
  },

  view(action, live) {
    const params = p(action)
    const name = personName(live, params.other_user_id)
    const amount = money(params.amount_minor, params.currency)
    const line = params.direction === 'i_paid' ? `Record that you paid ${name} ${amount}` : `Record that ${name} paid you ${amount}`
    return {
      icon: 'swap',
      title: 'Record a payment',
      rows: [
        { label: 'Payment', value: params.direction === 'i_paid' ? `You paid ${name}` : `${name} paid you` },
        { label: 'Amount', value: amount },
        { label: 'Paid on', value: formatDay(params.paid_on, live.now) },
        ...(params.method ? [{ label: 'How', value: params.method }] : []),
        ...(params.note ? [{ label: 'Note', value: params.note, quoted: true, field: 'note' }] : []),
      ],
      line,
      confirmLabel: 'Record payment',
      notes: [recordHint(params.direction === 'i_paid' ? 'i_paid' : 'they_paid', name), 'This only records it. No money moves.'],
    }
  },

  recheck(action, live) {
    const params = p(action)
    if (live.frozen) return FROZEN
    if (params.currency !== live.baseCurrency) return 'The trip’s currency has changed.'
    const me = live.roster.find((r) => r.user_id === live.userId)
    if (!me?.active) return 'You’re no longer on this trip.'
    if (!live.roster.some((r) => r.user_id === params.other_user_id)) return 'That person is no longer on this trip.'
    if (params.paid_on > todayLocal(live.now ?? new Date())) return 'That day hasn’t happened yet.'
    if (!live.money) return null
    const { from, to } = parties(params, live.userId)
    // The same money put on record since this card was made (by another card, or on Settle up).
    const seen = action.basis.seen_payment_ids
    const since =
      Array.isArray(seen) &&
      live.money.settlements.some(
        (s) => !seen.includes(s.id) && s.from_user_id === from && s.to_user_id === to && (s.currency || live.baseCurrency) === params.currency && toMinorUnits(s.amount, params.currency) === params.amount_minor
      )
    if (since) return ALREADY_RECORDED
    const waiting = live.money.settlements.some(
      (s) => s.status === 'marked_paid' && s.from_user_id === from && s.to_user_id === to && (params.direction === 'they_paid' || toMinorUnits(s.amount, params.currency) === params.amount_minor)
    )
    if (waiting) return 'That payment is already recorded and waiting to be confirmed.'
    const owes = owesMinor(live, from) ?? 0
    if (params.amount_minor > owes + Math.ceil(owes / 10)) return `That is now more than is owed (${money(owes, params.currency)}). Record it on Settle up if it is right.`
    return null
  },

  async execute(action, ctx) {
    const params = p(action)
    let res
    try {
      res = await ctx.deps.recordPayment(ctx.queryClient, {
        tripId: ctx.tripId,
        toUserId: params.direction === 'i_paid' ? params.other_user_id : ctx.userId,
        fromUserId: params.direction === 'i_paid' ? null : params.other_user_id,
        amountMajor: fromMinorUnits(params.amount_minor, params.currency),
        note: params.note,
        method: params.method,
        paidOn: params.paid_on,
        clientId: params.client_id,
      })
    } catch (err) {
      // The database's refusal in the sheet's own words.
      const message = overDebtFigures(err) ? 'That is more than is owed now. Record it on Settle up if it is right.' : recordPaymentErrorMessage(err)
      throw Object.assign(new Error(message), { cause: err })
    }
    // replayed: the database already had this payment (the other card for it got there first), so nothing was written now.
    if (res.replayed) return { result: { settlement_id: res.id, status: res.status, replayed: true }, doneText: ALREADY_RECORDED }
    const other = res.possible_duplicate?.recorded_by_name
    return { result: { settlement_id: res.id, status: res.status }, doneText: other ? `Payment recorded. ${other} already recorded this payment: if it is the same one, undo this one.` : 'Payment recorded.' }
  },

  undoBlocked(action, live) {
    const params = p(action)
    const id = action.result?.settlement_id
    if (typeof id !== 'string' || action.result?.replayed === true) return 'Nothing to undo.'
    if (live.frozen) return FROZEN
    if (!live.money) return null
    const s = live.money.settlements.find((x) => x.id === id)
    if (!s) return 'That payment has already been removed.'
    if (params.direction === 'i_paid' && s.status !== 'marked_paid') return 'It has been confirmed since, so it stays.'
    return null
  },

  async undo(action, ctx) {
    const id = action.result?.settlement_id
    if (typeof id !== 'string') throw new Error('Nothing to undo.')
    await ctx.deps.removeRecordedPayment(id)
  },

  invalidate(ctx) {
    invalidateAfterPaymentChange(ctx.queryClient, ctx.tripId)
  },
}
