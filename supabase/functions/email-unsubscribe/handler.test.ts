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
    setReminderEmails: (u, e) => { calls.push(`reminders:${u}:${e}`); return Promise.resolve(true) },
    setTripMuted: (t, u, m) => { calls.push(`trip:${t}:${u}:${m}`); return Promise.resolve('ok') },
    setPersonalEmails: (u, e) => { calls.push(`personal:${u}:${e}`); return Promise.resolve('ok') },
    choices: () => Promise.resolve({ reminders: true, personal: true }),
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
  const { stillComes: still, ...first } = await ask('check')
  assertEquals(first, { ok: true, state: 'confirm', scope: 'trip', tripName: 'Japan <b>2027</b>', split: true })
  assert(still.includes('somebody says they sent you money'))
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

Deno.test('every answer says what still comes, for each scope and switch', async () => {
  const still = async (scope: 'all' | 'trip' | 'personal', now: { reminders: boolean; personal: boolean | null }) => {
    const t = await tok(scope === 'trip' ? { userId: U, scope, tripId: T, issuedAt: 1 } : { userId: U, scope, issuedAt: 1, ...(scope === 'all' ? { remindersOnly: true } : {}) })
    const res = await handleUnsubscribe(json({ t, action: 'stop' }), deps(fakeStore({ choices: () => Promise.resolve(now) }).store))
    return (await res.json()).stillComes as string
  }
  assertEquals(await still('all', { reminders: false, personal: true }), 'Emails still come when somebody says they sent you money, when there is a receipt to fill in and when a place is offered to you. Sign-in emails always come.')
  assertEquals(await still('all', { reminders: false, personal: false }), 'Sign-in emails always come.')
  assertEquals(await still('all', { reminders: false, personal: null }), 'Sign-in emails always come.') // before the second switch
  assertEquals(await still('personal', { reminders: true, personal: false }), 'Reminder emails still come, one a day at most. Sign-in emails always come.')
  assertEquals(await still('personal', { reminders: false, personal: false }), 'Sign-in emails always come.')
  assert((await still('trip', { reminders: true, personal: true })).includes('other trips'))
})

Deno.test('a link changes only its own switch, and no old link turns a switch on', async () => {
  const all = await tok({ userId: U, scope: 'all', issuedAt: 1 })
  const trip = await tok({ userId: U, scope: 'trip', tripId: T, issuedAt: 1 })
  const personal = await tok({ userId: U, scope: 'personal', issuedAt: 1 })
  const form = (t: string, body: string) => new Request(`${BASE}?t=${t}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  for (const t of [all, trip, personal]) {
    const { store, calls } = fakeStore()
    for (const req of [
      new Request(`${BASE}?t=${t}`), new Request(`${BASE}?t=${t}`, { method: 'HEAD' }), json({ t, action: 'check' }), oneClick(t),
      form(t, 'action=resume'), form(t, 'List-Unsubscribe=One-Click&action=resume'), form(t, ''),
    ]) await handleUnsubscribe(req, deps(store))
    assert(calls.length > 0 && calls.every((c) => (c.startsWith('trip:') ? c.endsWith(':true') : c.endsWith(':false'))), `only stops: ${calls}`)
    assert(calls.every((c) => c.startsWith(t === all ? 'all:' : t === trip ? 'trip:' : 'personal:')), `only its own switch: ${calls}`)
  }
  // the page's "Turn them back on" is the one way back, and an old stop-everything link still reaches only the reminder switch
  const { store, calls } = fakeStore()
  await handleUnsubscribe(json({ t: all, action: 'resume' }), deps(store))
  assertEquals(calls, [`all:${U}:true`])
})

Deno.test('the personal link before the column exists says "unavailable" and changes nothing else', async () => {
  const t = await tok({ userId: U, scope: 'personal', issuedAt: 1 })
  const { store, calls } = fakeStore({ setPersonalEmails: () => Promise.resolve('unavailable') })
  assertEquals((await handleUnsubscribe(json({ t, action: 'stop' }), deps(store))).status, 503)
  assertEquals(calls, [])
})

Deno.test('the answer says whether the server has two switches, so the page words what a link stops', async () => {
  const t = await tok({ userId: U, scope: 'all', issuedAt: 1 })
  const split = async (over: Partial<UnsubscribeStore>) => (await (await handleUnsubscribe(json({ t, action: 'check' }), deps(fakeStore(over).store))).json()).split
  assertEquals(await split({}), true)
  assertEquals(await split({ choices: () => Promise.resolve({ reminders: true, personal: false }) }), true)
  assertEquals(await split({ choices: () => Promise.resolve({ reminders: true, personal: null }) }), false)
  assertEquals(await split({ choices: () => Promise.reject(new Error('down')) }), false)
})

// Security review 117, M3: a link in an OLD email said "stop all emails" and still means it; a link in a new reminder email stops the reminders only.
Deno.test('an old "all" link stops everything; a new reminder link stops reminders only', async () => {
  const old = await tok({ userId: U, scope: 'all', issuedAt: 1 })
  const reminders = await tok({ userId: U, scope: 'all', remindersOnly: true, issuedAt: 1 })
  for (const [t, want] of [[old, `all:${U}:false`], [reminders, `reminders:${U}:false`]]) {
    const { store, calls } = fakeStore()
    await handleUnsubscribe(oneClick(t), deps(store))
    assertEquals(calls, [want])
  }
  // what the page is told still comes, before anything is pressed: nothing but sign-in for the old link
  const ask = async (t: string) => (await (await handleUnsubscribe(json({ t, action: 'check' }), deps(fakeStore().store))).json()).stillComes as string
  assertEquals(await ask(old), 'Sign-in emails always come.')
  assert((await ask(reminders)).includes('somebody says they sent you money'))
})
