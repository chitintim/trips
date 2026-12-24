/** Payments: record (both ways), mark paid, confirm, "hasn't arrived", take back, on behalf, remove, carry over, freeze / unfreeze, duplicate removal, payment details. */
import { describe, expect, it } from 'vitest'
import { recordPayment, useRecordPayment, useRemoveRecordedPayment } from '../../../../src/lib/queries/useRecordPayment'
import {
  confirmReceivedPayment, useCreateSettlementCarryover, useFreezeSettlements, useReceiverDisputeReceipt, useRemoveDuplicateSettlement, useRetractPayment, useSettleOnBehalf, useUnfreezeSettlements,
  useUpdateSettlementStatus, type Settlement,
} from '../../../../src/lib/queries/useSettlements'
import { fetchSettlements } from '../../../../src/lib/queries/readSettlements'
import { buildCarryover, buildMarkPaidDetails, buildOtherPaymentDetails, buildPayReturnDetails } from '../../../../src/features/expenses/settle-up/paymentPayloads'
import { buildFreezeSuggestions, knownPaidIds } from '../../../../src/features/expenses/settle-up/settlementFreeze'
import { buildSnapshot, computeRemainingSuggestions, dedupeTransactions } from '../../../../src/features/expenses/settle-up/settleUpLogic'
import { computeBalances } from '../../../../src/features/expenses/lib/balances'
import { saveOtherPaymentDetails, savePaymentHandles } from '../../../../src/features/expenses/settle-up/paymentWrites'
import { checkHandleForm } from '../../../../src/features/expenses/settle-up/pay/handles'
import { ANNA, BEN, CAT, ORG, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate, queryClient, refused } from '../harness'
import { moneyOf } from '../live'
import { addPlain } from './money'

const status = (id: string) => one<{ status: string; payment_method: string | null; receipt_disputed_at: string | null }>(`select status, payment_method, receipt_disputed_at from public.settlements where id = $1`, [id])

/** BEN and CAT each owe ANNA 20. */
async function owing() {
  const trip = await seedTrip()
  sb.signIn(ANNA)
  await addPlain(trip)
  return trip
}

/** The Freeze button's write, computed from the trip's rows as SettleUpTab computes it. */
async function freeze(trip: string) {
  const { expenses, settlements, carryovers } = await moneyOf(trip)
  const people = [ORG, ANNA, BEN, CAT].map((id) => ({ userId: id, name: id }))
  const toInsert = dedupeTransactions(computeRemainingSuggestions(expenses, settlements, people, 'GBP', true, carryovers))
  const { balances } = computeBalances(expenses, settlements, people.map((p) => p.userId), 'GBP', carryovers)
  const snapshot = buildSnapshot(toInsert, people, new Map(balances.map((b) => [b.userId, b.netBalanceMinor])), 'GBP')
  return mutate(() => useFreezeSettlements(trip), { snapshot, suggestions: buildFreezeSuggestions(toInsert, 'GBP'), knownPaidIds: knownPaidIds(settlements) })
}

describe('payments', () => {
  it('records "I paid", the receiver says it has not arrived, the payer takes it back and removes it', async () => {
    const trip = await owing()
    sb.signIn(BEN)
    const clientId = uuid()
    const made = await mutate(() => useRecordPayment(trip), { toUserId: ANNA, amountMajor: 20, note: 'cash', method: 'Cash', paidOn: iso(0), clientId, askDuplicate: true })
    expect((await status(made.id)).status).toBe('marked_paid')
    await refused(() => recordPayment({ tripId: trip, toUserId: ANNA, amountMajor: 20, clientId: uuid(), askDuplicate: true }), 'possible_duplicate')
    sb.signIn(ANNA)
    await mutate(() => useReceiverDisputeReceipt(trip), made.id)
    expect((await status(made.id)).receipt_disputed_at).not.toBeNull()
    sb.signIn(BEN)
    // a payment recorded by hand has no suggestion to go back to: the button says "Remove this payment"
    await mutate(() => useRemoveRecordedPayment(trip), made.id)
    expect(await status(made.id)).toBeUndefined()
  })

  it('records "they paid me" (confirmed at once), with "record anyway" over the amount owed, and removes it', async () => {
    const trip = await owing()
    sb.signIn(ANNA)
    const made = await mutate(() => useRecordPayment(trip), { toUserId: ANNA, fromUserId: CAT, amountMajor: 25, clientId: uuid(), confirmOver: true, askDuplicate: false })
    expect((await status(made.id)).status).toBe('confirmed')
    await mutate(() => useRemoveRecordedPayment(trip), made.id)
  })

  it('freezes, marks paid (sheet and pay-app return), takes back, confirms, settles on behalf, unfreezes', async () => {
    const trip = await owing()
    sb.signIn(ORG)
    await freeze(trip)
    const rows = await fetchSettlements(trip)
    const bens = rows.find((r) => r.from_user_id === BEN)!
    const cats = rows.find((r) => r.from_user_id === CAT)!
    sb.signIn(BEN)
    await mutate(() => useUpdateSettlementStatus(trip), { settlementId: bens.id, status: 'marked_paid', ...buildMarkPaidDetails('Bank transfer', ' sent ', iso(0)) })
    expect((await status(bens.id)).payment_method).toBe('Bank transfer')
    sb.signIn(ANNA)
    await mutate(() => useReceiverDisputeReceipt(trip), bens.id)
    sb.signIn(BEN)
    await mutate(() => useRetractPayment(trip), bens.id) // "I haven't paid yet"
    await mutate(() => useUpdateSettlementStatus(trip), { settlementId: bens.id, status: 'marked_paid', ...buildPayReturnDetails('Monzo') })
    sb.signIn(ANNA)
    await mutate(() => useUpdateSettlementStatus(trip), { settlementId: bens.id, status: 'confirmed' })
    expect((await status(bens.id)).status).toBe('confirmed')
    sb.signIn(ORG)
    const onBehalf = async (to: 'marked_paid' | 'confirmed') => {
      const s = (await fetchSettlements(trip)).find((r) => r.id === cats.id) as Settlement
      const out = await mutate(() => useSettleOnBehalf(trip), { settlement: s, to, actorId: ORG, payerName: 'Cat', receiverName: 'Anna' })
      expect(out.logged).toBe(true)
    }
    await onBehalf('marked_paid')
    await onBehalf('confirmed')
    await mutate(() => useUnfreezeSettlements(trip), undefined as never)
    expect((await one<{ s: unknown }>(`select settlement_snapshot as s from public.trips where id = $1`, [trip])).s).toBeNull()
  })

  it('lets the assistant confirm a received payment and an organiser remove a duplicate', async () => {
    const trip = await owing()
    sb.signIn(BEN)
    const a = await recordPayment({ tripId: trip, toUserId: ANNA, amountMajor: 10, clientId: uuid() })
    await recordPayment({ tripId: trip, toUserId: ANNA, amountMajor: 10, clientId: uuid() })
    sb.signIn(ORG)
    await mutate(() => useRemoveDuplicateSettlement(trip), a.id)
    const left = (await fetchSettlements(trip))[0]
    sb.signIn(ANNA)
    expect(await confirmReceivedPayment(queryClient(), trip, left.id)).not.toBe(false)
  })

  it('brings an old balance over from another trip', async () => {
    const old = await seedTrip([ANNA, BEN], { start: -40, end: -36, status: 'trip_completed' })
    const trip = await seedTrip()
    // Ben really does owe it there: nobody, organiser or not, can bring over what is not owed
    const dinner = uuid()
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,12.5,'GBP','r',current_date - 38)`, [dinner, old, ORG])
    await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,12.5)`, [dinner, BEN])
    sb.signIn(ORG)
    await mutate(() => useCreateSettlementCarryover(trip), buildCarryover({ sourceTripId: old, otherUserId: BEN, netAmount: 12.5, currency: 'GBP' }, ORG))
    expect((await moneyOf(trip)).carryovers).toHaveLength(1)
  })
})

describe('payment details', () => {
  it('saves handles and the free-text details as the sheet does', async () => {
    sb.signIn(ANNA)
    const check = checkHandleForm({ paypal: 'annaable', revolut: 'annaable', monzo: 'annaable', wise: 'https://wise.com/pay/me/annaable', uk_sort_code: '12-34-56', uk_account_number: '12345678', uk_account_name: 'Anna Able' } as never)
    expect(check.errors).toEqual({})
    expect((await savePaymentHandles(check.handles)).error).toBeNull()
    const b = await saveOtherPaymentDetails(ANNA, buildOtherPaymentDetails([{ label: 'PayNow', value: '999' } as never], 'cash is fine'))
    expect(b.data).toHaveLength(1)
  })
})
