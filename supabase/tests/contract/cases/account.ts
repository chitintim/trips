/** Profile, sign-up, time zone, calendar link, data export reads, account deletion check, announcements and the site admin's functions. */
import { describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { saveEmailSwitch, saveProfile, saveTimeZone } from '../../../../src/features/account/lib/profileWrites'
import { readMyCalendarLinks, readPastTrips } from '../../../../src/features/account/lib/myData'
import { useTrips } from '../../../../src/lib/queries/useTrip'
import { reportError } from '../../../../src/lib/reportError'
import { buildProfileUpdate } from '../../../../src/features/account/lib/profileUpdate'
import { finalizeSignup } from '../../../../src/features/auth/lib/finalizeSignup'
import { checkAccountDeletion } from '../../../../src/features/account/lib/accountApi'
import { createCalendarLink, listCalendarLinks as calendarLinks, revokeCalendarLink } from '../../../../src/features/calendar/links'
import { reportMyTimeZone } from '../../../../src/lib/time/myTimeZone'
import { useCreateAnnouncement, useDeleteAnnouncement, useDismissAnnouncement, useUpdateAnnouncement } from '../../../../src/features/announcements/lib/useAnnouncements'
import { buildAnnouncementPatch, buildNewAnnouncement } from '../../../../src/features/announcements/lib/announcementRows'
import { fetchAdminHealth } from '../../../../src/features/admin/lib/health'
import { fetchAiUsage } from '../../../../src/features/aiUsage/lib/useAiUsage'
import { useInvitationAdminDetails } from '../../../../src/lib/queries/useInvitationAdminAccounts'
import { useSetTestAccount } from '../../../../src/features/trip-lifecycle/lib/useTripLifecycle'
import { ADMIN, ANNA, BEN, OUTSIDER, one, sb, seedTrip } from '../world'
import { mutate, render } from '../harness'

const me = (id: string) => one<Record<string, unknown>>(`select to_jsonb(u) as u from public.users u where id = $1`, [id]).then((r) => r.u as Record<string, unknown>)

describe('account', () => {
  it('saves the profile (icon, emoji, photo) and finishes a sign-up without a code', async () => {
    sb.signIn(ANNA)
    const form = { firstName: 'Anna', lastName: 'Able', emailNotificationsEnabled: false, iconChoice: { icon: 'mountain', bgColor: '#000000' }, avatarData: { emoji: '😊', accessory: null, bgColor: '#000000' }, photoUrl: null }
    for (const tab of [{ avatarTab: 'icons' as const }, { avatarTab: 'emoji' as const }, { avatarTab: 'photo' as const, photoUrl: 'https://contract.invalid/p.png' }]) {
      const update = buildProfileUpdate({ ...form, ...tab })
      expect((await saveProfile(ANNA, update)).error).toBeNull()
      expect(await me(ANNA)).toMatchObject({ first_name: 'Anna', ...(update.avatar_url === undefined ? {} : { avatar_url: update.avatar_url }) })
    }
    expect((await me(ANNA)).email_notifications_enabled).toBe(false)
    // the switch in "Emails and reminders", and a profile save from a form that has no switch of its own
    for (const on of [true, false]) {
      expect((await saveEmailSwitch(ANNA, on)).error).toBeNull()
      expect((await me(ANNA)).email_notifications_enabled).toBe(on)
    }
    expect((await saveProfile(ANNA, buildProfileUpdate({ ...form, emailNotificationsEnabled: undefined, avatarTab: 'icons' }))).error).toBeNull()
    expect((await me(ANNA)).email_notifications_enabled).toBe(false)
    expect(await finalizeSignup({ userId: ANNA, profileUpdate: { first_name: 'Anna', last_name: 'Able', full_name: 'Anna Able' } })).toMatchObject({ ok: true })
    sb.calls = sb.calls.filter((c) => !(c.name === 'log_client_error'))
  })

  it('reports the time zone, sets it by hand and back, makes, remakes and revokes a calendar link, and asks what deleting would do', async () => {
    const trip = await seedTrip()
    sb.signIn(BEN)
    expect(await reportMyTimeZone(null, 'Europe/Lisbon')).toBe(true)
    for (const value of ['Asia/Hong_Kong', '']) {
      expect((await saveTimeZone(BEN, value, 'Europe/London')).error).toBeNull()
      expect(await me(BEN)).toMatchObject({ time_zone: value || 'Europe/London', time_zone_manual: !!value })
    }
    for (const id of [null, trip]) {
      await createCalendarLink(id)
      await createCalendarLink(id)
    }
    const links = await calendarLinks()
    expect(links.length).toBeGreaterThan(0)
    await revokeCalendarLink(links[0].id)
    await checkAccountDeletion()
    expect((await readPastTrips()).error).toBeNull()
    expect((await readMyCalendarLinks()).error).toBeNull()
    const dashboard = render(() => useTrips())
    await waitFor(() => expect(dashboard.result.current.status).toBe('success'))
  })

  it('logs a client error', async () => {
    sb.signIn(OUTSIDER)
    vi.stubEnv('DEV', false)
    try {
      reportError(new Error('contract boom'), 'contract')
      await waitFor(() => expect(sb.calls.some((c) => c.name === 'log_client_error')).toBe(true))
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('the site admin', () => {
  it('writes, edits, dismisses and deletes announcements', async () => {
    sb.signIn(ADMIN)
    const ends = new Date(Date.now() + 86_400_000).toISOString()
    await mutate(() => useCreateAnnouncement(), buildNewAnnouncement({ title: ' News ', body_md: 'Body' }, ends, ADMIN))
    const { id } = await one<{ id: string }>(`select id from public.site_announcements order by created_at desc limit 1`)
    await mutate(() => useUpdateAnnouncement(), { id, patch: buildAnnouncementPatch({ body_md: 'Body 2' }, ends) })
    sb.signIn(ANNA)
    await mutate(() => useDismissAnnouncement(ANNA), id)
    sb.signIn(ADMIN)
    await mutate(() => useDeleteAnnouncement(), id)
  })

  it('reads health, assistant spend and invitations, and marks a test account', async () => {
    sb.signIn(ADMIN)
    await fetchAdminHealth()
    expect((await fetchAiUsage(30)).status).toBe('ok')
    const h = render(() => useInvitationAdminDetails())
    await waitFor(() => expect(h.result.current.status).toBe('success'))
    await mutate(() => useSetTestAccount(), { userId: OUTSIDER, isTest: true })
    await mutate(() => useSetTestAccount(), { userId: OUTSIDER, isTest: false })
  })
})
