import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestNudgeDraft } from './nudgeClient'

vi.mock('../../../lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } }))

const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })))
const request = { trip_id: 't1', target_user_id: 'u1', blocker_type: 'pending_rsvp' as const }

describe('requestNudgeDraft', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('unwraps the draft from the function\'s { success, data } answer', async () => {
    const draft = { message: 'Hi', deep_link: 'https://x', blocker_type: 'pending_rsvp', target_user_id: 'u1' }
    answer({ success: true, data: draft })
    await expect(requestNudgeDraft(request)).resolves.toEqual(draft)
  })

  it('fails plainly on an answer with no message, so the sheet falls back to its own words', async () => {
    answer({ success: true })
    await expect(requestNudgeDraft(request)).rejects.toThrow("Couldn't draft the reminder.")
  })
})
