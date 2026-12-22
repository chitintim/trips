import { createTimeoutFetch, RequestTimeoutError } from '../../../lib/errors/fetchTimeout'
import { supabase } from '../../../lib/supabase'

/** Thrown when the reorganize-plan function returns the 429 rate-limit envelope (5/day/user — a much heavier call than ingest/chat). */
export class ReorganizeQuotaError extends Error {
  constructor(message = "You've reached today's limit for Organise with AI (5 a day). Try again tomorrow.") {
    super(message)
    this.name = 'ReorganizeQuotaError'
  }
}

export interface ReorganizePlanRequest {
  trip_id: string
  instructions?: string
  context_text?: string
}

export interface ReorganizePlanResponse {
  success: boolean
  /** ai_proposals row ids just inserted (pending review) — empty when the AI found nothing worth changing. */
  proposal_ids: string[]
  /** e.g. "12 suggested changes across 2 proposals (3 new questions, 5 option updates)". */
  summary: string
}

/**
 * Calls the reorganize-plan edge function (UPGRADE_MASTER_PLAN.md §13 build
 * brief). Raw `fetch` rather than `supabase.functions.invoke` so the 429
 * rate-limit envelope's status code is directly readable — same pattern as
 * nudgeClient.ts's requestNudgeDraft.
 */
export async function requestReorganizePlan(request: ReorganizePlanRequest): Promise<ReorganizePlanResponse> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) throw new Error('Not authenticated')

  const response = await createTimeoutFetch()(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/reorganize-plan`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  }).catch((err) => {
    if (err instanceof RequestTimeoutError) throw new Error('That took too long. Look at the plan again in a minute: any suggestions it made will be there.')
    throw err
  })

  if (response.status === 429) throw new ReorganizeQuotaError()
  const body = await response.json().catch(() => null)
  if (!response.ok || !(body as { success?: boolean } | null)?.success) {
    throw new Error((body as { error?: string } | null)?.error || `Couldn't organise the plan (HTTP ${response.status})`)
  }
  return body as ReorganizePlanResponse
}
