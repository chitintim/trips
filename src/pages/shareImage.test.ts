import { describe, expect, it, vi } from 'vitest'
import { readyShareImage } from './shareImage'
import type { SharePayload } from './shareFlow'

const payload = (images: SharePayload['images']): SharePayload => ({ title: null, text: null, url: null, images, received_at: '' })

describe('readyShareImage', () => {
  it('sends the prepared photo, with its type, in place of the one shared', async () => {
    const prepare = vi.fn(async (file: File) => {
      expect([file.name, file.type, file.size]).toEqual(['a.heic', 'image/heic', 3])
      return new File(['jpg'], 'a.jpg', { type: 'image/jpeg' })
    })
    const out = await readyShareImage(payload([{ base64: btoa('abc'), media_type: 'image/heic', name: 'a.heic' }]), prepare)
    expect(out.images).toEqual([{ base64: btoa('jpg'), media_type: 'image/jpeg', name: 'a.jpg' }])
  })

  it('leaves a shared link or text alone', async () => {
    const prepare = vi.fn()
    const p = payload([])
    await expect(readyShareImage(p, prepare)).resolves.toBe(p)
    expect(prepare).not.toHaveBeenCalled()
  })
})
