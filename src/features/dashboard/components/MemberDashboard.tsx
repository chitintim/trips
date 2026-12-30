// one-primary: the header button is filled only with no current trip, and never shows beside the empty state button
import { aheadOfNeed } from '../../../lib/aheadOfNeed'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { Banner, Button, Card, EmptyState, Section, Skeleton, useToast } from '../../../components/ui'
import { loadView } from '../../../lib/queries/loadView'
import { useTrips } from '../../../lib/queries/useTrip'
import { useOnline } from '../../../lib/useOnline'
import { TripCard } from './TripCard'
import { TripRow } from './TripRow'
import { PutAwayTrips } from './PutAwayTrips'
import { isArchived } from '../../trip-lifecycle/lib/lifecycle'
import { isMyTrip, orderDashboardTrips } from '../lib/landing'
import { tripToday, useClockKey } from '../../../lib/time'
import { lazyWithRetry } from '../../../lib/lazyWithRetry'
import { whenIdle } from '../lib/whenIdle'

// The wizard reaches into Today, People and Expenses, so it is not part of the page: fetched once the page is idle, or on "New trip".
const importWizard = () => import('./CreateTripWizard')
const CreateTripWizard = lazyWithRetry(() => importWizard().then((m) => ({ default: m.CreateTripWizard })))

/**
 * "Your trips", for everybody: the next trip first (under way, else the nearest upcoming one),
 * then the other current trips, then past trips, always visible. A card is the way into its trip, so "New trip" is
 * outlined while a current trip is listed and filled only when there is none. Nothing here moves the person on by itself.
 */
export function MemberDashboard() {
  const { user } = useAuth()
  const online = useOnline()
  const tripsQuery = useTrips()
  const { data: trips, refetch } = tripsQuery
  const load = loadView(tripsQuery)
  const isLoading = load === 'loading'
  const [createOpen, setCreateOpen] = useState(false)
  // The wizard is mounted from the first time it is asked for, and stays, so that closing it works as before.
  const [wizardUsed, setWizardUsed] = useState(false)
  const [opening, setOpening] = useState(false)
  const { showToast } = useToast()
  useEffect(() => whenIdle(() => void aheadOfNeed(importWizard)), [])
  const newTrip = async () => {
    setOpening(true)
    try {
      await importWizard()
      setWizardUsed(true)
      setCreateOpen(true)
    } catch {
      showToast({ type: 'error', message: "Couldn't open the new trip form. Check your connection and try again." })
    } finally {
      setOpening(false)
    }
  }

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

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => orderDashboardTrips(myTrips), [myTrips, dayKey])

  const loadFailed = load === 'failed'
  const noTrips = !isLoading && !loadFailed && myTrips.length === 0
  const putAway = archivedTrips.length > 0 || hiddenTrips.length > 0
  // From 1024px the trips that are over or out of the way get a column of their own, when there is something for both columns.
  const hasAside = ordered.past.length > 0 || putAway || publicTrips.length > 0
  const twoColumns = !isLoading && !loadFailed && hasAside && (ordered.active.length > 0 || noTrips)

  return (
    <div
      data-two-columns={twoColumns ? '' : undefined}
      className={`mx-auto max-w-[44rem] space-y-6 px-4 pb-8 ${twoColumns ? 'lg:grid lg:max-w-[65.5rem] lg:grid-cols-[minmax(0,42rem)_20rem] lg:items-start lg:gap-6 lg:space-y-0' : ''}`}
    >
      <div className="space-y-3">
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-3">
          <h2 className="text-title text-[var(--text-primary)]">Your trips</h2>
          {/* With no trips at all the empty state holds the button. */}
          {!isLoading && !(noTrips && !putAway) && (
            <Button size="sm" variant={ordered.active.length > 0 ? 'secondary' : 'primary'} onClick={() => void newTrip()} isLoading={opening}>
              New trip
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="space-y-3">
            <Skeleton variant="card" height={180} />
            <Card>
              <Skeleton variant="list" lines={3} />
            </Card>
          </div>
        ) : loadFailed ? (
          <Banner
            tone="danger"
            role="alert"
            action={
              <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          >
            {online ? "Couldn't load your trips." : "Your trips aren't saved on this phone. Open Trips with signal to see them."}
          </Banner>
        ) : noTrips && putAway ? (
          <Card>
            <EmptyState compact title="No current trips" description="Your other trips are archived or hidden. Open the list below to see them." />
          </Card>
        ) : noTrips ? (
          <Card>
            <EmptyState compact title="No trips yet" description="Start one, then invite your friends." action={<Button onClick={() => void newTrip()} isLoading={opening}>New trip</Button>} />
          </Card>
        ) : (
          ordered.active.map((trip) => <TripCard key={trip.id} trip={trip} />)
        )}
      </div>

      {hasAside && (
        <div className="space-y-6">
        {ordered.past.length > 0 && (
          <Section title="Past trips">
            <Card noPadding>
              {ordered.past.map((trip) => (
                <TripRow key={trip.id} trip={trip} />
              ))}
            </Card>
          </Section>
        )}

        <PutAwayTrips title="Archived" trips={archivedTrips} />
        <PutAwayTrips title="Hidden from your list" trips={hiddenTrips} unhide />

        {publicTrips.length > 0 && (
          <Section title="Other public trips">
            <Card noPadding>
              {publicTrips.map((trip) => (
                <TripRow key={trip.id} trip={trip} going />
              ))}
            </Card>
          </Section>
        )}
        </div>
      )}

      {wizardUsed && (
        <Suspense fallback={null}>
          <CreateTripWizard isOpen={createOpen} onClose={() => setCreateOpen(false)} />
        </Suspense>
      )}
    </div>
  )
}
