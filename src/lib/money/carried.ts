/**
 * A balance carried OUT of a trip into another is owed there, so on the trip it came from it counts as dealt with: the same line the other way round.
 * The rule of the database's trip_ledger_minor (20261224140000) and of the to-do snapshot behind the emails: the trip's own currency, a destination that
 * counts in that currency (one the viewer cannot see is taken to), and only between people of the source trip.
 */
export interface CarriedLine {
  trip_id: string
  source_trip_id: string
  from_user_id: string
  to_user_id: string
  currency: string
}

export function carriedOutAsLines<T extends CarriedLine>(
  tripId: string,
  rows: readonly T[],
  trips: ReadonlyArray<{ id: string; base_currency: string | null }>,
  memberIds: ReadonlyArray<string>
): Array<T & { movedTo: string }> {
  const baseOf = new Map(trips.map((t) => [t.id, t.base_currency || 'GBP']))
  const base = baseOf.get(tripId) ?? 'GBP'
  const here = new Set(memberIds)
  return rows
    .filter((c) => c.source_trip_id === tripId && c.trip_id !== tripId && c.currency === base && (baseOf.get(c.trip_id) ?? base) === base && here.has(c.from_user_id) && here.has(c.to_user_id))
    .map((c) => ({ ...c, from_user_id: c.to_user_id, to_user_id: c.from_user_id, movedTo: c.trip_id }))
}
