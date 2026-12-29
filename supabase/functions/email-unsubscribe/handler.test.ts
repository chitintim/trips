import { assertEquals } from 'jsr:@std/assert@1'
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

const APP = 'https://app.example'
const deps = (store: UnsubscribeStore, secret: string | null = SECRET) => ({ secret, store, appBaseUrl: APP })
const json = (body: unknown, url = BASE) => new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const oneClick = (t: string, body = 'List-Unsubscribe=One-Click') => new Request(`${BASE}?t=${t}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })

const tok = (claims: Parameters<typeof signUnsubscribeToken>[0]) => signUnsubscribeToken(claims, SECRET)

Deno.test('GET and HEAD change nothing: they send the browser to the app page, token in the fragment', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  for (const method of ['GET', 'HEAD']) {
    const res = await handleUnsubscribe(new Request(`${BASE}?t=${t}`, { method }), deps(store))
    assertEquals([res.status, res.headers.get('location')], [302, `${APP}/unsubscribe#t=${t}`])
    assertEquals([res.headers.get('cache-control'), res.headers.get('referrer-policy')], ['no-store', 'no-referrer'])
  }
  assertEquals(calls, [])
})

Deno.test('the page asks first ("check" changes nothing), then stops and resumes; answers are JSON the browser may read', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const ask = async (action: string) => {
    const res = await handleUnsubscribe(json({ t, action }), deps(store))
    assertEquals([res.status, res.headers.get('access-control-allow-origin')], [200, '*'])
    return await res.json()
  }
  assertEquals(await ask('check'), { ok: true, state: 'confirm', scope: 'trip', tripName: 'Japan <b>2027</b>' })
  assertEquals(calls, [])
  assertEquals((await ask('stop')).state, 'stopped')
  assertEquals((await ask('resume')).state, 'resumed')
  assertEquals(calls, [`trip:${T}:${U}:true`, `trip:${T}:${U}:false`])
  assertEquals((await handleUnsubscribe(json({ t, action: 'delete' }), deps(store))).status, 400)
  const preflight = await handleUnsubscribe(new Request(BASE, { method: 'OPTIONS' }), deps(store))
  assertEquals([preflight.status, preflight.headers.get('access-control-allow-headers')?.includes('content-type')], [200, true])
})

Deno.test('one-click POST (RFC 8058) stops all emails, idempotent, form or multipart body', async () => {
  const { store, calls } = fakeStore()
  const t = await tok({ userId: U, scope: 'all', issuedAt: 1 })
  for (let i = 0; i < 2; i++) assertEquals((await handleUnsubscribe(oneClick(t), deps(store))).status, 200)
  const form = new FormData()
  form.set('List-Unsubscribe', 'One-Click')
  assertEquals((await handleUnsubscribe(new Request(`${BASE}?t=${t}`, { method: 'POST', body: form }), deps(store))).status, 200)
  assertEquals(calls, [`all:${U}:false`, `all:${U}:false`, `all:${U}:false`])
})

Deno.test('forged, missing and wrong-method requests change nothing', async () => {
  const { store, calls } = fakeStore()
  const bad = await handleUnsubscribe(oneClick('garbage'), deps(store))
  assertEquals([bad.status, await bad.json()], [400, { ok: false, state: 'invalid' }])
  assertEquals((await handleUnsubscribe(json({ action: 'stop' }), deps(store))).status, 400)
  assertEquals((await handleUnsubscribe(new Request(BASE, { method: 'DELETE' }), deps(store))).status, 405)
  const other = await signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 1 }, 'a-different-secret-123')
  assertEquals((await handleUnsubscribe(json({ t: other, action: 'stop' }), deps(store))).status, 400)
  assertEquals(calls, [])
})

Deno.test('no secret configured: "unavailable", never a crash', async () => {
  const { store, calls } = fakeStore()
  const res = await handleUnsubscribe(oneClick('x'), deps(store, null))
  assertEquals([res.status, await res.json()], [503, { ok: false, state: 'unavailable' }])
  assertEquals(calls, [])
})

Deno.test('store problems: missing column is 503, not a member is 400, a thrown error is a plain 500', async () => {
  const t = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const run = (over: Partial<UnsubscribeStore>) => handleUnsubscribe(json({ t, action: 'stop' }), deps(fakeStore(over).store))
  assertEquals((await run({ setTripMuted: () => Promise.resolve('unavailable') })).status, 503)
  assertEquals((await run({ setTripMuted: () => Promise.resolve('not_member') })).status, 400)
  const boom = await run({ setTripMuted: () => Promise.reject(new Error('db down with sam@example.invalid')) })
  assertEquals([boom.status, await boom.text()], [500, '{"ok":false,"state":"error"}'])
})
