/**
 * Event editor cost field <-> `trip_timeline_events.metadata.cost`
 * (via the frozen readEventCost / withEventCost). Pure and tested.
 */
import { readEventCost, withEventCost, type EventCost } from '../../../lib/cost/yourCost'
import type { Json } from '../../../types/database.types'
import { readMoneyBox, type StoredAmount } from '../../../lib/money/moneyBox'

export type EventCostBasis = EventCost['basis']

export const EVENT_COST_BASES: ReadonlyArray<{ value: EventCostBasis; label: string }> = [
  { value: 'each', label: 'Each person pays' },
  { value: 'total_split', label: 'One price, split between everyone going' },
]

export interface EventCostFormValues {
  costAmount: string
  costCurrency: string
  costBasis: EventCostBasis
}

export function costFormFromEvent(metadata: Json | null | undefined, fallbackCurrency: string): EventCostFormValues {
  const cost = readEventCost(metadata)
  return cost
    ? { costAmount: String(cost.amount), costCurrency: cost.currency, costBasis: cost.basis }
    : { costAmount: '', costCurrency: fallbackCurrency, costBasis: 'each' }
}

/** A message when the amount is unusable, else null. Blank is fine (no cost). */
export function validateEventCost(v: EventCostFormValues, stored?: StoredAmount): string | null {
  return readMoneyBox(v.costAmount, v.costCurrency, stored).problem
}

/** New metadata for the event: `cost` set (positive amount) or removed (blank / 0); other keys kept. */
export function applyEventCost(existing: Json | null | undefined, v: EventCostFormValues): Json {
  const saved = costFormFromEvent(existing, v.costCurrency)
  const n = readMoneyBox(v.costAmount, v.costCurrency, { text: saved.costAmount, currency: saved.costCurrency }).value ?? 0
  return withEventCost(existing, n > 0 ? { amount: n, currency: v.costCurrency, basis: v.costBasis } : null)
}
