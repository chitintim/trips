/**
 * Heartbeat for the scheduled functions (auto-chase, refresh-fx-rates).
 *
 * `withHeartbeat(job, handler)` wraps a request handler. After the handler has answered it writes ONE row to public.job_runs
 * (service role): when the run started and finished, whether it worked, a few counts from the answer, and the error text if any.
 * The admin "Health" tab and the public health_ping() read that table, so a daily run that stops, fails or never starts is seen.
 *
 * Guarantees:
 *  - the heartbeat can never change the answer or break the job: every database problem here is swallowed (and logged);
 *  - nothing is written for calls that were refused (401/403/405), for CORS preflights, or for dry/test calls (a body with
 *    `test_digest` or `dry_run`), so only real runs count;
 *  - only plain numbers/booleans from the answer are kept, plus the length of lists (as `<name>_count`). No names, emails or ids.
 *
 * It is a wrapper rather than a start/end pair so the function it is added to needs a one-line change.
 */
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { serviceClient } from './supabaseClients.ts'

export type HeartbeatHandler = (req: Request) => Promise<Response> | Response

export interface HeartbeatOptions {
  /** Database client factory; the service-role client by default. Tests pass a fake. */
  client?: () => Pick<SupabaseClient, 'from'>
  /** Clock; tests pass a fixed one. */
  now?: () => Date
}

const MAX_COUNT_KEYS = 40
const KEEP_DAYS = 90

/** The scalar facts of an answer: numbers and booleans as they are, lists as their length under `<name>_count`. */
export function countsFromAnswer(body: unknown): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {}
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_COUNT_KEYS) break
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'boolean') out[k] = v
    else if (Array.isArray(v)) out[`${k}_count`] = v.length
  }
  return out
}

async function readJson(r: { clone(): { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await r.clone().json()
  } catch {
    return null
  }
}

export function withHeartbeat(job: string, handler: HeartbeatHandler, options: HeartbeatOptions = {}): HeartbeatHandler {
  const makeClient = options.client ?? serviceClient
  const clock = options.now ?? (() => new Date())
  return async (req: Request): Promise<Response> => {
    const startedAt = clock()
    const requestBody = req.method === 'POST' ? await readJson(req) : null
    const isTest = !!requestBody && typeof requestBody === 'object' && !!((requestBody as Record<string, unknown>).test_digest || (requestBody as Record<string, unknown>).dry_run)

    let response: Response | null = null
    let thrown: unknown = null
    try {
      response = await handler(req)
    } catch (e) {
      thrown = e
    }

    const skip = req.method === 'OPTIONS' || isTest || (response !== null && [401, 403, 405].includes(response.status))
    if (!skip) {
      try {
        const body = response ? await readJson(response) : null
        const answerOk = response !== null && response.status < 400 && !(body && typeof body === 'object' && (body as Record<string, unknown>).success === false)
        const errorText =
          thrown !== null
            ? thrown instanceof Error ? thrown.message : String(thrown)
            : !answerOk && body && typeof body === 'object' && typeof (body as Record<string, unknown>).error === 'string'
              ? ((body as Record<string, unknown>).error as string)
              : !answerOk ? `HTTP ${response?.status ?? 'none'}` : null
        const finishedAt = clock()
        const db = makeClient()
        const { error } = await db.from('job_runs').insert({
          job,
          started_at: startedAt.toISOString(),
          finished_at: finishedAt.toISOString(),
          ok: answerOk,
          counts: countsFromAnswer(body),
          error: errorText ? errorText.slice(0, 300) : null,
        })
        if (error) console.warn(`[heartbeat] could not record the ${job} run:`, error.message)
        // keep the table small: forget runs older than KEEP_DAYS (best effort)
        await db.from('job_runs').delete().eq('job', job).lt('finished_at', new Date(finishedAt.getTime() - KEEP_DAYS * 86_400_000).toISOString())
      } catch (e) {
        console.warn(`[heartbeat] could not record the ${job} run:`, e instanceof Error ? e.message : e)
      }
    }

    if (thrown !== null) throw thrown
    return response as Response
  }
}
