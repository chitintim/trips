import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { signUnsubscribeToken, unsubscribeUrlFor, verifyUnsubscribeToken } from './unsubscribeToken.ts'

const SECRET = 'test-secret-0123456789'
const U = '11111111-1111-4111-8111-111111111111'
const T = '22222222-2222-4222-8222-222222222222'

Deno.test('round trip: all and trip scopes', async () => {
  const a = await signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 5 }, SECRET)
  assertEquals(await verifyUnsubscribeToken(a, SECRET), { userId: U, scope: 'all', issuedAt: 5 })
  const t = await signUnsubscribeToken({ userId: U, scope: 'trip', tripId: T, issuedAt: 6 }, SECRET)
  assertEquals(await verifyUnsubscribeToken(t, SECRET), { userId: U, scope: 'trip', tripId: T, issuedAt: 6 })
})

Deno.test('rejects a wrong secret, tampering, junk and a bad shape', async () => {
  const a = await signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 5 }, SECRET)
  assertEquals(await verifyUnsubscribeToken(a, 'another-secret-0123456'), null)
  const [body, sig] = a.split('.')
  const forged = btoa(JSON.stringify({ u: T, s: 'all', i: 5 })).replace(/=+$/, '')
  assertEquals(await verifyUnsubscribeToken(`${forged}.${sig}`, SECRET), null)
  assertEquals(await verifyUnsubscribeToken(`${body}.${sig}x`, SECRET), null)
  for (const junk of ['', 'abc', 'a.b.c', '.', '!!.!!', 'x'.repeat(1000)]) assertEquals(await verifyUnsubscribeToken(junk, SECRET), null)
  assertEquals(await verifyUnsubscribeToken(a, 'short'), null)
})

Deno.test('rejects a correctly signed token with an inconsistent scope or bad ids', async () => {
  const sign = async (p: unknown) => {
    const body = btoa(JSON.stringify(p)).replace(/=+$/, '')
    const real = await signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 1 }, SECRET)
    void real
    // sign by hand through the module's own signer is impossible for bad shapes, so re-derive with WebCrypto
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))
    return `${body}.${btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
  }
  assertEquals(await verifyUnsubscribeToken(await sign({ u: U, s: 'trip', i: 1 }), SECRET), null)
  assertEquals(await verifyUnsubscribeToken(await sign({ u: U, s: 'all', t: T, i: 1 }), SECRET), null)
  assertEquals(await verifyUnsubscribeToken(await sign({ u: 'nope', s: 'all', i: 1 }), SECRET), null)
  assertEquals(await verifyUnsubscribeToken(await sign({ u: U, s: 'other', i: 1 }), SECRET), null)
  assert(await verifyUnsubscribeToken(await sign({ u: U, s: 'all', i: 1 }), SECRET))
})

Deno.test('unsubscribeUrlFor: null without a secret or base; builds the function url otherwise', async () => {
  assertEquals(await unsubscribeUrlFor({ userId: U, secret: null, functionsBaseUrl: 'https://x.example/functions/v1' }), null)
  assertEquals(await unsubscribeUrlFor({ userId: U, secret: SECRET, functionsBaseUrl: null }), null)
  const url = await unsubscribeUrlFor({ userId: U, tripId: T, secret: SECRET, functionsBaseUrl: 'https://x.example/functions/v1/', now: new Date('2026-12-21T00:00:00Z') })
  assert(url!.startsWith('https://x.example/functions/v1/email-unsubscribe?t='))
  const claims = await verifyUnsubscribeToken(url!.split('t=')[1], SECRET)
  assertEquals(claims?.scope, 'trip')
  assertEquals(claims?.issuedAt, Date.parse('2026-12-21T00:00:00Z') / 1000)
  await assertRejects(() => signUnsubscribeToken({ userId: U, scope: 'all', issuedAt: 1 }, 'short'))
})
