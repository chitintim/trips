/**
 * ai_usage logging (plan §13): per-call cost/usage log for the admin spend
 * dashboard. Always written through the service-role client -- the table has
 * no user insert policy (see migration 20260706153414_v2_additions.sql), only
 * a "users can read their own" select policy.
 *
 * AI SPEND CAPS (migration 20261221100000_ai_budget.sql): every AI function reserves an
 * estimate BEFORE the model call (`withAiBudget`) and settles after. The reservation is one
 * atomic database step that sums what was already spent today / this month (ai_usage) plus
 * every open reservation and refuses (person, feature or site cap) when the estimate would
 * cross a cap, so parallel requests cannot all pass a read-then-act check. Any failure of the
 * budget call refuses the AI call (fail closed). The real cost is still written to ai_usage,
 * BEFORE the reservation is settled.
 */
import { billedUsageOf, type AnthropicUsage } from './anthropic.ts'
import { AiCallError } from './aiError.ts'
import { estimateCostUsd } from './pricing.ts'
import { serviceClient } from './supabaseClients.ts'

export interface LogUsageParams {
  userId: string | null
  tripId: string | null
  functionName: string
  model: string
  usage: AnthropicUsage
}

export async function logAiUsage(params: LogUsageParams): Promise<void> {
  const admin = serviceClient()
  const cost = estimateCostUsd(params.usage, params.model)
  const { error } = await admin.from('ai_usage').insert({
    user_id: params.userId,
    trip_id: params.tripId,
    function_name: params.functionName,
    model: params.model,
    input_tokens: params.usage.input_tokens ?? null,
    output_tokens: params.usage.output_tokens ?? null,
    cache_read_tokens: params.usage.cache_read_input_tokens ?? null,
    cache_write_tokens: params.usage.cache_creation_input_tokens ?? null,
    estimated_cost_usd: cost,
  })
  if (error) {
    // Never fail the user-facing request because usage logging failed --
    // log and move on.
    console.error('[logAiUsage] insert failed:', error)
  }
}

/**
 * Writes ai_usage for a call that failed AFTER the API charged for it
 * (max_tokens / refusal, a stream that died, an unparseable reply), so the
 * spend dashboard and the monthly circuit-breaker count it. No-op when the
 * error carries no known usage. Never throws and never logs content.
 */
export async function logBilledFailure(params: { userId: string | null; tripId: string | null; functionName: string; error: unknown }): Promise<void> {
  const billed = billedUsageOf(params.error)
  if (!billed) return
  try {
    await logAiUsage({ userId: params.userId, tripId: params.tripId, functionName: params.functionName, model: billed.model, usage: billed.usage })
  } catch {
    console.error('[logBilledFailure] could not record usage')
  }
}

// ---------------------------------------------------------------------------
// Spend reservations
// ---------------------------------------------------------------------------

/** Dollars held while a call is running (an over-estimate on purpose: the real cost replaces it when the call ends). */
export const AI_ESTIMATE_USD = {
  /** One whole chat turn: MAX_TURN_COST_USD in trip-chat/loop.ts. */
  chatTurn: 0.6,
  receiptImage: 0.15,
  receiptPdfPage: 0.05,
  ingest: 0.05,
  nudge: 0.01,
  reorganize: 0.4,
} as const

/** The feature names the database knows (ai_budget_config 'feature:<name>' caps, rate_limit_config). */
export type BudgetFeature = 'trip_chat' | 'parse_receipt' | 'ingest' | 'nudge_draft' | 'reorganize'

/** Said when the whole site's allowance for the assistant is used up (not the person's own). Still a 503. */
export const SITE_LIMIT_MESSAGE = "The assistant has reached the shared limit for now. Please try again tomorrow."

export type BudgetRefusal = 'user' | 'feature' | 'site'

/**
 * A reservation was refused. `reason` says which cap: the person's (or the feature's) own allowance is a 429 `rate_limited`;
 * the whole site's allowance is a 503 `busy` worded "try again tomorrow" (nothing the person did). Extends AiCallError so codedErrorResponse words it per screen.
 */
export class BudgetRefusedError extends AiCallError {
  readonly reason: BudgetRefusal
  constructor(reason: BudgetRefusal) {
    // The site's allowance lasts until midnight UTC (or the next month), so the person is not told "try again in a minute".
    super(reason === 'site' ? 'busy' : 'rate_limited', `budget_${reason}`, reason === 'site' ? SITE_LIMIT_MESSAGE : undefined)
    this.reason = reason
  }
}

/** The narrow shape of the service client the budget needs (kept small for tests). */
export interface BudgetRpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>
}

export interface ReserveParams {
  userId: string
  tripId: string | null
  feature: BudgetFeature
  estimateUsd: number
  /** true = the organiser allowance; omit to let the database look the person up on the trip. */
  organiser?: boolean
}

/**
 * Reserves `estimateUsd` for a call about to start; returns the reservation id. Throws BudgetRefusedError when a cap would be
 * crossed and a 503 `busy` AiCallError when the budget could not be checked at all (never lets the call through unchecked).
 */
export async function reserveAiBudget(admin: BudgetRpcClient, p: ReserveParams): Promise<string> {
  let res: Awaited<ReturnType<BudgetRpcClient['rpc']>>
  try {
    res = await admin.rpc('ai_budget_reserve', {
      p_user_id: p.userId,
      p_trip_id: p.tripId,
      p_feature: p.feature,
      p_estimate_usd: p.estimateUsd,
      p_organiser: p.organiser ?? null,
    })
  } catch {
    console.error('[ai-budget] reserve threw')
    throw new AiCallError('busy', 'budget check unavailable')
  }
  if (res.error) {
    const msg = res.error.message ?? ''
    if (msg.includes('budget_user')) throw new BudgetRefusedError('user')
    if (msg.includes('budget_feature')) throw new BudgetRefusedError('feature')
    if (msg.includes('budget_site')) throw new BudgetRefusedError('site')
    console.error('[ai-budget] reserve failed:', res.error.code ?? '', msg.slice(0, 40))
    throw new AiCallError('busy', 'budget check failed')
  }
  if (typeof res.data !== 'string' || !res.data) {
    console.error('[ai-budget] reserve returned no id')
    throw new AiCallError('busy', 'budget check failed')
  }
  return res.data
}

/** Closes a reservation. Best effort: a failure only means the hold lasts 15 minutes longer. Never throws. */
export async function settleAiBudget(admin: BudgetRpcClient, reservationId: string, tally: { costUsd: number; inputTokens: number; outputTokens: number }): Promise<void> {
  try {
    const { error } = await admin.rpc('ai_budget_settle', {
      p_reservation: reservationId,
      p_cost_usd: Math.round(tally.costUsd * 1e6) / 1e6,
      p_input_tokens: Math.max(0, Math.round(tally.inputTokens)),
      p_output_tokens: Math.max(0, Math.round(tally.outputTokens)),
    })
    if (error) console.error('[ai-budget] settle failed:', error.code ?? '')
  } catch {
    console.error('[ai-budget] settle threw')
  }
}

/** Adds up what the model calls inside one reservation really cost. */
export class BudgetTally {
  costUsd = 0
  inputTokens = 0
  outputTokens = 0
  add(usage: AnthropicUsage, model: string): void {
    this.costUsd += estimateCostUsd(usage, model)
    this.inputTokens += usage.input_tokens ?? 0
    this.outputTokens += usage.output_tokens ?? 0
  }
}

/**
 * Reserve, run, settle. `fn` must write ai_usage for every call it makes (logAiUsage / logBilledFailure) and may call
 * tally.add(usage, model) so the settled row carries the real numbers. Settles whether `fn` succeeds or throws.
 */
export async function withAiBudget<T>(admin: BudgetRpcClient, p: ReserveParams, fn: (tally: BudgetTally) => Promise<T>): Promise<T> {
  const id = await reserveAiBudget(admin, p)
  const tally = new BudgetTally()
  try {
    return await fn(tally)
  } finally {
    await settleAiBudget(admin, id, tally)
  }
}
