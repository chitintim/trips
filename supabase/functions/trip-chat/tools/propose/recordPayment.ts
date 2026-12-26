/**
 * propose_record_payment: a payment I made ("I paid Sam £40") or received ("Sam paid me £40"). The rules are those of the
 * record_payment database function and the "Record a payment" sheet; executor: recordPaymentAndNotify() (the same call).
 */
import { z } from 'npm:zod@3'
import { sha256Hex } from '../../../_shared/paymentToken.ts'
import { getCurrencyExponent } from '../../../_shared/money/currencyExponent.ts'
import { toMinorExact } from '../../../_shared/money/minorUnits.ts'
import { computeMoney, firstNames } from '../read/money.ts'
import { loadData } from '../read/shared.ts'
import { snapshotGate } from '../../../_shared/todos/snapshot.ts'
import type { MayRecord } from '../../../_shared/money/payGate.ts'
import { holdWords } from '../../../_shared/money/positionWords.ts'
import { refuse, type ToolCtx, type ToolModule, type ToolResult } from '../types.ts'
import type { RecordPaymentBasis, RecordPaymentParams, RecordPaymentPreview } from './cards.ts'
import { baseBasis, dayLabel, gate, isRealDate, line, note, onRoster, originsFor, parseInput, personRef, stableStringify, storeProposal, tripState, uuid } from './common.ts'
import { formatMinor, parseDecimalToMinor } from './money.ts'

export const PAYMENT_METHODS = ['Cash', 'Bank transfer', 'PayPal', 'Other'] as const

const Input = z
  .object({
    direction: z.enum(['i_paid', 'they_paid_me']),
    person_id: uuid,
    amount: z.string().max(20),
    currency: z.string().length(3).nullable(),
    date: z.string().nullable(),
    method: line(100).nullable(),
    note: note(500),
  })
  .strict()

export const recordPaymentSchema = {
  type: 'object',
  properties: {
    direction: { type: 'string', enum: ['i_paid', 'they_paid_me'], description: '"i_paid": the person paid someone. "they_paid_me": someone paid the person (they are saying they received it).' },
    person_id: { type: 'string', format: 'uuid', description: 'The other person\'s user id from the roster.' },
    amount: { type: 'string', description: 'Decimal string, e.g. "40.00". No symbol, no commas.' },
    currency: { type: ['string', 'null'], description: 'ISO code the person used, or null for the trip currency. Payments are only recorded in the trip currency.' },
    date: { type: ['string', 'null'], format: 'date', description: 'YYYY-MM-DD it was paid; null = today.' },
    method: { type: ['string', 'null'], description: `Only if said: ${PAYMENT_METHODS.join(', ')}, or their own words.` },
    note: { type: ['string', 'null'] },
  },
  required: ['direction', 'person_id', 'amount', 'currency', 'date', 'method', 'note'],
  additionalProperties: false,
}

const openSettle = 'Offer open_screen with target "settle".'

/** An equivalent payment recorded this recently is taken to be the same one said again, not a second payment. */
export const SAME_PAYMENT_WINDOW_MS = 10 * 60 * 1000

/**
 * The id record_payment() is called with: the same for every card that proposes the same payment by the same person on the same trip
 * while the payments already on record between the two are the same. The database keeps one row per (trip, client_id), so two cards
 * for one payment, confirmed one after the other or at the same moment, write once. Once a payment between them is recorded, the
 * next proposal gets a new id.
 */
export async function paymentClientId(parts: { userId: string; tripId: string; from: string; to: string; amountMinor: number; currency: string; seen: readonly string[] }): Promise<string> {
  const h = await sha256Hex(`record_payment|${stableStringify({ ...parts, seen: [...parts.seen].sort() })}`)
  const variant = ((parseInt(h[16], 16) & 3) | 8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** "I paid" is put on a card only with the gate's answer about the person (`payGate`); without one it is money they were paid. */
const cardDirection = (mine: MayRecord | null): RecordPaymentParams['direction'] => (mine ? 'i_paid' : 'they_paid')

async function run(raw: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const blocked = gate(ctx, 'money')
  if (blocked) return blocked
  const parsed = parseInput(Input, raw)
  if (!parsed.ok) return parsed.result
  const v = parsed.data
  const mine = onRoster(ctx, ctx.userId)
  if (!mine?.active) return refuse("You're no longer on this trip, so you can't record payments on it.")
  if (v.person_id === ctx.userId) return refuse('A payment needs two different people.')
  if (!onRoster(ctx, v.person_id)) return refuse('That person is not on this trip. Use a user id from the roster.')
  const state = await tripState(ctx)
  if (state.frozen) {
    return refuse(`Balances are frozen on this trip, so the payments are the ones listed on Settle up: mark one of those as paid, or ask an organiser to unfreeze. ${openSettle}`)
  }
  const base = ctx.trip.base_currency
  if (v.currency && v.currency.toUpperCase() !== base) return refuse(`Payments are recorded in the trip currency (${base}). Ask how much that was in ${base}; do not convert it yourself.`)
  const amount = parseDecimalToMinor(v.amount, base)
  const exponent = getCurrencyExponent(base)
  if (amount == null) return refuse(`"${v.amount}" is not an amount I can use in ${base}.`)
  if (amount <= 0) return refuse('The amount must be more than zero.')
  if (exponent > 2 && amount % 10 ** (exponent - 2) !== 0) return refuse('A recorded payment can have at most 2 decimal places.')
  if (amount / 10 ** exponent > 99_999_999.99) return refuse('That amount is too large to record.')
  const paidOn = v.date ?? ctx.today
  if (!isRealDate(paidOn)) return refuse('date must be a real YYYY-MM-DD date.')
  if (paidOn > ctx.today) return refuse("That day hasn't happened yet.")

  const data = await loadData(ctx)
  if (!data) return refuse('I could not read the trip\'s money just now. Try again in a moment.')
  const from = v.direction === 'i_paid' ? ctx.userId : v.person_id
  const to = v.direction === 'i_paid' ? v.person_id : ctx.userId
  const other = personRef(ctx, v.person_id)
  const waiting = data.settlements.filter((s) => s.status === 'marked_paid' && (s.currency || base) === base)
  const same = waiting.find((s) => s.from_user_id === from && s.to_user_id === to && (v.direction === 'they_paid_me' || toMinorExact(s.amount, base) === amount))
  if (same) {
    const what = formatMinor(toMinorExact(same.amount, base), base)
    return refuse(
      v.direction === 'i_paid'
        ? `A payment of ${what} to ${other.name} is already recorded and not confirmed yet. ${openSettle}`
        : `${other.name} has already recorded paying you ${what}; confirm that payment instead of adding another. Offer open_screen with target "payment" and id "${same.id}".`,
    )
  }
  const between = data.settlements.filter((s) => s.from_user_id === from && s.to_user_id === to && (s.currency || base) === base)
  const justNow = between.find((s) => toMinorExact(s.amount, base) === amount && !!s.created_at && ctx.now.getTime() - Date.parse(s.created_at) < SAME_PAYMENT_WINDOW_MS)
  if (justNow) {
    return refuse(
      `That payment of ${formatMinor(amount, base)} is already recorded (a few minutes ago), so I have not suggested it again. Tell the person it is already recorded. If it was a second, separate payment, they can record it on Settle up. ${openSettle}`,
    )
  }
  // No "I paid" card is filled in for somebody who may not be asked to pay (`payGate`, the rule Settle up offers by).
  let askable: MayRecord | null = null
  if (v.direction === 'i_paid') {
    const gate = snapshotGate(data, from)
    if (gate.kind === 'unknown') return refuse('I could not read the trip\'s money just now. Try again in a moment.')
    if (gate.kind === 'held') {
      return refuse(`Nothing to pay back until the payment to you is settled, so I have not suggested one. If money has already gone, they can record it on Settle up. ${openSettle}`)
    }
    if (gate.kind === 'onHold') {
      return refuse(`${holdWords(gate.hold, from, ctx.userId, firstNames(ctx.roster))} So I have not suggested a payment. If money has already gone, they can record it on Settle up. ${openSettle}`)
    }
    askable = gate
  }
  const net = computeMoney(data).result.balances.find((b) => b.userId === from)?.netBalanceMinor ?? 0
  const pending = waiting.reduce((a, s) => a + (s.from_user_id === from ? toMinorExact(s.amount, base) : s.to_user_id === from ? -toMinorExact(s.amount, base) : 0), 0)
  const owes = Math.max(0, -(net + pending))
  if (amount > owes + Math.ceil(owes / 10)) {
    return refuse(
      `That is more than ${v.direction === 'i_paid' ? 'the person owes' : `${other.name} owes`} (${formatMinor(owes, base)} by what is on the trip now), so I have not suggested it. Check the amount; if it is right they can record it on Settle up, which asks them to confirm that. ${openSettle}`,
    )
  }

  const method = v.method == null ? null : PAYMENT_METHODS.find((m) => m.toLowerCase() === v.method!.toLowerCase()) ?? v.method
  const params: RecordPaymentParams = {
    direction: cardDirection(askable),
    other_user_id: v.person_id,
    amount_minor: amount,
    currency: base,
    paid_on: paidOn,
    method,
    note: v.note,
    client_id: await paymentClientId({ userId: ctx.userId, tripId: ctx.tripId, from, to, amountMinor: amount, currency: base, seen: between.map((s) => s.id) }),
  }
  const preview: RecordPaymentPreview = {
    other,
    amount_text: formatMinor(amount, base),
    date_label: dayLabel(paidOn, ctx.today),
    content_origin: await originsFor(ctx, v.note ? [{ field: 'note', text: v.note, sources: ['todo', 'option', 'expense'] }] : []),
  }
  const basis: RecordPaymentBasis = { ...baseBasis(ctx, state), owes_minor: owes, seen_payment_ids: between.map((s) => s.id) }
  return storeProposal(ctx, { kind: 'record_payment', params, preview, basis, requires: 'review' })
}

export const proposeRecordPayment: ToolModule = {
  name: 'propose_record_payment',
  description:
    'Suggest recording money the person paid to someone, or received from someone, outside the app ("I paid Sam £40"). Only payments the person made or received themselves: never one between two other people. It does not move money. Nothing is recorded until they approve the card. To confirm a payment already waiting, use open_screen.',
  statusLabel: 'Preparing the payment…',
  inputSchema: recordPaymentSchema,
  run,
}
