/**
 * Payments Settle up keeps back until somebody has answered (review 143 item 2): money sent beyond a debt, or with no debt at all, is shown in words,
 * and nobody is asked to hand it back until it is confirmed. A debt that stood before the waiting money (141 M1) is asked for as usual.
 */
import { positions, type PositionInput } from '../../../lib/money/position'

/** The people who owe anything only because of money waiting for their confirmation: none of their payments is offered yet. */
export function heldPayers(input: PositionInput): Set<string> {
  const now = positions(input)
  // where they stand with the waiting payments left out altogether
  const before = positions({ ...input, settlements: input.settlements.filter((s) => s.status !== 'marked_paid') })
  return new Set([...now].filter(([id, minor]) => minor < 0 && (before.get(id) ?? 0) >= 0).map(([id]) => id))
}
