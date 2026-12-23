/** Trip essentials and booking files (P15), through the app's own hooks: what the database gives to whom, and what it refuses. */
import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { fetchEssentials, useEssentials } from '../../../../src/lib/queries/useEssentials'
import { bookingFileOf, useBookingFiles } from '../../../../src/lib/queries/useBookingFile'
import { saveBooking } from '../../../../src/lib/queries/atomicSaves'
import { markBookedFallback } from '../../../../src/lib/queries/useBookings'
import { ANNA, BEN, ORG, OUTSIDER, one, sb, seedTrip, uuid } from '../world'
import { queryClient, refused, render } from '../harness'
import { question } from './planning'

const hook = async (trip: string) => {
  const h = render(() => useEssentials(trip), queryClient())
  await waitFor(() => expect(h.result.current.available).toBeDefined())
  return h
}

describe('essentials', () => {
  it('an organiser adds, changes and removes one; going reads it; not going does not; a second organiser removing it first is told', async () => {
    const trip = await seedTrip([ANNA, BEN])
    await sb.admin(`update public.trips set confirmation_enabled = true where id = $1`, [trip])
    await sb.admin(`update public.trip_participants set confirmation_status = 'confirmed' where trip_id = $1 and user_id = $2`, [trip, ANNA])
    sb.signIn(ORG)
    const h = await hook(trip)
    await waitFor(() => expect(h.result.current.available).toBe(true))
    await act(() => h.result.current.save({ kind: 'door', label: ' Front door ', value: 'contract-code-1' }))
    await waitFor(() => expect(h.result.current.items.map((i) => i.label)).toEqual(['Front door']))
    const [made] = h.result.current.items
    await act(() => h.result.current.save({ id: made.id, kind: 'wifi', label: 'Wi-Fi', value: 'contract-code-2' }))
    expect(await fetchEssentials(trip)).toEqual([{ id: made.id, kind: 'wifi', label: 'Wi-Fi', value: 'contract-code-2' }])

    sb.signIn(ANNA)
    expect((await fetchEssentials(trip))?.length).toBe(1)
    await refused(() => h.result.current.save({ kind: 'other', label: 'x', value: 'y' }), 'not_organizer')
    sb.signIn(BEN)
    expect(await fetchEssentials(trip)).toBeNull()
    sb.signIn(OUTSIDER)
    expect(await fetchEssentials(trip)).toBeNull()

    // two organisers: the one who was still looking at it is told it has gone
    await sb.admin(`delete from public.trip_participants where trip_id = $1 and user_id = $2`, [trip, BEN])
    await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer')`, [trip, BEN])
    sb.signIn(BEN)
    await act(() => h.result.current.remove(made.id))
    sb.signIn(ORG)
    await refused(() => h.result.current.save({ id: made.id, kind: 'wifi', label: 'Wi-Fi', value: 'contract-code-3' }), 'gone')
    await act(() => h.result.current.remove(made.id))
    cleanup()
  })

  it('a database without them: nothing is available and nothing is an error', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    sb.hidden.add('get_trip_essentials')
    try {
      expect(await fetchEssentials(trip)).toBeNull()
    } finally {
      sb.hidden.delete('get_trip_essentials')
      sb.calls = sb.calls.filter((c) => !(c.name === 'get_trip_essentials' && c.error?.code === 'PGRST202'))
    }
  })
})

describe('booking files', () => {
  const upload = async (trip: string) => {
    const h = render(() => useBookingFiles(trip), queryClient())
    await waitFor(() => expect(h.result.current.available).toBe(true))
    const path = await h.result.current.upload(new File(['%PDF-1.4 test'], 'ticket.pdf', { type: 'application/pdf' }))
    // the stand-in's storage only notes the upload: the object is what storage would have made
    await sb.admin(`insert into storage.objects(bucket_id, name) values ('receipts', $1)`, [path])
    cleanup()
    return path
  }

  it('uploads into the caller\'s booking folder, saves it on a booking, and refuses somebody else\'s through every door', async () => {
    const trip = await seedTrip([ANNA])
    sb.signIn(ORG)
    const path = await upload(trip)
    expect(path.startsWith(`${ORG}/bookings/`)).toBe(true)
    expect(bookingFileOf({ document_url: path })).toEqual({ path, isPdf: true })
    const id = uuid()
    await saveBooking({ clientId: id, booking: { trip_id: trip, title: 'Chalet', document_url: path } })
    expect((await one<{ u: string }>(`select document_url as u from public.bookings where id = $1`, [id])).u).toBe(path)
    const h = render(() => useBookingFiles(trip), queryClient())
    // the signed link is made up: nothing leaves the machine
    vi.stubGlobal('fetch', async () => new Response('%PDF-1.4 test', { headers: { 'content-type': 'application/pdf' } }))
    try {
      expect(await h.result.current.open(path)).toMatch(/^blob:/)
    } finally {
      vi.unstubAllGlobals()
    }
    cleanup()

    // ANNA organises a trip of her own and tries to point her booking at it
    const hers = await seedTrip([])
    await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer')`, [hers, ANNA])
    sb.signIn(ANNA)
    await refused(() => saveBooking({ clientId: uuid(), booking: { trip_id: hers, title: 'Mine', document_url: path } }), 'bad_file')
    const q = await question(hers, {}, 'single')
    sb.signIn(ANNA)
    const option = (await one<{ id: string }>(`select id from public.options where section_id = $1 limit 1`, [q])).id
    await expect(markBookedFallback(ANNA, { optionId: option, booking: { title: 'Mine', document_url: path } })).rejects.toBeTruthy()
    sb.calls = sb.calls.filter((c) => c.error?.hint !== 'bad_file')
    expect(await one<{ n: number }>(`select count(*)::int as n from public.bookings where document_url = $1`, [path])).toEqual({ n: 1 })
  })
})
