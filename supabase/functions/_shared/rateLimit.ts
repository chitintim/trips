/**
 * Rate limiting via the consume_rate_limit(p_feature, p_capacity,
 * p_refill_per_day) Postgres RPC (plan §13). The RPC is SECURITY DEFINER and
 * keys the bucket on auth.uid(), so it must be called through a client
 * carrying the CALLER's JWT (not the service role -- auth.uid() would be
 * null there). Atomic token-bucket check-and-decrement.
 *
 * Since migration 20261221100000_ai_budget.sql the SIZE of each bucket lives in
 * the rate_limit_config table: the RPC reads it by feature name and IGNORES the
 * two numbers sent here (a signed-in person calling the RPC directly could
 * otherwise refill their own bucket). The numbers below are still sent so that a
 * function deployed before the migration keeps working, and they are what the
 * error message quotes; keep them equal to the table's seed.
 */
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { RateLimitedError } from './errors.ts'

export interface RateLimitConfig {
  feature: string
  capacity: number
  refillPerDay: number
}

/**
 * Consumes one token from the caller's bucket for `feature`. Throws
 * RateLimitedError if the bucket is empty. `client` must be a
 * caller-scoped client (see supabaseClients.ts callerClient) so that
 * auth.uid() resolves inside the RPC.
 */
export async function consumeRateLimit(client: SupabaseClient, config: RateLimitConfig): Promise<void> {
  const { data: allowed, error } = await client.rpc('consume_rate_limit', {
    p_feature: config.feature,
    p_capacity: config.capacity,
    p_refill_per_day: config.refillPerDay,
  })
  if (error) {
    console.error('[consumeRateLimit] RPC error:', error)
    // Fail closed: if the counter cannot be read, the AI call does not run.
    throw new Error('Rate limit check failed')
  }
  if (!allowed) {
    throw new RateLimitedError(
      `You've reached your daily limit for this feature (${config.capacity}/day). Try again later.`
    )
  }
}

/** Per-feature rate limit presets (plan §10/§13/§14/§9). */
export const RATE_LIMITS = {
  /** parse-receipt: 20 parses/day/user (plan §10). */
  parseReceipt: { feature: 'parse_receipt', capacity: 20, refillPerDay: 20 },
  /** trip-chat: organisers 40/day, everyone else 30/day (D7). */
  chatOrganizer: { feature: 'trip_chat_org', capacity: 40, refillPerDay: 40 },
  chatParticipant: { feature: 'trip_chat', capacity: 30, refillPerDay: 30 },
  /** ingest: 10/day (plan §9). */
  ingest: { feature: 'ingest', capacity: 10, refillPerDay: 10 },
  /** nudge-draft: 20/day (plan §14). */
  nudgeDraft: { feature: 'nudge_draft', capacity: 20, refillPerDay: 20 },
  /** reorganize-plan: 5/day/user (UPGRADE_MASTER_PLAN.md §13 build brief) -- a much heavier call than ingest/chat (full-trip snapshot, up to 60 generated actions). */
  reorganize: { feature: 'reorganize', capacity: 5, refillPerDay: 5 },
  /** payment-notice: 60/day/user -- one call per payment marked paid or confirmed, so this only stops abuse. */
  paymentNotice: { feature: 'payment_notice', capacity: 60, refillPerDay: 60 },
  /** receipt-notice: 60/day/user -- one call per "Send to the table"; only stops abuse. */
  receiptNotice: { feature: 'receipt_notice', capacity: 60, refillPerDay: 60 },
} as const satisfies Record<string, RateLimitConfig>

/**
 * Gives one token back when a request failed BEFORE any model call (a refused address, a refused budget, a bad file). Best effort
 * and silent: refund_rate_limit is service-role only, and a failed refund only costs the person one token. Never throws.
 */
export async function refundRateLimitToken(
  admin: { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: { code?: string } | null }> },
  userId: string,
  config: RateLimitConfig,
): Promise<void> {
  try {
    const { error } = await admin.rpc('refund_rate_limit', { p_user_id: userId, p_feature: config.feature, p_capacity: config.capacity })
    if (error) console.error('[refundRateLimitToken] failed:', error.code ?? '')
  } catch {
    console.error('[refundRateLimitToken] threw')
  }
}
