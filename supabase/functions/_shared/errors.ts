/**
 * Shared error envelope for all edge functions (plan §13 `_shared/` toolkit).
 * Keeps the existing frontend-visible shape ({ success: false, error }) so
 * old callers (still hitting parse-receipt/trip-chat v1 until cutover) keep
 * working, while giving new functions a single place to format errors.
 */
import { corsHeaders } from './cors.ts'

export class HttpError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/** 401 for missing/invalid auth. */
export class UnauthorizedError extends HttpError {
  constructor(message = 'Unauthorized') {
    super(message, 401)
  }
}

/** 403 for authenticated-but-not-allowed (e.g. not a trip participant). */
export class ForbiddenError extends HttpError {
  constructor(message = 'Forbidden') {
    super(message, 403)
  }
}

/** 404 for something that is not there (or not visible to the caller). */
export class NotFoundError extends HttpError {
  constructor(message = 'Not found') {
    super(message, 404)
  }
}

/** 429 for rate-limit exhaustion. */
export class RateLimitedError extends HttpError {
  constructor(message = 'Rate limit exceeded. Try again later.') {
    super(message, 429)
  }
}

/** 422 for validation failures against a Zod contract. */
export class ValidationError extends HttpError {
  constructor(message: string) {
    super(message, 422)
  }
}

/** The one sentence a person sees for anything we did not expect. The detail goes to the log only. */
export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.'

/**
 * Known errors (HttpError and its subclasses) keep their status and their plain message. Anything else (a database
 * error, a bug, a failed upstream call) is a 500 with a fixed sentence: raw messages can name tables, columns or
 * providers, and they were being sent to the browser with a 400.
 */
export function errorResponse(error: unknown): Response {
  let status = 500
  let message = GENERIC_ERROR_MESSAGE
  if (error instanceof HttpError) {
    status = error.status
    message = error.message
  } else {
    console.error('[error] unexpected:', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
  }
  console.error('[error]', status, status === 500 ? '(detail above)' : message)
  return new Response(
    JSON.stringify({ success: false, error: message }),
    { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  )
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
