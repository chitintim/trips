import { afterEach, describe, expect, it, vi } from 'vitest'

const heicTo = vi.fn()
vi.mock('heic-to/csp', () => ({ heicTo: (...a: unknown[]) => heicTo(...a) }))
const upload = vi.fn(async (path: string, _body: File) => ({ data: { path }, error: null }))
vi.mock('./supabase', () => ({ supabase: { storage: { from: () => ({ upload }) } } }))

import { isHeicFile, PHOTO_WORK_TIMEOUT_MS } from './heic'
import { ReceiptUploadError, uploadReceipt } from './receiptUpload'
import { convertHeicToJpegIfNeeded } from './avatarUpload'

const photo = (brand: string, size = 1000, name = 'IMG_1.heic') => {
  const bytes = new Uint8Array(size)
  bytes.set(new TextEncoder().encode(`\0\0\0\x18ftyp${brand}`))
  return new File([bytes], name, { type: 'image/heic' })
}

afterEach(() => {
  vi.useRealTimers()
  heicTo.mockReset()
  upload.mockClear()
})

describe('isHeicFile', () => {
  it('reads the brand, not the name', async () => {
    expect(await isHeicFile(photo('heic'))).toBe(true)
    expect(await isHeicFile(photo('mif1'))).toBe(true)
    expect(await isHeicFile(photo('avif'))).toBe(false)
    expect(await isHeicFile(new File([new Uint8Array([0xff, 0xd8, 0xff])], 'a.heic'))).toBe(false)
  })
})

describe('a HEIC photo that cannot be converted', () => {
  it('a receipt ends in plain words and offers the original', async () => {
    heicTo.mockRejectedValue(new Error('ERR_LIBHEIF'))
    const err = await uploadReceipt(photo('heic'), 'u1').catch((e) => e)
    expect(err).toBeInstanceOf(ReceiptUploadError)
    expect(err.message).toMatch(/couldn't open this photo.*attach the original/i)
    expect(err.canKeepOriginal).toBe(true)
    expect(upload).not.toHaveBeenCalled()
  })

  it('a decoder that never answers is given up on', async () => {
    vi.useFakeTimers()
    heicTo.mockReturnValue(new Promise(() => {}))
    const result = uploadReceipt(photo('heic'), 'u1').catch((e) => e)
    await vi.advanceTimersByTimeAsync(PHOTO_WORK_TIMEOUT_MS + 1000)
    expect((await result).message).toMatch(/couldn't open this photo/i)
  })

  it('the original is stored unconverted when asked for', async () => {
    const res = await uploadReceipt(photo('heic'), 'u1', undefined, { keepOriginal: true })
    expect(res.path).toMatch(/^u1\/receipt_.*\.heic$/)
    expect(upload.mock.calls[0][1].type).toBe('image/heic')
    expect(heicTo).not.toHaveBeenCalled()
  })

  it('too big to store: no offer of the original', async () => {
    heicTo.mockRejectedValue(new Error('x'))
    const err = await uploadReceipt(photo('heic', 4 * 1024 * 1024), 'u1').catch((e) => e)
    expect(err.canKeepOriginal).toBe(false)
    expect(err.message).not.toMatch(/original/)
  })

  it('an avatar ends in plain words', async () => {
    heicTo.mockRejectedValue(new Error('x'))
    await expect(convertHeicToJpegIfNeeded(photo('heic'))).rejects.toThrow(/choose a different one/i)
  })
})
