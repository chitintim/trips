import { assert, assertEquals } from 'jsr:@std/assert@1'
import { signUnsubscribeToken } from '../_shared/unsubscribeToken.ts'
import { handleUnsubscribe, type UnsubscribeStore } from './handler.ts'

const SECRET = 'test-secret-0123456789'
const U = '11111111-1111-4111-8111-111111111111'
const T = '22222222-2222-4222-8222-222222222222'
const BASE = 'https://x.example/functions/v1/email-unsubscribe'

function fakeStore(over: Partial<UnsubscribeStore> = {}) {
  const calls: string[] = []
  const store: UnsubscribeStore = {
    tripName: () => Promise.resolve('Japan <b>2027</b>'),
    setAllEmails: (u, e) => { calls.push(`all:${u}:${e}`); return Promise.resolve(true) },
    setTripMuted: (t, u, m) => { calls.push(`trip:${t}:${u}:${m}`); return Promise.resolve('ok') },
    ...over,
  }
  return { store, calls }
}

const tok = (claims: Parameters<typeof signUnsubscribeToken>[0]) => signUnsubscribeToken(claims, SECRET)

Deno.test('GET shows the confirm page and writes nothing; headers are locked down', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const res = await handleUnsubscribe(new Request(`${BASE}?t=${t}`), { secret: SECRET, store })
  assertEquals(res.status, 200)
  assertEquals(calls, [])
  assertEquals(res.headers.get('cache-control'), 'no-store')
  assertEquals(res.headers.get('referrer-policy'), 'no-referrer')
  assert(res.headers.get('content-security-policy')!.includes("default-src 'none'"))
  const html = await res.text()
  assert(html.includes('Japan &lt;b&gt;2027&lt;/b&gt;'))
  assert(!html.includes('<b>2027'))
})

Deno.test('POST with the one-click body stops all emails (scope all), idempotent', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'all', issuedAt: 1 })
  for (let i = 0; i < 2; i++) {
    const res = await handleUnsubscribe(new Request(`${BASE}?t=${t}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }), { secret: SECRET, store })
    assertEquals(res.status, 200)
    assert((await res.text()).includes('Turn them back on'))
  }
  assertEquals(calls, [`all:${U}:false`, `all:${U}:false`])
})

Deno.test('POST resume turns emails back on; trip scope mutes and unmutes the trip', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const post = (body: string) => handleUnsubscribe(new Request(`${BASE}?t=${t}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }), { secret: SECRET, store })
  assertEquals((await post('action=stop')).status, 200)
  assertEquals((await post('action=resume')).status, 200)
  assertEquals(calls, [`trip:${T}:${U}:true`, `trip:${T}:${U}:false`])
  assertEquals((await post('action=delete')).status, 400)
})

Deno.test('forged, missing and wrong-method requests change nothing', async () => {
  const { store, calls } = fakeStore()
  const bad = await handleUnsubscribe(new Request(`${BASE}?t=garbage`, { method: 'POST', body: 'action=stop' }), { secret: SECRET, store })
  assertEquals(bad.status, 400)
  assertEquals((await handleUnsubscribe(new Request(BASE, { method: 'POST' }), { secret: SECRET, store })).status, 400)
  assertEquals((await handleUnsubscribe(new Request(BASE, { method: 'DELETE' }), { secret: SECRET, store })).status, 405)
  const other = await signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 1 }, 'a-different-secret-123')
  assertEquals((await handleUnsubscribe(new Request(`${BASE}?t=${other}`, { method: 'POST' }), { secret: SECRET, store })).status, 400)
  assertEquals(calls, [])
})

Deno.test('no secret configured: a plain "not available yet" page, never a crash', async () => {
  const { store, calls } = fakeStore()
  const res = await handleUnsubscribe(new Request(`${BASE}?t=x`, { method: 'POST' }), { secret: null, store })
  assertEquals(res.status, 503)
  assert((await res.text()).includes('Not available yet'))
  assertEquals(calls, [])
})

Deno.test('store problems: missing column is 503, not a member is 400, a thrown error is a plain 500 page', async () => {
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const run = (over: Partial<UnsubscribeStore>) => handleUnsubscribe(new Request(`${BASE}?t=${t}`, { method: 'POST', body: 'action=stop' }), { secret: SECRET, store: fakeStore(over).store })
  assertEquals((await run({ setTripMuted: () => Promise.resolve('unavailable') })).status, 503)
  assertEquals((await run({ setTripMuted: () => Promise.resolve('not_member') })).status, 400)
  const boom = await run({ setTripMuted: () => Promise.reject(new Error('db down with sam@example.invalid')) })
  assertEquals(boom.status, 500)
  assert(!(await boom.text()).includes('example.invalid'))
})
