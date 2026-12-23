// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getReceiptUrl } from '../../../lib/receiptUpload'
import { RECEIPT_WAIT_MS } from '../lib/useReceiptPicture'
import { ReceiptRow } from './ReceiptPreview'

vi.mock('../../../lib/receiptUpload', () => ({ getReceiptUrl: vi.fn() }))
const link = vi.mocked(getReceiptUrl)

const state = () => document.querySelector('[data-receipt-preview]')!.getAttribute('data-receipt-preview')
const row = () => screen.getByRole('button')
const show = async (path: string, props: { meta?: string; warning?: string } = {}) => {
  const onClick = vi.fn()
  render(<ReceiptRow path={path} onClick={onClick} {...props} />)
  await act(async () => {})
  return onClick
}

beforeEach(() => {
  link.mockReset()
  link.mockResolvedValue('https://files.invalid/r.png')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('ReceiptRow', () => {
  it('a photo: empty while it loads, then the picture, which says nothing of its own', async () => {
    const open = await show('u/a.png', { meta: 'Receipt attached' })
    expect(state()).toBe('loading')
    expect(document.querySelector('[data-receipt-preview] svg')).toBeNull()
    const img = document.querySelector('img')!
    expect(img.getAttribute('alt')).toBe('')
    fireEvent.load(img)
    expect(state()).toBe('picture')
    expect(row().textContent).toBe('View receiptReceipt attached')
    fireEvent.click(row())
    expect(open).toHaveBeenCalledOnce()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('a PDF: the icon and "PDF", never an image', async () => {
    const open = await show('u/a.PDF', { meta: 'Receipt attached' })
    expect(state()).toBe('pdf')
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('[data-receipt-preview] svg')).not.toBeNull()
    expect(row().textContent).toBe('View receiptPDF')
    fireEvent.click(row())
    expect(open).toHaveBeenCalledOnce()
  })

  it.each([
    ['no link', () => link.mockRejectedValue(new Error('offline'))],
    ['a picture the browser cannot draw', () => {}],
  ])('%s: says so, and the row still opens the viewer', async (_name, arrange) => {
    arrange()
    const open = await show('u/a.heic')
    const img = document.querySelector('img')
    if (img) fireEvent.error(img)
    expect(state()).toBe('failed')
    expect(row().textContent).toBe('View receiptCouldn’t load the picture')
    fireEvent.click(row())
    expect(open).toHaveBeenCalledOnce()
  })

  it('a link that never comes stops looking as if it were on its way', async () => {
    vi.useFakeTimers()
    link.mockReturnValue(new Promise(() => {}))
    await show('u/a.png')
    expect(state()).toBe('loading')
    await act(async () => {
      vi.advanceTimersByTime(RECEIPT_WAIT_MS)
    })
    expect(state()).toBe('failed')
  })

  it('a slow picture can still arrive', async () => {
    vi.useFakeTimers()
    await show('u/a.png')
    await act(async () => {
      vi.advanceTimersByTime(RECEIPT_WAIT_MS)
    })
    expect(state()).toBe('failed')
    fireEvent.load(document.querySelector('img')!)
    expect(state()).toBe('picture')
  })

  it('asks again when the connection comes back', async () => {
    link.mockRejectedValueOnce(new Error('offline'))
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await show('u/a.png')
    expect(state()).toBe('failed')
    online.mockReturnValue(true)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(state()).toBe('loading')
    expect(link).toHaveBeenCalledTimes(2)
    online.mockRestore()
  })

  it('the warning about scanned items wins over anything about the file', async () => {
    await show('u/a.pdf', { meta: 'Receipt attached', warning: 'Removing it also removes its 3 items.' })
    expect(row().textContent).toBe('View receiptRemoving it also removes its 3 items.')
  })
})
