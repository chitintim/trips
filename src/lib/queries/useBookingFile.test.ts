import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOOKING_LINK_SECONDS, KEPT_FILES_MAX, keptFileKey, openBookingFile, uploadBookingFile } from './useBookingFile'

const link = vi.fn()
const put = vi.fn()
vi.mock('../supabase', () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: (...a: unknown[]) => link(...a), upload: (...a: unknown[]) => put(...a) }) } },
}))
vi.mock('../receiptUpload', () => ({
  isPdfFile: (f: { name: string; type: string }) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
  prepareImageForReading: async (f: File) => new File(['small'], f.name, { type: 'image/jpeg' }),
}))

const kept = new Map<string, Response>()
const store = {
  match: async (k: string) => kept.get(k)?.clone(),
  put: async (k: string, r: Response) => void kept.set(k, r),
  delete: async (k: string | { url: string }) => kept.delete(typeof k === 'string' ? k : k.url),
  keys: async () => [...kept.keys()].map((url) => ({ url })),
}
const fetched = vi.fn(async () => new Response('the file', { headers: { 'content-type': 'application/pdf' } }))

beforeEach(() => {
  kept.clear()
  vi.stubGlobal('caches', { open: async () => store })
  vi.stubGlobal('fetch', fetched)
  URL.createObjectURL = vi.fn(() => 'blob:x')
  link.mockReset().mockResolvedValue({ data: { signedUrl: 'https://files.invalid/x' }, error: null })
  put.mockReset().mockResolvedValue({ error: null })
  fetched.mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const offline = () => vi.stubGlobal('navigator', { onLine: false })

describe('opening a booking file', () => {
  it('asks for a five-minute link, fetches once, and answers from the phone without signal', async () => {
    expect(await openBookingFile('t1', 'u/bookings/a.pdf')).toBe('blob:x')
    expect(link).toHaveBeenCalledWith('u/bookings/a.pdf', BOOKING_LINK_SECONDS)
    expect(BOOKING_LINK_SECONDS).toBe(300)
    await openBookingFile('t1', 'u/bookings/a.pdf')
    expect(fetched).toHaveBeenCalledTimes(1)
    offline()
    link.mockClear()
    expect(await openBookingFile('t1', 'u/bookings/a.pdf')).toBe('blob:x')
    expect(link).not.toHaveBeenCalled()
    await expect(openBookingFile('t1', 'u/bookings/b.pdf')).rejects.toThrow("Couldn't open the file")
  })

  it('serves the kept copy when the server cannot be reached, and drops it when the server says no', async () => {
    await openBookingFile('t1', 'u/bookings/a.pdf')
    link.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await openBookingFile('t1', 'u/bookings/a.pdf')).toBe('blob:x')
    link.mockResolvedValue({ data: null, error: { statusCode: '404', message: 'Object not found' } })
    await expect(openBookingFile('t1', 'u/bookings/a.pdf')).rejects.toThrow("You can't open this file any more")
    expect(kept.size).toBe(0)
  })

  it('never hands out the signed link: a failed download is refused in words, and another go asks for a new link', async () => {
    for (const fail of [() => Promise.reject(new TypeError('Failed to fetch')), () => Promise.resolve(new Response('no', { status: 500 }))]) {
      fetched.mockImplementationOnce(fail)
      await expect(openBookingFile('t1', 'u/bookings/a.pdf')).rejects.toThrow("Couldn't open the file. Check your connection and try again.")
    }
    expect(kept.size).toBe(0)
    expect(await openBookingFile('t1', 'u/bookings/a.pdf')).toBe('blob:x')
    expect(link).toHaveBeenCalledTimes(3)
  })

  it(`keeps at most ${KEPT_FILES_MAX}, the oldest out first`, async () => {
    for (let i = 0; i <= KEPT_FILES_MAX; i++) await openBookingFile('t1', `u/bookings/${i}.pdf`)
    expect(kept.size).toBe(KEPT_FILES_MAX)
    expect(kept.has(keptFileKey('t1', 'u/bookings/0.pdf'))).toBe(false)
  })
})

describe('uploading a booking file', () => {
  it("goes into the person's own booking folder", async () => {
    const path = await uploadBookingFile(new File(['x'], 'IMG.HEIC', { type: 'image/heic' }), 'me')
    expect(path).toMatch(/^me\/bookings\/[0-9a-f-]{36}\.jpg$/)
    expect(put.mock.calls[0][0]).toBe(path)
    expect(await uploadBookingFile(new File(['x'], 'Ticket.PDF', { type: '' }), 'me')).toMatch(/\.pdf$/)
  })

  it('refuses anything that is not a photo or a PDF, and a PDF over 3 MB', async () => {
    for (const [name, type] of [['a.html', 'text/html'], ['a.svg', 'image/svg+xml'], ['a.exe', ''], ['a.webp', 'image/webp']]) {
      await expect(uploadBookingFile(new File(['x'], name, { type }), 'me')).rejects.toThrow('Choose a photo')
    }
    await expect(uploadBookingFile(new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'a.pdf', { type: 'application/pdf' }), 'me')).rejects.toThrow('over 3 MB')
    expect(put).not.toHaveBeenCalled()
  })
})
