import { describe, expect, it } from 'vitest'
import type { YourCostModel } from '../../../lib/cost/yourCost'
import { mightCost } from './mightCost'

const model = (lines: Array<{ kind: string; low: number | null }>, low = 0, high = 0) =>
  ({ currency: 'GBP', lines, totals: { low, high } }) as unknown as YourCostModel
const trip = { base_currency: 'GBP', estimated_accommodation_cost: 500, accommodation_cost_currency: 'GBP' }

describe('What it might cost', () => {
  it('uses the plan’s prices when there are any, always as an estimate', () => {
    expect(mightCost(model([{ kind: 'option', low: 938 }], 938, 938), trip)?.amount).toBe('≈£938')
    expect(mightCost(model([{ kind: 'option', low: 60 }], 60, 140), trip)?.amount).toMatch(/^≈£60 – £140$/)
  })
  it('falls back to the organiser’s rough figure, converted when it is in another currency', () => {
    expect(mightCost(model([{ kind: 'estimate', low: 500 }], 500, 500), trip)).toEqual({ amount: '≈£500', meta: 'The organiser’s rough figure, for one person' })
    const yen = mightCost(model([{ kind: 'estimate', low: 1139 }], 1139, 1139), { base_currency: 'GBP', estimated_accommodation_cost: 246795, accommodation_cost_currency: 'JPY' })
    expect(yen?.amount).toMatch(/^≈£1,1\d\d$/)
    expect(yen?.meta).toContain('¥')
    expect(mightCost(null, trip)?.amount).toBe('≈£500')
  })
  it('is left out when there is neither', () => {
    expect(mightCost(model([]), { base_currency: 'GBP' })).toBeNull()
    expect(mightCost(model([{ kind: 'option', low: null }]), { base_currency: 'GBP', estimated_accommodation_cost: 0 })).toBeNull()
  })
})
