import { useEffect, useState } from 'react'
import { useIsFetching, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useSavedCopyAt } from '../../../lib/offline/savedCopy'

/** How long nothing has to be on its way before the page is shown: long enough for a read that waits on another to start. */
export const SETTLE_MS = 50
/** A read that is slow or failing is waited for no longer than this; its own card then says so, or arrives late. */
export const MAX_WAIT_MS = 3000

/** Trips whose Today has been shown: going back to it is not a new load. */
const shownBefore = new WeakMap<QueryClient, Set<string>>()

/**
 * Today is shown in one piece. Its cards read a dozen things, and drawn as each arrives they push one another down the page. So the cards are mounted
 * out of sight, with the page's skeleton in their place, until no read is still waiting for its first answer. Reads that already have one (going back
 * to Today, a refetch) and reads held for want of a connection are not waited for, and a saved copy is shown at once: it is there to be read while
 * the servers are slow or silent.
 */
export function useShownTogether(tripId: string): boolean {
  const client = useQueryClient()
  const savedCopy = useSavedCopyAt() !== null
  const waiting = useIsFetching({ predicate: (q) => q.state.data === undefined })
  const [shown, setShown] = useState(() => shownBefore.get(client)?.has(tripId) ?? false)

  useEffect(() => {
    if (shown || waiting > 0) return
    const timer = setTimeout(() => setShown(true), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [shown, waiting])

  useEffect(() => {
    const timer = setTimeout(() => setShown(true), MAX_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!shown) return
    const trips = shownBefore.get(client) ?? new Set<string>()
    shownBefore.set(client, trips.add(tripId))
  }, [shown, client, tripId])

  return shown || savedCopy
}
