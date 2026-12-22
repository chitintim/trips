import { useCallback, useMemo, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { Button, Card, EmptyState, Skeleton } from '../../../components/ui'
import { useTrips } from '../../../lib/queries/useTrip'
import { TripCard } from './TripCard'
import { CreateTripWizard } from './CreateTripWizard'
import { LandingRedirectPrompt } from './LandingRedirectPrompt'
import { PutAwayTrips } from './PutAwayTrips'
import { isArchived } from '../../trip-lifecycle/lib/lifecycle'
import { isMyTrip, orderDashboardTrips } from '../lib/landing'
import { tripToday, useClockKey } from '../../../lib/time'

/**
 * Non-admin "my trips" dashboard with the v2.1 landing rules
 * (UX_REDESIGN.md Part 2):
 * - Fresh app entry with exactly ONE active (non-completed) trip → redirect
 *   straight into it. In-app navigation back to the dashboard never
 *   redirects (only the initial history entry does).
 * - Cards ordered active-with-your-actions → active → upcoming; past trips
 *   collapse behind a toggle.
 */
export function MemberDashboard() {
  const { user } = useAuth()
  const { data: trips, isLoading } = useTrips()
  const [createOpen, setCreateOpen] = useState(false)
  const [showPast, setShowPast] = useState(false)

  // Re-sorts when any listed trip's own date turns (midnight there), not every minute.
  const dayKey = useClockKey(useCallback((nowMs: number) => (trips ?? []).map((t) => tripToday(t, nowMs)).join(), [trips]))

  const { myTrips, publicTrips, archivedTrips, hiddenTrips } = useMemo(() => {
    if (!trips || !user) return { myTrips: [], publicTrips: [], archivedTrips: [], hiddenTrips: [] }
    const mine = trips.filter((t) => isMyTrip(t, user.id))
    return {
      // Archived and hidden trips are out of the main list, each in its own section below (hidden wins).
      myTrips: mine.filter((t) => !t.hidden && !isArchived(t)),
      archivedTrips: mine.filter((t) => !t.hidden && isArchived(t)),
      hiddenTrips: mine.filter((t) => t.hidden),
      publicTrips: trips
        .filter((t) => !isMyTrip(t, user.id) && !isArchived(t) && t.start_date >= tripToday(t))
        .sort((a, b) => a.start_date.localeCompare(b.start_date)),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trips, user, dayKey])

  // Landing rule (revised): the old instant single-active-trip redirect is
  // superseded by the countdown prompt below (LandingRedirectPrompt), which
  // handles the once-per-session guard and announcement sequencing itself.

  // The database counted what waits for this person in the same call that listed the trips.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => orderDashboardTrips(myTrips, Object.fromEntries(myTrips.map((t) => [t.id, t.attention_count ?? 0]))), [myTrips, dayKey])

  if (isLoading) {
    return (
      <div className="p-4 space-y-4 max-w-4xl mx-auto">
        <Skeleton variant="card" height={100} />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Skeleton variant="card" height={160} />
          <Skeleton variant="card" height={160} />
          <Skeleton variant="card" height={160} />
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 space-y-8 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-[var(--text-primary)]">Your trips</h2>
          <p className="text-[var(--text-secondary)] mt-1">Where are you headed next?</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>+ New trip</Button>
      </div>

      <div>
        {myTrips.length === 0 && (archivedTrips.length > 0 || hiddenTrips.length > 0) ? (
          <Card>
            <Card.Content className="py-8">
              <EmptyState icon="🧳" title="No current trips" description="Your other trips are archived or hidden. Open the list below to see them." />
            </Card.Content>
          </Card>
        ) : myTrips.length === 0 ? (
          <Card>
            <Card.Content className="py-12">
              <EmptyState
                icon="🧳"
                title="No trips yet"
                description="Create your first trip to get started."
                action={<Button onClick={() => setCreateOpen(true)}>+ New trip</Button>}
              />
            </Card.Content>
          </Card>
        ) : (
          <div className="space-y-6">
            {ordered.active.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {ordered.active.map((trip) => (
                  <TripCard key={trip.id} trip={trip} />
                ))}
              </div>
            )}

            {ordered.past.length > 0 && (
              <div>
                <button
                  onClick={() => setShowPast((v) => !v)}
                  className="flex items-center gap-2 text-sm font-semibold text-[var(--text-muted)] uppercase tracking-wide mb-3"
                  aria-expanded={showPast}
                >
                  <span aria-hidden="true">{showPast ? '▾' : '▸'}</span>
                  Past trips ({ordered.past.length})
                </button>
                {showPast && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {ordered.past.map((trip) => (
                      <TripCard key={trip.id} trip={trip} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <PutAwayTrips title="Archived" trips={archivedTrips} />
      <PutAwayTrips title="Hidden from your list" trips={hiddenTrips} unhide />

      {publicTrips.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3">Other public trips</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {publicTrips.map((trip) => (
              <TripCard key={trip.id} trip={trip} />
            ))}
          </div>
        </div>
      )}

      <CreateTripWizard isOpen={createOpen} onClose={() => setCreateOpen(false)} />
      <LandingRedirectPrompt />
    </div>
  )
}
