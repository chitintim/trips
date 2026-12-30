import { aheadOfNeed } from '../aheadOfNeed'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { hashKey, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { useOnline } from '../useOnline'
import { Button, Card, EmptyState, Icon, IconButton, Skeleton } from '../../components/ui'
import { OfflineBanner } from '../../components/layout/OfflineBanner'
import { friendlyError } from '../errors/friendlyError'
import { useTrips } from '../queries/useTrip'
import { usePlaces } from '../queries/usePlaces'
import { useNotes } from '../queries/useNotes'
import { useEssentials } from '../queries/useEssentials'
import { savedCopyAt, setSavedCopyAt } from './savedCopy'
import { startedFromKeptPage } from './bootedFromKept'
import { savedGeneration } from './forget'
import { anchorKeys, putBack, type KeptQuery } from './record'
import { readCopy } from './store'
import { startSaving } from './saver'
import { keepAppWhenIdle } from './keepApp'

export interface SavedCopyGateProps {
  /** Which page it stands in front of. */
  page: 'trip' | 'list'
  children: ReactNode
}

/** With a connection that does not answer, how long before what is saved is shown instead of grey rows. */
export const SHOW_SAVED_AFTER_MS = 4_000
/** No copy and no answer: say so rather than spin for ever. */
export const GIVE_UP_AFTER_MS = 15_000
/** While a saved copy is on screen and the phone claims to be online, ask again this often. */
export const ASK_AGAIN_MS = 10_000
const PREFETCH_AFTER_MS = 2_000

/** What this page put back, until fresh data replaces it (moving between pages keeps the right time). */
interface Restored {
  savedAt: number
  generation: number
  queries: KeptQuery[]
}
const restored = new Map<string, Restored>()

/** The part is on screen as it was put back: nothing newer has arrived for it. */
function asPutBack(client: QueryClient, q: KeptQuery): boolean {
  return client.getQueryData(q.queryKey) !== undefined && (client.getQueryState(q.queryKey)?.dataUpdatedAt ?? 0) <= q.dataUpdatedAt
}

/**
 * The parts that keep the banner up while they are still the saved ones: those that date the copy, and those that move a money figure
 * (a balance carried from another trip, a payment, who is on the trip). A saved figure is never left looking like a fresh one.
 */
function shownAsSaved(tripId: string): string[] {
  const money = tripId ? ['participants', 'settlements', 'settlementCarryovers'].map((d) => ['trip', tripId, d]) : []
  return [...anchorKeys(tripId), ...money].map((k) => JSON.stringify(k))
}

/** Some part that dates the page is still the saved one. */
function stillSaved(client: QueryClient, tripId: string, entry: Restored | undefined): entry is Restored {
  if (!entry || entry.generation !== savedGeneration()) return false
  const dating = shownAsSaved(tripId)
  return entry.queries.some((q) => dating.includes(JSON.stringify(q.queryKey)) && asPutBack(client, q))
}

/** A failure to reach the server, not an answer from it. */
function unreachable(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const kind = friendlyError(error).kind
  return kind === 'offline' || kind === 'timeout'
}

const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false

/**
 * Stands in front of a trip (and of Your trips) and puts the copy saved on this device in place when there is no signal: at once when the
 * phone knows it is offline (or nothing answered so far), otherwise only if the page's first query cannot reach the server or has not
 * answered after 4 seconds. A normal start never shows old data. It also saves the copy (lib/offline/saver.ts).
 */
export function SavedCopyGate({ page, children }: SavedCopyGateProps) {
  const { user } = useAuth()
  const { tripId = '' } = useParams<{ tripId: string }>()
  const id = page === 'trip' ? tripId : ''
  if (!user) return <>{children}</>
  return (
    <Gate key={`${user.id}/${id}`} page={page} userId={user.id} tripId={id}>
      {children}
    </Gate>
  )
}

function Gate({ page, userId, tripId, children }: SavedCopyGateProps & { userId: string; tripId: string }) {
  const client = useQueryClient()
  const { session } = useAuth()
  const primary: QueryKey = page === 'trip' ? ['trip', tripId, 'detail'] : ['trips']
  const scope = `${userId}/${tripId}`
  // Nothing to wait for from the server: offline, shown from this device only, or the page itself came from the kept copy.
  const [atOnce] = useState(() => client.getQueryData(primary) === undefined && (offlineNow() || !session || startedFromKeptPage()))
  const [noServer] = useState(() => offlineNow() || !session)
  const [view, setView] = useState<'hold' | 'pass' | 'unsaved'>(atOnce ? 'hold' : 'pass')

  useEffect(() => {
    let alive = true
    let trying: Promise<boolean> | null = null
    const hasData = () => client.getQueryData(['trip', tripId, 'detail']) !== undefined || (page === 'list' && client.getQueryData(['trips']) !== undefined)
    const stamp = () => setSavedCopyAt(stillSaved(client, tripId, restored.get(scope)) ? restored.get(scope)!.savedAt : null)

    /** Puts the copy back, if there is one. True when the page now has something to show. */
    const restore = () =>
      (trying ??= readCopy(userId, tripId).then((copy) => {
        trying = null
        if (!alive) return false
        if (copy && !hasData()) {
          const queries = putBack(client, copy)
          restored.set(scope, { savedAt: copy.savedAt, generation: savedGeneration(), queries })
          stamp()
        }
        return hasData()
      }))
    // A dead spot ends without the phone saying so. The first answer after a failure is the news that the server can be reached again: the parts
    // still saved that had given up are asked for then, not at the next turn of the timer. Each part that has answered once is left out, so this
    // cannot go round.
    const answered = new Set<string>()
    let missed = false
    const askForTheRest = () => {
      const entry = restored.get(scope)
      if (!entry || entry.generation !== savedGeneration()) return
      const rest = new Set(entry.queries.filter((q) => asPutBack(client, q)).map((q) => hashKey(q.queryKey)).filter((h) => !answered.has(h)))
      if (rest.size === 0) return
      missed = false
      void client.refetchQueries({ type: 'active', predicate: (q) => rest.has(q.queryHash) }, { cancelRefetch: false })
    }
    const restoreOr = (nothing: 'pass' | 'unsaved') => void restore().then((has) => { if (alive) setView(has || page === 'list' ? 'pass' : nothing) })

    stamp()
    const stopSaving = startSaving({ client, userId, tripId })

    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return
      const key = event.query.queryKey
      if (event.action.type === 'error' && unreachable(event.action.error)) missed = true
      // (`manual` is a value written by the app itself, which says nothing about the server.)
      if (event.action.type === 'success' && !event.action.manual) {
        answered.add(event.query.queryHash)
        if (missed) askForTheRest()
      }
      if (savedCopyAt() !== null) {
        if (event.action.type === 'success') stamp()
        // The trip is gone, or no longer theirs: the saved rows must not stay on screen.
        if (event.action.type === 'error' && key[2] === 'detail' && key[1] === tripId && (event.action.error as { code?: string } | null)?.code === 'PGRST116') {
          restored.delete(scope)
          setSavedCopyAt(null)
          void client.resetQueries({ queryKey: ['trip', tripId] })
        }
      }
      if (key.length !== primary.length || key.some((part: unknown, i: number) => part !== primary[i])) return
      if (event.action.type === 'success') setView('pass')
      else if (event.action.type === 'error' && event.query.state.data === undefined && unreachable(event.action.error)) restoreOr('unsaved')
    })

    if (atOnce) restoreOr(noServer ? 'unsaved' : 'pass')
    const slow = setTimeout(() => { if (!hasData()) restoreOr('pass') }, SHOW_SAVED_AFTER_MS)
    const giveUp = setTimeout(() => { if (!hasData()) restoreOr('unsaved') }, GIVE_UP_AFTER_MS)
    const again = setInterval(() => {
      if (offlineNow() || document.visibilityState === 'hidden') return
      if (savedCopyAt() !== null) void client.refetchQueries({ type: 'active' }, { cancelRefetch: false })
      else if (!hasData()) void client.refetchQueries({ queryKey: primary, exact: true }, { cancelRefetch: false })
    }, ASK_AGAIN_MS)
    const online = () => setView('pass')
    window.addEventListener('online', online)

    return () => {
      alive = false
      clearTimeout(slow)
      clearTimeout(giveUp)
      clearInterval(again)
      window.removeEventListener('online', online)
      unsubscribe()
      stopSaving()
      setSavedCopyAt(null)
    }
    // The gate is keyed by person and trip: these do not change while it is mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The next screen's code, and the app's own files for a start without signal.
  useEffect(() => {
    if (view !== 'pass') return
    const next = setTimeout(() => {
      if (offlineNow()) return
      const code = page === 'list'
        ? [() => import('../../pages/TripDetail')]
        : [() => import('../../features/plan/components/PlanMapLens'), () => import('../../features/places/components/PlaceMapThumb')]
      for (const one of code) void aheadOfNeed(one)
    }, PREFETCH_AFTER_MS)
    const stopKeeping = page === 'trip' ? keepAppWhenIdle() : undefined
    return () => {
      clearTimeout(next)
      stopKeeping?.()
    }
  }, [view, page])

  if (view === 'hold') {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] p-4">
        <div className="mx-auto max-w-2xl pt-16">
          <Skeleton variant="list" lines={4} />
        </div>
      </div>
    )
  }
  if (view === 'unsaved') return <NotSaved onRetry={() => setView('pass')} />
  return (
    <>
      {/* The trip page has its own banner (AppShell); Your trips has none. */}
      {page === 'list' && <OfflineBanner />}
      {children}
      {page === 'trip' && <KeepWarm tripId={tripId} />}
    </>
  )
}

/** Parts of a trip that only some screens read, so that the saved copy has them whichever screen was opened. */
function KeepWarm({ tripId }: { tripId: string }) {
  const [due, setDue] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDue(!offlineNow() && savedCopyAt() === null), PREFETCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  return due ? <Parts tripId={tripId} /> : null
}
function Parts({ tripId }: { tripId: string }) {
  // Your trips too: somebody who only ever follows a link to the trip still has a list without signal.
  useTrips()
  usePlaces(tripId)
  useNotes(tripId)
  useEssentials(tripId)
  return null
}

/**
 * No copy of this trip and no way to fetch one. It may never have been saved, or the phone may have cleared it: the app cannot tell which, so
 * it says only what is so. When the phone finds signal the trip loads by itself (the `online` listener above); with signal that gets no answer,
 * "Try again" asks once more.
 */
function NotSaved({ onRetry }: { onRetry: () => void }) {
  const navigate = useNavigate()
  const online = useOnline()
  return (
    <div className="min-h-screen bg-[var(--surface-page)]">
      <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-safe">
        <div className="flex min-h-14 items-center gap-2 px-1">
          <IconButton icon="back" label="Back to your trips" onClick={() => navigate('/')} />
        </div>
      </div>
      <OfflineBanner />
      <main className="mx-auto px-4 py-6 md:max-w-[44rem]">
        <Card>
          <Card.Content>
            <EmptyState
              icon={<Icon name="offline" />}
              title="This trip isn't saved on this phone."
              description={online ? "We couldn't load it. Check your connection and try again." : 'Open it with signal to see it.'}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {online && <Button variant="primary" onClick={onRetry}>Try again</Button>}
                  <Button variant={online ? 'secondary' : 'primary'} onClick={() => navigate('/')}>Your trips</Button>
                </div>
              }
            />
          </Card.Content>
        </Card>
      </main>
    </div>
  )
}
