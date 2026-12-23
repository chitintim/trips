// Reads shared by the run functions. Every list that can grow is paged (_shared/fetchAll.ts): PostgREST cuts a list at 1,000 rows without saying so.
// A read that fails THROWS, so the caller skips that trip (or that whole step) for this run instead of working on a partial list.
import { fetchAll, fetchAllIn } from '../_shared/fetchAll.ts'
import { parseChaseSettings } from '../_shared/chaseSettings.ts'
import { todayInZone } from '../_shared/time/zones.ts'
import { tripZone } from '../_shared/time/tripToday.ts'
import type { Db, EngineMode, ParticipantRow, TripCtx, TripRow } from './types.ts'

const TRIP_COLUMNS =
  'id, name, status, capacity_limit, confirmation_deadline, confirmation_enabled, base_currency, chase_settings, start_date, end_date, settlement_snapshot, receipt_notices_enabled'

/** Select with a column list; if the database says a column is missing (a migration not applied yet), retry with the fallback list. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readWithFallback<T = any>(
  db: Db,
  table: string,
  columns: string,
  fallbackColumns: string | null,
  build: (q: Db) => Db,
): Promise<T[]> {
  const run = (cols: string) => fetchAll<T>((from, to) => build(db.from(table).select(cols)).range(from, to))
  try {
    return await run(columns)
  } catch (e) {
    if (fallbackColumns && isMissingColumnText(e)) return await run(fallbackColumns)
    throw e
  }
}

function isMissingColumnText(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e)
  return /42703|42P01|PGRST204|PGRST205|does not exist|schema cache/i.test(m)
}

/** Every trip, with its own clock and "today" on that clock. */
export async function loadTrips(db: Db, now: Date): Promise<TripCtx[]> {
  const all = await readWithFallback<TripRow & { archived_at?: string | null }>(db, 'trips', `${TRIP_COLUMNS}, time_zone, archived_at`, `${TRIP_COLUMNS}, time_zone`, (q) => q.order('id', { ascending: true }))
  // An archived trip is left completely alone: no reminders, no waitlist offers, nothing decided or moved (20261223110000).
  const rows = all.filter((t) => !t.archived_at)
  return rows.map((t) => {
    const zone = tripZone(t)
    return { ...t, zone, today: todayInZone(now, zone), settings: parseChaseSettings(t.chase_settings) }
  })
}

const PARTICIPANT_COLUMNS = 'trip_id, user_id, role, active, confirmation_status, conditional_type, conditional_date, created_at'

/** Active people of the given trips, grouped by trip. `reminders_muted` comes along when the column exists. */
export async function loadParticipants(db: Db, tripIds: readonly string[]): Promise<Map<string, ParticipantRow[]>> {
  const out = new Map<string, ParticipantRow[]>()
  if (tripIds.length === 0) return out
  const read = (cols: string) =>
    fetchAllIn<ParticipantRow & { trip_id: string }>(tripIds, (ids, from, to) =>
      db.from('trip_participants').select(cols).in('trip_id', ids).eq('active', true).order('trip_id').order('user_id').range(from, to))
  let rows: Array<ParticipantRow & { trip_id: string }>
  try {
    rows = await read(`${PARTICIPANT_COLUMNS}, reminders_muted`)
  } catch (e) {
    if (!isMissingColumnText(e)) throw e
    rows = await read(PARTICIPANT_COLUMNS)
  }
  for (const r of rows) {
    const list = out.get(r.trip_id) ?? []
    list.push(r)
    out.set(r.trip_id, list)
  }
  return out
}

export interface UserRow {
  id: string
  email: string | null
  full_name: string | null
  first_name: string | null
  email_notifications_enabled: boolean | null
  personal_emails_enabled?: boolean | null
  deleted_at?: string | null
  time_zone?: string | null
}

export async function loadUsers(db: Db, ids: readonly string[]): Promise<Map<string, UserRow>> {
  const cols = 'id, email, full_name, first_name, email_notifications_enabled'
  const read = (c: string) => fetchAllIn<UserRow>(ids, (part, from, to) => db.from('users').select(c).in('id', part).order('id').range(from, to))
  // newest first: the second switch (20261224100000), deleted accounts (20261223120000), then the oldest shape
  const lists = [`${cols}, time_zone, personal_emails_enabled, deleted_at`, `${cols}, time_zone, deleted_at`, `${cols}, time_zone`, cols]
  for (let i = 0; ; i++) {
    try {
      return new Map((await read(lists[i])).map((r) => [r.id, r]))
    } catch (e) {
      if (i === lists.length - 1 || !isMissingColumnText(e)) throw e
    }
  }
}

/** "Sam" for emails: first name, else the first word of the full name. */
export function firstNameOf(u: { first_name?: string | null; full_name?: string | null } | null | undefined): string | null {
  const f = u?.first_name?.trim() || u?.full_name?.trim().split(/\s+/)[0]
  return f || null
}

/** The engine's run mode and the digest hour. A missing table, row or answer means dry run: the safe side. */
export async function loadEngineConfig(db: Db): Promise<{ mode: EngineMode; digestHour: number; fromDatabase: boolean }> {
  try {
    const { data, error } = await db.from('reminder_engine_config').select('mode, digest_hour').maybeSingle()
    if (error || !data) return { mode: 'dry_run', digestHour: 8, fromDatabase: false }
    const mode = data.mode === 'live' || data.mode === 'off' || data.mode === 'digest_preview' ? (data.mode as EngineMode) : 'dry_run'
    const h = Number(data.digest_hour)
    return { mode, digestHour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 8, fromDatabase: true }
  } catch {
    return { mode: 'dry_run', digestHour: 8, fromDatabase: false }
  }
}

/** `.in(column, ids)` over any number of ids and rows, with a column fallback (a migration that may not be applied yet). */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readInWithFallback<T = any>(
  db: Db,
  table: string,
  columns: string,
  fallbackColumns: string | null,
  inColumn: string,
  ids: readonly string[],
  build: (q: Db) => Db = (q) => q,
  orderBy: string = 'id',
): Promise<T[]> {
  const run = (cols: string) =>
    fetchAllIn<T>(ids, (part, from, to) => build(db.from(table).select(cols)).in(inColumn, part).order(orderBy).range(from, to))
  try {
    return await run(columns)
  } catch (e) {
    if (fallbackColumns && isMissingColumnText(e)) return await run(fallbackColumns)
    throw e
  }
}
