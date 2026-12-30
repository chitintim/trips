// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getReceiptUrl } from '../../../lib/receiptUpload'
import { ReceiptLightbox } from './ReceiptLightbox'

vi.mock('../../../lib/receiptUpload', () => ({ getReceiptUrl: vi.fn() }))
const link = vi.mocked(getReceiptUrl)

const fetched = vi.fn()
const opened = vi.fn()
/** Where each link that was followed pointed. */
let saved: string[]

const download = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await act(async () => {})
}

beforeEach(() => {
  saved = []
  link.mockReset()
  link.mockResolvedValueOnce('https://files.invalid/first').mockResolvedValue('https://files.invalid/second')
  fetched.mockReset()
  opened.mockReset()
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('open', opened)
  URL.createObjectURL = vi.fn(() => 'blob:made-here')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.href)
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ReceiptLightbox download', () => {
  it('saves a copy made here, never the signed link', async () => {
    fetched.mockResolvedValue(new Response('x'))
    render(<ReceiptLightbox path="u/a.png" onClose={() => {}} />)
    await act(async () => {})
    await download('Download')
    expect(saved).toEqual(['blob:made-here'])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['the fetch fails', () => fetched.mockRejectedValueOnce(new TypeError('offline'))],
    ['the server refuses', () => fetched.mockResolvedValueOnce(new Response('', { status: 400 }))],
  ])('when %s: says so, opens nothing, and another go asks for a new link', async (_name, arrange) => {
    arrange()
    fetched.mockResolvedValue(new Response('x'))
    render(<ReceiptLightbox path="u/a.png" onClose={() => {}} />)
    await act(async () => {})
    await download('Download')
    expect(screen.getByRole('alert').textContent).toBe("Couldn't download the receipt. Check your connection and try again.")
    expect(opened).not.toHaveBeenCalled()
    expect(saved).toEqual([])
    await download('Try download again')
    expect(link).toHaveBeenLastCalledWith('u/a.png', { fresh: true })
    expect(fetched).toHaveBeenLastCalledWith('https://files.invalid/second')
    expect(saved).toEqual(['blob:made-here'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(opened).not.toHaveBeenCalled()
  })
})
