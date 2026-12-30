import type { PayPermit } from '../money/payGate'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { carriedOutAsLines } from '../money/carried'
import { Tables, TablesInsert, Json } from '../../types/database.types'
import { queryKeys } from './queryKeys'
import { refreshMoney } from './refreshMoney'
import { fetchAll } from './fetchAll'
import { sharedRead } from './sharedRead'
import { fetchSettlements } from './readSettlements'
import { useOptimisticMutation } from './makeOptimisticMutation'
import { toRpcError } from './useDecide'
import { moneyRpc } from './moneyRpc'
import { invokePaymentNotice, notifyPaymentEventAndRefresh, shouldNotifyPaymentEvent } from './notifyPaymentEvent'
import type { FreezeSuggestionPayload } from '../../features/expenses/settle-up/settlementFreeze'

export type Settlement = Tables<'settlements'>
/** `movedTo`: a line carried out of the trip being read into that one, already turned the other way round (lib/money/carried.ts). */
export type SettlementCarryover = Tables<'settlement_carryovers'> & { movedTo?: string }

export interface SettlementSnapshotTransaction {
  from: string
  to: string
  fromName: string
  toName: string
  amount: number
  settled: boolean
}

/** Shape of trips.settlement_snapshot as written by the freeze/finalize flow. */
export interface SettlementSnapshot {
  /** How the frozen list was made: fewest payments (the default, and what older snapshots are read as) or everyone paying back. */
  fewest?: boolean
  transactions: SettlementSnapshotTransaction[]
  balances: Array<{ userId: string; name: string; netBalance: number }>
  created_at: string
}

export { fetchSettlements }

export function useSettlements(tripId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.settlements(tripId || ''),
    // Shared with the expenses read, which returns the same rows: one request when both start together (W3-D).
    queryFn: () => sharedRead(`settlements:${tripId}`, () => fetchSettlements(tripId as string)),
    enabled: !!tripId,
  })
}

/** Every carried line that counts on this trip: those brought into it, and those carried out of it (turned round, so that the same sums apply). */
export async function fetchSettlementCarryovers(tripId: string): Promise<SettlementCarryover[]> {
  // one request for both directions
  const rows = await fetchAll<SettlementCarryover>((from, to) =>
    supabase.from('settlement_carryovers').select('*').or(`trip_id.eq.${tripId},source_trip_id.eq.${tripId}`).order('created_at').order('id').range(from, to)
  )
  const into = rows.filter((c) => c.source_trip_id !== tripId)
  const away = rows.filter((c) => c.source_trip_id === tripId && c.trip_id !== tripId)
  if (away.length === 0) return into
  const [trips, people] = await Promise.all([
    supabase.from('trips').select('id, base_currency').in('id', [...new Set([tripId, ...away.map((c) => c.trip_id)])]),
    supabase.from('trip_participants').select('user_id').eq('trip_id', tripId),
  ])
  if (trips.error) throw trips.error
  if (people.error) throw people.error
  return [...into, ...carriedOutAsLines(tripId, away, trips.data, people.data.map((p) => p.user_id))]
}

export function useSettlementCarryovers(tripId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.settlementCarryovers(tripId || ''),
    queryFn: () => fetchSettlementCarryovers(tripId as string),
    enabled: !!tripId,
  })
}

/** The status a settlement must currently have for a transition to `next` to be valid (suggested -> marked_paid -> confirmed). */
export function expectedPriorStatus(next: string): 'suggested' | 'marked_paid' | null {
  if (next === 'marked_paid') return 'suggested'
  if (next === 'confirmed') return 'marked_paid'
  return null
}

/** What `set_payment_status` and `dispute_payment` answer. `changed: false` = it was already like that (a double tap, another screen): nobody is emailed again. */
interface PaymentChange {
  payment: Settlement
  changed: boolean
}

const setPaymentStatus = (settlementId: string, from: string, to: string, details: Record<string, unknown> = {}) =>
  moneyRpc<PaymentChange>('set_payment_status', { p_settlement_id: settlementId, p_from: from, p_to: to, p_details: details })

/** The receiver's "Confirm received" outside a screen (the trip assistant): the same write and the same email as useUpdateSettlementStatus. Only the receiver calls it. */
export async function confirmReceivedPayment(queryClient: ReturnType<typeof useQueryClient>, tripId: string, settlementId: string): Promise<boolean> {
  try {
    const { payment, changed } = await setPaymentStatus(settlementId, 'marked_paid', 'confirmed')
    if (changed) void notifyPaymentEventAndRefresh(queryClient, tripId, payment.id, 'confirmed')
    return changed
  } finally {
    void refreshMoney(queryClient, tripId)
  }
}

/** Marking a payment as paid is the payer's own "I have paid": it takes the gate's yes. Any other change does not. */
export type UpdateSettlementStatusVars = ({ status: 'marked_paid'; permit: PayPermit } | { status: 'confirmed'; permit?: undefined }) & {
  settlementId: string
  payment_method?: string | null
  notes?: string | null
  settled_at?: string
}

/**
 * status: 'suggested' -> 'marked_paid' (by payer, optionally with
 * payment_method/notes/settled_at) -> 'confirmed' (by recipient). Optimistic
 * for snappy taps.
 *
 * The database is the gate on who may do this (set_payment_status and the settlement lifecycle guard): the payer may only move
 * suggested -> marked_paid on their own row, the payee only marked_paid -> confirmed. A change that was already made answers
 * `changed: false` (idempotent); anything else is refused with a plain sentence.
 */
export function useUpdateSettlementStatus(tripId: string) {
  const queryClient = useQueryClient()
  return useOptimisticMutation<Settlement, UpdateSettlementStatusVars, Settlement[] | { settlements: Settlement[] } | undefined>({
    mutationFn: async ({ settlementId, status, payment_method, notes, settled_at }) => {
      const details: Record<string, unknown> = {}
      if (payment_method !== undefined) details.payment_method = payment_method
      if (notes !== undefined) details.notes = notes
      if (settled_at !== undefined) details.settled_at = settled_at

      try {
      // Transition the existing row, and only from the status the lifecycle allows.
      const { payment, changed } = await setPaymentStatus(settlementId, expectedPriorStatus(status) ?? 'marked_paid', status, details)
      if (changed) {
        // Fire-and-forget email to the other party; never delays or fails the mutation.
        void supabase.auth
          .getUser()
          .then(({ data: auth }) => {
            const event = shouldNotifyPaymentEvent({ newStatus: payment.status, actorId: auth.user?.id, receiverId: payment.to_user_id })
            if (event) void notifyPaymentEventAndRefresh(queryClient, tripId, payment.id, event)
          })
          .catch(() => undefined)
      }
      return payment
      } finally {
        // whatever the answer: Money reads its payments with the expenses, so both copies are read again
        void refreshMoney(queryClient, tripId)
      }
    },
    // Both copies of the payments are patched, so that no screen shows the old amount while the write is on its way.
    queryKey: () => [queryKeys.settlements(tripId), queryKeys.expenses(tripId)],
    updater: (cached, { settlementId, status, payment_method, notes, settled_at }) => {
      const move = (rows: Settlement[]) =>
        rows.map((s) =>
          s.id === settlementId
            ? {
                ...s,
                status,
                ...(payment_method !== undefined ? { payment_method } : {}),
                ...(notes !== undefined ? { notes } : {}),
                ...(settled_at !== undefined ? { settled_at } : {}),
              }
            : s
        )
      if (Array.isArray(cached)) return move(cached)
      // the expenses query: nothing to patch where it has not been read
      return cached?.settlements ? { ...cached, settlements: move(cached.settlements) } : cached
    },
    // One status change at a time per trip: a double tap queues behind the
    // first write, then finds the row already moved and resolves as a no-op.
    options: { scope: { id: `settlement-status-${tripId}` } },
  })
}

/** Fold an unsettled balance from a previous completed trip into this trip's settlement. */
export function useCreateSettlementCarryover(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: Omit<TablesInsert<'settlement_carryovers'>, 'trip_id' | 'created_by'>) => {
      await moneyRpc('add_settlement_carryover', {
        p_trip_id: tripId,
        p_source_trip_id: input.source_trip_id,
        p_from_user_id: input.from_user_id,
        p_to_user_id: input.to_user_id,
        p_amount: input.amount,
        p_currency: input.currency,
      })
    },
    // both trips: the one it came from stops asking for it
    onSettled: (_data, _err, input) => {
      void refreshMoney(queryClient, tripId)
      void refreshMoney(queryClient, input.source_trip_id)
    },
  })
}

// ---------------------------------------------------------------------------
// Atomic freeze / unfreeze / duplicate removal (RPCs from
// 20261118100000_settlement_freeze.sql). Live since 20261118: no client-side
// fallback (the database refuses direct writes to the snapshot columns).
// ---------------------------------------------------------------------------

export interface FreezeSettlementsVars {
  snapshot: unknown
  suggestions: FreezeSuggestionPayload[]
  /** Ids of the non-suggested, non-confirmed rows the suggestions were computed from (see knownPaidIds). */
  knownPaidIds: string[]
}

export interface FreezeSettlementsResult {
  inserted: number
  deletedSuggested: number
  skippedDuplicates: number
}

/** Freeze the balances and (re)create the suggested payments in ONE transaction. */
export function useFreezeSettlements(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (vars: FreezeSettlementsVars): Promise<FreezeSettlementsResult> => {
      const { data, error } = await supabase.rpc('freeze_settlements', {
        p_trip_id: tripId,
        p_snapshot: vars.snapshot as Json,
        p_suggestions: vars.suggestions as unknown as Json,
        p_known_paid_ids: vars.knownPaidIds,
      })
      if (error) throw toRpcError(error, "Couldn't freeze the balances")
      const r = (data ?? {}) as { inserted?: number; deleted_suggested?: number; skipped_duplicates?: number }
      return { inserted: r.inserted ?? 0, deletedSuggested: r.deleted_suggested ?? 0, skippedDuplicates: r.skipped_duplicates ?? 0 }
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}

/** Clear the frozen snapshot (atomic with its audit row). */
export function useUnfreezeSettlements(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<void> => {
      const { error } = await supabase.rpc('unfreeze_settlements', { p_trip_id: tripId })
      if (error) throw toRpcError(error, "Couldn't unfreeze the balances")
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}

/** Remove ONE payment that is provably a duplicate (the database re-checks the proof: see remove_duplicate_settlement). */
export function useRemoveDuplicateSettlement(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (settlementId: string): Promise<void> => {
      const { error } = await supabase.rpc('remove_duplicate_settlement', { p_settlement_id: settlementId })
      if (error) throw toRpcError(error, "Couldn't remove the duplicate")
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}

// ---------------------------------------------------------------------------
// Settle on their behalf (organiser / trip creator / site admin).
// ---------------------------------------------------------------------------

export interface SettleOnBehalfVars {
  /** From "Mark everything as settled": what the list showed. The database writes nothing where the row differs, or the balances are no longer frozen (20261230140300). */
  listed?: { amount: number; disputed: boolean }
  settlement: Settlement
  to: 'marked_paid' | 'confirmed'
  actorId: string
  payerName: string
  receiverName: string
  /** True when part of "Mark everything as settled". */
  batch?: boolean
}

/**
 * Move ONE payment forward on the parties' behalf, from the status the caller
 * saw (so a double tap or a stale screen matches zero rows instead of
 * re-applying), then write the attribution row to the activity feed.
 *
 * Server: the live settlements UPDATE policy + guard_settlement_party_update
 * already let an organiser on the roster do this directly (no RPC); a creator
 * or admin who is not on the roster is refused, which surfaces as the
 * "couldn't be updated" error for that row. amount, parties and currency are
 * never sent. Nothing here is optimistic: the cache is patched only after the
 * server accepted the row.
 */
export function useSettleOnBehalf(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ settlement, to, actorId, payerName, receiverName, batch, listed }: SettleOnBehalfVars): Promise<{ row: Settlement; logged: boolean; changed: boolean }> => {
      const from = settlement.status
      const { payment: data, changed } = await setPaymentStatus(settlement.id, from, to, listed ? { listed } : {})
      if (!changed) return { row: data, logged: true, changed } // already done elsewhere
      // Only a payment recorded as paid asks the receiver to confirm; recording
      // it as received (single or batch) sends nothing.
      if (to === 'marked_paid') void notifyPaymentEventAndRefresh(queryClient, tripId, data.id, 'paid')
      const currency = data.currency ?? ''
      const { error: logError } = await supabase.from('activity_feed').insert({
        trip_id: tripId,
        actor: actorId,
        verb: 'settlement_recorded_on_behalf',
        // design-ok: the activity log's stored wording
        entity: { type: 'settlement', id: data.id, label: `${payerName} → ${receiverName}` } as Json,
        metadata: {
          payer_id: data.from_user_id,
          receiver_id: data.to_user_id,
          payer_name: payerName,
          receiver_name: receiverName,
          amount: data.amount,
          currency,
          from_status: from,
          to_status: to,
          batch: !!batch,
        } as Json,
      })
      return { row: data, logged: !logError, changed }
    },
    onSuccess: ({ row }) => {
      const put = (rows: Settlement[]) => rows.map((s) => (s.id === row.id ? row : s))
      queryClient.setQueryData<Settlement[]>(queryKeys.settlements(tripId), (old) => (old ? put(old) : old))
      queryClient.setQueryData<{ settlements: Settlement[] }>(queryKeys.expenses(tripId), (old) => (old?.settlements ? { ...old, settlements: put(old.settlements) } : old))
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
    scope: { id: `settlement-status-${tripId}` },
  })
}

// ---------------------------------------------------------------------------
// "It hasn't arrived": receiver says no in the app; payer asks again or takes it back.
// Needs 20261121090000_payment_receipt_dispute.sql; the UI hides these actions until a settlement row
// carries `receipt_disputed_at` (see paymentDispute.ts).
// ---------------------------------------------------------------------------

/** Receiver: flag a marked-paid payment as not received, then email the payer. */
export function useReceiverDisputeReceipt(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (settlementId: string): Promise<Settlement> => {
      const { payment, changed } = await moneyRpc<PaymentChange>('dispute_payment', { p_settlement_id: settlementId })
      if (changed) void notifyPaymentEventAndRefresh(queryClient, tripId, payment.id, 'disputed')
      return payment
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}

/**
 * What to tell the payer when "ask again" did not happen. payment-notice answers 409 with a `reason` for refusals
 * (reask_limit, not_disputed, wrong_state, capped), 502 when our side failed, 403 when it is not theirs to do.
 */
export function askAgainErrorMessage(status: number | null | undefined, reason: string | null | undefined, receiverName: string): string {
  if (reason === 'reask_limit') return "You've already asked twice — ask an organiser to help"
  if (reason === 'not_disputed') return `${receiverName} has already replied, so there is nothing to ask again. Reload to see where it stands.`
  if (reason === 'wrong_state') return 'This payment has changed since you opened it. Reload to see where it stands.'
  if (reason === 'capped') return `We can't send another email to ${receiverName} right now. Ask an organiser to help.`
  if (status === 403) return "You can't ask again for this payment. Ask an organiser to help."
  if (status === 404) return "Asking again isn't available yet."
  return "Couldn't ask again. Check your connection and try again."
}

/**
 * Payer (or an organizer): "I've sent it — ask again". Server side only: payment-notice 're_ask' checks the caps,
 * clears the flag and issues the receiver's fresh link in one step, then emails them. Not fire-and-forget: the
 * mutation succeeds ONLY when the function answered 200, so the UI never says "asked" when nothing happened.
 * (A payer cannot clear the flag with a direct update: the database refuses it.)
 */
export function useAskReceiverAgain(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ settlementId, receiverName }: { settlementId: string; receiverName: string }): Promise<void> => {
      const outcome = await invokePaymentNotice(settlementId, 're_ask')
      if (!outcome.ok) throw new Error(askAgainErrorMessage(outcome.status, outcome.reason, receiverName))
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}

/** Payer (or an organizer): "I haven't paid yet". Back to suggested; the database resets the payment details. */
export function useRetractPayment(tripId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (settlementId: string): Promise<Settlement> => {
      // the database resets the details and the flag, and stamps last_retracted_at
      const { payment, changed } = await setPaymentStatus(settlementId, 'marked_paid', 'suggested')
      if (changed) void notifyPaymentEventAndRefresh(queryClient, tripId, payment.id, 'retracted')
      return payment
    },
    onSettled: () => void refreshMoney(queryClient, tripId),
  })
}
