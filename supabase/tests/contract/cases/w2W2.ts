// Real calls that package W2 of round 3's second wave adds or changes. One case per call site, through the app's own function.
import { describe, expect, it } from 'vitest'
import { useFreezeSettlements } from '../../../../src/lib/queries/useSettlements'
import { buildFreezeSuggestions, knownPaidIds } from '../../../../src/features/expenses/settle-up/settlementFreeze'
import { buildSnapshot, computeRemainingSuggestions } from '../../../../src/features/expenses/settle-up/settleUpLogic'
import { freezeListKey } from '../../../../src/features/expenses/settle-up/view/freezeList'
import { computeBalances } from '../../../../src/features/expenses/lib/balances'
import { ANNA, BEN, CAT, ORG, one, sb, seedTrip } from '../world'
import { mutate } from '../harness'
import { moneyOf } from '../live'
import { addPlain } from './money'

const people = [ORG, ANNA, BEN, CAT].map((id) => ({ userId: id, name: id }))

/** What the freeze step lists for a choice, from the trip's rows. */
async function listed(trip: string, fewest: boolean) {
  const { expenses, settlements, carryovers } = await moneyOf(trip)
  return { list: computeRemainingSuggestions(expenses, settlements, people, 'GBP', fewest, carryovers), expenses, settlements, carryovers }
}

async function freeze(trip: string, fewest: boolean) {
  const { list, expenses, settlements, carryovers } = await listed(trip, fewest)
  const { balances } = computeBalances(expenses, settlements, people.map((p) => p.userId), 'GBP', carryovers)
  const snapshot = buildSnapshot(list, people, new Map(balances.map((b) => [b.userId, b.netBalanceMinor])), 'GBP')
  const written = await mutate(() => useFreezeSettlements(trip), { snapshot, suggestions: buildFreezeSuggestions(list, 'GBP'), knownPaidIds: knownPaidIds(settlements) })
  return { written, list }
}

/** The stored proposals, in the form the step's list is compared in. */
async function stored(trip: string) {
  const { rows } = await one<{ rows: { from: string; to: string; amount: number }[] }>(
    `select coalesce(jsonb_agg(jsonb_build_object('from', from_user_id, 'to', to_user_id, 'amount', amount)), '[]'::jsonb) as rows from public.settlements where trip_id = $1 and status = 'suggested'`,
    [trip]
  )
  return freezeListKey(rows.map((r) => ({ ...r, amount: Number(r.amount), fromName: '', toName: '' })), 'GBP')
}

/** ANNA paid for BEN, BEN paid for CAT: paying each other back is two payments, fewest payments is one. */
async function chain() {
  const trip = await seedTrip()
  sb.signIn(ANNA)
  await addPlain(trip, ANNA, [BEN])
  sb.signIn(BEN)
  await addPlain(trip, BEN, [CAT])
  sb.signIn(ORG)
  return trip
}

describe('freezing with the choice made in the step', () => {
  it.each([
    [true, 1],
    [false, 2],
  ])('stores exactly the rows the step shows (fewest payments: %s)', async (fewest, count) => {
    const trip = await chain()
    const { written, list } = await freeze(trip, fewest)
    expect(list).toHaveLength(count)
    expect(written.inserted).toBe(count)
    expect(await stored(trip)).toBe(freezeListKey(list, 'GBP'))
  })

  it('a second organiser with the other choice leaves one set of rows, and the reply says it replaced some', async () => {
    const trip = await chain()
    await freeze(trip, true)
    const second = await freeze(trip, false)
    // the second screen had seen no proposals, so a number here is how it knows somebody else froze
    expect(second.written.deletedSuggested).toBe(1)
    expect(await stored(trip)).toBe(freezeListKey(second.list, 'GBP'))
  })
})
