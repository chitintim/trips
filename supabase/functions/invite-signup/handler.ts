// invite-signup: the PUBLIC door for creating an account, once the project's "Allow new users to sign up" Auth setting is
// off. The invitation code is the credential.
//
// What it does (POST JSON only, CORS limited to the app's own origin):
//   { action: 'check',  code }                                  -> is this code usable? (no account created, nothing written)
//   { action: 'signup', code, email, first_name, last_name, avatar_data? }
//        -> creates the auth user UNCONFIRMED and WITHOUT a password (service role, auth.admin.createUser; the Auth setting
//           "Allow new users to sign up" does not apply to the admin API) and has Supabase email a 6-digit code before answering
//           (auth.resend type 'signup', which also ignores that setting). The person proves the address by entering the
//           code (verifyOtp type 'email'); only then are they signed in. Password mode sets the password AFTER that
//           (updateUser), so nobody can pre-register someone else's address with a password they know.
//
// The invitation is NOT used up here: the account is not confirmed yet. It is used after verification by the app's one accept
// path (src/features/auth/lib/acceptInvitation.ts: join_trip_via_link for a trip link, redeem_invitation for a single-use
// code). Until then a code can be 'checked' by many people; the accept step is the one that is single-use / counted.
//
// `flow` is the page's random mark for one sign-up. It is written to app_metadata.signup_flows only on an account that is new or has never been
// confirmed, so that after the code the page can tell an account this sign-up made (finish it: password, name) from one that was already
// somebody's (change nothing). The answer is the same for every address.
//
// Never reveals whether an address already has an account: an address that exists answers exactly like a new one
// ({ status: 'verify', email_sent: true }) and in the same time; an existing UNCONFIRMED account gets a fresh confirmation
// code, and a random password in place of whatever was set on it; an existing CONFIRMED account is sent the ordinary sign-in
// code (signInWithOtp, never creating a user), which the same screen accepts (verifyOtp type 'email'). Its password is not touched here.
//
// The answer says a code is on its way only when the mail server has taken it: refused, over the hourly limit or unanswered is
// { status: 'error', code: 'email_failed' }, for every kind of address. So that waiting does not tell the kinds apart, every answer that follows a
// send is held until MAIL_FLOOR_MS after the account step began.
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
  withFlow,
} from './logic.ts'

export interface Deps {
  admin: SupabaseClient
  origins: string[]
  now: () => Date
  /** Keeps a send that outlasts the answer running (EdgeRuntime.waitUntil). */
  background?: (work: Promise<unknown>) => void
  /** Shortest time from the account step to the answer. */
  mailFloorMs?: number
  /** How long a send is waited for before the answer says it was not sent. */
  mailTimeoutMs?: number
}

const MAIL_FLOOR_MS = 3000
const MAIL_TIMEOUT_MS = 10_000

/**
 * Auth sends one address at most one email a minute ("For security purposes, you can only request this after N seconds"). That refusal means one
 * went out moments ago, so the person has a code. The project's own hourly limit has the same error code and other words: nothing was sent then.
 */
function sentMomentsAgo(error: { code?: string; message?: string }): boolean {
  return error.code === 'over_email_send_rate_limit' && /only request this (after|once)/i.test(error.message ?? '')
}

/** The send's own answer, or false once `ms` has passed without one. */
function within(work: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      console.error('[invite-signup] sending the code timed out')
      resolve(false)
    }, ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Counts one attempt against a limit; 'unavailable' when it cannot be counted (fail closed). */
async function rateHit(admin: SupabaseClient, key: string, cfg: { limit: number; windowSeconds: number }): Promise<'ok' | 'too_many' | 'unavailable'> {
  const { data, error } = await admin.rpc('payment_confirm_rate_hit', { p_key: await sha256Hex(key), p_limit: cfg.limit, p_window_seconds: cfg.windowSeconds })
  if (error) {
    console.error('[invite-signup] rate limit check failed')
    return 'unavailable'
  }
  return data === true ? 'ok' : 'too_many'
}

/** The email for a sign-up whose account is new, or was there already. True when the address has a code on its way. */
async function sendSignupCode(admin: SupabaseClient, email: string, existed: boolean, flow?: string): Promise<boolean> {
  try {
    if (existed) {
      const { data: row } = await admin.from('users').select('id').eq('email', email).maybeSingle()
      const { data: got } = row?.id ? await admin.auth.admin.getUserById(row.id as string) : { data: null }
      if (!row?.id || !got?.user) {
        console.error('[invite-signup] account lookup failed')
        return false
      }
      if (got.user.email_confirmed_at) {
        // They already have an account: the ordinary sign-in code, so the code they type signs them in and the invitation is accepted by the normal path.
        const { error: signInError } = await admin.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
        if (!signInError || sentMomentsAgo(signInError)) return true
        console.error('[invite-signup] sign-in code failed:', signInError.code ?? signInError.status ?? '')
        return false
      }
      // Never confirmed: whoever made it may not own the address, so any password they chose is replaced before the owner confirms it.
      // This sign-up also began before anybody had confirmed the account: its mark joins the others. A confirmed account never gets one.
      const { error: passwordError } = await admin.auth.admin.updateUserById(row.id as string, {
        password: `${crypto.randomUUID()}Aa1!`,
        ...(flow ? { app_metadata: { signup_flows: withFlow(got.user.app_metadata?.signup_flows, flow) } } : {}),
      })
      if (passwordError) {
        console.error('[invite-signup] password reset failed:', passwordError.code ?? passwordError.status ?? '')
        return false
      }
    }
    const { error } = await admin.auth.resend({ type: 'signup', email })
    if (!error || sentMomentsAgo(error)) return true
    console.error('[invite-signup] resend failed:', error.code ?? error.status ?? '')
  } catch {
    console.error('[invite-signup] sending the code failed')
  }
  return false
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
  invalid_code: 200, revoked: 200, used: 200, expired: 200, bad_email: 200, bad_details: 200, too_many: 429, unavailable: 503, email_failed: 503,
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

    // Rate limits (fixed windows, hashed keys, fail closed). Per IP; per email address once the code is known good. NEVER per code: anybody who knows a real
    // code could fill its allowance and lock the invitee out (the codes' 80 random bits are what stops guessing).
    const hits: Array<[string, { limit: number; windowSeconds: number }]> = [
      [`signup:ip:${clientIp(req.headers)}:${r.action}`, r.action === 'check' ? RATE.ipCheck : RATE.ipSignup],
    ]
    for (const [key, cfg] of hits) {
      const hit = await rateHit(admin, key, cfg)
      if (hit !== 'ok') return fail(hit)
    }

    // The database's caller lock (validate_invitation_code's). For the service role it is never set since 20261223148000: the limits above are this door's.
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
    // Counted only now: otherwise anyone, with a made-up code, could use up an address's allowance and block its sign-up.
    const emailHit = await rateHit(admin, `signup:email:${r.email}`, RATE.email)
    if (emailHit !== 'ok') return fail(emailHit)
    const meta: Record<string, unknown> = { first_name: r.firstName, last_name: r.lastName, full_name: `${r.firstName} ${r.lastName}` }
    if (r.avatarData) meta.avatar_data = r.avatarData
    const started = performance.now()
    const { error: createError } = await admin.auth.admin.createUser({
      email: r.email!,
      email_confirm: false,
      user_metadata: meta,
      ...(r.flow ? { app_metadata: { signup_flows: [r.flow] } } : {}),
    })

    if (createError) {
      if (isBadEmailError(createError)) return fail('bad_email')
      if (!isEmailExistsError(createError)) {
        console.error('[invite-signup] createUser failed:', createError.code ?? createError.status ?? '')
        return fail('unavailable')
      }
    }
    // The same answer for every address, given once the mail server has answered and not before the floor.
    const work = sendSignupCode(admin, r.email!, !!createError, r.flow)
    deps.background?.(work)
    const sent = await within(work, deps.mailTimeoutMs ?? MAIL_TIMEOUT_MS)
    const wait = (deps.mailFloorMs ?? MAIL_FLOOR_MS) - (performance.now() - started)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    if (!sent) return fail('email_failed')
    return send({ status: 'verify', email_sent: true, ...(r.flow ? { flow_recorded: true } : {}), ...base })
  } catch {
    console.error('[invite-signup] unexpected failure')
    return fail('unavailable')
  }
}
