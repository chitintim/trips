// Pure decisions for invite-signup (no I/O, unit-tested in logic.test.ts).
//
// Invitation columns this relies on (all exist in the baseline schema, supabase/baseline/*_schema.sql):
//   id, code, trip_id, max_uses, current_uses, expires_at, used_by, status.
// Columns the people migration (20261222140000) adds for organiser links, both optional here so the function also works before it:
// multi_use (true = a trip link many people use; used_by stays empty and current_uses counts) and revoked_at (switched off by an organiser).
// Without multi_use, max_uses > 1 is read as multi-use; a null or 1 max_uses means a single-use admin code.

export type InviteProblem = 'invalid_code' | 'revoked' | 'used' | 'expired'

export interface InvitationRow {
  id: string
  trip_id: string | null
  max_uses?: number | null
  current_uses?: number | null
  expires_at?: string | null
  used_by?: string | null
  status?: string | null
  revoked_at?: string | null
  multi_use?: boolean | null
}

/** What the person is told. Codes only: the page turns them into plain words. */
export type SignupErrorCode = InviteProblem | 'bad_email' | 'bad_details' | 'too_many' | 'unavailable' | 'email_failed'

export function normaliseCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const code = raw.trim().toUpperCase()
  return code.length >= 4 && code.length <= 64 && /^[A-Z0-9_-]+$/.test(code) ? code : null
}

export function isMultiUse(row: InvitationRow): boolean {
  if (typeof row.multi_use === 'boolean') return row.multi_use
  return typeof row.max_uses === 'number' && row.max_uses > 1
}

/** Same rules as validate_invitation_code for single-use codes, plus the multi-use and revoked rules. Null = usable. */
export function invitationProblem(row: InvitationRow | null, now: Date): InviteProblem | null {
  if (!row) return 'invalid_code'
  if (row.revoked_at || row.status === 'revoked') return 'revoked'
  const uses = row.current_uses ?? 0
  if (isMultiUse(row)) {
    if (typeof row.max_uses === 'number' && uses >= row.max_uses) return 'used'
  } else if (row.used_by || uses >= 1) {
    return 'used'
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < now.getTime()) return 'expired'
  return null
}

export interface SignupRequest {
  action: 'check' | 'signup'
  code: string
  email?: string
  firstName?: string
  lastName?: string
  avatarData?: Record<string, unknown> | null
  /** The page's mark for this one sign-up; see handler.ts. */
  flow?: string
}

const FLOW = /^[A-Za-z0-9-]{16,64}$/

/** Marks kept on one account: enough that nobody pushes another's out within the address's hourly allowance. */
const FLOWS_KEPT = 20

export function withFlow(existing: unknown, flow: string): string[] {
  const list = Array.isArray(existing) ? existing.filter((x): x is string => typeof x === 'string') : []
  return [...list.filter((x) => x !== flow), flow].slice(-FLOWS_KEPT)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type ParsedRequest = { ok: true; value: SignupRequest } | { ok: false; code: SignupErrorCode }

export function parseRequest(body: unknown): ParsedRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, code: 'bad_details' }
  const b = body as Record<string, unknown>
  const code = normaliseCode(b.code)
  if (b.action !== 'check' && b.action !== 'signup') return { ok: false, code: 'bad_details' }
  if (!code) return { ok: false, code: 'invalid_code' }
  if (b.action === 'check') return { ok: true, value: { action: 'check', code } }

  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : ''
  if (!email || email.length > 254 || !EMAIL.test(email)) return { ok: false, code: 'bad_email' }
  const first = typeof b.first_name === 'string' ? b.first_name.trim() : ''
  const last = typeof b.last_name === 'string' ? b.last_name.trim() : ''
  if (!first || !last || first.length > 80 || last.length > 80) return { ok: false, code: 'bad_details' }
  let avatarData: Record<string, unknown> | null = null
  if (b.avatar_data !== undefined && b.avatar_data !== null) {
    if (typeof b.avatar_data !== 'object' || Array.isArray(b.avatar_data) || JSON.stringify(b.avatar_data).length > 2000) {
      return { ok: false, code: 'bad_details' }
    }
    avatarData = b.avatar_data as Record<string, unknown>
  }
  const flow = typeof b.flow === 'string' && FLOW.test(b.flow) ? b.flow : undefined
  return { ok: true, value: { action: 'signup', code, email, firstName: first, lastName: last, avatarData, ...(flow ? { flow } : {}) } }
}

/** True when GoTrue's createUser refused because the address already has an account. */
export function isEmailExistsError(err: { code?: string; status?: number; message?: string } | null | undefined): boolean {
  if (!err) return false
  if (err.code === 'email_exists' || err.code === 'user_already_exists') return true
  return /already (been )?registered|already exists/i.test(err.message ?? '')
}

export function isBadEmailError(err: { code?: string } | null | undefined): boolean {
  return err?.code === 'email_address_invalid' || err?.code === 'validation_failed'
}

/** Fixed windows, via the public-link counter payment_confirm_rate_hit (generic key/limit/window; hashed keys). */
export const RATE = {
  ipCheck: { limit: 30, windowSeconds: 600 },
  ipSignup: { limit: 8, windowSeconds: 600 },
  // Each sign-up sends an email to a stranger-supplied address: keep one inbox from being flooded.
  email: { limit: 5, windowSeconds: 3600 },
} as const
