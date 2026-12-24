// Real calls that package W3 of round 3's second wave adds or changes. One case per call site, through the app's own function.
/** "Put it in the next daily email" with a saved code in it: the database says no, in the words the share sheet prints beside the button. */
import { describe, expect, it } from 'vitest'
import { act, cleanup, waitFor } from '@testing-library/react'
import { useEssentials } from '../../../../src/lib/queries/useEssentials'
import { useGroupUpdate } from '../../../../src/lib/queries/useGroupUpdate'
import { ORG, one, sb, seedTrip } from '../world'
import { queryClient, render } from '../harness'

describe('a saved code in a message to the group', () => {
  it('an organiser saves one before the trip; the daily email refuses a message that holds it', async () => {
    const trip = await seedTrip([])
    await sb.admin(`update public.reminder_engine_config set mode = 'live'`)
    try {
      sb.signIn(ORG)
      const codes = render(() => useEssentials(trip), queryClient())
      await waitFor(() => expect(codes.result.current.available).toBe(true))
      await act(() => codes.result.current.save({ kind: 'door', label: 'Front door', value: 'w3-gate-9931' }))
      cleanup()
      const h = render(() => useGroupUpdate(trip, 'note'))
      await waitFor(() => expect(h.result.current.emailGroup).not.toBeNull())
      await expect(h.result.current.emailGroup!.send('The gate is W3 GATE 9931')).rejects.toThrow("This has a door code or booking number in it, so it can't go in an email. Take it out and try again. People who are going can see it in the app.")
      sb.calls = sb.calls.filter((c) => c.error?.hint !== 'holds_code')
      expect(await one(`select count(*)::int as n from public.trip_updates where trip_id = $1`, [trip])).toEqual({ n: 0 })
      cleanup()
    } finally {
      await sb.admin(`update public.reminder_engine_config set mode = 'dry_run'`)
    }
  })
})
