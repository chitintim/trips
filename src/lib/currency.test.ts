import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The database is only ever READ from the browser: rates are written by the refresh-fx-rates job (service role). This pins that, and that the
// "which day is it" logic uses the person's own calendar day (Hong Kong is a day ahead of UTC until 08:00).
const calls: string[] = []
vi.mock('./supabase', () => {
  const chain: Record<string, unknown> = {}
  const record = (name: string) => () => { calls.push(name); return name === 'single' ? Promise.resolve({ data: null, error: { message: 'no row' } }) : chain }
  for (const n of ['from', 'select', 'eq', 'lte', 'order', 'limit', 'single', 'upsert', 'insert', 'update', 'delete']) chain[n] = record(n)
  return { supabase: chain }
})

// a fresh module per test: the in-memory rate cache lives for the module's lifetime
const load = async () => { vi.resetModules(); return (await import('./currency')).getFXRate }

describe('getFXRate', () => {
  const urls: string[] = []
  beforeEach(() => {
    calls.length = 0
    urls.length = 0
    vi.useFakeTimers()
    // 00:30 on 21 Dec on the machine's own clock, whatever its timezone; and "before the ECB publishes" (Berlin hour 9)
    vi.setSystemTime(new Date(2026, 11, 21, 0, 30, 0))
    vi.spyOn(Date.prototype, 'toLocaleString').mockReturnValue('9')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url))
      return { ok: true, json: async () => ({ amount: 1, base: 'USD', date: '2026-12-20', rates: { GBP: 0.8 } }) }
    }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('never writes a rate back to the database', async () => {
    const r = await (await load())('2026-12-21', 'USD', 'GBP')
    expect(r?.rate).toBe(0.8)
    expect(calls).toContain('select')
    expect(calls).not.toContain('upsert')
    expect(calls).not.toContain('insert')
    expect(calls).not.toContain('update')
    expect(calls).not.toContain('delete')
  })

  it("asks for the previous day's rate before the ECB publishes, counted from the person's own calendar day", async () => {
    await (await load())('2026-12-21', 'USD', 'GBP')
    expect(urls[0]).toContain('/2026-12-20?')
  })

  it('treats a future date as today (local), not as tomorrow', async () => {
    await (await load())('2026-12-25', 'EUR', 'GBP')
    expect(urls[0]).toContain('/2026-12-20?')
  })
})
