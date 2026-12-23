/** What the big "show this at the door" view prints, from a booking or a stay. */
import { bookingWhen, type BookingView, type Place, type Stay } from './essentialsModel'
import { formatDay } from '../../../lib/time/format'
import type { BookingFile } from '../../../lib/queries/useBookingFile'

export interface ShowThing {
  name: string
  address: string | null
  reference: string | null
  place: Place | null
  /** Words to find it by, when there is no saved place. */
  where?: string | null
  when: string | null
  who: string | null
  file: BookingFile | null
  link: string | null
}

export type NameOf = (userId: string) => string

/** "Everyone", or the names; null when nothing says who. */
export function whoLine(participantIds: ReadonlyArray<string> | null | undefined, nameOf: NameOf): string | null {
  if (participantIds === undefined) return null
  return participantIds === null ? 'Everyone' : participantIds.map(nameOf).join(', ') || null
}

export function showBooking(v: BookingView, nameOf: NameOf): ShowThing {
  return { name: v.title, address: v.place?.address?.trim() || null, reference: v.reference, place: v.place, when: bookingWhen(v), who: whoLine(v.participantIds, nameOf), file: v.file, link: v.link }
}

export function showStay(s: Stay, nameOf: NameOf): ShowThing {
  const booked = s.booking ? showBooking(s.booking, nameOf) : null
  return {
    name: s.name,
    address: s.address,
    reference: booked?.reference ?? null,
    place: s.place,
    where: s.where,
    when: booked?.when ?? formatDay(s.start),
    who: booked?.who ?? null,
    file: booked?.file ?? null,
    link: booked?.link ?? null,
  }
}
