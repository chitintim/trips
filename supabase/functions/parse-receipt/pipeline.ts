// The parse pipeline: first pass, deterministic reconciliation, and ONE
// repair re-prompt when nothing reconciles. Shared by the edge function and
// scripts/eval-receipts.ts. The model call is injectable for tests.

import {
  BilledAiCallError,
  billedUsageOf,
  createMessageStreamed,
  extractText,
  TIMEOUT_DETAIL,
  type AnthropicContentBlock,
  type AnthropicUsage,
  type CallControl,
  type ClaudeEffort,
} from '../_shared/anthropic.ts'
import { AiCallError } from '../_shared/aiError.ts'
import { reconcileReceipt, buildRepairPrompt, type ReconciliationResult } from '../_shared/receiptReconciliation.ts'
import { ReceiptParseResultSchema, fromWireReceipt, type ReceiptParseResult } from '../_shared/contracts/receiptParseResult.ts'
import { buildReceiptRequest } from './receiptRequest.ts'

export interface PipelineConfig {
  model?: string
  effort?: ClaudeEffort
  control?: CallControl
  /** Test / eval seam; defaults to createMessageStreamed (the reply can be long, so it always streams). */
  call?: typeof createMessageStreamed
}

export interface PipelineResult {
  parsed: ReceiptParseResult
  reconciliation: ReconciliationResult
  /** A repair re-prompt was attempted. */
  repairAttempted: boolean
  /** The repaired result reconciled and replaced the first pass. */
  repairAdopted: boolean
  usage: AnthropicUsage
  /** The first reply hit the output ceiling and the compact form was asked for instead. */
  compactRetry: boolean
  /** Model that served the first pass (as reported by the API). */
  model: string
}

export function addUsage(a: AnthropicUsage, b: AnthropicUsage): AnthropicUsage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_creation_input_tokens: (a.cache_creation_input_tokens ?? 0) + (b.cache_creation_input_tokens ?? 0),
    cache_read_input_tokens: (a.cache_read_input_tokens ?? 0) + (b.cache_read_input_tokens ?? 0),
  }
}

/** JSON + schema validation of the model's text; any failure is the coded 'unreadable'. */
export function parseReceiptText(text: string): ReceiptParseResult {
  try {
    return ReceiptParseResultSchema.parse(fromWireReceipt(JSON.parse(text)))
  } catch {
    throw new AiCallError('unreadable', 'response did not match ReceiptParseResult')
  }
}

const NOT_A_RECEIPT_MESSAGE = "This doesn't look like a receipt. Take a photo of the receipt itself, or enter the expense yourself."
const MANY_RECEIPTS_MESSAGE = 'This photo seems to show more than one receipt. Scan them one at a time, or enter the expense yourself.'
const TOO_LONG_MESSAGE = "This receipt is too long for us to read in one go. Try scanning it in two parts, or enter the expense yourself."

function hitOutputCeiling(err: unknown): boolean {
  return err instanceof AiCallError && (err.detail ?? '').includes('max_tokens')
}

function timedOut(err: unknown): boolean {
  return err instanceof AiCallError && (err.detail ?? '').startsWith(TIMEOUT_DETAIL)
}

/** A picture that is not a usable receipt: refused with plain words and no repair call (the first call was charged). */
function refusalFor(parsed: ReceiptParseResult): AiCallError | null {
  const kind = parsed.document_kind ?? 'receipt'
  if (kind === 'receipt') return null
  const many = /more than one receipt|two receipts|multiple receipts/i.test(parsed.notes ?? '')
  if (many) return new AiCallError('unreadable', 'more than one receipt', MANY_RECEIPTS_MESSAGE)
  if (kind === 'not_a_receipt') return new AiCallError('unreadable', 'not_a_receipt', NOT_A_RECEIPT_MESSAGE)
  return new AiCallError('unreadable', 'unreadable image')
}

export async function runReceiptPipeline(fileBlock: AnthropicContentBlock, cfg: PipelineConfig = {}): Promise<PipelineResult> {
  const call = cfg.call ?? createMessageStreamed
  // A reply too long to finish in time would time out again if simply repeated: no call here is retried after a timeout.
  const base = { model: cfg.model, effort: cfg.effort, control: { ...cfg.control, retryTimeouts: false } }

  let first: Awaited<ReturnType<typeof call>>
  let usage: AnthropicUsage = { input_tokens: 0, output_tokens: 0 }
  let compactRetry = false
  try {
    first = await call(buildReceiptRequest(fileBlock, base))
    usage = { ...first.usage }
  } catch (err) {
    if (!hitOutputCeiling(err) && !timedOut(err)) throw err
    // A long receipt filled the whole reply, or was still being written when time ran out: that call was charged, so
    // keep what is known of its usage and ask once for the short form.
    const billed = billedUsageOf(err)
    if (billed) usage = { ...billed.usage }
    compactRetry = true
    try {
      first = await call(buildReceiptRequest(fileBlock, { ...base, compact: true }))
      usage = addUsage(usage, first.usage)
    } catch (err2) {
      const billed2 = billedUsageOf(err2)
      if (billed2) usage = addUsage(usage, billed2.usage)
      const coded = hitOutputCeiling(err2) ? new AiCallError('unreadable', 'max_tokens twice', TOO_LONG_MESSAGE) : err2 instanceof AiCallError ? err2 : new AiCallError('unknown', 'receipt call failed')
      throw new BilledAiCallError(coded, usage, billed2?.model ?? billed?.model ?? cfg.model ?? 'unknown')
    }
  }
  let parsed: ReceiptParseResult
  try {
    parsed = parseReceiptText(extractText(first))
    const refusal = refusalFor(parsed)
    if (refusal) throw refusal
  } catch (err) {
    // The first call was charged even though its output was unusable: carry the usage out.
    throw err instanceof AiCallError && !(err instanceof BilledAiCallError) ? new BilledAiCallError(err, usage, first.model) : err
  }
  let reconciliation = reconcileReceipt(parsed)
  let repairAttempted = false
  let repairAdopted = false

  if (!reconciliation.reconciled) {
    repairAttempted = true
    let pendingRepairUsage = true
    try {
      const repairPrompt = buildRepairPrompt(parsed, reconciliation)
      const repairResponse = await call(
        buildReceiptRequest(fileBlock, { ...base, compact: compactRetry, repair: { previousReceipt: parsed, repairPrompt } })
      )
      usage = addUsage(usage, repairResponse.usage)
      pendingRepairUsage = false
      const repaired = parseReceiptText(extractText(repairResponse))
      const repairedReconciliation = reconcileReceipt(repaired)
      // Adopt the repair only if it reconciles; otherwise keep the first pass
      // (still printed-total-trusted either way).
      if (repairedReconciliation.reconciled && (repaired.document_kind ?? 'receipt') === 'receipt') {
        parsed = repaired
        reconciliation = repairedReconciliation
        repairAdopted = true
      }
    } catch (repairError) {
      // A repair that was charged but failed (max_tokens, unparseable) still cost money.
      if (pendingRepairUsage) {
        const billed = billedUsageOf(repairError)
        if (billed) usage = addUsage(usage, billed.usage)
      }
      console.error('[parse-receipt] repair re-prompt failed:', repairError instanceof AiCallError ? repairError.code : 'error')
      // fall through with the first-pass parse
    }
  }

  return { parsed, reconciliation, repairAttempted, repairAdopted, compactRetry, usage, model: first.model }
}
