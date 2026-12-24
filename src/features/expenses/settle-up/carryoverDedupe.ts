/** Which trips a debt may be brought over from. Pure, apart from useCarryoverCandidates (which imports supabase at module scope). */

/**
 * A source trip is only eligible for carryover candidates when it is
 * completed AND its base currency matches the TARGET trip's base currency.
 * There is no FX-conversion path for carryovers (settlement_carryovers has
 * no fx_rate concept), so offering a cross-currency fold would store an
 * amount the target trip's balance math cannot use -- worse, reading its
 * minor units 1:1 would count JPY 10,000 as GBP 100.00 (~2x its real
 * value). Cross-currency source trips are therefore not offered at all,
 * rather than converted.
 */
export function isEligibleCarryoverSourceTrip(
  trip: { status: string | null; base_currency: string },
  targetBaseCurrency: string
): boolean {
  return trip.status === 'trip_completed' && trip.base_currency === targetBaseCurrency
}
