import { formatMoney, formatMoneyRange } from '../../../lib/money/format'
import type { YourCostModel } from '../../../lib/cost/yourCost'

/** "What it might cost" for somebody who has not replied. */
export interface MightCost {
  /** Always an estimate, always "≈". */
  amount: string
  meta: string
}

/**
 * The plan's own prices when it has any; otherwise the organisers' one rough figure; otherwise null and the section is left out. It never says anything
 * about whether the person is going.
 */
export function mightCost(
  model: YourCostModel | null,
  trip: { base_currency?: string | null; estimated_accommodation_cost?: number | null; accommodation_cost_currency?: string | null }
): MightCost | null {
  const counted = model?.lines.filter((l) => !l.notShared && l.low != null) ?? []
  if (model && model.totals.high > 0 && counted.some((l) => l.kind !== 'estimate')) {
    return { amount: formatMoneyRange(model.totals.low, model.totals.high, model.currency, { estimate: true }), meta: 'For one person, from what’s in the plan' }
  }
  const rough = trip.estimated_accommodation_cost
  if (rough == null || !Number.isFinite(rough) || rough <= 0) return null
  const base = trip.base_currency || 'GBP'
  const own = trip.accommodation_cost_currency || base
  const entered = formatMoney(rough, own, { mode: 'estimate' })
  const converted = counted.find((l) => l.kind === 'estimate')?.low
  if (own !== base && converted != null) {
    return { amount: formatMoney(converted, base, { mode: 'estimate' }), meta: `The organiser’s rough figure, for one person (${entered})` }
  }
  return { amount: entered, meta: 'The organiser’s rough figure, for one person' }
}
