// The heartbeat wrapper: one job_runs row per real run, nothing for refused or test calls, never changes the answer. Fake client, no network.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { countsFromAnswer, withHeartbeat } from './heartbeat.ts'

function fakeDb(insertError: { message: string } | null = null, throwOnFrom = false) {
  const inserts: Array<Record<string, unknown>> = []
  const deletes: Array<{ job: unknown; before: unknown }> = []
  const client = {
    from: (table: string) => {
      if (throwOnFrom) throw new Error('db down')
      assertEquals(table, 'job_runs')
      return {
        insert: (row: Record<string, unknown>) => {
          inserts.push(row)
          return Promise.resolve({ data: null, error: insertError })
        },
        delete: () => ({ eq: (_c: string, job: unknown) => ({ lt: (_c2: string, before: unknown) => { deletes.push({ job, before }); return Promise.resolve({ data: null, error: null }) } }) }),
      }
    },
  }
  return { client: () => client as never, inserts, deletes }
}
const clockAt = (...times: string[]) => { let i = 0; return () => new Date(times[Math.min(i++, times.length - 1)]) }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const post = (body: unknown = {}) => new Request('https://x.test/f', { method: 'POST', body: JSON.stringify(body) })

Deno.test('countsFromAnswer keeps numbers and booleans, turns lists into counts, drops strings and nested objects', () => {
  assertEquals(
    countsFromAnswer({ success: true, emails_sent: 4, escalations: [{ email: 'a@b.c' }, {}], note: 'hello', nested: { a: 1 }, nope: null, bad: NaN }),
    { success: true, emails_sent: 4, escalations_count: 2 },
  )
  assertEquals(countsFromAnswer(null), {})
  assertEquals(countsFromAnswer([1, 2]), {})
})

Deno.test('a good run writes one ok row with times and counts, and returns the answer unchanged', async () => {
  const db = fakeDb()
  const h = withHeartbeat('auto-chase', () => json({ success: true, scanned_trips: 3, emails_sent: 2, chase_drafts: [1] }), { client: db.client, now: clockAt('2026-12-22T09:00:00Z', '2026-12-22T09:00:07Z') })
  const res = await h(post())
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { success: true, scanned_trips: 3, emails_sent: 2, chase_drafts: [1] })
  assertEquals(db.inserts.length, 1)
  assertEquals(db.inserts[0], {
    job: 'auto-chase', started_at: '2026-12-22T09:00:00.000Z', finished_at: '2026-12-22T09:00:07.000Z', ok: true,
    counts: { success: true, scanned_trips: 3, emails_sent: 2, chase_drafts_count: 1 }, error: null,
  })
  assertEquals(db.deletes.length, 1)
  assertEquals(db.deletes[0].before, '2026-09-23T09:00:07.000Z') // 90 days before the finish
})

Deno.test('an error answer is a failed run with its message', async () => {
  const db = fakeDb()
  const res = await withHeartbeat('refresh-fx-rates', () => json({ success: false, error: 'rates site is down' }, 500), { client: db.client })(post())
  assertEquals(res.status, 500)
  assertEquals(db.inserts[0].ok, false)
  assertEquals(db.inserts[0].error, 'rates site is down')
})

Deno.test('success:false with status 200 is still a failed run', async () => {
  const db = fakeDb()
  await withHeartbeat('auto-chase', () => json({ success: false }), { client: db.client })(post())
  assertEquals(db.inserts[0].ok, false)
  assertEquals(db.inserts[0].error, 'HTTP 200')
})

Deno.test('a handler that throws is recorded as failed and the error still propagates', async () => {
  const db = fakeDb()
  await assertRejects(() => Promise.resolve(withHeartbeat('auto-chase', () => { throw new Error('kaput') }, { client: db.client })(post())), Error, 'kaput')
  assertEquals(db.inserts[0].ok, false)
  assertEquals(db.inserts[0].error, 'kaput')
})

Deno.test('refused calls (401, 403, 405), preflights and test calls write nothing', async () => {
  for (const status of [401, 403, 405]) {
    const db = fakeDb()
    await withHeartbeat('auto-chase', () => json({ success: false, error: 'cron only' }, status), { client: db.client })(post())
    assertEquals(db.inserts.length, 0, `status ${status}`)
  }
  const db = fakeDb()
  await withHeartbeat('auto-chase', () => new Response('ok'), { client: db.client })(new Request('https://x.test/f', { method: 'OPTIONS' }))
  await withHeartbeat('auto-chase', () => json({ success: true }), { client: db.client })(post({ test_digest: { trip_id: 't' } }))
  await withHeartbeat('auto-chase', () => json({ success: true }), { client: db.client })(post({ dry_run: true }))
  assertEquals(db.inserts.length, 0)
})

Deno.test('a database problem never changes the answer or throws', async () => {
  const bad = fakeDb({ message: 'permission denied' })
  const r1 = await withHeartbeat('auto-chase', () => json({ success: true }), { client: bad.client })(post())
  assertEquals(r1.status, 200)
  const down = fakeDb(null, true)
  const r2 = await withHeartbeat('auto-chase', () => json({ success: true, emails_sent: 1 }), { client: down.client })(post())
  assertEquals(r2.status, 200)
  assertEquals(await r2.json(), { success: true, emails_sent: 1 })
  assert(true)
})

Deno.test('the request body is still readable by the handler', async () => {
  const db = fakeDb()
  let seen: unknown = null
  await withHeartbeat('auto-chase', async (req) => { seen = await req.json(); return json({ success: true }) }, { client: db.client })(post({ hello: 1 }))
  assertEquals(seen, { hello: 1 })
})
