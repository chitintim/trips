// Test scenario builder for the engine: a small world (one trip, three people) in the fake database, and a way to run the whole job against it.
import { type HandlerDeps, runAll } from './handler.ts'
import { FakeDb, FakeSender, type Row } from './testing.ts'
import type { RunOptions } from './types.ts'

export const TRIP = '10000000-0000-4000-8000-000000000001'
export const SAM = '20000000-0000-4000-8000-000000000001' // organiser, London (no zone stored)
export const KAI = '20000000-0000-4000-8000-000000000002' // Hong Kong
export const MIA = '20000000-0000-4000-8000-000000000003' // New York
export const ACTION = '30000000-0000-4000-8000-000000000001'

export const user = (id: string, first: string, extra: Row = {}): Row => ({ id, email: `${first.toLowerCase()}@example.invalid`, full_name: `${first} Test`, first_name: first, email_notifications_enabled: true, time_zone: null, ...extra })
export const person = (trip: string, id: string, extra: Row = {}): Row => ({ trip_id: trip, user_id: id, role: 'participant', active: true, confirmation_status: 'confirmed', conditional_type: 'none', conditional_date: null, created_at: '2026-10-01T10:00:00Z', waitlist_offer_expires_at: null, reminders_muted: false, ...extra })

export function baseTrip(extra: Row = {}): Row {
  return {
    id: TRIP, name: 'Japow', status: 'booking_details', capacity_limit: null, confirmation_deadline: null, confirmation_enabled: false, base_currency: 'GBP',
    chase_settings: { enabled: true, action_reminders: true }, start_date: '2027-03-01', end_date: '2027-03-07', settlement_snapshot: null, receipt_notices_enabled: true, time_zone: null, ...extra,
  }
}

/** A to-do for Sam, due tomorrow (2026-12-23) when the clock says 22 Dec: the "due tomorrow" reminder is Sam's. */
export const dueTomorrow = (extra: Row = {}): Row => ({ id: ACTION, trip_id: TRIP, title: 'Book flights', assigned_to: SAM, deadline_kind: 'fixed', due_date: '2026-12-23', completed_at: null, section_id: null, who_mode: 'someone', ...extra })

export function world(seed: Record<string, Row[]> = {}, opts: { mode?: 'off' | 'dry_run' | 'digest_preview' | 'live' | null } = {}) {
  const mode = opts.mode === undefined ? 'live' : opts.mode
  const db = new FakeDb({
    trips: [baseTrip()],
    users: [user(SAM, 'Sam'), user(KAI, 'Kai', { time_zone: 'Asia/Hong_Kong' }), user(MIA, 'Mia', { time_zone: 'America/New_York' })],
    trip_participants: [person(TRIP, SAM, { role: 'organizer' }), person(TRIP, KAI), person(TRIP, MIA)],
    trip_actions: [dueTomorrow()],
    app_secrets: [{ name: 'auto_chase_cron_secret', value: 'cron-secret-value' }],
    ...(mode ? { reminder_engine_config: [{ id: true, mode, digest_hour: 8 }] } : {}),
    ...seed,
  })
  const sender = new FakeSender()
  const clock = { now: new Date('2026-12-22T08:30:00Z') }
  const options: Partial<RunOptions> = { paceMs: 0, appBaseUrl: 'https://trips.example', unsubscribeSecret: 'u'.repeat(32), functionsBaseUrl: 'https://proj.example/functions/v1' }
  const deps: HandlerDeps = { db, sender, now: () => clock.now, serviceRoleKey: 'service-key', options }
  // The engine stamps a sent row with the real time (the hourly job wants the moment the email was handed over). Here time is the scenario's, so whatever
  // a run stamped with the real time is moved to it: otherwise "emailed in the last 20 hours" depends on the day the tests are run.
  const run = async (body: Record<string, unknown> = {}) => {
    const from = Date.now()
    const result = await runAll(deps, body)
    const to = Date.now()
    for (const n of db.rows('notifications')) {
      const stamped = Date.parse(n.sent_at ?? '')
      if (stamped >= from && stamped <= to) n.sent_at = clock.now.toISOString()
    }
    return result
  }
  const at = (iso: string) => { clock.now = new Date(iso) }
  return { db, sender, deps, run, at, clock }
}

export const notifications = (db: FakeDb, filter: Partial<Row> = {}): Row[] => db.rows('notifications').filter((r) => Object.entries(filter).every(([k, v]) => r[k] === v))
