/**
 * Coded errors for AI-backed edge functions. The client maps `code` to copy
 * and next steps; `message` is plain, user-safe text (also sent as `error`
 * so clients that only read `error` keep working).
 */
import { corsHeaders } from './cors.ts'
import { HttpError } from './errors.ts'

export type AiErrorCode =
  | 'unreadable'
  | 'too_large'
  | 'unsupported_type'
  | 'rate_limited'
  | 'busy'
  | 'refused'
  | 'unknown'

export const AI_ERROR_STATUS: Record<AiErrorCode, number> = {
  unreadable: 422,
  too_large: 413,
  unsupported_type: 415,
  rate_limited: 429,
  busy: 503,
  refused: 422,
  unknown: 502,
}

/** Which screen the person was on: the wording must fit it (a receipt scan is not a link read is not a drafted nudge). */
export type AiFeature = 'receipt' | 'ingest' | 'nudge' | 'reorganize'

const RECEIPT_MESSAGES: Record<AiErrorCode, string> = {
  unreadable: "We couldn't read this receipt. Try a clearer, flatter photo, or enter it yourself.",
  too_large: 'This file is too large to scan (the photo is too big, or the PDF has too many pages). Try a smaller photo, a screenshot, or a shorter PDF.',
  unsupported_type: "This file type can't be scanned. Use a JPG, PNG, WebP, GIF or PDF.",
  rate_limited: "You've reached your daily scan limit. Try again tomorrow, or enter it yourself.",
  busy: 'The scanner is busy right now. Please try again in a minute.',
  refused: "The scanner couldn't process this one. Please enter it yourself.",
  unknown: 'Something went wrong while scanning. Please try again.',
}

/** Plain, user-safe copy per screen and code. `receipt` is the original set and stays the default. */
export const AI_ERROR_MESSAGES: Record<AiFeature, Record<AiErrorCode, string>> = {
  receipt: RECEIPT_MESSAGES,
  ingest: {
    unreadable: "Couldn't read that page",
    too_large: "That's too big to read. Try a shorter piece, or a smaller photo.",
    unsupported_type: 'We can read text, links, photos (JPG, PNG, WebP or GIF) and PDFs.',
    rate_limited: "You've reached today's limit for reading links and photos. Try again tomorrow, or add it by hand.",
    busy: "This is busy right now. Please try again in a minute, or add it by hand.",
    refused: "We couldn't read that one. Please add it by hand.",
    unknown: 'Something went wrong while reading that. Please try again.',
  },
  nudge: {
    unreadable: "Couldn't draft that message. Please try again.",
    too_large: "Couldn't draft that message.",
    unsupported_type: "Couldn't draft that message.",
    rate_limited: "You've reached today's limit for drafting messages.",
    busy: 'Drafting is busy right now. Please try again in a minute.',
    refused: "Couldn't draft a message for that one.",
    unknown: 'Something went wrong while drafting. Please try again.',
  },
  reorganize: {
    unreadable: "Couldn't read the suggested plan. Please try again.",
    too_large: 'This plan is too big to tidy in one go. Try again with fewer questions.',
    unsupported_type: "Couldn't tidy this plan.",
    rate_limited: "You've reached today's limit for tidying the plan. Try again tomorrow.",
    busy: 'The assistant is busy right now. Please try again in a minute.',
    refused: "The assistant couldn't tidy this plan.",
    unknown: 'Something went wrong while tidying the plan. Please try again.',
  },
}

/** The original receipt wording (kept under its old name for existing callers and tests). */
export const AI_ERROR_MESSAGE: Record<AiErrorCode, string> = RECEIPT_MESSAGES

export function aiErrorMessage(feature: AiFeature, code: AiErrorCode): string {
  return AI_ERROR_MESSAGES[feature][code]
}

export class AiCallError extends HttpError {
  code: AiErrorCode
  /** Short internal detail for logs (never prompt/image/response content). */
  detail?: string
  constructor(code: AiErrorCode, detail?: string, message?: string, status?: number) {
    super(message ?? AI_ERROR_MESSAGE[code], status ?? AI_ERROR_STATUS[code])
    this.code = code
    this.detail = detail
  }
}

/** True when the failure is ours/the provider's, not the user's input. */
export function isServerSideAiFailure(code: AiErrorCode): boolean {
  return code === 'busy' || code === 'rate_limited' || code === 'unknown'
}

/**
 * Builds `{ success:false, error, message, code }` with the code's HTTP status. `feature` picks the wording: an error that
 * carries only the default (receipt) sentence for its code is re-worded for the screen; one with its own sentence keeps it.
 */
export function codedErrorResponse(error: unknown, feature: AiFeature = 'receipt'): Response {
  let code: AiErrorCode
  let message: string
  let status: number
  if (error instanceof AiCallError) {
    code = error.code
    message = error.message === AI_ERROR_MESSAGE[error.code] ? aiErrorMessage(feature, error.code) : error.message
    status = error.status
  } else if (error instanceof HttpError) {
    // Non-AI HttpError (auth, forbidden, plain rate limit): keep its status.
    code = error.status === 429 ? 'rate_limited' : 'unknown'
    message = error.message
    status = error.status
  } else {
    code = 'unknown'
    message = aiErrorMessage(feature, 'unknown')
    status = AI_ERROR_STATUS.unknown
  }
  console.error('[ai-error]', status, code, error instanceof AiCallError ? (error.detail ?? '') : '')
  return new Response(JSON.stringify({ success: false, error: message, message, code }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
