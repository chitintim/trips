import { assert, assertEquals } from 'jsr:@std/assert@1'
import { sha256Hex } from '../_shared/paymentToken.ts'
import type { FeedData } from '../_shared/calendar/feed.ts'
import { tokyo } from '../_shared/calendar/testdata/fixture.ts'
import { handleCalendar, memoryLimiter, PER_ADDRESS_MISSES, PER_LINK, tokenFromUrl, type CalendarDeps } from './handler.ts'

const TOKEN = 'ab'.repeat(32)
const OTHER = 'cd'.repeat(32)
const url = (t: string) => `https://x.supabase.co/functions/v1/trip-calendar/${t}.ics`

async function deps(live: Set<string> = new Set([TOKEN]), now = () => 1_000_000): Promise<CalendarDeps & { loads: number; data: FeedData }> {
  const hashes = new Map(await Promise.all([...live].map(async (t) => [await sha256Hex(t), t] as const)))
  const d = {
    loads: 0,
    data: tokyo(),
    appBaseUrl: 'https://trips.fontem.ai',
    now,
    limiter: memoryLimiter(),
    load(hash: string) {
      d.loads += 1
      const t = hashes.get(hash)
      return Promise.resolve(t && live.has(t) ? d.data : null)
    },
  }
  return d
}
const get = (d: CalendarDeps, t = TOKEN, headers: Record<string, string> = {}, method = 'GET') => handleCalendar(new Request(url(t), { method, headers }), d)

Deno.test('a live link answers text/calendar with a validator; the database sees only the hash', async () => {
  const d = await deps()
  const res = await get(d)
  assertEquals(res.status, 200)
  assertEquals(res.headers.get('content-type'), 'text/calendar; charset=utf-8')
  assertEquals(res.headers.get('cache-control'), 'private, max-age=300')
  assert((await res.text()).startsWith('BEGIN:VCALENDAR\r\n'))
})

Deno.test('If-None-Match gives 304 with no body until something changes; HEAD has no body', async () => {
  const d = await deps()
  const etag = (await get(d)).headers.get('etag')!
  const again = await get(d, TOKEN, { 'if-none-match': `W/${etag}` })
  assertEquals([again.status, await again.text()], [304, ''])
  d.data.trips[0].events[0].title = 'Sam arrives late'
  assertEquals((await get(d, TOKEN, { 'if-none-match': etag })).status, 200)
  const head = await get(d, TOKEN, {}, 'HEAD')
  assertEquals([head.status, await head.text()], [200, ''])
})

Deno.test('switched off, replaced, unknown and malformed links are the same bare 404', async () => {
  const live = new Set([TOKEN])
  const d = await deps(live)
  assertEquals((await get(d)).status, 200)
  live.delete(TOKEN)   // turned off (or replaced by a new link)
  const answers = []
  for (const t of [TOKEN, OTHER, 'short', TOKEN.toUpperCase()]) {
    const res = await get(d, t)
    answers.push([res.status, await res.text(), res.headers.get('cache-control')])
  }
  assertEquals(answers, Array(4).fill([404, 'Not found', 'no-store']))
  assertEquals(d.loads, 3, 'a malformed link never reaches the database')
  assertEquals(tokenFromUrl(`https://x/functions/v1/trip-calendar/${TOKEN}`), TOKEN)
})

Deno.test('rate limits: one link, and repeated misses from one address; the window reopens', async () => {
  let t = 0
  const d = await deps(new Set([TOKEN]), () => t)
  for (let i = 0; i < PER_LINK; i++) assertEquals((await get(d)).status, 200)
  const slow = await get(d)
  assertEquals([slow.status, slow.headers.get('retry-after')], [429, '60'])
  t = 61_000
  assertEquals((await get(d)).status, 200)
  const from = { 'x-forwarded-for': '203.0.113.9' }
  for (let i = 0; i < PER_ADDRESS_MISSES; i++) assertEquals((await get(d, 'nope', from)).status, 404)
  assertEquals((await get(d, 'nope', from)).status, 429)
  assertEquals((await get(d, TOKEN, from)).status, 200, 'a good link still works from that address')
})

Deno.test('other methods are refused; a database failure says nothing and never logs the link', async () => {
  assertEquals((await get(await deps(), TOKEN, {}, 'POST')).status, 405)
  const lines: string[] = []
  const original = console.error
  console.error = (...a: unknown[]) => void lines.push(a.join(' '))
  try {
    const res = await get({ ...(await deps()), load: () => Promise.reject(new Error(`boom ${TOKEN}`)) })
    assertEquals([res.status, await res.text()], [503, 'Temporarily unavailable'])
  } finally {
    console.error = original
  }
  assert(lines.length === 1 && !lines[0].includes(TOKEN))
})
