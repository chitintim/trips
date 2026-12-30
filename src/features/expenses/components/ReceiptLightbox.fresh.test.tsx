// @vitest-environment happy-dom
// "Try again" after a failure must not be answered from the 55-minute link cache: the real getReceiptUrl, with only storage stood in for.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { ReceiptLightbox } from './ReceiptLightbox'

const sign = vi.fn()
const fetched = vi.fn()

beforeEach(() => {
  resetSupabaseMock()
  let n = 0
  sign.mockReset().mockImplementation(async () => ({ data: { signedUrl: `https://files.invalid/${++n}` }, error: null }))
  supabaseMock.storage.from.mockReturnValue({ createSignedUrl: sign })
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
  URL.createObjectURL = vi.fn(() => 'blob:made-here')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await act(async () => {})
}

describe('a second go gets a new link', () => {
  it('after a failed download', async () => {
    fetched.mockResolvedValueOnce(new Response('', { status: 400 })).mockResolvedValue(new Response('x'))
    render(<ReceiptLightbox path="u/download.png" onClose={() => {}} />)
    await act(async () => {})
    await press('Download')
    await press('Try download again')
    expect(sign).toHaveBeenCalledTimes(2)
    expect(fetched).toHaveBeenLastCalledWith('https://files.invalid/2')
  })

  it('after a picture that would not load', async () => {
    render(<ReceiptLightbox path="u/picture.png" onClose={() => {}} />)
    await act(async () => {})
    fireEvent.error(screen.getByRole('img'))
    await press('Try again')
    expect(sign).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('img').getAttribute('src')).toBe('https://files.invalid/2')
  })
})
