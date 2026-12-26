/**
 * Client for the public `invite-signup` edge function (supabase/functions/invite-signup). Since open sign-up is switched off
 * in Supabase Auth, this is the only way to make an account: the invitation code is checked on the server and the account is
 * created there. Everything the page needs to decide (what to show for each outcome, in plain words) lives here so it can be
 * tested without rendering.
 */
export type SignupErrorCode =
  | 'invalid_code'
  | 'revoked'
  | 'used'
  | 'expired'
  | 'bad_email'
  | 'bad_details'
  | 'too_many'
  | 'unavailable'
  | 'email_failed'
  | 'network'

export interface InviteInfo {
  invitationId: string
  tripId: string | null
}

export type CheckResult = ({ ok: true } & InviteInfo) | { ok: false; code: SignupErrorCode }
export type SignupResult = ({ ok: true; emailSent: boolean; recorded?: boolean } & InviteInfo) | { ok: false; code: SignupErrorCode }

export interface SignupDetails {
  code: string
  email: string
  firstName: string
  lastName: string
  avatarData?: Record<string, unknown> | null
  /** This sign-up's mark (./signupFlow): the server writes it on an account that has never been confirmed. */
  flow?: string
}

type Fetcher = (url: string, init: RequestInit) => Promise<Pick<Response, 'json'>>

const KNOWN_CODES: SignupErrorCode[] = ['invalid_code', 'revoked', 'used', 'expired', 'bad_email', 'bad_details', 'too_many', 'unavailable', 'email_failed']

function functionUrl(): string {
  return `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/invite-signup`
}

async function post(body: Record<string, unknown>, fetcher: Fetcher): Promise<unknown> {
  const res = await fetcher(functionUrl(), {
    method: 'POST',
    headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    referrerPolicy: 'no-referrer',
  })
  return res.json()
}

function failure(reply: unknown): { ok: false; code: SignupErrorCode } {
  const code = (reply as { code?: unknown } | null)?.code
  return { ok: false, code: KNOWN_CODES.includes(code as SignupErrorCode) ? (code as SignupErrorCode) : 'unavailable' }
}

function info(reply: Record<string, unknown>): InviteInfo | null {
  return typeof reply.invitation_id === 'string'
    ? { invitationId: reply.invitation_id, tripId: typeof reply.trip_id === 'string' ? reply.trip_id : null }
    : null
}

export async function checkInvitation(code: string, fetcher: Fetcher = fetch): Promise<CheckResult> {
  try {
    const reply = (await post({ action: 'check', code }, fetcher)) as Record<string, unknown> | null
    const found = reply && reply.status === 'valid' ? info(reply) : null
    return found ? { ok: true, ...found } : failure(reply)
  } catch {
    return { ok: false, code: 'network' }
  }
}

export async function requestInviteSignup(details: SignupDetails, fetcher: Fetcher = fetch): Promise<SignupResult> {
  try {
    const reply = (await post(
      {
        action: 'signup',
        code: details.code,
        email: details.email,
        first_name: details.firstName,
        last_name: details.lastName,
        avatar_data: details.avatarData ?? null,
        ...(details.flow ? { flow: details.flow } : {}),
      },
      fetcher,
    )) as Record<string, unknown> | null
    const found = reply && reply.status === 'verify' ? info(reply) : null
    return found ? { ok: true, emailSent: reply?.email_sent !== false, ...(reply?.flow_recorded === true ? { recorded: true } : {}), ...found } : failure(reply)
  } catch {
    return { ok: false, code: 'network' }
  }
}

/** One plain sentence per outcome. `stage` only changes the wording of the "ask for a new link" ending. */
export function signupErrorMessage(code: SignupErrorCode): string {
  switch (code) {
    case 'expired':
      return 'This invitation has expired. Ask the organiser to send you a new one.'
    case 'used':
      return 'This invitation has already been used. Ask the organiser to send you a new one.'
    case 'revoked':
      return 'This invitation has been cancelled. Ask the organiser to send you a new one.'
    case 'invalid_code':
      return 'We don’t recognise that invitation code. Check it and try again.'
    case 'bad_email':
      return 'That email address doesn’t look right. Check it and try again.'
    case 'bad_details':
      return 'Please fill in your name and email address.'
    case 'too_many':
      return 'Too many tries. Please wait an hour and try again.'
    case 'email_failed':
      return 'We couldn’t send your code just now. Please try again in a few minutes.'
    case 'network':
      return 'We couldn’t reach the server. Check your connection and try again.'
    default:
      return 'We couldn’t set up your account just now. Please try again in a moment.'
  }
}

/** Words for a wrong or run-out code at the verify step (Supabase's own messages are technical). */
export function verifyErrorMessage(message: string | undefined): string {
  if (message && /rate limit|too many/i.test(message)) return 'Too many tries. Please wait a minute and try again.'
  return 'That code isn’t right, or it has run out. Check the 6 digits, or tap “Send the code again”.'
}

/** Words for the resend button. */
export function resendErrorMessage(message: string | undefined): string {
  return message && /rate limit|seconds|too many/i.test(message)
    ? 'Please wait a minute before asking for another code.'
    : 'We couldn’t send the code just now. Please try again in a moment.'
}

/** Seconds before "Send the code again" can be used again. */
export const RESEND_COOLDOWN_SECONDS = 60
