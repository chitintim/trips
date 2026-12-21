import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { rewriteBase } from './rewriteBase'

/**
 * Runs the real public/sw.js (rewritten for base "/" like the build does) against a minimal fake worker
 * environment and posts to its share-target the way the phone's share sheet, or a hostile web page, would.
 */
type Handler = (event: unknown) => void

function loadWorker(base = '/') {
  const source = rewriteBase(readFileSync(resolve(process.cwd(), 'public', 'sw.js'), 'utf-8'), base)
  const handlers: Record<string, Handler> = {}
  const stored = new Map<string, string>()
  class FakeResponse {
    status: number
    headers: Record<string, string>
    body: unknown
    constructor(body?: unknown, init?: { headers?: Record<string, string>; status?: number }) {
      this.body = body
      this.headers = init?.headers ?? {}
      this.status = init?.status ?? 200
    }
    static redirect(url: string, status: number) {
      const r = new FakeResponse(null, { status })
      r.headers = { location: url }
      return r
    }
  }
  const sandbox = {
    self: {
      location: { origin: 'https://trips.fontem.ai' },
      addEventListener: (type: string, fn: Handler) => void (handlers[type] = fn),
      skipWaiting: () => undefined,
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      open: async () => ({
        put: async (key: string, res: FakeResponse) => void stored.set(key, String(res.body)),
      }),
    },
    Response: FakeResponse,
    URL,
    File,
    console: { error: () => undefined },
  }
  vm.runInNewContext(source, sandbox)
  return { handlers, stored }
}

async function post(handlers: Record<string, Handler>, headers: Record<string, string>, path = '/share-target', extra: { referrer?: string; fields?: Record<string, string> } = {}) {
  const form = new FormData()
  form.append('title', 'Hotel')
  form.append('text', 'Booking confirmation')
  for (const [k, v] of Object.entries(extra.fields ?? {})) form.append(k, v)
  const request = {
    url: `https://trips.fontem.ai${path}`,
    method: 'POST',
    referrer: extra.referrer,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    formData: async () => form,
  }
  let responded: Promise<{ status: number; headers: Record<string, string> }> | undefined
  handlers.fetch({ request, respondWith: (p: Promise<{ status: number; headers: Record<string, string> }>) => void (responded = p) })
  return responded
}

describe('share-target service worker', () => {
  it('stores a share that comes from the phone share sheet and redirects to the share page', async () => {
    const { handlers, stored } = loadWorker('/')
    const res = await post(handlers, { 'sec-fetch-site': 'none' })
    expect(res?.status).toBe(303)
    expect(res?.headers.location).toBe('/share')
    expect(stored.has('/__share-payload__')).toBe(true)
    expect(JSON.parse(stored.get('/__share-payload__') as string).title).toBe('Hotel')
  })

  it('stores a same-origin post and a post from an older browser that sends no Sec-Fetch-Site and no Origin', async () => {
    const a = loadWorker('/')
    await post(a.handlers, { 'sec-fetch-site': 'same-origin', origin: 'https://trips.fontem.ai' })
    expect(a.stored.size).toBe(1)
    const b = loadWorker('/')
    await post(b.handlers, {})
    expect(b.stored.size).toBe(1)
  })

  it('drops a form posted by another website (cross-site) and stores nothing', async () => {
    const { handlers, stored } = loadWorker('/')
    const res = await post(handlers, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })
    expect(stored.size).toBe(0)
    expect(res?.status).toBe(303)
    expect(res?.headers.location).toBe('/share')
  })

  it('drops same-site (another subdomain) posts and a foreign Origin whatever Sec-Fetch-Site says', async () => {
    const a = loadWorker('/')
    await post(a.handlers, { 'sec-fetch-site': 'same-site', origin: 'https://other.fontem.ai' })
    expect(a.stored.size).toBe(0)
    const b = loadWorker('/')
    await post(b.handlers, { 'sec-fetch-site': 'none', origin: 'https://evil.example' })
    expect(b.stored.size).toBe(0)
    const c = loadWorker('/')
    await post(c.handlers, { origin: 'https://evil.example' })
    expect(c.stored.size).toBe(0)
  })

  it('fails safe: the installed Android app sends none of the headers (or "null" / about:client) and is still stored', async () => {
    const a = loadWorker('/')
    await post(a.handlers, { origin: 'null' }, '/share-target', { referrer: '' })
    expect(a.stored.size).toBe(1)
    const b = loadWorker('/')
    await post(b.handlers, {}, '/share-target', { referrer: 'about:client' })
    expect(b.stored.size).toBe(1)
    const c = loadWorker('/')
    await post(c.handlers, {}, '/share-target', { referrer: 'https://trips.fontem.ai/' })
    expect(c.stored.size).toBe(1)
    const d = loadWorker('/')
    await post(d.handlers, {}, '/share-target', { referrer: 'not a url' })
    expect(d.stored.size).toBe(1)
  })

  it('drops a post with no readable headers but a foreign referrer, or with form fields the share sheet never sends', async () => {
    const a = loadWorker('/')
    await post(a.handlers, {}, '/share-target', { referrer: 'https://evil.example/page' })
    expect(a.stored.size).toBe(0)
    const b = loadWorker('/')
    await post(b.handlers, {}, '/share-target', { fields: { csrf: 'x' } })
    expect(b.stored.size).toBe(0)
  })

  it('ignores every other request', () => {
    const { handlers } = loadWorker('/')
    let responded = false
    handlers.fetch({
      request: { url: 'https://trips.fontem.ai/share-target', method: 'GET', headers: { get: () => null } },
      respondWith: () => void (responded = true),
    })
    handlers.fetch({
      request: { url: 'https://trips.fontem.ai/other', method: 'POST', headers: { get: () => null } },
      respondWith: () => void (responded = true),
    })
    expect(responded).toBe(false)
  })

  it('works under another base too', async () => {
    const { handlers, stored } = loadWorker('/trips/')
    const res = await post(handlers, { 'sec-fetch-site': 'none' }, '/trips/share-target')
    expect(res?.headers.location).toBe('/trips/share')
    expect(stored.has('/trips/__share-payload__')).toBe(true)
  })
})
