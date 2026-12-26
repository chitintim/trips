/** Card for "I paid Sam £40" / "Sam paid me": the Record a payment sheet's rules, wording and write. */
import { computeBalances, withMoneyParticipants } from '../../expenses/lib/balances'
import { payGate, UNKNOWN_PAY_GATE, type PayGate } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { heldAsk } from '../../expenses/lib/heldWords'
import { DELETED_REFUSAL, overDebtWarning, PAYMENT_CHECK_FAILED, recordHint, recordPaymentErrorMessage } from '../../expenses/settle-up/recordPaymentLogic'
import { duplicateOf, isOnRecord, overDebtFigures } from '../../../lib/queries/useRecordPayment'
import { refreshMoney } from '../../../lib/queries/refreshMoney'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money'
import { deletedPartyRefused } from '../../expenses/settle-up/recordRefusal'
import type { Settlement } from '../../../lib/queries/useSettlements'
import { todayLocal } from '../../../lib/time/tripToday'
import type { RecordPaymentParams } from '../lib/payload'
import type { ActionModule, ExecCtx, ExecOutcome, LiveData } from './types'
import { formatDay, isDay, isInt, isNonEmptyStr, isStrOrNull, money, personName } from './common'

const FROZEN = 'Balances are frozen, so the payments are the ones listed on Settle up.'
export const ALREADY_RECORDED = 'That payment is already recorded, so nothing new was added.'
export const CONFIRMED_EXISTING = 'Payment confirmed.'
/** "Record anyway" had been saved although its reply was lost: saying "nothing new" would be untrue. */
export const SECOND_SAVED = 'A second payment had already been saved, so two are on record. You can remove one on Settle up.'
export const NOT_ON_RECORD = 'There’s no such payment on Settle up, so nothing is recorded. Tap “It didn’t”, then ask again if you still want it.'
/** How far back record_payment looks for the same payment (its refusal is what asks the person). */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000
/** A row this close to leaving that window is not left to the database: it could be outside it by the time of the write. */
const WINDOW_MARGIN_MS = 30 * 1000

/** "Record anyway" saves under its own id: never the card's, and the same one however often it is tapped. */
export function anywayClientId(id: string): string {
  const last = parseInt(id.slice(-1), 16)
  return Number.isNaN(last) ? `${id}-anyway` : `${id.slice(0, -1)}${(last ^ 1).toString(16)}`
}
const p = (a: { params: Record<string, unknown> }) => a.params as unknown as RecordPaymentParams

const parties = (params: RecordPaymentParams, me: string) =>
  params.direction === 'i_paid' ? { from: me, to: params.other_user_id } : { from: params.other_user_id, to: me }

async function readPayments(ctx: ExecCtx): Promise<Settlement[]> {
  try {
    return await ctx.deps.readPayments(ctx.queryClient, ctx.tripId)
  } catch (err) {
    throw Object.assign(new Error(PAYMENT_CHECK_FAILED), { cause: err })
  }
}

/** A payment this card saved itself (under its own id or its "Record anyway" one), still on record. */
const ownPayment = (rows: Settlement[], params: RecordPaymentParams) =>
  // client_id is not in the generated types yet
  (rows as Array<Settlement & { client_id?: string | null }>).find((s) => isOnRecord(s) && (s.client_id === params.client_id || s.client_id === anywayClientId(params.client_id)))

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

/** The write, at confirm time (`anyway`: the person has been told it looks recorded already and wants a second one). */
/** What `from` may be asked to pay, on the money the card was checked against. */
function gateFor(live: LiveData, from: string): PayGate {
  if (!live.money) return UNKNOWN_PAY_GATE
  const { expenses, settlements, carryovers } = live.money
  return payGate({ expenses, settlements, carryovers, participantIds: live.roster.map((r) => r.user_id), baseCurrency: live.baseCurrency }, from)
}

async function record(params: RecordPaymentParams, ctx: ExecCtx, anyway: boolean, confirmOver = false): Promise<ExecOutcome> {
  let res
  try {
    res = await ctx.deps.recordPayment(ctx.queryClient, {
      tripId: ctx.tripId,
      ...(params.direction === 'i_paid' ? { toUserId: params.other_user_id, fromUserId: null, gate: gateFor(ctx.live(), ctx.userId) } : { toUserId: ctx.userId, fromUserId: params.other_user_id }),
      amountMajor: fromMinorUnits(params.amount_minor, params.currency),
      note: params.note,
      method: params.method,
      paidOn: params.paid_on,
      clientId: anyway ? anywayClientId(params.client_id) : params.client_id,
      askDuplicate: !anyway,
      ...(confirmOver ? { confirmOver: true } : {}),
    })
  } catch (err) {
    if (duplicateOf(err)) throw err // nothing was written: the card asks
    // The database's refusal in the sheet's own words.
    const figures = overDebtFigures(err)
    const message = figures ? 'That is more than is owed now. Record it on Settle up if it is right.' : recordPaymentErrorMessage(err)
    throw Object.assign(new Error(message), { cause: err, figures })
  }
  // replayed: the database already had this payment (the other card for it got there first), so nothing was written now.
  // "Record anyway" has an id only this card uses: a replay of it is this card's own write, whose reply was lost.
  if (res.replayed && !anyway) return { result: { settlement_id: res.id, status: res.status, replayed: true }, doneText: ALREADY_RECORDED }
  return { result: { settlement_id: res.id, status: res.status }, doneText: 'Payment recorded.' }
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
    const line = params.direction === 'i_paid' ? `Record that you sent ${name} ${amount}` : `Record that ${name} paid you ${amount}`
    return {
      icon: 'swap',
      title: 'Record a payment',
      rows: [
        { label: 'Payment', value: params.direction === 'i_paid' ? `You sent ${name}` : `${name} paid you` },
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

  // saying "I paid" waits until it is known that there is something to pay (the gate needs all of the money)
  waits: (action, live) => p(action).direction === 'i_paid' && !live.money,

  recheck(action, live) {
    const params = p(action)
    if (live.frozen) return FROZEN
    if (params.currency !== live.baseCurrency) return 'The trip’s currency has changed.'
    const me = live.roster.find((r) => r.user_id === live.userId)
    if (!me?.active) return 'You’re no longer on this trip.'
    const other = live.roster.find((r) => r.user_id === params.other_user_id)
    if (!other) return 'That person is no longer on this trip.'
    if (params.paid_on > todayLocal(live.now ?? new Date())) return 'That day hasn’t happened yet.'
    if (!live.money) return null
    const { from, to } = parties(params, live.userId)
    if (other.deleted && deletedPartyRefused(live.money, live.roster.map((r) => r.user_id), live.baseCurrency, other.user_id, from, params.amount_minor)) return DELETED_REFUSAL
    // The same money recorded in the last few minutes is for the database to find at confirm time: it writes nothing and the card asks "is it the same one?".
    const now = (live.now ?? new Date()).getTime()
    const justNow = live.money.settlements.some(
      (s) =>
        s.from_user_id === from && s.to_user_id === to && (s.status === 'marked_paid' || s.status === 'confirmed') && (s.currency || live.baseCurrency) === params.currency &&
        toMinorUnits(s.amount, params.currency) === params.amount_minor && !!s.created_at && now - Date.parse(s.created_at) < DUPLICATE_WINDOW_MS - WINDOW_MARGIN_MS
    )
    if (justNow) return null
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
    if (waiting) return 'That payment is already recorded and not confirmed yet.'
    // somebody held or on hold has nothing to pay back now, however the card came to be made
    if (params.direction === 'i_paid') {
      const gate = gateFor(live, from)
      if (gate.kind === 'held') return heldAsk(live.money.settlements, from)
      if (gate.kind === 'onHold') return holdWords(gate.hold, from, live.userId, (id) => personName(live, id))
    }
    const owes = owesMinor(live, from) ?? 0
    if (params.amount_minor > owes + Math.ceil(owes / 10)) return `That is now more than is owed (${money(owes, params.currency)}). Record it on Settle up if it is right.`
    return null
  },

  execute: (action, ctx) => record(p(action), ctx, false),

  recheckOnServerTime: true,

  async resolveDuplicate(action, ctx, choice, existing) {
    const params = p(action)
    if (choice !== 'same') {
      try {
        return await record(params, ctx, choice === 'anyway', existing.over)
      } catch (err) {
        const figures = (err as { figures?: { owesMinor: number } | null }).figures
        if (!figures) throw err
        // said in the question: the next tap records it anyway
        const warning = overDebtWarning(figures.owesMinor, params.currency, params.direction, personName(ctx.live(), params.other_user_id))
        throw Object.assign(new Error(warning), { overDebt: true })
      }
    }
    // It may have been removed since the question was asked (the card keeps it on the device), and this card may have saved one itself.
    const rows = await readPayments(ctx)
    const own = ownPayment(rows, params)
    const found = rows.find((s) => s.id === existing.id && isOnRecord(s))
    if (own && own.id !== existing.id) {
      const result = { settlement_id: own.id, status: own.status, ...(found ? { second: true } : {}) }
      return { result, doneText: found ? SECOND_SAVED : 'Payment recorded.' }
    }
    if (!found) throw Object.assign(new Error('gone'), { gone: true })
    const result = { settlement_id: found.id, status: found.status, replayed: true }
    // only the person receiving it can confirm it; anyone else has nothing to do
    if (params.direction !== 'they_paid' || found.status !== 'marked_paid') return { result, doneText: ALREADY_RECORDED }
    // false: it was confirmed in the meantime, and whoever did that logged it
    if ((await ctx.deps.confirmPayment(ctx.queryClient, ctx.tripId, found.id)) !== false) {
      // design-ok: the activity log's stored wording
      ctx.logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: found.id, label: `${personName(ctx.live(), params.other_user_id)} → You` } })
    }
    return { result: { ...result, status: 'confirmed', confirmed_existing: true }, doneText: CONFIRMED_EXISTING }
  },

  // Another device sees only "did this go through?": the card may still be asking elsewhere with nothing written, so look.
  async wentThrough(action, ctx) {
    const params = p(action)
    const rows = await readPayments(ctx)
    const own = ownPayment(rows, params)
    if (own) return { settlement_id: own.id, status: own.status }
    const { from, to } = parties(params, ctx.userId)
    // both times are the server's
    const since = Date.parse(action.created_at ?? '') - DUPLICATE_WINDOW_MS
    const same = rows.find(
      (s) =>
        isOnRecord(s) && s.from_user_id === from && s.to_user_id === to && (s.currency || params.currency) === params.currency &&
        toMinorUnits(s.amount, params.currency) === params.amount_minor && Date.parse(s.created_at ?? '') >= since
    )
    if (same) return { settlement_id: same.id, status: same.status, replayed: true }
    throw new Error(NOT_ON_RECORD)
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
    void refreshMoney(ctx.queryClient, ctx.tripId)
  },
}
