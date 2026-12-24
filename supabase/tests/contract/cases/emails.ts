/** The two calls P14 adds (tell_group, group_updates_go_out) and the second email switch, run by the app's own hooks. */
import { describe, expect, it } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { useEmailChoices } from '../../../../src/lib/queries/useEmailChoices'
import { useGroupUpdate } from '../../../../src/lib/queries/useGroupUpdate'
import { ANNA, BEN, ORG, one, sb, seedTrip } from '../world'
import { render } from '../harness'

const mode = (m: string) => sb.admin(`update public.reminder_engine_config set mode = $1`, [m])

describe('emails', () => {
  it('reads the second switch and changes it, leaving the reminder switch alone', async () => {
    sb.signIn(BEN)
    const h = render(() => useEmailChoices(BEN))
    await waitFor(() => expect(h.result.current.split).toBe(true))
    const before = await one<{ r: boolean }>(`select email_notifications_enabled r from public.users where id = $1`, [BEN])
    for (const on of [false, true]) {
      await act(() => h.result.current.setPersonal(on))
      expect(await one(`select personal_emails_enabled p, email_notifications_enabled r from public.users where id = $1`, [BEN])).toEqual({ p: on, r: before.r })
    }
    cleanup()
  })

  it('offers "the next daily email" only while it is sent, tells the group, and says no in words at the limit', async () => {
    const trip = await seedTrip()
    await mode('digest_preview')
    sb.signIn(ORG)
    const off = render(() => useGroupUpdate(trip, 'plan'))
    await waitFor(() => expect(sb.calls.some((c) => c.name === 'group_updates_go_out')).toBe(true))
    expect(off.result.current.emailGroup).toBeNull()
    cleanup()
    try {
      await mode('live')
      const h = render(() => useGroupUpdate(trip, 'plan'))
      await waitFor(() => expect(h.result.current.emailGroup).not.toBeNull())
      for (const text of ['Team dinner is now 20:00', 'Meet at the lift', 'Bring a torch']) await act(() => h.result.current.emailGroup!.send(text))
      expect(await one(`select count(*)::int n, min(kind) k from public.trip_updates where trip_id = $1 and author = $2`, [trip, ORG])).toEqual({ n: 3, k: 'plan' })
      await expect(h.result.current.emailGroup!.send('One more')).rejects.toThrow('Three messages have gone out by email today, which is the most in a day. You can still share this one yourself.')
      sb.calls = sb.calls.filter((c) => c.error?.hint !== 'daily_limit')
      cleanup()
      sb.signIn(ANNA)
      const other = render(() => useGroupUpdate(trip, 'note'))
      await waitFor(() => expect(sb.calls.filter((c) => c.name === 'group_updates_go_out').length).toBeGreaterThan(2))
      expect(other.result.current.emailGroup).toBeNull()
      cleanup()
    } finally {
      await mode('dry_run')
    }
  })
})
