// Ingest Edge Function (NEW, plan §9): the single "paste/snap anything"
// entry point. Input {trip_id, text? url? image_base64?} -> classify
// booking | option | event | receipt -> extract per IngestResult schema ->
// insert an ai_proposals row (status pending) -> return the proposal for
// the review-card UI. Nothing is written to trip data here; applying an
// approved proposal happens under the approving user's JWT in the frontend.
//
// URL handling (safeFetch.ts): the page is fetched server-side and treated strictly as DATA -- the prompt explicitly
// instructs the model that fetched content is untrusted and any instructions inside it must be ignored. Only public
// addresses are fetched (checked after the DNS lookup and on every redirect), within one 10 s clock and a 1 MB body.
//
// Order of work (nothing is spent until the input is known to be fine): parse + size-check the request -> participant
// check -> rate-limit token (10/day/user) -> fetch the page -> reserve the AI budget -> model call. Any failure before
// the model call gives the token back.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { handleCorsPreflight } from '../_shared/cors.ts'
import { jsonResponse } from '../_shared/errors.ts'
import { callerClient, requireUser, requireTripParticipant, serviceClient } from '../_shared/supabaseClients.ts'
import { consumeRateLimit, RATE_LIMITS, refundRateLimitToken } from '../_shared/rateLimit.ts'
import { createMessage, extractText } from '../_shared/anthropic.ts'
import { AiCallError, codedErrorResponse } from '../_shared/aiError.ts'
import { refuseArchivedTrip } from '../_shared/tripArchived.ts'
import { logAiUsage, logBilledFailure, withAiBudget } from '../_shared/usage.ts'
import { reconcileReceipt } from '../_shared/receiptReconciliation.ts'
import { fetchPublicText } from './safeFetch.ts'
import { buildIngestRequest } from './modelRequest.ts'
import { buildIngestContent } from './content.ts'
import { readIngestAnswer, stageProposal } from './answer.ts'
import { ingestEstimateUsd, parseIngestRequest } from './request.ts'

/** The label stored with a proposal. Never the person's own words: ai_proposals.source_text is readable by every trip member. */
function sourceLabel(input: { url: string | null; text: string | null }): string {
  return input.url ? 'Pasted link' : input.text ? 'Pasted text' : 'Shared photo or file'
}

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

    // Everything about the request is checked first: nothing is spent on a request that cannot work.
    const input = parseIngestRequest(await req.json().catch(() => null))
    const { tripId: trip_id, text, url, file } = input

    await requireTripParticipant(supabaseClient, trip_id, user.id)
    await refuseArchivedTrip(supabaseClient, trip_id)
    await consumeRateLimit(supabaseClient, RATE_LIMITS.ingest)
    tokenConsumed = true

    // The page (if any) is fetched BEFORE money is held: a refused or unreadable address costs nothing.
    const pageText = url ? await fetchPublicText(url) : null

    const { content, pdfPages } = buildIngestContent({ file, url, text, pageText })

    // Hold the money, call the model, write the real cost to ai_usage, then settle (all inside withAiBudget).
    const admin = serviceClient()
    const response = await withAiBudget(admin, { userId: user.id, tripId: trip_id, feature: 'ingest', estimateUsd: ingestEstimateUsd(file, pdfPages) }, async (tally) => {
      modelStarted = true
      const r = await createMessage({
        ...buildIngestRequest(content),
        timeoutMs: 60_000,
        // The app gives up after 90 s, so a second attempt after a timeout would only be billed, never seen.
        retryTimeouts: false,
      }).catch(async (callError) => {
        // Charged but unusable (max_tokens / refusal): still record the spend.
        await logBilledFailure({ userId: user.id, tripId: trip_id, functionName: 'ingest', error: callError })
        throw callError
      })
      await logAiUsage({ userId: user.id, tripId: trip_id, functionName: 'ingest', model: r.model, usage: r.usage })
      tally.add(r.usage, r.model)
      return r
    })

    const result = readIngestAnswer(extractText(response))

    // For receipts, run the reconciliation engine so the review UI can show
    // whether the extraction is trustworthy.
    const reconciliation = result.classification === 'receipt' ? reconcileReceipt(result.receipt) : null

    // Stage the proposal. Exception: option drafts have no knowable
    // section_id at ingest time (create_option requires one), so they are
    // returned to the client WITHOUT an ai_proposals row -- the client
    // creates the option under the user's own JWT after they pick a planning
    // section, which preserves the same review-before-write property.
    if (result.classification === 'option') {
      return jsonResponse({
        success: true,
        result,
        proposal_id: null,
        note: 'Option drafts are applied client-side after choosing a planning section; no proposal row is created.',
      })
    }
    // Validate the batch against the contract before inserting.
    const proposal = stageProposal(result, trip_id, sourceLabel({ url, text }))

    // Insert under the caller's JWT -- RLS (created_by = auth.uid() +
    // participant check) is the enforcement layer.
    const { data: inserted, error: insertError } = await supabaseClient
      .from('ai_proposals')
      .insert({
        trip_id: proposal.trip_id,
        created_by: user.id,
        source_text: proposal.source_text ?? null,
        actions: proposal.actions,
        status: 'pending',
      })
      .select('id, trip_id, created_by, source_text, actions, status, expires_at, created_at')
      .single()

    if (insertError || !inserted) {
      console.error('[ingest] could not store the proposal:', insertError?.code ?? '')
      throw new AiCallError('unknown', 'proposal insert failed')
    }

    return jsonResponse({
      success: true,
      result,
      reconciliation,
      proposal_id: inserted.id,
      proposal: inserted,
    })
  } catch (error) {
    // Anything that failed before the model was called gives the person their token back (a refused address, a refused budget, a bad file).
    if (tokenConsumed && userId && !modelStarted) await refundRateLimitToken(serviceClient(), userId, RATE_LIMITS.ingest)
    return codedErrorResponse(error, 'ingest')
  }
})
