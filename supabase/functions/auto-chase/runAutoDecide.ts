// Auto-decide pass (Phase 4D): for every open question whose answer-by time passed within the last 48 hours, on trips that are not finished and have not
// switched auto_decide off, ask the database to decide it (auto_decide_question: a clear leader only; ties, no answers, Own choice and date polls are refused
// there). One trip failing never stops the others; fail-soft when the SQL function is not installed. The "We have an answer" email is NOT sent from here:
// the announcement step finds the poll_closed activity row this call writes, exactly as it does for an organiser's decision. (The decision rules live in
// autoDecide.ts; this file only finds the candidates and calls them.)
import { autoDecideDeadlineBounds, type AutoDecideSectionRow, type AutoDecideSummary, isAutoDecideCandidate, runAutoDecide } from './autoDecide.ts'
import type { Db, TripCtx } from './types.ts'

export type AutoDecideReport = AutoDecideSummary & { candidates: number }

export async function autoDecidePass(db: Db, now: Date, trips: readonly TripCtx[], opts: { dry?: boolean } = {}): Promise<AutoDecideReport> {
  const total: AutoDecideReport = { candidates: 0, attempted: 0, decided: 0, tied: 0, skipped: 0, errors: 0, rpcMissing: false }
  try {
    const { from, to } = autoDecideDeadlineBounds(now)
    const { data, error } = await db
      .from('planning_sections')
      .select('id, title, status, vote_deadline, metadata, trip_id')
      .neq('status', 'completed')
      .gte('vote_deadline', from)
      .lte('vote_deadline', to)
    if (error) { console.warn('[auto-chase] auto-decide: candidate query failed, skipping:', error.code ?? ''); return total }
    const tripById = new Map(trips.map((t) => [t.id, t]))
    const byTrip = new Map<string, string[]>()
    for (const row of (data ?? []) as Array<AutoDecideSectionRow & { trip_id: string }>) {
      const trip = tripById.get(row.trip_id)
      if (!trip || !isAutoDecideCandidate(row, { status: trip.status, end_date: trip.end_date, chase_settings: trip.chase_settings, time_zone: trip.time_zone } as Parameters<typeof isAutoDecideCandidate>[1], now)) continue
      byTrip.set(row.trip_id, [...(byTrip.get(row.trip_id) ?? []), row.id])
      total.candidates++
    }
    if (opts.dry) return total
    for (const [tripId, ids] of byTrip) {
      try {
        const r = await runAutoDecide({ rpc: (fn, args) => db.rpc(fn, args) }, ids)
        total.attempted += r.attempted
        total.decided += r.decided
        total.tied += r.tied
        total.skipped += r.skipped
        total.errors += r.errors
        if (r.rpcMissing) { total.rpcMissing = true; break }
      } catch (e) {
        total.errors++
        console.warn('[auto-chase] auto-decide failed for a trip, continuing:', tripId, e instanceof Error ? e.message.slice(0, 120) : 'error')
      }
    }
  } catch (e) {
    console.warn('[auto-chase] auto-decide pass failed, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
  }
  return total
}
