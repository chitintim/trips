/** Trips and people: create, edit, settings, archive, hide, leave, delete, invitations, participants, replies with the waitlist and offers, reminders, travel. */
import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { useCreateTrip, useOptimisticUpdateTrip, useUpdateTrip } from '../../../../src/lib/queries/useTrip'
import { buildNewTrip } from '../../../../src/features/dashboard/lib/newTrip'
import { changedTripColumns } from '../../../../src/features/dashboard/lib/tripWizard'
import { confirmationSettingsPatch } from '../../../../src/features/people/lib/settingsPatch'
import { replyByInstant } from '../../../../src/lib/time'
import { buildChaseSettingsUpdate, buildRemindersOnUpdate } from '../../../../src/features/organizer/lib/chaseWrites'
import { DEFAULT_SETTINGS } from '../../../../src/features/organizer/lib/chaseSettings'
import { buildDatePollClose, buildDatesFromWinner } from '../../../../src/features/today/lib/datesFromWinner'
import { useUpdateSection } from '../../../../src/lib/queries/usePlanning'
import {
  saveConfirmation, useAddParticipant, useMoveWaitlistToPending, useResetConfirmations, useSetParticipantActive, useSetParticipantRole, useUpdateConfirmationStatus,
} from '../../../../src/lib/queries/useConfirmations'
import { useClearWaitlistOffer, useOfferWaitlistSpot } from '../../../../src/features/people/lib/useWaitlistOffer'
import { useSetRemindersMuted } from '../../../../src/features/people/lib/useSetRemindersMuted'
import { useDeleteCheck, useDeleteTrip, useLeaveCheck, useLeaveTrip, useSetTripArchived, useSetTripHidden } from '../../../../src/features/trip-lifecycle/lib/useTripLifecycle'
import { useAddablePeople, useCreateTripInvitation, useRevokeInvitation, useTripInvitations } from '../../../../src/features/people/lib/useTripInvitations'
import { useCreateInvitation, useDeleteInvitation } from '../../../../src/lib/queries/useInvitations'
import { fetchInvitationPreview } from '../../../../src/features/auth/lib/invitationPreview'
import { acceptInvitation } from '../../../../src/features/auth/lib/acceptInvitation'
import { finalizeSignup, profileUpdateFromPending } from '../../../../src/features/auth/lib/finalizeSignup'
import { legsFromEvents, ownTravelRowIds, setMyTravel } from '../../../../src/features/people/lib/myTravel'
import { formatDateRange } from '../../../../src/lib/time'
import { ADMIN, ANNA, BEN, CAT, DAN, ORG, OUTSIDER, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate, render } from '../harness'
import { liveOf } from '../live'

const trip = (id: string) => one<Record<string, unknown>>(`select to_jsonb(t) as t from public.trips t where id = $1`, [id]).then((r) => r.t as Record<string, unknown>)
const member = (t: string, u: string) => one<Record<string, unknown>>(`select to_jsonb(p) as p from public.trip_participants p where trip_id = $1 and user_id = $2`, [t, u]).then((r) => r?.p as Record<string, unknown>)

async function query<T>(use: () => { status: string; error: unknown; data?: T }) {
  const h = render(use)
  await waitFor(() => expect(h.result.current.status).not.toBe('pending'))
  expect(h.result.current.error).toBeNull()
  return h.result.current.data as T
}

const newTripForm = { name: ' Lisbon ', location: ' Portugal ', startDate: iso(60), endDate: iso(64), candidates: [], estimatedCost: '250', costCurrency: 'EUR', isPublic: false, timeZone: 'Europe/Lisbon' }

describe('trips', () => {
  it('creates a fixed-date trip and one where the group chooses the dates, then edits and closes the date question', async () => {
    sb.signIn(ORG)
    const fixed = await mutate(() => useCreateTrip(), { clientId: uuid(), ...buildNewTrip({ ...newTripForm, datesMode: 'fixed' }, formatDateRange) })
    expect(await trip(fixed)).toMatchObject({ name: 'Lisbon', location: 'Portugal', time_zone: 'Europe/Lisbon' })
    const stored = (await trip(fixed)) as never as Parameters<typeof changedTripColumns>[0]
    const changed = changedTripColumns(stored, { name: 'Lisbon 2', location: 'Porto', startDate: iso(61), endDate: iso(65), status: 'confirming_participants', isPublic: true, timeZone: '' })
    await mutate(() => useUpdateTrip(fixed), changed as never)
    expect(await trip(fixed)).toMatchObject({ name: 'Lisbon 2', is_public: true, time_zone: null })
    await mutate(() => useOptimisticUpdateTrip(fixed), { status: 'booking_details' } as never) // the stage suggestion

    const ranges = [{ start: iso(70), end: iso(73) }, { start: iso(80), end: iso(83) }]
    const voted = await mutate(() => useCreateTrip(), { clientId: uuid(), ...buildNewTrip({ ...newTripForm, datesMode: 'vote', candidates: ranges }, formatDateRange) })
    const section = await one<{ id: string; metadata: never }>(`select id, metadata from public.planning_sections where trip_id = $1`, [voted])
    const option = await one<{ id: string }>(`select id from public.options where section_id = $1 limit 1`, [section.id])
    await mutate(() => useUpdateSection(voted), { id: section.id, update: buildDatePollClose(section.metadata, option.id) })
    await mutate(() => useOptimisticUpdateTrip(voted), buildDatesFromWinner((await trip(voted)).chase_settings as never, ranges[1]) as never)
    expect((await trip(voted)).start_date).toBe(ranges[1].start)
  })

  it('saves reminder and reply settings', async () => {
    const t = await seedTrip()
    sb.signIn(ORG)
    await mutate(() => useUpdateTrip(t), buildRemindersOnUpdate(null))
    await mutate(() => useUpdateTrip(t), buildChaseSettingsUpdate({ dates_pending: null }, { ...DEFAULT_SETTINGS, enabled: true, quiet_hours: { start: 22, end: 8 } }, 'suggest'))
    await mutate(() => useUpdateTrip(t), confirmationSettingsPatch({
      confirmationEnabled: true, confirmationMessage: 'Are you in?', fullCostLink: 'https://example.invalid/cost', capacityLimit: '5', confirmationDeadlineIso: replyByInstant(iso(10), 'Europe/London'), roughCost: 100, currency: 'GBP',
    }) as never)
    await mutate(() => useUpdateTrip(t), confirmationSettingsPatch({ confirmationEnabled: false, confirmationMessage: '', fullCostLink: '', capacityLimit: '', confirmationDeadlineIso: undefined, roughCost: 0, currency: 'GBP' }) as never)
    expect((await trip(t)).capacity_limit).toBe(5)
  })

  it('archives, unarchives, hides, checks leaving and deleting, leaves and deletes', async () => {
    const done = await seedTrip([ANNA, BEN], { start: -40, end: -36, status: 'trip_completed' })
    sb.signIn(ORG)
    await mutate(() => useSetTripArchived(done), true)
    expect((await trip(done)).archived_at).not.toBeNull()
    await mutate(() => useSetTripArchived(done), false)
    sb.signIn(ANNA)
    await mutate(() => useSetTripHidden(), { tripId: done, hidden: true })
    await mutate(() => useSetTripHidden(), { tripId: done, hidden: false })
    const t = await seedTrip()
    sb.signIn(BEN)
    await query(() => useLeaveCheck(t, true))
    await mutate(() => useLeaveTrip(t), undefined as never)
    expect((await member(t, BEN))?.active ?? false).toBe(false)
    const mine = await seedTrip([])
    sb.signIn(ORG)
    await query(() => useDeleteCheck(mine))
    await mutate(() => useDeleteTrip(mine), { name: 'Contract trip', testOverride: false })
    expect(await one(`select 1 as x from public.trips where id = $1`, [mine])).toBeUndefined()
    const theirs = await seedTrip([ANNA])
    sb.signIn(ADMIN)
    await mutate(() => useDeleteTrip(theirs), { name: 'Contract trip', testOverride: false })
  })
})

describe('people', () => {
  it('makes, lists, uses and switches off an invite link', async () => {
    const t = await seedTrip([])
    sb.signIn(ORG)
    const made = await mutate(() => useCreateTripInvitation(t), {})
    const list = await query(() => useTripInvitations(t, true))
    expect(list!.length).toBe(1)
    expect(await fetchInvitationPreview((made as { code: string }).code)).toMatchObject({ accent_seed: t })
    sb.signIn(OUTSIDER)
    expect((await acceptInvitation((made as { code: string }).code)).tripId).toBe(t)
    sb.signIn(ORG)
    await mutate(() => useRevokeInvitation(t), list![0].id)
  })

  it('makes a single-use code, redeems it at sign-up, and deletes one', async () => {
    const t = await seedTrip([])
    sb.signIn(ADMIN)
    const made = (await mutate(() => useCreateInvitation(), { tripId: t, expiresAt: new Date(Date.now() + 86_400_000).toISOString() })) as { code: string; id: string }
    const spare = (await mutate(() => useCreateInvitation(), { tripId: t, expiresAt: new Date(Date.now() + 86_400_000).toISOString() })) as { code: string; id: string }
    await mutate(() => useDeleteInvitation(), spare.id ?? (await one<{ id: string }>(`select id from public.invitations where code = $1`, [spare.code])).id)
    sb.signIn(DAN)
    const out = await finalizeSignup({ userId: DAN, code: made.code, profileUpdate: profileUpdateFromPending({ invitationId: 'x', tripId: t, firstName: 'Dan', lastName: 'Dee', avatarData: { emoji: '😊', accessory: null, bgColor: '#000000' } } as never) })
    expect(out).toMatchObject({ ok: true, errors: [] })
    // an admin's single-use code: the organiser-link call answers "not a link" first, writing nothing
    expect(sb.failures.map((c) => c.error!.hint)).toEqual(['not_a_link'])
    sb.calls = sb.calls.filter((c) => !c.error)
    expect(await member(t, DAN)).toBeTruthy()
  })

  it('adds someone, changes their role, removes and brings them back', async () => {
    await seedTrip([DAN])
    const t = await seedTrip([ANNA])
    sb.signIn(ORG)
    await query(() => useAddablePeople(t, true))
    await mutate(() => useAddParticipant(t), { userId: DAN })
    await mutate(() => useSetParticipantRole(t), { userId: DAN, role: 'organizer' })
    await mutate(() => useSetParticipantRole(t), { userId: DAN, role: 'participant' })
    await mutate(() => useSetParticipantActive(t), { userId: DAN, active: false })
    expect((await member(t, DAN)).active).toBe(false)
    await mutate(() => useSetParticipantActive(t), { userId: DAN, active: true })
  })

  it('takes every reply, fills the trip, offers a place, takes it back, offers again and lets them take it; resets and empties the waitlist', async () => {
    const t = await seedTrip([ANNA, BEN, CAT])
    await sb.admin(`update public.trips set confirmation_enabled = true, capacity_limit = 1 where id = $1`, [t])
    const reply = async (who: string, status: 'confirmed' | 'declined' | 'interested' | 'conditional' | 'cancelled' | 'pending', extra = {}) => {
      sb.signIn(who)
      return mutate(() => useUpdateConfirmationStatus(t), { tripId: t, userId: who, status, note: 'note', ...extra })
    }
    expect((await reply(ANNA, 'confirmed')).status).toBe('confirmed')
    expect((await reply(BEN, 'confirmed')).status).toBe('waitlist')
    await reply(CAT, 'conditional', { conditionalType: 'date', conditionalDate: iso(5) })
    await reply(CAT, 'conditional', { conditionalType: 'users', conditionalUserIds: [ANNA] })
    await reply(CAT, 'interested')
    await reply(CAT, 'declined')
    await reply(ANNA, 'cancelled')
    await sb.admin(`update public.trip_participants set waitlist_offer_expires_at = null where trip_id = $1`, [t])
    sb.signIn(ORG)
    await mutate(() => useOfferWaitlistSpot(t), { userId: BEN, hours: 24 })
    await mutate(() => useClearWaitlistOffer(t), BEN)
    await mutate(() => useOfferWaitlistSpot(t), { userId: BEN })
    sb.signIn(BEN)
    expect((await saveConfirmation({ tripId: t, userId: BEN, status: 'confirmed', conditionalType: 'none' })).status).toBe('confirmed')
    expect((await reply(CAT, 'confirmed')).status).toBe('waitlist')
    sb.signIn(ORG)
    await mutate(() => useMoveWaitlistToPending(t), undefined as never)
    expect((await member(t, CAT)).confirmation_status).toBe('pending')
    await mutate(() => useResetConfirmations(t), {})
    await mutate(() => useResetConfirmations(t), { includeDeclined: true })
  })

  it('mutes reminders and saves travel, changes it and clears it', async () => {
    const t = await seedTrip()
    sb.signIn(ANNA)
    const h = render(() => useSetRemindersMuted())
    expect((await h.result.current(t, ANNA, true)).error).toBeNull()
    expect((await member(t, ANNA)).reminders_muted).toBe(true)
    const leg = { id: null, direction: 'arrival' as const, leg: 'main' as const, title: null, date: iso(40), time: '10:30', flightRef: 'BA 500', airportCode: 'opo', setOffDate: iso(40), setOffTime: '06:00', homeDate: null, homeTime: null }
    const home = { ...leg, direction: 'departure' as const, date: iso(44), setOffDate: null, setOffTime: null, homeDate: iso(44), homeTime: '23:00' }
    const extra = { ...leg, leg: 'extra' as const, title: 'Train', setOffDate: null, setOffTime: null }
    await setMyTravel(t, [leg, home, extra], [])
    expect(await one(`select count(*)::int as n from public.trip_timeline_events where trip_id = $1`, [t])).not.toEqual({ n: 0 })
    const events = (await liveOf(t, ANNA)).events!
    await setMyTravel(t, legsFromEvents(events, ANNA), ownTravelRowIds(events, ANNA))
    await setMyTravel(t, [], ownTravelRowIds((await liveOf(t, ANNA)).events!, ANNA))
  })
})
