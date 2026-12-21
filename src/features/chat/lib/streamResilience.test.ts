import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 't' } } })) } } }))

import { CHAT_IN_PROGRESS_TRIES, CHAT_STALLED, CHAT_STILL_WORKING, isAbortError, streamChatMessage } from './streamChat'

const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 })
const cbs = () => ({ onText: vi.fn(), onProposal: vi.fn(), onDone: vi.fn(), onError: vi.fn() })

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))

describe('dropped connections and retries', () => {
  it('a replayed turn passes the replayed flag to onDone', async () => {
    const c = cbs()
    vi.mocked(fetch).mockResolvedValue(sse({ type: 'text', text: 'Hi' }, { type: 'done', message: 'Hi', replayed: true }))
    await streamChatMessage('t1', 'hi', c)
    expect(c.onDone).toHaveBeenCalledWith('Hi', expect.objectContaining({ replayed: true }))
  })

  it('no bytes for the watchdog time shows the plain stalled message', async () => {
    vi.useFakeTimers()
    try {
      const c = cbs()
      // Like a real fetch body: reading it fails once the request is aborted.
      vi.mocked(fetch).mockImplementation(async (_u, init) => new Response(new ReadableStream({
        start(ctl) { (init as RequestInit).signal?.addEventListener('abort', () => ctl.error(new DOMException('Aborted', 'AbortError'))) },
      }), { status: 200 }))
      const p = streamChatMessage('t1', 'hi', c, { watchdogMs: 30_000 })
      await vi.advanceTimersByTimeAsync(29_000)
      expect(c.onError).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_000)
      await p
      expect(c.onError).toHaveBeenCalledWith(CHAT_STALLED)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a ping keeps the connection alive', async () => {
    vi.useFakeTimers()
    try {
      const c = cbs()
      const enc = new TextEncoder()
      let ctl!: ReadableStreamDefaultController<Uint8Array>
      vi.mocked(fetch).mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ start(x) { ctl = x } }), { status: 200 }))
      const p = streamChatMessage('t1', 'hi', c, { watchdogMs: 30_000 })
      await vi.advanceTimersByTimeAsync(20_000)
      ctl.enqueue(enc.encode(': ping\n\n'))
      await vi.advanceTimersByTimeAsync(20_000)
      expect(c.onError).not.toHaveBeenCalled()
      ctl.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'done', message: 'Hi' })}\n\n`))
      ctl.close()
      await p
      expect(c.onDone).toHaveBeenCalled()
      expect(c.onError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('closing the sheet aborts the request and rethrows an abort for the caller to ignore', async () => {
    const ac = new AbortController()
    vi.mocked(fetch).mockImplementation((_u, init) => new Promise((_res, rej) => {
      ;(init as RequestInit).signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))
    }))
    const p = streamChatMessage('t1', 'hi', cbs(), { signal: ac.signal })
    await Promise.resolve()
    await Promise.resolve()
    ac.abort()
    await expect(p).rejects.toSatisfy((e: unknown) => isAbortError(e))
  })

  it('409 chat_turn_in_progress waits and asks again with the same turn id', async () => {
    const c = cbs()
    const busy = () => new Response(JSON.stringify({ code: 'chat_turn_in_progress', error: 'x' }), { status: 409 })
    vi.mocked(fetch).mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(sse({ type: 'done', message: 'Hi', replayed: true }))
    await streamChatMessage('t1', 'hi', c, { turnId: 'turn-1', inProgressWaitMs: 1 })
    expect(fetch).toHaveBeenCalledTimes(3)
    for (const call of vi.mocked(fetch).mock.calls) expect(JSON.parse((call[1] as RequestInit).body as string).turnId).toBe('turn-1')
    expect(c.onDone).toHaveBeenCalled()
  })

  it('gives up after a few tries with a plain message', async () => {
    const c = cbs()
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ code: 'chat_turn_in_progress' }), { status: 409 }))
    await streamChatMessage('t1', 'hi', c, { turnId: 'turn-1', inProgressWaitMs: 1 })
    expect(fetch).toHaveBeenCalledTimes(CHAT_IN_PROGRESS_TRIES)
    expect(c.onError).toHaveBeenCalledWith(CHAT_STILL_WORKING)
  })
})
