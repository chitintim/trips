// An archived trip sends no email of any kind (20261223110000_trip_lifecycle.sql). Every notice path asks here.
// Fails open: a database without the column (or a read that fails) behaves as before archiving existed.

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export async function tripIsArchived(db: Db, tripId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from('trips').select('archived_at').eq('id', tripId).maybeSingle()
    return !error && !!data?.archived_at
  } catch {
    return false
  }
}

/** Every archived trip, for passes that read across trips. Empty when unreadable. */
export async function archivedTripIds(db: Db): Promise<Set<string>> {
  try {
    const { data, error } = await db.from('trips').select('id').not('archived_at', 'is', null)
    if (error || !Array.isArray(data)) return new Set()
    return new Set((data as Array<{ id: string }>).map((t) => t.id))
  } catch {
    return new Set()
  }
}
