// Receipt Parsing Edge Function v2 (plan §10)
//
// REWRITE, but keeps the existing request/response envelope fields the
// current frontend sends/expects (src/lib/receiptParsing.ts) so the live
// app keeps working until cutover -- new v2 fields are ADDED alongside the
// legacy flat fields inside `data`, never replacing them.
//
// Model: MODEL_PARSE_RECEIPT (claude-sonnet-5-5 at effort low; env override
// CLAUDE_MODEL_PARSE_RECEIPT), structured outputs against ReceiptParseResult.
// Request + prompt: receiptRequest.ts; first pass + repair: pipeline.ts.
// Then the adjustment disambiguation engine (pure TS, not the model) in
// _shared/receiptReconciliation.ts verifies Σ(lines)=subtotal and
// subtotal±adjustments=total in integer minor units; on mismatch, hypothesis-
// tests standard interpretations and selects the one that reconciles exactly.
// One repair re-prompt if nothing reconciles; still failing -> printed-total-
// trusted result with per-line review flags. Never silently adjusts.
//
// Errors are CODED (see _shared/aiError.ts): { success:false, error, message,
// code } with code unreadable | too_large | unsupported_type | rate_limited |
// busy | refused | unknown. `error` is kept for the current client.
//
// Rate limit: 20 parses/day/user (plan §10). The token is given back (refund_rate_limit
// RPC via the service client, best effort) ONLY when no model call ran; once the API may
// have charged (success or billed failure) it is kept (see refund.ts). Billed failures are
// still written to ai_usage so the spend caps count them.
//
// Spend: after the file is read and checked, the dollars are held (0.15 an image, 0.05 a PDF page;
// _shared/usage.ts withAiBudget) and settled when the parse ends. A refused hold gives the token back.
// The file must be the caller's own upload: the path starts with their user id.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { handleCorsPreflight } from '../_shared/cors.ts'
import { jsonResponse } from '../_shared/errors.ts'
import { callerClient, serviceClient, requireUser, requireTripParticipant } from '../_shared/supabaseClients.ts'
import { consumeRateLimit, RATE_LIMITS } from '../_shared/rateLimit.ts'
import { type AnthropicContentBlock } from '../_shared/anthropic.ts'
import { AI_ESTIMATE_USD, logAiUsage, logBilledFailure, withAiBudget } from '../_shared/usage.ts'
import { AiCallError, codedErrorResponse } from '../_shared/aiError.ts'
import { refuseArchivedTrip } from '../_shared/tripArchived.ts'
import { toLegacyShape } from './legacyShape.ts'
import { checkReceiptFile, isOwnReceiptPath, pdfPagesForEstimate, toBase64 } from './fileType.ts'
import { runReceiptPipeline } from './pipeline.ts'
import { refundIfUnbilled } from './refund.ts'

/**
 * Time limits, inside the platform's: a function must answer within 150 s or the gateway drops the request. The budget
 * is counted from the moment the request arrives. One call gets at most 75 s; a first call still writing then is not
 * repeated, the short form is asked for instead, in the 60 s that are left.
 */
const PARSE_BUDGET_MS = 135_000
/** Per model call. */
const CALL_TIMEOUT_MS = 75_000

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  let supabaseClient: ReturnType<typeof callerClient> | null = null
  let tokenConsumed = false
  let userId: string | null = null
  let modelRan = false
  const deadlineAt = Date.now() + PARSE_BUDGET_MS

  try {
    supabaseClient = callerClient(req)
    const user = await requireUser(supabaseClient)
    userId = user.id

    const { receiptPath, tripId } = await req.json().catch(() => ({}))
    if (typeof receiptPath !== 'string' || !receiptPath || typeof tripId !== 'string' || !tripId) {
      throw new AiCallError('unknown', 'missing receiptPath or tripId', 'Missing receiptPath or tripId', 400)
    }
    // Uploads live under the uploader's own folder (src/lib/receiptUpload.ts: `${userId}/${fileName}`): only that person's own file is read.
    if (!isOwnReceiptPath(receiptPath, user.id)) {
      throw new AiCallError('unknown', 'receiptPath is not the caller\'s', "You can only scan a receipt you uploaded yourself.", 403)
    }

    await requireTripParticipant(supabaseClient, tripId, user.id)
    await refuseArchivedTrip(supabaseClient, tripId)

    await consumeRateLimit(supabaseClient, RATE_LIMITS.parseReceipt)
    tokenConsumed = true

    // Download receipt from storage (via caller's client so RLS/storage policy applies)
    const { data: fileData, error: downloadError } = await supabaseClient
      .storage
      .from('receipts')
      .download(receiptPath)

    if (downloadError || !fileData) {
      console.error('[parse-receipt] download failed:', downloadError?.message ?? 'no data')
      throw new AiCallError('unknown', 'storage download failed', "We couldn't open the uploaded file. Please try again.", 502)
    }

    const bytes = new Uint8Array(await fileData.arrayBuffer())
    const mediaType = checkReceiptFile(bytes, fileData.type, receiptPath)
    const base64 = toBase64(bytes)

    const fileBlock: AnthropicContentBlock = mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
      : { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } }

    // Hold the dollars (an image 0.15, a PDF 0.05 a page, at most 20 pages' worth), parse, write the real cost to ai_usage, settle.
    const estimateUsd = mediaType === 'application/pdf'
      ? Math.round(Math.min(20, Math.max(1, pdfPagesForEstimate(bytes))) * AI_ESTIMATE_USD.receiptPdfPage * 100) / 100
      : AI_ESTIMATE_USD.receiptImage
    const result = await withAiBudget(serviceClient(), { userId: user.id, tripId, feature: 'parse_receipt', estimateUsd }, async (tally) => {
      let r: Awaited<ReturnType<typeof runReceiptPipeline>>
      try {
        r = await runReceiptPipeline(fileBlock, {
          control: { timeoutMs: CALL_TIMEOUT_MS, deadlineAt },
        })
      } catch (pipelineError) {
        // A call the API charged for but that failed (max_tokens, refusal, unparseable) still costs money.
        await logBilledFailure({ userId: user.id, tripId, functionName: 'parse-receipt', error: pipelineError })
        throw pipelineError
      }
      modelRan = true // the model was billed: from here on the scan token is kept whatever happens
      await logAiUsage({ userId: user.id, tripId, functionName: 'parse-receipt', model: r.model, usage: r.usage })
      tally.add(r.usage, r.model)
      return r
    })

    return jsonResponse({ success: true, data: toLegacyShape(result.parsed, result.reconciliation) })
  } catch (error) {
    // Give the daily token back only if the model never ran.
    if (tokenConsumed && userId && !modelRan) {
      await refundIfUnbilled(serviceClient(), userId, RATE_LIMITS.parseReceipt, error)
    }
    return codedErrorResponse(error, 'receipt')
  }
})

/* To invoke locally:

  1. supabase start
  2. supabase secrets set ANTHROPIC_API_KEY=sk-ant-your-key-here
  3. supabase functions serve parse-receipt
  4. curl -i --location --request POST 'http://127.0.0.1:54321/functions/v1/parse-receipt' \
       --header 'Authorization: Bearer YOUR_SUPABASE_ANON_KEY' \
       --header 'Content-Type: application/json' \
       --data '{"receiptPath":"userId/receipt.jpg","tripId":"trip-uuid"}'

*/
