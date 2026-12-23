/**
 * "Tell the group" after a note is posted. The composer is gone by then (and may have been opened from any part of the trip), so the message waits here
 * until Today, which draws the sheet, picks it up.
 */
import { useSyncExternalStore } from 'react'

export interface GroupMessage {
  tripId: string
  message: string
}

let waiting: GroupMessage | null = null
const listeners = new Set<() => void>()

export function setGroupMessage(next: GroupMessage | null) {
  waiting = next
  for (const fn of [...listeners]) fn()
}

export function useGroupMessage(tripId: string): string | null {
  const current = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => waiting
  )
  return current?.tripId === tripId ? current.message : null
}
