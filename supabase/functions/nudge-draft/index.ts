// Nudge Draft Edge Function (NEW, plan §14): AI-drafted, WhatsApp-ready
// copy for one blocker/person, with a deep link back into the app. The
// organizer taps "nudge" on a blocker, gets a short friendly message to
// copy to WhatsApp.
//
// Input per NudgeDraftRequest (trip_id, target_user_id, blocker_type,
// blocker_entity_id?, tone_hint?) -> structured output against
// NudgeDraftResponse. Rate limit: 20/day/user.
//
// Organisers only. The target must be an active person on the trip and the thing the nudge is about must be TRUE
// (facts.ts checks it against the database; the detail in the prompt comes from the rows, not from the request).
// The deep link is computed IN CODE (_shared/appUrl.ts, `<app>/<trip>?open=<target>`) and overrides whatever the
// model returns; after the model call every other address in the message is removed and the link is added if the
// model left it out -- never trust a model-authored URL.

import { tripIsArchived } from '../_shared/tripArchived.ts'
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { handleCorsPreflight } from '../_shared/cors.ts'
import { ForbiddenError, jsonResponse, NotFoundError, ValidationError } from '../_shared/errors.ts'
import { callerClient, isTripOrganizer, requireUser, requireTripParticipant, serviceClient } from '../_shared/supabaseClients.ts'
import { consumeRateLimit, RATE_LIMITS, refundRateLimitToken } from '../_shared/rateLimit.ts'
import { appBaseUrl, nudgeDeepLink, sanitizeNudgeMessage } from '../_shared/appUrl.ts'
import { createMessage, extractText } from '../_shared/anthropic.ts'
import { codedErrorResponse } from '../_shared/aiError.ts'
import { AI_ESTIMATE_USD, logAiUsage, logBilledFailure, withAiBudget } from '../_shared/usage.ts'
import { supabaseNudgeReader, verifyNudge } from './facts.ts'
import { NudgeDraftRequestSchema } from '../_shared/contracts/nudgeDraft.ts'
import { buildNudgeRequest, readNudgeMessage } from './modelRequest.ts'

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  let userId: string | null = null
  let tokenConsumed = false
  let modelStarted = false
  try {
    const supabaseClient = callerClient(req)
    const user = await requireUser(supabaseClient)
    userId = user.id

    const parsed = NudgeDraftRequestSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) throw new ValidationError("That request couldn't be read.")
    const request = parsed.data

    await requireTripParticipant(supabaseClient, request.trip_id, user.id)
    // Nudging someone is an organiser's job (the screen is the organiser console); a plain participant calling this directly is refused.
    if (!(await isTripOrganizer(supabaseClient, request.trip_id, user.id))) throw new ForbiddenError('Only organisers can draft reminders.')

    // The target and the thing being nudged about are checked BEFORE a token or any money is spent. Reads use the service client (votes of
    // another person are hidden from an organiser by row-level security); each read is by id and then compared with this trip.
    const admin = serviceClient()
    if (await tripIsArchived(admin, request.trip_id)) throw new ForbiddenError('This trip is archived, so no reminders are drafted for it.')
    const verified = await verifyNudge(supabaseNudgeReader(admin), {
      tripId: request.trip_id,
      targetUserId: request.target_user_id,
      blockerType: request.blocker_type,
      entityId: request.blocker_entity_id,
    })

    await consumeRateLimit(supabaseClient, RATE_LIMITS.nudgeDraft)
    tokenConsumed = true

    // Minimal context under the caller's JWT: trip name and the target's first name.
    const [tripRes, targetRes] = await Promise.all([
      supabaseClient.from('trips').select('id, name, location').eq('id', request.trip_id).single(),
      supabaseClient.from('users').select('full_name, first_name, email').eq('id', request.target_user_id).single(),
    ])
    if (tripRes.error || !tripRes.data) throw new NotFoundError('Trip not found')

    const targetName =
      targetRes.data?.first_name ||
      targetRes.data?.full_name?.split(' ')[0] ||
      targetRes.data?.email?.split('@')[0] ||
      'there'

    const deepLink = nudgeDeepLink(appBaseUrl(), request.trip_id, request.blocker_type, request.blocker_entity_id)

    const userPrompt = `Trip: "${tripRes.data.name}" (${tripRes.data.location})
Recipient first name: ${targetName}
Recipient user id: ${request.target_user_id}
Blocker type: ${request.blocker_type}
Blocker detail: ${verified.detail || '(none available -- keep the message generic but specific to the blocker type)'}
Deep link (include verbatim at the end of the message): ${deepLink}
${request.tone_hint ? `Tone hint from the organizer: ${request.tone_hint}` : ''}

Draft the nudge message now.`

    const response = await withAiBudget(admin, { userId: user.id, tripId: request.trip_id, feature: 'nudge_draft', estimateUsd: AI_ESTIMATE_USD.nudge, organiser: true }, async (tally) => {
      modelStarted = true
      const r = await createMessage({
        ...buildNudgeRequest(userPrompt),
        timeoutMs: 30_000,
        // The app gives up after 60 s: a second attempt after a timeout would only be billed.
        retryTimeouts: false,
      }).catch(async (callError) => {
        // Charged but unusable (max_tokens / refusal): still record the spend.
        await logBilledFailure({ userId: user.id, tripId: request.trip_id, functionName: 'nudge-draft', error: callError })
        throw callError
      })
      await logAiUsage({ userId: user.id, tripId: request.trip_id, functionName: 'nudge-draft', model: r.model, usage: r.usage })
      tally.add(r.usage, r.model)
      return r
    })

    // Only the words are taken from the model: the link and ids are the computed and checked values.
    const result = {
      message: sanitizeNudgeMessage(readNudgeMessage(extractText(response)), deepLink),
      deep_link: deepLink,
      blocker_type: request.blocker_type,
      target_user_id: request.target_user_id,
    }

    return jsonResponse({ success: true, data: result })
  } catch (error) {
    // Anything that failed before the model was called gives the person their token back.
    if (tokenConsumed && userId && !modelStarted) await refundRateLimitToken(serviceClient(), userId, RATE_LIMITS.nudgeDraft)
    return codedErrorResponse(error, 'nudge')
  }
})
