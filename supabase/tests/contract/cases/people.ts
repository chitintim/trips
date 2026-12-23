/** Replying for someone else, and what the invitation page is told (P16). */
import { describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { useSetReplyFor } from '../../../../src/lib/queries/useSetReplyFor'
import { saveConfirmation } from '../../../../src/lib/queries/useConfirmations'
import { fetchInvitationPreview } from '../../../../src/features/auth/lib/invitationPreview'
import { useCreateTripInvitation } from '../../../../src/features/people/lib/useTripInvitations'
import { ANNA, BEN, CAT, DAN, ORG, iso, one, sb, seedTrip } from '../world'
import { mutate, queryClient, render, refused } from '../harness'
import { queryKeys } from '../../../../src/lib/queries/queryKeys'

/**
 * The hook as a screen holds it, with the participants the app has already read (the stand-in cannot do the roster's embedded select, so they are put in the cache from the
 * same rows). Unmounted before anything is sent, so the refresh after a write reads nothing.
 */
async function replyHook(t: string) {
  const client = queryClient()
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })
  const rows = await sb.admin<{ p: unknown }>(`select to_jsonb(p) as p from public.trip_participants p where trip_id = $1 and active`, [t])
  client.setQueryData(queryKeys.participants(t), rows.map((r) => r.p))
  const h = render(() => useSetReplyFor(t), client)
  await waitFor(() => expect(client.isFetching()).toBe(0))
  return h
}

const member = (t: string, u: string) => one<{ p: Record<string, unknown> }>(`select to_jsonb(p) as p from public.trip_participants p where trip_id = $1 and user_id = $2`, [t, u]).then((r) => r.p)

describe('replying for someone', () => {
  it('the organiser writes a reply down through the hook, the person changes it, and the queue is kept', async () => {
    const t = await seedTrip([ANNA, BEN, CAT, DAN])
    await sb.admin(`update public.trips set confirmation_enabled = true, capacity_limit = 2 where id = $1`, [t])
    sb.signIn(ORG)
    const h = await replyHook(t)
    await waitFor(() => expect(h.result.current.available).toBe(true))
    const { setReply } = h.result.current
    h.unmount()
    const set = async (...a: Parameters<typeof setReply>) => {
      let out = ''
      await act(async () => { out = await setReply(...a) })
      return out
    }
    expect(await set(ANNA, 'confirmed', ' said in the chat ')).toBe('confirmed')
    expect(await member(t, ANNA)).toMatchObject({ confirmation_status: 'confirmed', confirmation_note: 'said in the chat', reply_set_by: ORG })
    expect(await set(BEN, 'confirmed')).toBe('confirmed')
    expect(await set(CAT, 'confirmed')).toBe('waitlist')
    expect(await set(DAN, 'interested')).toBe('interested')
    expect(await set(DAN, 'declined')).toBe('declined')

    sb.signIn(ANNA)
    await saveConfirmation({ tripId: t, userId: ANNA, status: 'confirmed' }) // the same answer, now theirs
    expect(await member(t, ANNA)).toMatchObject({ reply_set_by: null, reply_set_at: null })
    sb.signIn(ORG)
    await refused(() => setReply(ANNA, 'declined'), 'they_said_yes')

    sb.signIn(CAT)
    const no = await replyHook(t)
    const theirs = no.result.current
    no.unmount()
    expect(theirs.available).toBe(false)
    await refused(() => theirs.setReply(DAN, 'declined'), 'not_organizer')
  })

  it('the invitation page reads the places and the message without being signed in', async () => {
    const t = await seedTrip([ANNA])
    await sb.admin(`update public.trips set confirmation_enabled = true, capacity_limit = 3, confirmation_message = 'Are you in?', confirmation_deadline = $2 where id = $1`, [t, `${iso(10)}T00:00:00Z`])
    await sb.admin(`update public.trip_participants set confirmation_status = 'confirmed' where trip_id = $1 and user_id = $2`, [t, ANNA])
    sb.signIn(ORG)
    const made = await mutate(() => useCreateTripInvitation(t), {} as never)
    const code = (made as unknown as { code: string }).code
    sb.signIn(null)
    // the message is shown only once an organiser has ticked the box (review 115 section 4); the total number of places is not given
    expect(await fetchInvitationPreview(code)).toMatchObject({ confirmed_count: 1, places_left: 2, is_full: false, reply_by: iso(10), organizer_message: null })
    await sb.admin(`update public.trips set message_on_invite = true where id = $1`, [t])
    const shown = await fetchInvitationPreview(code)
    expect(shown).toMatchObject({ organizer_message: 'Are you in?' })
    expect(shown).not.toHaveProperty('capacity')
  })
})
