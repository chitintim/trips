// The pasted-link fetch: private/loopback/link-local/metadata addresses refused after the lookup and on every redirect hop,
// bounded body and time, one generic error. Everything is stubbed: no network.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { AiCallError } from '../_shared/aiError.ts'
import { assertPublicUrl, fetchPublicText, htmlToText, isBlockedHostName, isPublicIp, parseIPv6, UNREADABLE_PAGE_MESSAGE, URL_MAX_BODY_BYTES, type SafeFetchDeps } from './safeFetch.ts'

Deno.test('addresses: public ones pass, every private / loopback / link-local / metadata / reserved range is refused', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4009:81f::200e']) assert(isPublicIp(ip), `${ip} should be public`)
  for (const ip of [
    '0.0.0.0', '10.0.0.1', '10.255.255.255', '127.0.0.1', '127.1.2.3', '169.254.169.254', '169.254.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.0.1', '192.0.2.1',
    '100.64.0.1', '100.127.255.255', '198.18.0.1', '198.51.100.1', '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fd00::1', 'fc00::1', 'fe80::1', 'fec0::1', 'ff02::1', '2001:db8::1', '100::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.1.2.3', '::ffff:169.254.169.254', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::169.254.169.254', '2002:7f00:1::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '64:ff9b:1::1', '2002:a9fe:a9fe::1',
    'not an address', '999.1.1.1', '1.2.3', '',
  ]) assert(!isPublicIp(ip), `${ip} must be refused`)
  assertEquals(parseIPv6('::ffff:1.2.3.4'), [0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304])
  assertEquals(parseIPv6('1::'), [1, 0, 0, 0, 0, 0, 0, 0])
  assertEquals(parseIPv6('1:2:3:4:5:6:7:8:9'), null)
  assertEquals(parseIPv6('1::2::3'), null)
})

Deno.test('host names that can only mean "inside" are refused', () => {
  for (const h of ['localhost', 'LOCALHOST', 'localhost.', 'metadata.google.internal', 'db.internal', 'printer.local', 'a.b.localhost', 'router.home.arpa', 'metadata']) assert(isBlockedHostName(h), h)
  for (const h of ['example.com', 'internal.example.com', 'locally.example.org', 'booking.com']) assert(!isBlockedHostName(h), h)
})

const deps = (answers: Record<string, { A?: string[]; AAAA?: string[] }>, fetcher: (u: string) => Response | Promise<Response>): SafeFetchDeps => ({
  resolveDns: (host, type) => {
    const a = answers[host]?.[type]
    return a ? Promise.resolve(a) : Promise.reject(new Deno.errors.NotFound('no record found'))
  },
  fetch: ((input: RequestInfo | URL) => Promise.resolve(fetcher(String(input)))) as typeof fetch,
})
const html = (body: string, headers: Record<string, string> = {}) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })
const refused = async (p: Promise<unknown>) => {
  const e = await assertRejects(() => p, AiCallError)
  assertEquals([e.code, e.message, e.status], ['unreadable', UNREADABLE_PAGE_MESSAGE, 422])
}

Deno.test('assertPublicUrl: scheme, port, credentials, name and every resolved address are checked', async () => {
  const d = deps({ 'ok.example': { A: ['93.184.216.34'], AAAA: ['2606:4700::1'] }, 'mixed.example': { A: ['93.184.216.34', '10.0.0.5'] }, 'v6only.example': { AAAA: ['fd00::1'] }, 'meta.example': { A: ['169.254.169.254'] } }, () => html('x'))
  await assertPublicUrl(new URL('https://ok.example/page'), d)
  await assertPublicUrl(new URL('http://ok.example:80/page'), d)
  await assertPublicUrl(new URL('https://ok.example:443/'), d)
  await assertPublicUrl(new URL('https://8.8.8.8/'), d)
  for (const u of [
    'ftp://ok.example/', 'file:///etc/passwd', 'gopher://ok.example/', 'javascript:alert(1)', 'https://ok.example:8443/', 'http://ok.example:22/', 'https://ok.example:6379/',
    'https://user:pw@ok.example/', 'https://localhost/', 'https://127.0.0.1/', 'https://127.1/', 'https://0x7f.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://[fd00::1]/',
    'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/', 'https://thing.internal/', 'https://thing.local/', 'https://mixed.example/', 'https://v6only.example/', 'https://meta.example/', 'https://nowhere.example/',
  ]) await refused(assertPublicUrl(new URL(u), d))
})

Deno.test('fetchPublicText: a normal page comes back as text; the same generic error for every kind of refusal', async () => {
  const d = deps({ 'shop.example': { A: ['93.184.216.34'] } }, () => html('<html><script>evil()</script><style>x{}</style><body><h1>Hotel &amp; Spa</h1> <p>CHF&nbsp;120 a night</p></body></html>'))
  assertEquals(await fetchPublicText('https://shop.example/room', d), 'Hotel & Spa CHF 120 a night')
  for (const u of ['', 'not a url', 'https://127.0.0.1/', 'http://169.254.169.254/', 'https://shop.example:9999/', 'x'.repeat(3000)]) await refused(fetchPublicText(u, d))
})

Deno.test('fetchPublicText: a redirect to a private address is refused at the hop, and nothing private is ever requested', async () => {
  const requested: string[] = []
  const d = deps({ 'a.example': { A: ['93.184.216.34'] }, 'evil.example': { A: ['10.1.1.1'] } }, (u) => {
    requested.push(u)
    if (u.startsWith('https://a.example/go')) return new Response(null, { status: 302, headers: { location: 'https://evil.example/in' } })
    if (u.startsWith('https://a.example/meta')) return new Response(null, { status: 301, headers: { location: 'http://169.254.169.254/latest/meta-data/' } })
    if (u.startsWith('https://a.example/rel')) return new Response(null, { status: 307, headers: { location: '/page' } })
    return html('fine')
  })
  await refused(fetchPublicText('https://a.example/go', d))
  await refused(fetchPublicText('https://a.example/meta', d))
  assertEquals(await fetchPublicText('https://a.example/rel', d), 'fine') // a relative redirect to a public place is followed
  assert(!requested.some((u) => u.includes('evil.example') || u.includes('169.254')), 'never connected to the private address')
})

Deno.test('fetchPublicText: at most 6 redirects, a missing Location, and manual redirect mode', async () => {
  let hops = 0
  const modes: Array<RequestRedirect | undefined> = []
  const d: SafeFetchDeps = {
    resolveDns: () => Promise.resolve(['93.184.216.34']),
    fetch: ((_u: RequestInfo | URL, init?: RequestInit) => { modes.push(init?.redirect); hops++; return Promise.resolve(new Response(null, { status: 302, headers: { location: `https://a.example/${hops}` } })) }) as typeof fetch,
  }
  await refused(fetchPublicText('https://a.example/0', d))
  assertEquals(hops, 7) // the first request plus 6 redirects, then it gives up
  assert(modes.every((m) => m === 'manual'))
  await refused(fetchPublicText('https://a.example/0', { ...d, fetch: (() => Promise.resolve(new Response(null, { status: 302 }))) as typeof fetch }))
})

Deno.test('fetchPublicText: errors, non-text content, empty pages and big bodies', async () => {
  const mk = (r: () => Response) => deps({ 'a.example': { A: ['93.184.216.34'] } }, r)
  await refused(fetchPublicText('https://a.example/', mk(() => new Response('nope', { status: 404 }))))
  await refused(fetchPublicText('https://a.example/', mk(() => new Response('nope', { status: 500 }))))
  await refused(fetchPublicText('https://a.example/', mk(() => new Response(new Uint8Array(10), { headers: { 'content-type': 'image/png' } }))))
  await refused(fetchPublicText('https://a.example/', mk(() => new Response(new Uint8Array(10), { headers: { 'content-type': 'application/octet-stream' } }))))
  await refused(fetchPublicText('https://a.example/', mk(() => html('<script>only()</script>'))))
  await refused(fetchPublicText('https://a.example/', { ...mk(() => html('x')), fetch: (() => Promise.reject(new TypeError('connection refused'))) as typeof fetch }))
  // 5 MB of page: only the first 1 MB is read, and what reaches the model is capped at 50,000 bytes of text
  let pulled = 0
  const big = new ReadableStream<Uint8Array>({ pull(c) { pulled += 100_000; c.enqueue(new TextEncoder().encode('word '.repeat(20_000))); if (pulled > 5_000_000) c.close() } })
  const text = await fetchPublicText('https://a.example/', mk(() => new Response(big, { headers: { 'content-type': 'text/plain' } })))
  assertEquals(text.length <= 50_000, true)
  assert(pulled <= URL_MAX_BODY_BYTES + 300_000, `stopped reading near the 1 MB cap (pulled ${pulled})`)
})

Deno.test('fetchPublicText: one clock covers a stalled lookup, a stalled response and a drip-fed body', async () => {
  const slowDns: SafeFetchDeps = { resolveDns: () => new Promise(() => {}), fetch: (() => Promise.resolve(html('x'))) as typeof fetch }
  await refused(fetchPublicText('https://a.example/', slowDns, { totalMs: 50 }))
  const stalledFetch: SafeFetchDeps = { resolveDns: () => Promise.resolve(['93.184.216.34']), fetch: ((_u: RequestInfo | URL, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as typeof fetch }
  await refused(fetchPublicText('https://a.example/', stalledFetch, { totalMs: 50 }))
  const drip = new ReadableStream<Uint8Array>({ pull() { return new Promise(() => {}) } })
  await refused(fetchPublicText('https://a.example/', { resolveDns: () => Promise.resolve(['93.184.216.34']), fetch: (() => Promise.resolve(new Response(drip, { headers: { 'content-type': 'text/html' } }))) as typeof fetch }, { totalMs: 50 }))
})

Deno.test('htmlToText: tags, scripts and entities go; the text is capped', () => {
  assertEquals(htmlToText('<p>a &lt;b&gt; &amp; c</p><noscript>n</noscript>'), 'a <b> & c')
  assertEquals(htmlToText('x '.repeat(100_000)).length <= 50_000, true)
})

Deno.test('fetchPublicText: a chain of five short-link hops still reads, and every hop is checked again', async () => {
  const seen: string[] = []
  const d: SafeFetchDeps = {
    resolveDns: (host) => { seen.push(host); return Promise.resolve(['93.184.216.34']) },
    fetch: ((input: RequestInfo | URL) => {
      const n = Number(new URL(String(input)).pathname.slice(1))
      return Promise.resolve(n < 5 ? new Response(null, { status: 301, headers: { location: `https://a.example/${n + 1}` } }) : html('arrived'))
    }) as typeof fetch,
  }
  assertEquals(await fetchPublicText('https://a.example/0', d), 'arrived')
  assertEquals(seen.length, 12) // six pages, an A and an AAAA lookup for each
})

Deno.test('assertPublicUrl: no such host is a plain refusal, any other lookup failure is logged (name only) and still refused', async () => {
  const logs: string[] = []
  const failing = (err: unknown): SafeFetchDeps => ({ resolveDns: () => Promise.reject(err), fetch: (() => Promise.resolve(html('x'))) as typeof fetch, log: (l) => logs.push(l) })
  await refused(assertPublicUrl(new URL('https://gone.example/'), failing(new Deno.errors.NotFound('no record found'))))
  assertEquals(logs.length, 0) // an ordinary missing name is not a fault
  await refused(assertPublicUrl(new URL('https://secret-host.example/'), failing(new Error('permission denied for secret-host.example'))))
  assertEquals(logs.length, 1)
  assert(logs[0].includes('Error') && logs[0].includes('permission denied') && !logs[0].includes('secret-host'), logs[0])
  // a failed AAAA lookup must not let an unchecked answer through, even when the A lookup found a public address
  const half: SafeFetchDeps = { resolveDns: (_h, t) => t === 'A' ? Promise.resolve(['93.184.216.34']) : Promise.reject(new TypeError('boom')), fetch: (() => Promise.resolve(html('x'))) as typeof fetch, log: (l) => logs.push(l) }
  await refused(assertPublicUrl(new URL('https://half.example/'), half))
  assertEquals(logs.length, 2)
})
