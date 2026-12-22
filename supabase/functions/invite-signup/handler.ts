// invite-signup: the PUBLIC door for creating an account, once the project's "Allow new users to sign up" Auth setting is
// off. The invitation code is the credential.
//
// What it does (POST JSON only, CORS limited to the app's own origin):
//   { action: 'check',  code }                                  -> is this code usable? (no account created, nothing written)
//   { action: 'signup', code, email, first_name, last_name, avatar_data? }
//        -> creates the auth user UNCONFIRMED and WITHOUT a password (service role, auth.admin.createUser; the Auth setting
//           "Allow new users to sign up" does not apply to the admin API) and has Supabase email a 6-digit code
//           (auth.resend type 'signup', which also ignores that setting). The person proves the address by entering the
//           code (verifyOtp type 'email'); only then are they signed in. Password mode sets the password AFTER that
//           (updateUser), so nobody can pre-register someone else's address with a password they know.
//
// The invitation is NOT used up here: the account is not confirmed yet. It is used after verification by the app's one accept
// path (src/features/auth/lib/acceptInvitation.ts: join_trip_via_link for a trip link, redeem_invitation for a single-use
// code). Until then a code can be 'checked' by many people; the accept step is the one that is single-use / counted.
//
// Never reveals whether an address already has an account: an address that exists answers exactly like a new one
// ({ status: 'verify', email_sent: true }); an existing UNCONFIRMED account just gets a fresh confirmation code.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { sha256Hex } from '../_shared/paymentToken.ts'
import { clientIp, isAllowedOrigin } from '../_shared/paymentNoticeCore.ts'
import {
  type InvitationRow,
  type SignupErrorCode,
  RATE,
  invitationProblem,
  isBadEmailError,
  isEmailExistsError,
  parseRequest,
} from './logic.ts'

export interface Deps {
  admin: SupabaseClient
  origins: string[]
  now: () => Date
}

function headersFor(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Type': 'application/json',
  }
}

const STATUS_FOR: Record<SignupErrorCode, number> = {
  invalid_code: 200, revoked: 200, used: 200, expired: 200, bad_email: 200, bad_details: 200, too_many: 429, unavailable: 503,
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const origin = req.headers.get('Origin')
  if (!isAllowedOrigin(origin, deps.origins)) {
    return new Response(JSON.stringify({ status: 'error', code: 'unavailable' }), { status: 403, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: headersFor(origin) })
  const send = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: headersFor(origin) })
  const fail = (code: SignupErrorCode) => send({ status: 'error', code }, STATUS_FOR[code])
  if (req.method !== 'POST') return send({ status: 'error', code: 'bad_details' }, 405)

  const { admin } = deps
  try {
    const parsed = parseRequest(await req.json().catch(() => null))
    if (!parsed.ok) return fail(parsed.code)
    const r = parsed.value

    // Rate limits (fixed windows, hashed keys, fail closed). Per IP, per code and, for sign-up, per email address.
    const hits: Array<[string, { limit: number; windowSeconds: number }]> = [
      [`signup:ip:${clientIp(req.headers)}:${r.action}`, r.action === 'check' ? RATE.ipCheck : RATE.ipSignup],
      [`signup:code:${r.code}`, RATE.code],
    ]
    if (r.action === 'signup') hits.push([`signup:email:${r.email}`, RATE.email])
    for (const [key, cfg] of hits) {
      const { data, error } = await admin.rpc('payment_confirm_rate_hit', { p_key: await sha256Hex(key), p_limit: cfg.limit, p_window_seconds: cfg.windowSeconds })
      if (error) {
        console.error('[invite-signup] rate limit check failed')
        return fail('unavailable')
      }
      if (data !== true) return fail('too_many')
    }

    // Lock-out after many wrong guesses at one code (same rule as validate_invitation_code).
    const { data: locked } = await admin.rpc('invitation_code_locked_out', { p_code: r.code })
    if (locked === true) return fail('invalid_code')

    const { data: row, error: rowError } = await admin.from('invitations').select('*').eq('code', r.code).maybeSingle()
    if (rowError) {
      console.error('[invite-signup] invitation read failed')
      return fail('unavailable')
    }
    const problem = invitationProblem((row as InvitationRow | null) ?? null, deps.now())
    if (problem) {
      // Only a code that does not exist counts as a guess (so nobody can lock out a real code by hammering a used one).
      if (problem === 'invalid_code') await admin.rpc('log_invitation_probe', { p_code: r.code, p_success: false, p_source: 'invite-signup' })
      return fail(problem)
    }
    const invitation = row as InvitationRow
    const base = { invitation_id: invitation.id, trip_id: invitation.trip_id }
    if (r.action === 'check') return send({ status: 'valid', ...base })

    // --- sign-up ---
    const meta: Record<string, unknown> = { first_name: r.firstName, last_name: r.lastName, full_name: `${r.firstName} ${r.lastName}` }
    if (r.avatarData) meta.avatar_data = r.avatarData
    const { error: createError } = await admin.auth.admin.createUser({ email: r.email!, email_confirm: false, user_metadata: meta })

    if (createError) {
      if (isBadEmailError(createError)) return fail('bad_email')
      if (!isEmailExistsError(createError)) {
        console.error('[invite-signup] createUser failed:', createError.code ?? createError.status ?? '')
        return fail('unavailable')
      }
      // The address already has an account. Same answer as for a new one. If that account never confirmed (an earlier
      // attempt, a typo'd inbox fixed since), send a fresh code; a confirmed account gets nothing.
      const { data: existing } = await admin.from('users').select('id').eq('email', r.email!).maybeSingle()
      if (existing?.id) {
        const { data: got } = await admin.auth.admin.getUserById(existing.id as string)
        if (got?.user && !got.user.email_confirmed_at) {
          const { error } = await admin.auth.resend({ type: 'signup', email: r.email! })
          if (error) console.error('[invite-signup] resend failed:', error.code ?? error.status ?? '')
        }
      }
      return send({ status: 'verify', email_sent: true, ...base })
    }

    const { error: resendError } = await admin.auth.resend({ type: 'signup', email: r.email! })
    if (resendError) console.error('[invite-signup] resend failed:', resendError.code ?? resendError.status ?? '')
    // The account exists even when the email failed: the page offers "Send the code again".
    return send({ status: 'verify', email_sent: !resendError, ...base })
  } catch {
    console.error('[invite-signup] unexpected failure')
    return fail('unavailable')
  }
}
