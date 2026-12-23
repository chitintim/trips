// Who gets NO email arising from a trip (20261224130000, security review 117 M2): people on it who did not get there by their own action (somebody else added them and they have
// done nothing on it since). The database says who (emails_held_back, service role only). A database without that function holds nobody back, as before. Any other failure
// THROWS: a sender that cannot find out sends nothing.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export type HeldBack = (tripId: string, userId: string) => boolean

export async function loadHeldBack(db: Db, tripIds: readonly string[]): Promise<HeldBack> {
  const ids = [...new Set(tripIds)]
  if (ids.length === 0 || typeof db?.rpc !== 'function') return () => false
  const { data, error } = await db.rpc('emails_held_back', { p_trip_ids: ids })
  if (error) {
    if (error.code === '42883' || error.code === 'PGRST202') return () => false
    throw new Error('could not read who may be emailed')
  }
  if (!Array.isArray(data)) throw new Error('could not read who may be emailed')
  const set = new Set(data as string[])
  return (tripId, userId) => set.has(`${tripId}:${userId}`)
}
