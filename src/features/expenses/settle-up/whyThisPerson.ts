/**
 * "Why do I pay Olivia the lot when I owe Marcus too?" Compares what Settle up suggests for me (fewest payments) with what I owe each person on their own
 * (`computeRemainingSuggestions(…, false)`). Words only: both lists are worked out elsewhere.
 */
import type { Transaction } from '../../../lib/debtMinimization'
import { toMinorUnits } from '../../../lib/money'

export interface Why {
  sentence: string
  /** Person by person: what I would pay them, and anything they would pay me. */
  without: { userId: string; name: string; amount: number; theyPayMe: boolean }[]
}

/** Two ways of adding up the same ledger can differ by a penny or two of rounding: that is not a difference worth explaining. */
const ROUNDING_MINOR = 2

export function whyThisPerson(input: { suggested: ReadonlyArray<Transaction>; direct: ReadonlyArray<Transaction>; viewerId: string | undefined; currency: string; firstName: (userId: string) => string }): Why | null {
  const { suggested, direct, viewerId, currency, firstName } = input
  const mine = suggested.filter((t) => t.from === viewerId)
  if (mine.length === 0) return null
  const minor = (n: number) => toMinorUnits(n, currency)
  const alone = new Map(direct.filter((t) => t.from === viewerId).map((t) => [t.to, minor(t.amount)]))
  const same = mine.length === alone.size && mine.every((t) => Math.abs(minor(t.amount) - (alone.get(t.to) ?? -Infinity)) <= ROUNDING_MINOR)
  if (same) return null

  // "they pass on what the others are due" only of somebody who does owe others: not after a balance has moved to another trip, where they keep it all
  const paysTheLot = mine.length === 1 && minor(mine[0].amount) > (alone.get(mine[0].to) ?? 0) + ROUNDING_MINOR && direct.some((t) => t.from === mine[0].to)
  return {
    sentence: paysTheLot
      ? `You pay ${firstName(mine[0].to)} the lot, and they pass on what the others are due. That way there are fewer payments, and your total is the same.`
      : 'Payments are combined so there are fewer of them, which is why you may be paying somebody you don\'t owe directly. Your total is the same.',
    without: [
      ...direct.filter((t) => t.from === viewerId).map((t) => ({ userId: t.to, name: firstName(t.to), amount: t.amount, theyPayMe: false })),
      ...direct.filter((t) => t.to === viewerId).map((t) => ({ userId: t.from, name: firstName(t.from), amount: t.amount, theyPayMe: true })),
    ],
  }
}
