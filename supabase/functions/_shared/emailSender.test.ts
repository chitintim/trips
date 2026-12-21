/**
 * Unit tests for brandedFrom(): the sender display name is pinned to
 * BRAND_NAME in code, while the address may come from env secrets (it must
 * stay provider-verified). A stale pre-branding RESEND_FROM secret was
 * silently stripping the display name from every outgoing email. Run with:
 *   deno test supabase/functions/_shared/emailSender.test.ts
 */
import { assertEquals } from 'jsr:@std/assert@1'
import { brandedFrom } from './emailSender.ts'
import { BRAND_NAME } from './emailTemplate.ts'

const FALLBACK = 'trips@mail.fontem.ai'

Deno.test('brandedFrom: unset env uses fallback address with brand name', () => {
  const r = brandedFrom(undefined, FALLBACK)
  assertEquals(r.from, `${BRAND_NAME} <trips@mail.fontem.ai>`)
  assertEquals(r.address, FALLBACK)
  assertEquals(r.name, BRAND_NAME)
})

Deno.test('brandedFrom: bare-address env keeps the address, adds the brand name', () => {
  const r = brandedFrom('trips@mail.fontem.ai', FALLBACK)
  assertEquals(r.from, `${BRAND_NAME} <trips@mail.fontem.ai>`)
})

Deno.test('brandedFrom: name-wrapped env keeps only the address -- old name is replaced', () => {
  const r = brandedFrom('Trips App <custom@mail.fontem.ai>', FALLBACK)
  assertEquals(r.address, 'custom@mail.fontem.ai')
  assertEquals(r.from, `${BRAND_NAME} <custom@mail.fontem.ai>`)
})

Deno.test('brandedFrom: unparseable env falls back to the verified default address', () => {
  const r = brandedFrom('not an email at all', FALLBACK)
  assertEquals(r.from, `${BRAND_NAME} <trips@mail.fontem.ai>`)
})

Deno.test('brandedFrom: whitespace around a bare address is tolerated', () => {
  const r = brandedFrom('  trips@mail.fontem.ai  ', FALLBACK)
  assertEquals(r.address, 'trips@mail.fontem.ai')
})

import { assert, assertRejects } from 'jsr:@std/assert@1'
import { createResendSender, EmailSendError, formatRecipient, isSafeAddress, oneLineSubject } from './emailSender.ts'

const MSG = { toEmail: 'sam@example.invalid', toName: 'Sam "Sammy" O\'Neil, Jr', subject: 'Hello\r\nBcc: x@y.z', text: 't', html: '<p>t</p>' }

function fakeFetch(statuses: number[], calls: Array<{ url: string; init: RequestInit }> = [], retryAfter?: string): typeof fetch {
  let i = 0
  return ((url: string, init: RequestInit) => {
    calls.push({ url, init })
    const status = statuses[Math.min(i++, statuses.length - 1)]
    const headers = retryAfter ? { 'retry-after': retryAfter } : undefined
    return Promise.resolve(new Response(status < 300 ? JSON.stringify({ id: 'msg_1' }) : 'bad sam@example.invalid', { status, headers }))
  }) as unknown as typeof fetch
}

Deno.test('formatRecipient: quotes the name and escapes quotes and backslashes', () => {
  assertEquals(formatRecipient('a@b.co', 'Sam "S" \\ x'), '"Sam \\"S\\" \\\\ x" <a@b.co>')
  assertEquals(formatRecipient('a@b.co'), 'a@b.co')
  assertEquals(formatRecipient('a@b.co', 'A\r\nB'), '"AB" <a@b.co>')
})

Deno.test('isSafeAddress and oneLineSubject', () => {
  assert(isSafeAddress('a.b+c@mail.example.com'))
  for (const bad of ['a@b.co\r\nBcc: x@y.z', 'a@b.co, c@d.co', 'Sam <a@b.co>', 'a b@c.co', 'nope']) assertEquals(isSafeAddress(bad), false)
  assertEquals(oneLineSubject('Hi\r\nBcc: x'), 'Hi Bcc: x')
})

Deno.test('Resend send: header, idempotency key, quoted to, one-line subject, no reply_to', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const s = createResendSender({ apiKey: 'k', fetchFn: fakeFetch([200], calls), sleep: () => Promise.resolve() })
  const r = await s.send({ ...MSG, idempotencyKey: 'u:2026-12-21:digest', unsubscribeUrl: 'https://x.example/u?t=1' })
  assertEquals(r.providerMessageId, 'msg_1')
  const init = calls[0].init
  assertEquals((init.headers as Record<string, string>)['Idempotency-Key'], 'u:2026-12-21:digest')
  const body = JSON.parse(init.body as string)
  assertEquals(body.to[0], '"Sam \\"Sammy\\" O\'Neil, Jr" <sam@example.invalid>')
  assertEquals(body.subject, 'Hello Bcc: x@y.z')
  assertEquals(body.headers['List-Unsubscribe'], '<https://x.example/u?t=1>')
  assertEquals(body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assertEquals('reply_to' in body, false)
})

Deno.test('Resend send: no unsubscribe url means no headers', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  await createResendSender({ apiKey: 'k', fetchFn: fakeFetch([200], calls) }).send(MSG)
  assertEquals('headers' in JSON.parse(calls[0].init.body as string), false)
})

Deno.test('Resend send: 429 waits retry-after then succeeds; gives up after 3 requests', async () => {
  const waits: number[] = []
  const calls: Array<{ url: string; init: RequestInit }> = []
  const ok = createResendSender({ apiKey: 'k', fetchFn: fakeFetch([429, 429, 200], calls, '2'), sleep: (ms) => { waits.push(ms); return Promise.resolve() } })
  await ok.send(MSG)
  assertEquals(calls.length, 3)
  assertEquals(waits, [2000, 2000])
  const calls2: Array<{ url: string; init: RequestInit }> = []
  const bad = createResendSender({ apiKey: 'k', fetchFn: fakeFetch([429], calls2, '999'), sleep: (ms) => { waits.push(ms); return Promise.resolve() } })
  const err = await assertRejects(() => bad.send(MSG), EmailSendError)
  assertEquals(calls2.length, 3)
  assertEquals(err.retryable, true)
  assertEquals(waits.at(-1), 10_000)
})

Deno.test('Resend send: errors never carry the address or provider body; 422 is permanent, 500 retryable', async () => {
  for (const [status, retryable] of [[422, false], [500, true], [401, false]] as const) {
    const err = await assertRejects(() => createResendSender({ apiKey: 'k', fetchFn: fakeFetch([status]) }).send(MSG), EmailSendError)
    assertEquals(err.retryable, retryable)
    assertEquals(err.status, status)
    assert(!err.message.includes('example.invalid') && !err.message.includes('bad'))
  }
})

Deno.test('Resend send: a network failure is retryable and an unsafe address makes no request', async () => {
  const boom = (() => Promise.reject(new Error('down sam@example.invalid'))) as unknown as typeof fetch
  const e1 = await assertRejects(() => createResendSender({ apiKey: 'k', fetchFn: boom }).send(MSG), EmailSendError)
  assertEquals(e1.retryable, true)
  assert(!e1.message.includes('example.invalid'))
  const calls: Array<{ url: string; init: RequestInit }> = []
  const e2 = await assertRejects(() => createResendSender({ apiKey: 'k', fetchFn: fakeFetch([200], calls) }).send({ ...MSG, toEmail: 'a@b.co\r\nBcc: z@z.zz' }), EmailSendError)
  assertEquals(e2.retryable, false)
  assertEquals(calls.length, 0)
})
