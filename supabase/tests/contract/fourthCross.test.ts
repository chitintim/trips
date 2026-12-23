/**
 * The fourth batch's packages meeting each other, on the real database with the real edge-function code (integration of P13 to P16):
 *   a reply written down for somebody frees a place (P16) -> the hourly waitlist offer (P14) keeps the next person's turn whatever their switches;
 *   the storage clean-up (auto-chase) leaves a file a booking points at (P15) and removes a true orphan.
 * A file of its own, not one of cases/: those run only the app's code, and these run the edge functions.
 * NOTHING CAN BE SENT: the only sender here is an object that keeps the messages in a list.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { runWaitlist } from '../../functions/auto-chase/runWaitlist.ts'
import { runStorageCleanup } from '../../functions/auto-chase/runStorageCleanup.ts'
import { parseChaseSettings } from '../../functions/_shared/chaseSettings.ts'
import { PgSupabase } from './pgSupabase'
import { ANNA, BEN, ORG, buildWorld, iso, one, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

/** The client the edge functions hold: every call runs as service_role, with no signed-in person. */
function serviceClient(removed: string[]) {
  const svc = new PgSupabase(sb.db)
  const inner = svc as unknown as { asCaller: <T>(run: () => Promise<T>) => Promise<T>; locked: <T>(run: () => Promise<T>) => Promise<T> }
  inner.asCaller = (run) =>
    inner.locked(async () => {
      await sb.db.exec('BEGIN')
      try {
        await sb.db.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', '', true)`, [JSON.stringify({ role: 'service_role' })])
        await sb.db.exec('SET LOCAL ROLE service_role; SET LOCAL search_path = public, extensions')
        const out = await run()
        await sb.db.exec('COMMIT')
        return out
      } catch (e) {
        await sb.db.exec('ROLLBACK')
        throw e
      }
    })
  svc.storage = { from: () => ({ remove: async (paths: string[]) => (removed.push(...paths), { data: [], error: null }) }) } as never
  return svc
}

/** ORG writes down that ANNA is going (the only place), BEN waits; then ORG writes down that ANNA cannot come after all. */
async function freedPlace(reminders: boolean, personal: boolean) {
  const trip = await seedTrip([ANNA, BEN])
  await sb.admin(`update public.trips set confirmation_enabled = true, capacity_limit = 1 where id = $1`, [trip])
  await sb.admin(`update public.trip_participants set confirmation_status = 'declined' where trip_id = $1 and user_id = $2`, [trip, ORG])
  // two writes: a write of the old switch sets both (20261224100000); the second one is then set apart
  await sb.admin(`update public.users set email_notifications_enabled = $2 where id = $1`, [BEN, reminders])
  await sb.admin(`update public.users set personal_emails_enabled = $2 where id = $1`, [BEN, personal])
  sb.signIn(ORG)
  const reply = async (who: string, status: string) => (await sb.rpc('set_reply_for', { p_trip_id: trip, p_user_id: who, p_status: status })).data
  expect(await reply(ANNA, 'confirmed')).toBe('confirmed')
  expect(await reply(BEN, 'confirmed')).toBe('waitlist') // full: written down, the queue is not jumped
  expect(await reply(ANNA, 'declined')).toBe('declined')
  return trip
}

async function hourly(trip: string) {
  const sent: Array<{ toEmail: string; subject: string }> = []
  const sender = { channel: 'email', available: true, send: async (m: { toEmail: string; subject: string }) => (sent.push(m), { provider: 'fake', providerMessageId: null }) }
  const row = await one<{ t: Record<string, unknown> }>(`select to_jsonb(t) t from public.trips t where id = $1`, [trip])
  const t = { ...row.t, zone: 'Europe/London', today: iso(0), settings: parseChaseSettings(row.t.chase_settings) }
  const people = (await sb.admin<{ p: Record<string, unknown> }>(`select to_jsonb(p) p from public.trip_participants p where trip_id = $1 and active`, [trip])).map((r) => r.p)
  const svc = serviceClient([])
  const run = () =>
    runWaitlist(svc, sender, new Date(), { mode: 'live', digestHour: 8, appBaseUrl: 'https://app.invalid', paceMs: 0, unsubscribeSecret: null }, { trips: [t as never], participants: new Map([[trip, people as never]]) })
  const first = await run()
  await run() // the next hour: the same offer, nothing more
  expect(svc.failures.filter((f) => f.error?.code !== '23505')).toEqual([])
  const ben = await one<{ live: boolean; s: string; b: string | null }>(
    `select waitlist_offer_expires_at > now() live, confirmation_status::text s, reply_set_by b from public.trip_participants where trip_id = $1 and user_id = $2`, [trip, BEN])
  const notes = await sb.admin(`select status, detail from public.notifications where kind = 'waitlist_offer' and entity_id = $1 and user_id = $2`, [trip, BEN])
  return { offers: first.offers.map((o) => o.user_id), sent, ben, notes }
}

describe('fourth batch: a reply written down frees a place, and the offer follows', () => {
  it('reminders off: the person keeps their turn and is told (it is about their place)', async () => {
    const out = await hourly(await freedPlace(false, true))
    expect(out.offers).toEqual([BEN])
    expect(out.ben).toMatchObject({ live: true, s: 'waitlist', b: ORG }) // the offer is not their answer: the mark stays
    expect(out.sent).toHaveLength(1)
    expect(out.notes).toEqual([{ status: 'sent', detail: null }])
  })

  it('both switches off: the person still keeps their turn, and nothing is sent', async () => {
    const out = await hourly(await freedPlace(false, false))
    expect(out.offers).toEqual([BEN])
    expect(out.ben).toMatchObject({ live: true, s: 'waitlist' })
    expect(out.sent).toEqual([])
    expect(out.notes).toEqual([{ status: 'skipped', detail: 'personal_off' }])
    await sb.admin(`update public.users set email_notifications_enabled = true, personal_emails_enabled = true where id = $1`, [BEN])
  })
})

describe('fourth batch: the storage clean-up and booking files', () => {
  it('keeps a queued file that a booking points at, and removes a true orphan', async () => {
    const trip = await seedTrip([ANNA])
    const kept = `${ORG}/bookings/${uuid()}.pdf`
    const orphan = `${ORG}/bookings/${uuid()}.pdf`
    for (const path of [kept, orphan]) await sb.admin(`insert into storage.objects(bucket_id, name, created_at) values ('receipts', $1, now() - interval '2 days')`, [path])
    await sb.admin(`insert into public.bookings(trip_id, title, document_url, booked_by) values ($1, 'Ticket', $2, $3)`, [trip, kept, ORG])
    await sb.admin(`select public.queue_orphaned_booking_files()`)
    // a row left over from before the file was on the booking: the clean-up itself must still keep the file
    await sb.admin(`insert into public.storage_cleanup_queue(bucket, path, reason) values ('receipts', $1, 'test') on conflict (bucket, path) do update set done_at = null`, [kept])
    const removed: string[] = []
    const summary = await runStorageCleanup(serviceClient(removed), new Date())
    expect(removed).toContain(orphan)
    expect(removed).not.toContain(kept)
    expect(summary.errors).toBe(0)
    expect(summary.kept).toBeGreaterThanOrEqual(1)
  })
})
