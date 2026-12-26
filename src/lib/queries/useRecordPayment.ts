/**
 * "Record a payment" (W5-B): "I paid Sam £40" at any time, without freezing the trip.
 *
 * One idempotent RPC (record_payment, migration 20261222180000): the payer's record waits for the receiver to confirm, exactly as a marked-paid payment does; the
 * receiver's own record ("Sam paid me") is confirmed at once. This file only talks to the database and refreshes the screens; the wording and validation live in
 * src/features/expenses/settle-up/recordPaymentLogic.ts.
 *
 * Email: the payer's record is a payment that has just become "marked paid", which is the one event the app already emails the receiver about (payment-notice, event
 * 'paid'), so it goes through the same helper the Mark paid sheet uses. Nothing new is sent. Pass `notifyReceiver: false` to send nothing (the hook for a different
 * policy, e.g. when reminders move to W4-B's rules).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { startSaving } from './moneySaving'
import { callRpc, isMissingRpc, rpcError, type RpcError } from './useExpenses'
import { queryKeys } from './queryKeys'
import { refreshMoney } from './refreshMoney'
import { notifyPaymentEventAndRefresh } from './notifyPaymentEvent'
import type { PayGate } from '../money/payGate'
import type { Settlement } from './useSettlements'
import { fetchSettlements } from './readSettlements'

/** What record_payment answers. `replayed` = this exact request had been recorded already (a double tap or a retry): nothing new was written. */
export interface RecordPaymentResult {
  id: string
  status: 'marked_paid' | 'confirmed'
  amount: number
  from_user_id: string
  to_user_id: string
  replayed: boolean
  /** What the payer owed (minor units) just before this payment; null on a replay. */
  owes_minor: number | null
}

/** The payment already on record, as the 'possible_duplicate' refusal describes it. Nothing was written. */
export interface PossibleDuplicate {
  id: string
  status: 'marked_paid' | 'confirmed'
  recorded_by: string | null
  recorded_by_name: string
  recorded_at: string
}

/** A question still open. `gone`: the payment it was about has since been removed. `over`: the person has been told it is more than is owed. */
export type AskedDuplicate = PossibleDuplicate & { gone?: boolean; over?: boolean }

/** Recorded and counting (or waiting to): a removed or taken-back payment is not. */
export const isOnRecord = (s: Pick<Settlement, 'status'>) => s.status === 'marked_paid' || s.status === 'confirmed'

/** The trip's payments as the server has them now (never the cache): asked before anyone is told a payment is already there. Throws when it cannot be read. */
export async function readPaymentsNow(queryClient: ReturnType<typeof useQueryClient>, tripId: string): Promise<Settlement[]> {
  const rows = await fetchSettlements(tripId)
  queryClient.setQueryData(queryKeys.settlements(tripId), rows)
  return rows
}

export function duplicateOf(err: unknown): PossibleDuplicate | null {
  const e = err as { hint?: string; details?: string } | null
  if (!e || e.hint !== 'possible_duplicate') return null
  try {
    const d = JSON.parse(e.details ?? '') as PossibleDuplicate
    return typeof d.id === 'string' ? d : null
  } catch {
    return null
  }
}

interface RecordPaymentFields {
  /** The person who received the money. */
  toUserId: string
  /** The amount in the trip's own currency, in major units (the server checks the decimals). */
  amountMajor: number
  note?: string | null
  method?: string | null
  /** The day it was paid, YYYY-MM-DD (default today). */
  paidOn?: string | null
  /** The id the form chose when it opened: the same id sent twice makes one payment. */
  clientId: string
  /** "Record it anyway", after the "more than you owe" warning. */
  confirmOver?: boolean
  /** Look first: if this payment seems to be on record already, write nothing and refuse (see `duplicateOf`). False for "Record anyway". */
  askDuplicate?: boolean
}

/**
 * One payment to write down. Somebody writing down what THEY paid brings the gate's answer about themselves (`payGate`): the screen that offers it
 * has to have asked. Money somebody else paid them needs none.
 */
export type RecordPaymentInput = RecordPaymentFields & ({ fromUserId?: null; gate: PayGate } | { /** Who paid, when it is somebody else paying me. */ fromUserId: string; gate?: undefined })
export type RecordPaymentArgs = RecordPaymentInput & { tripId: string }

/** A thrown Error with the database's plain message plus `hint` / `code` / `details`. */
export type RecordPaymentError = Error & { hint?: string; code?: string; details?: string }

function toError(error: RpcError & { details?: string }): RecordPaymentError {
  return Object.assign(rpcError(error), { details: error.details })
}

/** `true` for a row made with "Record a payment" (it can be removed, never taken back to a suggestion). */
export function isRecordedByHand(s: Pick<Settlement, 'id'> & { recorded_adhoc?: boolean | null }): boolean {
  return s.recorded_adhoc === true
}

/** The figures an 'over_debt' refusal carries (minor units), or null when the error is something else. */
export function overDebtFigures(err: unknown): { owesMinor: number; amountMinor: number } | null {
  const e = err as { hint?: string; details?: string } | null
  if (!e || e.hint !== 'over_debt') return null
  try {
    const d = JSON.parse(e.details ?? '{}') as { owes_minor?: unknown; amount_minor?: unknown }
    return { owesMinor: Number(d.owes_minor ?? 0), amountMinor: Number(d.amount_minor ?? 0) }
  } catch {
    return { owesMinor: 0, amountMinor: 0 }
  }
}

export async function recordPayment(a: RecordPaymentArgs): Promise<RecordPaymentResult> {
  const { data, error } = await callRpc('record_payment', {
    p_trip_id: a.tripId,
    p_to_user: a.toUserId,
    p_amount: a.amountMajor,
    p_note: a.note ?? null,
    p_client_id: a.clientId,
    p_from_user: a.fromUserId ?? null,
    p_method: a.method ?? null,
    p_paid_on: a.paidOn ?? null,
    p_confirm_over: a.confirmOver ?? false,
    p_ask_duplicate: a.askDuplicate ?? false,
  })
  if (error) {
    if (isMissingRpc(error, 'record_payment')) throw Object.assign(new Error('Recording payments is being updated. Wait a minute, reload the page and try again.'), { hint: 'reload' })
    throw toError(error)
  }
  return data as RecordPaymentResult
}

export async function removeRecordedPayment(settlementId: string): Promise<{ removed: boolean; already: boolean }> {
  const { data, error } = await callRpc('delete_recorded_payment', { p_settlement_id: settlementId })
  if (error) {
    if (isMissingRpc(error, 'delete_recorded_payment')) throw Object.assign(new Error('Removing payments is being updated. Wait a minute, reload the page and try again.'), { hint: 'reload' })
    throw toError(error)
  }
  return data as { removed: boolean; already: boolean }
}

/**
 * Record it, then ask the receiver to confirm: the sheet's write, also made by the trip assistant. A refusal (a likely duplicate among them) throws, so nothing is sent.
 * Only a payer's record, and only the first time it is saved, is emailed: the same event the Mark paid sheet sends.
 */
export async function recordPaymentAndNotify(queryClient: ReturnType<typeof useQueryClient>, args: RecordPaymentArgs, notifyReceiver = true): Promise<RecordPaymentResult> {
  const saved = startSaving(queryClient, args.tripId)
  let recorded = false
  try {
    const res = await recordPayment(args)
    recorded = true
    if (notifyReceiver && res.status === 'marked_paid' && !res.replayed) void notifyPaymentEventAndRefresh(queryClient, args.tripId, res.id, 'paid')
    return res
  } finally {
    saved(recorded)
  }
}

/** A payment shown before the database has answered: nothing can be done to it yet (there is no row to do it to). */
export const isBeingSaved = (s: Pick<Settlement, 'id'>) => s.id.startsWith('saving:')

/** Changes both copies of the trip's payments, the settlements query and the one Money reads with the expenses. */
function patchPayments(queryClient: ReturnType<typeof useQueryClient>, tripId: string, change: (rows: Settlement[]) => Settlement[]) {
  queryClient.setQueryData<Settlement[]>(queryKeys.settlements(tripId), (rows) => (rows ? change(rows) : rows))
  queryClient.setQueryData<{ settlements?: Settlement[] }>(queryKeys.expenses(tripId), (read) => (read?.settlements ? { ...read, settlements: change(read.settlements) } : read))
}

/** The row the database is about to make, as far as the screens read it. */
function rowBeingSaved(tripId: string, viewerId: string, a: RecordPaymentInput): Settlement {
  const now = new Date().toISOString()
  return {
    id: `saving:${a.clientId}`,
    trip_id: tripId,
    from_user_id: a.fromUserId ?? viewerId,
    to_user_id: a.toUserId,
    amount: a.amountMajor,
    currency: null,
    // the receiver's own record counts at once; the payer's waits to be confirmed
    status: a.toUserId === viewerId ? 'confirmed' : 'marked_paid',
    created_at: now,
    created_by: viewerId,
    client_id: a.clientId,
    settled_at: a.paidOn ? `${a.paidOn}T12:00:00.000Z` : now,
    payment_method: a.method ?? null,
    notes: a.note ?? null,
    recorded_adhoc: true,
    receipt_disputed_at: null,
  } as unknown as Settlement
}

export function useRecordPayment(tripId: string, opts: { notifyReceiver?: boolean } = {}) {
  const queryClient = useQueryClient()
  const notifyReceiver = opts.notifyReceiver ?? true
  const { user } = useAuth()
  return useMutation({
    mutationFn: (args: RecordPaymentInput) => recordPaymentAndNotify(queryClient, { ...args, tripId }, notifyReceiver),
    // The new figure is on screen from the tap, so that the old one is not there to be paid twice (review 170 S2).
    onMutate: async (args) => {
      if (!user) return
      await Promise.all([queryKeys.settlements(tripId), queryKeys.expenses(tripId)].map((queryKey) => queryClient.cancelQueries({ queryKey, exact: true })))
      const row = rowBeingSaved(tripId, user.id, args)
      patchPayments(queryClient, tripId, (rows) => [...rows.filter((r) => r.id !== row.id), row])
    },
    // the row takes its real id, so that it can be acted on even where the next read fails
    onSuccess: (res, args) =>
      patchPayments(queryClient, tripId, (rows) => {
        const mine = rows.find((r) => r.id === `saving:${args.clientId}`)
        const others = rows.filter((r) => r !== mine)
        return mine && !others.some((r) => r.id === res.id) ? [...others, { ...mine, id: res.id, status: res.status }] : others
      }),
    // refused: back to what it was, and the caller says why
    onError: (_err, args) => patchPayments(queryClient, tripId, (rows) => rows.filter((r) => r.id !== `saving:${args.clientId}`)),
  })
}

export function useRemoveRecordedPayment(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (settlementId: string) => removeRecordedPayment(settlementId),
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}
