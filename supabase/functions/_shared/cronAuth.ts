// Who may call a scheduled edge function (auto-chase, refresh-fx-rates). The same rule for both:
//   - an operator: the service-role key as the bearer token, or
//   - pg_cron: the x-cron-secret header equal to the named row of public.app_secrets (service role only; the value is generated inside the database and is
//     never in the repo). The cron command reads the row at fire time, so the secret is not written into the job either.
// The bearer token pg_cron sends is only there to pass the platform's JWT check: it proves nothing by itself.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export interface CronAuthDeps {
  db: Pick<SupabaseClient, 'from'>
  serviceRoleKey: string | null
  /** app_secrets.name of this function's secret. */
  secretName: string
}

/** Compare two secrets without leaking, through timing, how much of one matched. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** True for the two callers above; anything else, including a secret that cannot be read, is false. */
export async function isCronCaller(req: Request, deps: CronAuthDeps): Promise<boolean> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (token && deps.serviceRoleKey && safeEqual(token, deps.serviceRoleKey)) return true
  const sent = req.headers.get('x-cron-secret')
  if (!sent) return false
  const { data } = await deps.db.from('app_secrets').select('value').eq('name', deps.secretName).maybeSingle()
  const value = (data as { value?: unknown } | null)?.value
  return typeof value === 'string' && value.length > 0 && safeEqual(value, sent)
}
