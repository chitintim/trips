/**
 * The assistant's DAILY SPEND ceiling, on top of the message cap (30 / 40 a day).
 *
 * Since migration 20261221100000_ai_budget.sql this is one atomic reservation in the database, not a read-then-act check:
 * before the model is called, ai_budget_reserve holds MAX_TURN_COST_USD for the turn under a site-wide lock, after summing
 * today's real spend (ai_usage) and every open reservation, and refuses when the person's, the site's day or the site's month
 * cap would be crossed. Ten parallel requests can no longer all see "nothing spent yet". The caps live in the ai_budget_config
 * table (the env settings TRIP_CHAT_DAILY_USD_* are gone). Any failure of the reservation refuses the turn (fail closed); the old
 * path let the turn through when the spend could not be read.
 *
 * The real cost of each model call is still written to ai_usage as the call ends; the reservation is settled when the turn ends.
 */
import { AI_ESTIMATE_USD, BudgetRefusedError, reserveAiBudget, type BudgetRpcClient } from '../_shared/usage.ts'
import { AiCallError } from '../_shared/aiError.ts'
import { HttpError, RateLimitedError } from '../_shared/errors.ts'

export const SPEND_LIMIT_MESSAGE = "You've used today's assistant allowance. Try again later."
export const SPEND_LIMIT_CODE = 'spend_limit'
export const DAILY_LIMIT_CODE = 'daily_limit'

export class SpendLimitError extends RateLimitedError {
  readonly code = SPEND_LIMIT_CODE
  constructor() { super(SPEND_LIMIT_MESSAGE) }
}

/** The budget could not be checked at all (database trouble): the turn does not run. */
export class ChatBusyError extends HttpError {
  constructor() { super('The assistant is busy right now. Please try again in a minute.', 503) }
}

/**
 * Reserves one whole turn (MAX_TURN_COST_USD) for this person. Returns the reservation id. Throws SpendLimitError (429, code spend_limit)
 * when their allowance or the site's is used up, and ChatBusyError (503) when the budget could not be checked.
 */
export async function reserveChatTurn(admin: BudgetRpcClient, userId: string, tripId: string, organiser: boolean): Promise<string> {
  try {
    return await reserveAiBudget(admin, { userId, tripId, feature: 'trip_chat', estimateUsd: AI_ESTIMATE_USD.chatTurn, organiser })
  } catch (e) {
    if (e instanceof BudgetRefusedError) throw new SpendLimitError()
    if (e instanceof AiCallError) throw new ChatBusyError()
    throw e
  }
}
