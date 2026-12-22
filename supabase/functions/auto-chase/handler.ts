// auto-chase: the hourly reminder job. Called by pg_cron (and by an operator with the service key). Runs with the SERVICE ROLE: it scans open loops across
// trips and writes the notifications log; it never writes trip data except the things the job has always done by itself (moving a trip's stage when its
// dates say so, deciding a question at its deadline, applying a receipt's claim deadline, writing a waitlist offer).
//
// ONE RUN, in this order (each step is fail-soft: a step that fails is logged and the next one still runs):
//   0. mode          reminder_engine_config.mode: 'off' (do nothing); 'dry_run' (the default: NO email, NO claim rows, NO waitlist writes; steps 1 and
//                    the receipt deadlines still happen, as the once-a-day job before this one did; what WOULD be sent is returned and logged);
//                    'digest_preview' (for the release window: as live, but the daily email is only planned, except "We have an answer"); 'live'.
//                    A request body {"dry_run": true} forces a dry run that changes NOTHING at all (only its own reminder_run_log row).
//   1. what moves by itself   stage sync, auto-decide (state only; the "we have an answer" email is announced later by the daily email)
//   2. waitlist      clear expired offers, offer a free place to the next person, email every live offer that has no email yet (own email, not held for 08:00)
//   3. reminders     collect every open loop, apply caps, mutes, opt-outs, quiet hours; send each person's ONE email for the day when it is due on THEIR clock
//   4. receipts      receipt deadline reminders, apply passed deadlines, recoverable result notices
//   5. log           one reminder_run_log row (counts, and in a dry run the plan), and old log rows are deleted
// Hourly cadence, idempotent: every email is claimed in `notifications` before it is sent (send.ts), so overlapping or repeated runs cannot double-send.
// docs/REMINDERS.md and schedule.ts describe every reminder: trigger, recipient, timing, de-dup key, cap, switches.
//
// Test entrypoint: POST {"test_digest": {"trip_id", "user_id", "to_email"}} (testDigest.ts).
import { handleCorsPreflight } from '../_shared/cors.ts'
import { isCronCaller, safeEqual } from '../_shared/cronAuth.ts'
import { errorResponse, jsonResponse, UnauthorizedError } from '../_shared/errors.ts'
import { type EmailSender, getEmailSender } from '../_shared/emailSender.ts'
import { appBaseUrl } from '../_shared/appUrl.ts'
import { serviceClient } from '../_shared/supabaseClients.ts'
import { tripToday } from '../_shared/time/tripToday.ts'
import { functionsBaseUrl, unsubscribeSecret } from '../_shared/unsubscribeToken.ts'
import { loadEngineConfig, loadParticipants, loadTrips } from './loaders.ts'
import { autoDecidePass } from './runAutoDecide.ts'
import { runReceipts } from './runReceipts.ts'
import { runReminders } from './runReminders.ts'
import { runStageSync } from './runStageSync.ts'
import { runStorageCleanup } from './runStorageCleanup.ts'
import { runWaitlist } from './runWaitlist.ts'
import { giveUpOldAttempts } from './send.ts'
import { handleTestDigest } from './testDigest.ts'
import type { Db, EngineMode, PlannedEmail, RunOptions } from './types.ts'

export const LOG_KEEP_DAYS = 30
/** Resend allows two requests a second by default: stay under it. */
export const DEFAULT_PACE_MS = 600

export interface HandlerDeps {
  db: Db
  sender: EmailSender
  now: () => Date
  /** The service-role key, for the "operator" credential. */
  serviceRoleKey: string | null
  options: Partial<RunOptions>
}

export function productionDeps(): HandlerDeps {
  return {
    db: serviceClient(),
    sender: getEmailSender(),
    now: () => new Date(),
    serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? null,
    options: {},
  }
}

export { safeEqual }

/** Cron / service role only (_shared/cronAuth.ts): the service key as the bearer, or the x-cron-secret header matching app_secrets.auto_chase_cron_secret. */
export async function authorise(req: Request, deps: HandlerDeps): Promise<void> {
  if (await isCronCaller(req, { db: deps.db, serviceRoleKey: deps.serviceRoleKey, secretName: 'auto_chase_cron_secret' })) return
  throw new UnauthorizedError('auto-chase is cron/service-role only')
}

export interface RunResult {
  success: true
  mode: EngineMode
  mode_source: 'database' | 'default' | 'request'
  stages_moved: unknown[]
  auto_decide: unknown
  waitlist: Record<string, number>
  waitlist_offers: unknown[]
  reminders: Record<string, number>
  escalations: unknown[]
  receipt_passes: unknown
  file_cleanup?: unknown
  emails_sent: number
  /** Top-level so the heartbeat (which keeps only plain values) records it for the admin Health tab. */
  scanned_trips: number
  email_channel_available: boolean
  /** False when UNSUBSCRIBE_SECRET or SUPABASE_URL is missing: reminder emails then go without their stop links and header. Shown on Health. */
  unsubscribe_links_available: boolean
  planned: PlannedEmail[]
}

function resolveOptions(deps: HandlerDeps, mode: EngineMode, digestHour: number): RunOptions {
  return {
    mode,
    digestHour,
    appBaseUrl: appBaseUrl(),
    paceMs: DEFAULT_PACE_MS,
    unsubscribeSecret: unsubscribeSecret(),
    functionsBaseUrl: functionsBaseUrl(),
    ...deps.options,
  }
}

export async function runAll(deps: HandlerDeps, body: Record<string, unknown> = {}): Promise<RunResult | { success: true; mode: 'off' }> {
  const { db, sender } = deps
  const now = deps.now()
  const config = await loadEngineConfig(db)
  const forcedDry = body.dry_run === true
  const mode: EngineMode = forcedDry && config.mode !== 'off' ? 'dry_run' : config.mode
  const opts = resolveOptions(deps, mode, config.digestHour)
  if (mode === 'off') {
    console.log('[auto-chase] mode is off: nothing to do')
    return { success: true, mode: 'off' }
  }

  const planned: PlannedEmail[] = []
  const unsubscribeLinks = !!opts.unsubscribeSecret && !!opts.functionsBaseUrl
  if (!unsubscribeLinks) console.warn(`[auto-chase] no unsubscribe links: ${opts.unsubscribeSecret ? 'SUPABASE_URL' : 'UNSUBSCRIBE_SECRET'} is missing or too short`)
  const runStarted = Date.now()
  try {
    if (mode !== 'dry_run') await giveUpOldAttempts(db, now)
    // files of deleted trips (no email involved; a dry run asked for in the request changes nothing)
    const fileCleanup = forcedDry ? null : await runStorageCleanup(db, now)

    const trips = await loadTrips(db, now)
    // 1. what moves by itself
    // In dry_run the dates are read on the UTC calendar, as the once-a-day job did.
    const utcToday = tripToday({ time_zone: 'UTC' }, now)
    const stagesMoved = await runStageSync(db, now, mode === 'dry_run' ? trips.map((t) => ({ ...t, today: utcToday })) : trips, { dry: forcedDry })
    for (const m of stagesMoved) { const t = trips.find((x) => x.id === m.trip_id); if (t) t.status = m.to }
    const autoDecide = await autoDecidePass(db, now, trips, { dry: forcedDry })

    const participants = await loadParticipants(db, trips.map((t) => t.id))

    // 2. waitlist
    const waitlist = await runWaitlist(db, sender, now, opts, { trips, participants })
    planned.push(...waitlist.planned)

    // 3. reminders
    const reminders = await runReminders(db, sender, now, opts, { trips, participants })
    planned.push(...reminders.planned)

    // 4. receipts
    const receiptRun = await runReceipts(db, sender, now, opts, { planned, planOnly: forcedDry })
    const receipts = forcedDry ? { skipped_reason: 'dry_run_requested' } : receiptRun

    const result: RunResult = {
      success: true,
      mode,
      mode_source: forcedDry ? 'request' : config.fromDatabase ? 'database' : 'default',
      stages_moved: stagesMoved,
      auto_decide: autoDecide,
      waitlist: waitlist.counts,
      waitlist_offers: waitlist.offers,
      reminders: { ...reminders.counts, scanned_trips: reminders.scanned_trips, failed_trips: reminders.failed_trips },
      escalations: reminders.escalations,
      receipt_passes: receipts,
      file_cleanup: fileCleanup,
      emails_sent: (reminders.counts.emails_sent ?? 0) + (waitlist.counts.offer_emails_sent ?? 0),
      scanned_trips: reminders.scanned_trips,
      email_channel_available: sender.available,
      unsubscribe_links_available: unsubscribeLinks,
      planned,
    }
    await writeRunLog(db, { mode, ok: true, counts: summaryCounts(result), plan: mode === 'live' ? null : planned, error: null }, now)
    console.log('[auto-chase] run done', JSON.stringify({ mode, ms: Date.now() - runStarted, ...summaryCounts(result) }))
    return result
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).replace(/[^\s<>"',;]+@[^\s<>"',;]+/g, '[address]').slice(0, 300)
    await writeRunLog(db, { mode, ok: false, counts: {}, plan: null, error: message }, now)
    throw e
  }
}

/** The numbers worth keeping per run (no names, no addresses). */
export function summaryCounts(r: RunResult): Record<string, unknown> {
  return { emails_sent: r.emails_sent, reminders: r.reminders, waitlist: r.waitlist, stages_moved: r.stages_moved.length, escalations: r.escalations.length, planned: r.planned.length }
}

async function writeRunLog(db: Db, row: { mode: string; ok: boolean; counts: unknown; plan: unknown; error: string | null }, now: Date): Promise<void> {
  try {
    const { error } = await db.from('reminder_run_log').insert({ mode: row.mode, ok: row.ok, counts: row.counts, plan: row.plan, error: row.error })
    if (error) { console.warn('[auto-chase] run log not written:', error.code ?? ''); return }
    const cutoff = new Date(now.getTime() - LOG_KEEP_DAYS * 24 * 3600_000).toISOString()
    await db.from('reminder_run_log').delete().lt('run_at', cutoff)
  } catch {
    /* the log is a convenience: never fail a run because of it */
  }
}

export async function handleRequest(req: Request, deps: HandlerDeps): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  try {
    await authorise(req, deps)
    let body: Record<string, unknown> = {}
    try { body = await req.json() } catch { body = {} }
    if (body && typeof body === 'object' && body.test_digest) {
      const config = await loadEngineConfig(deps.db)
      return await handleTestDigest(deps.db, deps.sender, deps.now(), resolveOptions(deps, config.mode, config.digestHour), body.test_digest as { trip_id?: string; user_id?: string; to_email?: string })
    }
    return jsonResponse(await runAll(deps, body && typeof body === 'object' ? body : {}))
  } catch (error) {
    return errorResponse(error)
  }
}
