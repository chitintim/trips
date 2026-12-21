// Stage sync (Phase 4D): when a trip's DATES say it has started or finished but the stored trips.status lags, move the stored status FORWARD to match.
// Rule (stageSyncTarget): dates present and sane, never backwards, never a finished trip. Compare-and-set on the old status, so a concurrent organiser
// edit always wins. Logs a status_changed activity row (automatic, no actor). Fail-soft: never throws.
//
// "Is today past the end date" is read on the TRIP's own clock. The activity feed is writable by any participant, so a status change only counts as an
// organiser's decision (and stops the sync fighting it) when its actor is an ORGANISER of the trip (SEC-8): a forged row cannot freeze a trip's stage.
import { lastHumanStatusChange, stageSyncTarget } from './autoDecide.ts'
import { readInWithFallback } from './loaders.ts'
import type { Db, TripCtx } from './types.ts'

export interface StageMove { trip_id: string; from: string; to: string }

export async function runStageSync(db: Db, now: Date, trips: readonly TripCtx[], opts: { dry?: boolean } = {}): Promise<StageMove[]> {
  const moved: StageMove[] = []
  try {
    for (const t of trips) {
      if (t.status === 'trip_completed' || !t.start_date || !t.end_date) continue
      try {
        if (!stageSyncTarget({ status: t.status, start_date: t.start_date, end_date: t.end_date }, t.today)) continue // cheap pre-check before the activity lookup
        const { data: changes, error: readError } = await db.from('activity_feed').select('actor, created_at, metadata').eq('trip_id', t.id).eq('verb', 'status_changed')
        if (readError) { console.warn('[auto-chase] stage sync: activity read failed, skipping a trip'); continue }
        const organisers = new Set(
          (await readInWithFallback<{ user_id: string }>(db, 'trip_participants', 'user_id', null, 'trip_id', [t.id], (q) => q.eq('role', 'organizer'), 'user_id')).map((r) => r.user_id),
        )
        const byOrganisers = ((changes ?? []) as Array<{ actor: string | null; created_at: string; metadata: unknown }>).filter((r) => !!r.actor && organisers.has(r.actor))
        const target = stageSyncTarget({ status: t.status, start_date: t.start_date, end_date: t.end_date }, t.today, lastHumanStatusChange(byOrganisers as Parameters<typeof lastHumanStatusChange>[0]))
        if (!target) continue
        if (opts.dry) { moved.push({ trip_id: t.id, from: t.status, to: target }); continue }
        const { data: updated, error: updError } = await db.from('trips').update({ status: target }).eq('id', t.id).eq('status', t.status).select('id')
        if (updError) { console.warn('[auto-chase] stage sync: update failed for a trip:', updError.code ?? ''); continue }
        if (!updated || updated.length === 0) continue // changed under us: leave it
        moved.push({ trip_id: t.id, from: t.status, to: target })
        const { error: actError } = await db.from('activity_feed').insert({
          trip_id: t.id, actor: null, verb: 'status_changed', entity: { type: 'trip', id: t.id, label: target }, metadata: { from: t.status, to: target, source: 'dates', auto: true },
        })
        if (actError) console.warn('[auto-chase] stage sync: activity log failed for a trip:', actError.code ?? '')
      } catch (e) {
        console.warn('[auto-chase] stage sync failed for a trip, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
      }
    }
  } catch (e) {
    console.warn('[auto-chase] stage sync failed, continuing:', e instanceof Error ? e.message.slice(0, 120) : 'error')
  }
  return moved
}
