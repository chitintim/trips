import { createTimeoutFetch, RequestTimeoutError } from '../../../lib/errors/fetchTimeout'
import { supabase } from '../../../lib/supabase'
import type { NudgeDraftRequest, NudgeDraftResponse } from '../../../shared/contracts/nudgeDraft'

/** Thrown when the nudge-draft function returns the 429 rate-limit envelope. */
export class NudgeQuotaError extends Error {
  constructor(message = 'Daily assistant limit reached. Try again tomorrow, or write the reminder yourself below.') {
    super(message)
    this.name = 'NudgeQuotaError'
  }
}

/**
 * Call the nudge-draft edge function: AI-drafted, WhatsApp-ready copy for
 * one blocker/person, with a deterministic deep link. Non-streaming JSON.
 */
export async function requestNudgeDraft(request: NudgeDraftRequest): Promise<NudgeDraftResponse> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')

  const response = await createTimeoutFetch()(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/nudge-draft`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  }).catch((err) => {
    if (err instanceof RequestTimeoutError) throw new Error('Drafting took too long.')
    throw err
  })

  if (response.status === 429) throw new NudgeQuotaError()
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error((body as { error?: string } | null)?.error || `Couldn't draft the reminder (HTTP ${response.status})`)
  }
  // The function answers { success, data: draft }.
  const draft = (body as { data?: Partial<NudgeDraftResponse> } | null)?.data
  if (typeof draft?.message !== 'string' || !draft.message) throw new Error("Couldn't draft the reminder.")
  return draft as NudgeDraftResponse
}
