/** Real calls that package W5 of round 3's second wave adds or changes. One case per call site, through the app's own function. */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import { useSetReplyFor } from '../../../../src/lib/queries/useSetReplyFor'
import { useUnplacedPeople } from '../../../../src/lib/queries/useTripContacts'
import { useUpdateTrip } from '../../../../src/lib/queries/useTrip'
import { saveConfirmation, useSetParticipantRole } from '../../../../src/lib/queries/useConfirmations'
import { queryKeys } from '../../../../src/lib/queries/queryKeys'
import { confirmationSettingsPatch } from '../../../../src/features/people/lib/settingsPatch'
import { ROOT } from '../../lib/base.mjs'
import { ANNA, BEN, ORG, iso, one, sb, seedTrip } from '../world'
import { mutate, queryClient, render, refused } from '../harness'

/** True only until the hook over grant_trip_place is built. */
const NO_CONTACTS = fs.readFileSync(path.join(ROOT, 'src/lib/queries/useTripContacts.ts'), 'utf8').includes('STUB (contract')

const member = (t: string, u: string) => one<{ p: Record<string, unknown> }>(`select to_jsonb(p) as p from public.trip_participants p where trip_id = $1 and user_id = $2`, [t, u]).then((r) => r.p)

describe('the reply sheet, "Give them a place" and the box on the invitation', () => {
  it('set_reply_for refuses to turn their own "not going" into going, and their own "going" into anything else', async () => {
    const t = await seedTrip([ANNA, BEN])
    await sb.admin(`update public.trips set confirmation_enabled = true where id = $1`, [t])
    sb.signIn(ANNA)
    await saveConfirmation({ tripId: t, userId: ANNA, status: 'declined' })
    sb.signIn(BEN)
    await saveConfirmation({ tripId: t, userId: BEN, status: 'confirmed' })

    sb.signIn(ORG)
    const client = queryClient()
    client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })
    const rows = await sb.admin<{ p: unknown }>(`select to_jsonb(p) as p from public.trip_participants p where trip_id = $1`, [t])
    client.setQueryData(queryKeys.participants(t), rows.map((r) => r.p))
    const h = render(() => useSetReplyFor(t), client)
    const { setReply } = h.result.current
    h.unmount()
    await refused(() => setReply(ANNA, 'confirmed'), 'they_said_no')
    await refused(() => setReply(BEN, 'declined'), 'they_said_yes')
    expect(await member(t, ANNA)).toMatchObject({ confirmation_status: 'declined', reply_set_by: null })
  })

  it.skipIf(NO_CONTACTS)('grant_trip_place gives a place to somebody who said yes after replies closed, and a second go is not an error', async () => {
    const t = await seedTrip([ANNA])
    await sb.admin(`update public.trips set confirmation_enabled = true, confirmation_deadline = $2 where id = $1`, [t, `${iso(-2)}T23:00:00Z`])
    sb.signIn(ANNA)
    await saveConfirmation({ tripId: t, userId: ANNA, status: 'confirmed' })
    const late = () => sb.admin(`select user_id from public.trip_late_places where trip_id = $1`, [t])
    expect(await late()).toEqual([{ user_id: ANNA }])
    sb.signIn(ORG)
    // The database is asked directly: this case is about the call, not about how the list is read back.
    const h = render(() => useUnplacedPeople(t))
    const { give } = h.result.current
    await act(() => give(ANNA))
    await act(() => give(ANNA))
    expect(await late()).toEqual([])
    h.unmount()
  })

  it("the sheet's save ticks the box; another organiser's new words clear it, and ticking them takes a second write", async () => {
    const t = await seedTrip([ANNA])
    const patch = (confirmationMessage: string) =>
      confirmationSettingsPatch({ confirmationEnabled: true, confirmationMessage, fullCostLink: '', capacityLimit: '', confirmationDeadlineIso: undefined, roughCost: 0, currency: 'GBP' })
    const stored = () => one<{ message_on_invite: boolean; message_on_invite_by: string | null }>(`select message_on_invite, message_on_invite_by from public.trips where id = $1`, [t])
    const save = (p: Record<string, unknown>) => mutate(() => useUpdateTrip(t), p as never)

    sb.signIn(ORG)
    await mutate(() => useSetParticipantRole(t), { userId: ANNA, role: 'organizer' })
    await save({ ...patch('Firm yeses by Friday.'), message_on_invite: true })
    expect(await stored()).toMatchObject({ message_on_invite: true, message_on_invite_by: ORG })

    sb.signIn(ANNA)
    await save(patch('Firm yeses by Monday.'))
    expect(await stored()).toMatchObject({ message_on_invite: false, message_on_invite_by: null })
    await save({ message_on_invite: true })
    expect(await stored()).toMatchObject({ message_on_invite: true, message_on_invite_by: ANNA })
  })
})
