/**
 * A payment being recorded (review 170 S2). The new figure is put on screen at once (`useRecordPayment`), and until the payments have been read again
 * every button that records a payment waits, so a second tap records nothing. Counted per cache and trip.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { queryKeys } from './queryKeys'
import { refreshMoney } from './refreshMoney'

/** Said on a waiting button, to the eye on a row and to a screen reader on a button. */
export const SAVING_PAYMENT = 'Saving your last payment…'

const saving = new WeakMap<QueryClient, Map<string, number>>()
const listeners = new Set<() => void>()

function add(queryClient: QueryClient, tripId: string, by: 1 | -1) {
  const trips = saving.get(queryClient) ?? new Map<string, number>()
  saving.set(queryClient, trips)
  trips.set(tripId, (trips.get(tripId) ?? 0) + by)
  listeners.forEach((l) => l())
}

/**
 * Reads all the money again and waits for the trip's own payments, which are what its screens show (what other trips still offer to carry over can take
 * much longer and is not waited for). A later refresh can restart this one's read, so it waits until no read of them is running.
 */
async function reread(queryClient: QueryClient, tripId: string) {
  void refreshMoney(queryClient, tripId)
  const reading = () => queryClient.isFetching({ queryKey: queryKeys.settlements(tripId) }) + queryClient.isFetching({ queryKey: queryKeys.expenses(tripId) })
  if (!reading()) return
  await new Promise<void>((resolve) => {
    const stop = queryClient.getQueryCache().subscribe(() => {
      if (reading()) return
      stop()
      resolve()
    })
  })
}

/**
 * Call when a record starts; call what it returns when the write has answered. Recorded: the buttons wait for the re-read. Refused: the screen is
 * already back as it was, so they are free at once (the money is still read again).
 */
export function startSaving(queryClient: QueryClient, tripId: string): (recorded: boolean) => void {
  add(queryClient, tripId, 1)
  return (recorded) => {
    const read = reread(queryClient, tripId)
    if (!recorded) return add(queryClient, tripId, -1)
    void read.finally(() => add(queryClient, tripId, -1))
  }
}

export function useSavingPayment(tripId: string): boolean {
  const queryClient = useQueryClient()
  const subscribe = useCallback((changed: () => void) => {
    listeners.add(changed)
    return () => void listeners.delete(changed)
  }, [])
  return useSyncExternalStore(subscribe, () => (saving.get(queryClient)?.get(tripId) ?? 0) > 0)
}
