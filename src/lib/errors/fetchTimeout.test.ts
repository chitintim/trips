import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTimeoutFetch, DEFAULT_TIMEOUT_MS, RECEIPT_SCAN_TIMEOUT_MS, RequestTimeoutError, SLOW_AFTER_MS, timeoutForUrl, UPLOAD_TIMEOUT_MS } from './fetchTimeout'
import { networkStatus } from './networkStatus'
import { friendlyError } from './friendlyError'

const BASE = 'https://p.supabase.co'

/** A fetch that never answers on its own, but honours abort like the real one. */
function hangingFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })))
    })) as typeof fetch
}

describe('timeoutForUrl', () => {
  it.each([
    [`${BASE}/rest/v1/trips?select=*`, DEFAULT_TIMEOUT_MS],
    [`${BASE}/rest/v1/rpc/save_expense`, DEFAULT_TIMEOUT_MS],
    [`${BASE}/auth/v1/token?grant_type=refresh_token`, DEFAULT_TIMEOUT_MS],
    [`${BASE}/functions/v1/ingest`, 90_000],
    [`${BASE}/functions/v1/reorganize-plan`, 150_000],
    [`${BASE}/functions/v1/nudge-draft`, 60_000],
    [`${BASE}/functions/v1/receipt-notice`, 60_000],
    [`${BASE}/functions/v1/payment-notice`, DEFAULT_TIMEOUT_MS],
    [`${BASE}/storage/v1/object/receipts/a.jpg`, UPLOAD_TIMEOUT_MS],
    [`${BASE}/functions/v1/parse-receipt`, RECEIPT_SCAN_TIMEOUT_MS],
    [`${BASE}/functions/v1/trip-chat`, null],
    [`${BASE}/functions/v1/trip-chat?stream=1`, null],
  ])('%s', (url, ms) => expect(timeoutForUrl(url)).toBe(ms))
})

describe('createTimeoutFetch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    networkStatus.reset()
  })
  afterEach(() => vi.useRealTimers())

  it('a pasted booking is still running after the default limit, and says so meanwhile', async () => {
    let done = false
    const f = createTimeoutFetch({ baseFetch: hangingFetch() })
    const caught = f(`${BASE}/functions/v1/ingest`, { method: 'POST' }).catch((e) => e).finally(() => { done = true })
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 1)
    expect(networkStatus.getSnapshot().slow).toBe(1)
    await vi.advanceTimersByTimeAsync(80_000)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await caught).toBeInstanceOf(RequestTimeoutError)
  })

  it('a rate-limited token renewal is not "your sign-in has ended"; a refused one is', async () => {
    for (const [status, calls] of [[429, 0], [400, 1]] as const) {
      const onRefreshRejected = vi.fn()
      const f = createTimeoutFetch({ baseFetch: (async () => new Response('', { status })) as typeof fetch, onRefreshRejected })
      await f(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' })
      expect(onRefreshRejected).toHaveBeenCalledTimes(calls)
    }
  })

  it('answers normally and leaves no timers or "slow" marks behind', async () => {
    const f = createTimeoutFetch({ baseFetch: (async () => new Response('ok')) as typeof fetch })
    const res = await f(`${BASE}/rest/v1/trips`)
    expect(await res.text()).toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
    expect(networkStatus.getSnapshot().slow).toBe(0)
  })

  it('gives up after the limit with a RequestTimeoutError that is worded as "not sure it saved"', async () => {
    const f = createTimeoutFetch({ baseFetch: hangingFetch() })
    const p = f(`${BASE}/rest/v1/rpc/save_expense`, { method: 'POST' })
    const caught = p.catch((e) => e)
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS + 1)
    const err = await caught
    expect(err).toBeInstanceOf(RequestTimeoutError)
    expect(friendlyError(err).message).toMatch(/still on this screen/i)
    expect(networkStatus.getSnapshot().slow).toBe(0)
  })

  it('says "still trying" after a few seconds, and stops saying it when the answer comes', async () => {
    let answer!: (r: Response) => void
    const f = createTimeoutFetch({ baseFetch: (() => new Promise<Response>((r) => { answer = r })) as typeof fetch })
    const p = f(`${BASE}/rest/v1/trips`)
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 1)
    expect(networkStatus.getSnapshot().slow).toBe(1)
    answer(new Response('late'))
    await p
    expect(networkStatus.getSnapshot().slow).toBe(0)
  })

  it('uses 60 s for uploads and 90 s for receipt scans', async () => {
    const f = createTimeoutFetch({ baseFetch: hangingFetch() })
    const up = f(`${BASE}/storage/v1/object/receipts/x`, { method: 'POST' }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS + 1)
    let settled = false
    void up.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS)
    expect(await up).toBeInstanceOf(RequestTimeoutError)

    const scan = f(`${BASE}/functions/v1/parse-receipt`, { method: 'POST' }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS + 1)
    let s2 = false
    void scan.then(() => { s2 = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(s2).toBe(false)
    await vi.advanceTimersByTimeAsync(RECEIPT_SCAN_TIMEOUT_MS)
    expect(await scan).toBeInstanceOf(RequestTimeoutError)
  })

  it('never times out the assistant stream, and passes the caller\'s own signal through untouched', async () => {
    const seen: Array<AbortSignal | undefined> = []
    const mine = new AbortController()
    const f = createTimeoutFetch({ baseFetch: (async (_u: RequestInfo | URL, init?: RequestInit) => { seen.push(init?.signal ?? undefined); return new Response('') }) as typeof fetch })
    await f(`${BASE}/functions/v1/trip-chat`, { method: 'POST', signal: mine.signal })
    expect(seen[0]).toBe(mine.signal)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("a caller's own abort still aborts, and is not reported as a timeout", async () => {
    const mine = new AbortController()
    const f = createTimeoutFetch({ baseFetch: hangingFetch() })
    const p = f(`${BASE}/rest/v1/trips`, { signal: mine.signal }).catch((e) => e)
    mine.abort()
    const err = await p
    expect(err).not.toBeInstanceOf(RequestTimeoutError)
    expect((err as Error).name).toBe('AbortError')
  })

  describe('a 401', () => {
    const authed = { headers: { Authorization: 'Bearer old' }, method: 'POST', body: '{}' }

    it('renews the token once and sends the same request again', async () => {
      const calls: string[] = []
      const base = (async (_u: RequestInfo | URL, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get('Authorization') ?? ''
        calls.push(auth)
        return new Response('', { status: auth === 'Bearer new' ? 200 : 401 })
      }) as typeof fetch
      const refreshToken = vi.fn(async () => 'new')
      const f = createTimeoutFetch({ baseFetch: base, refreshToken })
      const res = await f(`${BASE}/rest/v1/rpc/save_expense`, authed)
      expect(res.status).toBe(200)
      expect(calls).toEqual(['Bearer old', 'Bearer new'])
      expect(refreshToken).toHaveBeenCalledTimes(1)
    })

    it('reports the session as ended when the token cannot be renewed, and returns the 401 untouched', async () => {
      const onSessionEnded = vi.fn()
      const f = createTimeoutFetch({ baseFetch: (async () => new Response('', { status: 401 })) as typeof fetch, refreshToken: async () => null, onSessionEnded })
      const res = await f(`${BASE}/rest/v1/trips`, authed)
      expect(res.status).toBe(401)
      expect(onSessionEnded).toHaveBeenCalledTimes(1)
    })

    it('does not loop: a second 401 after renewing is returned as it is', async () => {
      const base = vi.fn(async () => new Response('', { status: 401 }))
      const f = createTimeoutFetch({ baseFetch: base as unknown as typeof fetch, refreshToken: async () => 'new' })
      const res = await f(`${BASE}/rest/v1/trips`, authed)
      expect(res.status).toBe(401)
      expect(base).toHaveBeenCalledTimes(2)
    })

    it('leaves auth calls and requests without a bearer token alone', async () => {
      const refreshToken = vi.fn(async () => 'new')
      const f = createTimeoutFetch({ baseFetch: (async () => new Response('', { status: 401 })) as typeof fetch, refreshToken })
      await f(`${BASE}/auth/v1/token?grant_type=password`, authed)
      await f(`${BASE}/rest/v1/trips`, { method: 'GET' })
      expect(refreshToken).not.toHaveBeenCalled()
    })

    it('tells the app when the auth server refuses a refresh-token exchange', async () => {
      const onRefreshRejected = vi.fn()
      const f = createTimeoutFetch({ baseFetch: (async () => new Response('{}', { status: 400 })) as typeof fetch, onRefreshRejected })
      await f(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' })
      expect(onRefreshRejected).toHaveBeenCalledTimes(1)
      await f(`${BASE}/auth/v1/token?grant_type=password`, { method: 'POST' })
      expect(onRefreshRejected).toHaveBeenCalledTimes(1)
    })
  })
})
