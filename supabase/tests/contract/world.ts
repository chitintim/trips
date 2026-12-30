/**
 * One live-shaped database for all the contract tests: the committed baseline, every migration applied on live, then every unapplied one (the money lockdown
 * with its own rehearsal switch, which only skips the "seven days of the new front end" wait). `sb` is the client the app's code talks to.
 */
import fs from 'node:fs'
import path from 'node:path'
import { buildLiveDb, migrations, LIVE_NEWEST, ADMIN } from '../lib/liveDb.mjs'
import { ROOT, U } from '../lib/base.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { PgSupabase } from './pgSupabase'

export { ADMIN, U }
export const ORG = U(201)
export const ANNA = U(202)
export const BEN = U(203)
export const CAT = U(204)
export const DAN = U(205)
export const OUTSIDER = U(212)

export let sb: PgSupabase
/** The client the mocked `src/lib/supabase` hands out: every property is read from the current stand-in. */
export const clientProxy = new Proxy({} as Record<string, unknown>, { get: (_t, k) => (sb as unknown as Record<string, unknown>)[k as string] })

// no parameter and nothing returned: the files hand it to beforeAll, which would pass its own argument in and run what comes back as a clean-up
export async function buildWorld() {
  await build()
}

/** The same world with one migration (part of its file name) left out; the function returned applies it, so a test can look at the database on both sides of it. */
export const buildWorldWithout = (part: string) => build(part)

async function build(holdBack?: string) {
  const { db, problems } = await buildLiveDb()
  if (problems.length) throw new Error('stand-in: ' + problems.join('; '))
  const apply = async (f: string) => {
    const sql = fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')
    await db.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${sql}\n;COMMIT;`).catch((e: Error) => { throw new Error(`${f}: ${e.message}`) })
    await db.exec('RESET ROLE; SET search_path = public, extensions')
  }
  const unapplied = (migrations() as string[]).filter((m) => m.slice(0, 14) > LIVE_NEWEST && !m.includes('users_column_lockdown'))
  const held = holdBack ? unapplied.filter((m) => m.includes(holdBack)) : []
  if (holdBack && held.length !== 1) throw new Error(`not one migration matches ${holdBack}: ${held.length}`)
  for (const f of unapplied.filter((m) => !held.includes(m))) await apply(f)
  sb = new PgSupabase(db)
  const names: Array<[string, string]> = [[ORG, 'Olive Organiser'], [ANNA, 'Anna Able'], [BEN, 'Ben Baker'], [CAT, 'Cat Cole'], [DAN, 'Dan Dee'], [OUTSIDER, 'Otto Outside']]
  for (const [id, name] of names) await sb.admin(`update public.users set full_name = $2, first_name = split_part($2, ' ', 1) where id = $1`, [id, name])
  return async () => {
    for (const f of held) await apply(f)
  }
}

export const iso = (daysFromToday: number) => new Date(Date.now() + daysFromToday * 86_400_000).toISOString().slice(0, 10)
export const uuid = () => crypto.randomUUID()

/** A trip with ORG as organiser and the others as participants, written by the database owner (the app's own create is tested by itself). */
export async function seedTrip(people: string[] = [ANNA, BEN, CAT], extra: { status?: string; start?: number; end?: number; currency?: string } = {}) {
  const id = uuid()
  await sb.admin(`insert into public.trips(id, name, location, created_by, start_date, end_date, base_currency) values ($1, 'Contract trip', 'Porto', $2, $3, $4, $5)`, [
    id, ORG, iso(extra.start ?? 40), iso(extra.end ?? 44), extra.currency ?? 'GBP',
  ])
  await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer', active = true`, [id, ORG])
  for (const p of people) await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'participant') on conflict (trip_id, user_id) do nothing`, [id, p])
  // everybody here is a long-standing member: on the trip by their own action (20261224130000). The added-only person has a case of their own (ruled115.test.ts).
  await sb.admin(`insert into public.trip_joins(trip_id, user_id) select trip_id, user_id from public.trip_participants where trip_id = $1 on conflict do nothing`, [id])
  if (extra.status) await sb.admin(`update public.trips set status = $2 where id = $1`, [id, extra.status])
  return id
}

export async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await sb.admin<T>(sql, params))[0]
}
