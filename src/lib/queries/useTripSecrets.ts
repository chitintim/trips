/** What must not leave the trip in a message, or be read in a note by people who may not see it: booking references, door and Wi-Fi codes. See lib/share/secrets. */
import { useMemo } from 'react'
import { useBookings } from './useBookings'
import { useEssentials } from './useEssentials'

export function useTripSecrets(tripId: string | undefined): string[] {
  const { data: bookings } = useBookings(tripId)
  const { items } = useEssentials(tripId)
  return useMemo(() => [...(bookings ?? []).map((b) => b.confirmation_ref), ...items.map((e) => e.value)].flatMap((s) => (s ? [s] : [])), [bookings, items])
}
