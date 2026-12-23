/**
 * Real calls that package W4 of round 3's second wave adds or changes, one case per call site through the app's own function, each BEFORE and AFTER the last step
 * of the fourth batch (the `users` column lockdown). The lockdown is applied for the "after" cases only and rolled back, so the other case files see the usual database.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fetchMyProfile } from '../../../../src/lib/queries/myProfile'
import { useCurrentUserRow } from '../../../../src/lib/queries/useTrip'
import { fillMissingPeople } from '../../../../src/lib/queries/tripPeople'
import { useEmailChoices } from '../../../../src/lib/queries/useEmailChoices'
import { fetchTripEmails, fetchUnplaced, grantPlace } from '../../../../src/lib/queries/useTripContacts'
import { fetchPayees } from '../../../../src/features/expenses/settle-up/pay/usePayees'
import { listUsersForAdmin } from '../../../../src/features/admin/lib/listUsers'
import { saveEmailSwitch, saveProfile } from '../../../../src/features/account/lib/profileWrites'
import { waitFor } from '@testing-library/react'
import { ADMIN, ANNA, BEN, CAT, ORG, one, sb, seedTrip, uuid } from '../world'
import { noFailures, render } from '../harness'

const ROOT = path.join(__dirname, '..', '..', '..', '..')
const sql = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const run = async (text: string) => {
  await sb.db.exec(text)
  await sb.db.exec('RESET ROLE; SET search_path = public, extensions')
}

async function loaded<T>(use: () => { data: T; error: unknown }): Promise<NonNullable<T>> {
  const h = render(use)
  await waitFor(() => expect(h.result.current.data ?? h.result.current.error).toBeTruthy())
  expect(h.result.current.error).toBeNull()
  return h.result.current.data as NonNullable<T>
}

function cases(locked: boolean) {
  const when = locked ? 'after the column lockdown' : 'before the column lockdown'
  describe(`who sees contact details, ${when}`, () => {
    it('your own row comes from get_my_profile, whole', async () => {
      sb.signIn(ANNA)
      const own = await fetchMyProfile(ANNA)
      expect(own.full).toBe(true)
      expect(own.row).toMatchObject({ id: ANNA, role: expect.any(String), email: expect.any(String) })
      expect((await loaded(() => useCurrentUserRow(ANNA)))?.id).toBe(ANNA)
      expect((await saveProfile(ANNA, { first_name: 'Anna', last_name: 'Able', full_name: 'Anna Able' })).error).toBeNull()
      noFailures()
    })

    it('payment details come from get_payees', async () => {
      await seedTrip([ANNA, BEN])
      await sb.admin(`update public.users set payment_details = '{"rails": [], "notes": "cash is fine"}' where id = $1`, [BEN])
      sb.signIn(ANNA)
      const got = await fetchPayees([ANNA, BEN, uuid()].sort())
      expect(got[BEN]).toMatchObject({ visible: true, other: { notes: 'cash is fine' } })
      expect(got[ANNA].visible).toBe(true)
      expect(Object.values(got).filter((p) => !p.visible)).toHaveLength(1)
      noFailures()
    })

    it('addresses, places and the admin list come from their functions', async () => {
      const trip = await seedTrip([ANNA])
      // somebody added by name who has done nothing: no address for them
      await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'participant')`, [trip, CAT])
      sb.signIn(ORG)
      const emails = await fetchTripEmails(trip)
      expect([...emails.keys()].sort()).toEqual([ORG, ANNA].sort())
      expect(await fetchUnplaced(trip)).toEqual([])
      await grantPlace(trip, ANNA)
      noFailures()
      sb.signIn(ADMIN)
      const everyone = await listUsersForAdmin()
      expect(everyone?.find((u) => u.id === ANNA)).toMatchObject({ email: expect.any(String), is_test: expect.any(Boolean) })
      noFailures()
    })

    // (the lists that embed a person cannot run here, the stand-in does not do their embeds: e2e/browser/x-contacts.spec.ts has them. This is the call they all make.)
    it('somebody who has left is still named, by get_trip_people, with no address', async () => {
      const trip = await seedTrip([ANNA, BEN])
      await sb.admin(`update public.trip_participants set active = false where trip_id = $1 and user_id = $2`, [trip, BEN])
      sb.signIn(ANNA)
      const rows = [{ user_id: BEN, user: null }]
      await fillMissingPeople(trip, rows.map((r) => [r, 'user', r.user_id]))
      expect(rows[0].user).toMatchObject({ id: BEN, full_name: 'Ben Baker', first_name: 'Ben' })
      expect(JSON.stringify(rows)).not.toMatch(/"email"|"payment_details"|"role"/)
      noFailures()
    })

    it('"Reminders" changes the reminders alone; the one old switch still sets both', async () => {
      const switches = () => one(`select email_notifications_enabled as reminders, personal_emails_enabled as personal from public.users where id = $1`, [ANNA])
      sb.signIn(ANNA)
      // what the profile did before with two switches: a direct write, and the database turned both off
      expect((await saveEmailSwitch(ANNA, false)).error).toBeNull()
      expect(await switches()).toEqual({ reminders: false, personal: false })
      expect((await saveEmailSwitch(ANNA, true)).error).toBeNull()
      const h = render(() => useEmailChoices(ANNA))
      await waitFor(() => expect(h.result.current.split).toBe(true))
      await h.result.current.setReminders(false)
      expect(await switches()).toEqual({ reminders: false, personal: true })
      // somebody else's screen changed the other one meanwhile: it is left as they left it
      await h.result.current.setPersonal(false)
      await h.result.current.setReminders(true)
      expect(await switches()).toEqual({ reminders: true, personal: false })
      await h.result.current.setPersonal(true)
      noFailures()
    })
  })
}

cases(false)

describe('with the users column lockdown applied', () => {
  beforeAll(async () => {
    await run(`BEGIN; SET LOCAL users_lockdown.owner_said_yes = 'on';\n${sql('supabase/migrations/20261224190000_last_step_users_column_lockdown.sql')}\n;COMMIT;`)
  })
  afterAll(async () => {
    await run(sql('supabase/rehearsal/20261224190000_last_step_users_column_lockdown_rollback.sql'))
  })

  it('refuses the columns the app no longer asks for', async () => {
    for (const column of ['email', 'payment_details', 'time_zone', 'role', 'email_notifications_enabled', 'personal_emails_enabled', 'is_test']) {
      expect(await one(`select has_column_privilege('authenticated', 'public.users', $1, 'select') as may`, [column]), column).toEqual({ may: false })
    }
  })

  cases(true)
})
