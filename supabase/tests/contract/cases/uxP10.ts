/** Cases for database calls P10 adds, or whose payload it changes: the wizard's second save, a booking's file and payer, a note of a reminder about one thing. */
import { describe, expect, it } from 'vitest'
import { useCreateTrip, useUpdateTrip } from '../../../../src/lib/queries/useTrip'
import { useLogActivity } from '../../../../src/lib/queries/useActivityFeed'
import { saveBooking } from '../../../../src/lib/queries/atomicSaves'
import { buildNewTrip } from '../../../../src/features/dashboard/lib/newTrip'
import { confirmationSettingsPatch } from '../../../../src/features/people/lib/settingsPatch'
import { buildBookingColumns, buildLinkedExpense } from '../../../../src/features/organizer/lib/bookingSave'
import { formatDateRange, replyByInstant } from '../../../../src/lib/time'
import { ANNA, ORG, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate } from '../harness'

describe('the organiser: setting up, chasing, booking', () => {
  it('switches replies on, with places, reply-by and the currency, straight after making the trip', async () => {
    sb.signIn(ORG)
    const form = { name: 'Japow', location: 'Niseko', datesMode: 'fixed', startDate: iso(90), endDate: iso(97), candidates: [], estimatedCost: '', costCurrency: 'JPY', isPublic: false, timeZone: 'Asia/Tokyo' }
    const id = await mutate(() => useCreateTrip(), { clientId: uuid(), ...buildNewTrip(form, formatDateRange) })
    await mutate(() => useUpdateTrip(id), {
      ...confirmationSettingsPatch({ confirmationEnabled: true, confirmationMessage: '', fullCostLink: '', capacityLimit: '8', confirmationDeadlineIso: replyByInstant(iso(14), 'Asia/Tokyo'), roughCost: 0, currency: 'JPY' }),
      base_currency: 'JPY',
    } as never)
    expect(await one(`select confirmation_enabled, capacity_limit, base_currency from public.trips where id = $1`, [id])).toEqual({ confirmation_enabled: true, capacity_limit: 8, base_currency: 'JPY' })
  })

  it('keeps the file and the payer of a booking, and takes the file off again', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    const fields = { title: 'Minibus', vendor: '', confirmationRef: '', amount: '90', currency: 'GBP', bookingDate: iso(40), endDate: '', cancellationDeadline: '', refundable: false, status: 'paid', notes: '', optionId: '', placeId: null }
    const clientId = uuid()
    const path = `${ORG}/bookings/${uuid()}.pdf`
    // the app uploads the file before it saves the booking, and the database now attaches only a file that is there
    await sb.admin(`insert into storage.objects(bucket_id, name) values ('receipts', $1)`, [path])
    const made = await saveBooking({
      clientId,
      booking: buildBookingColumns({ ...fields, documentPath: path }, { baseCurrency: 'GBP', tripZone: 'Europe/London', tripId: trip, editing: false, seedDeadline: '' }),
      expense: buildLinkedExpense({ id: uuid(), description: 'Minibus', amount: 90, currency: 'GBP', date: iso(0), placeId: null, vendor: null, paidBy: ANNA, splitUserIds: [ORG, ANNA], fx: null }),
    })
    expect(await one(`select b.document_url, e.paid_by from public.bookings b join public.expenses e on e.id = b.expense_id where b.id = $1`, [clientId])).toEqual({ document_url: path, paid_by: ANNA })
    await saveBooking({
      clientId,
      booking: buildBookingColumns({ ...fields, documentPath: '' }, { baseCurrency: 'GBP', tripZone: 'Europe/London', editing: true, seedDeadline: '', seedDocumentPath: path }),
      expectedUpdatedAt: made.updated_at,
    })
    expect(await one(`select document_url from public.bookings where id = $1`, [clientId])).toEqual({ document_url: null })
  })

  it('notes a reminder sent to several people about one thing', async () => {
    const trip = await seedTrip()
    sb.signIn(ORG)
    await mutate(() => useLogActivity(trip), { actor: ORG, verb: 'nudge_drafted', entity: { type: 'user', id: ANNA, label: 'Anna' }, metadata: { entity_id: uuid() } } as never)
  })
})
