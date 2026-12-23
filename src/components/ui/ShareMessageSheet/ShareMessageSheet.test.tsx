// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../Toast'
import { ShareMessageSheet, type ShareMessageSheetProps } from './ShareMessageSheet'

const nav = navigator as unknown as { share?: unknown; clipboard?: unknown }
const setNav = (key: 'share' | 'clipboard', value: unknown) => Object.defineProperty(nav, key, { value, configurable: true })
afterEach(() => {
  cleanup()
  setNav('share', undefined)
})

const show = (props: Partial<ShareMessageSheetProps> = {}) => {
  const onClose = vi.fn()
  const onSent = vi.fn()
  render(
    <MemoryRouter>
      <ToastProvider>
        <ShareMessageSheet title="Tell the group" message="Dinner is at 20:00" onClose={onClose} onSent={onSent} {...props} />
      </ToastProvider>
    </MemoryRouter>
  )
  return { onClose, onSent }
}

describe('ShareMessageSheet', () => {
  it('copies what the person changed it to where there is no share sheet, with one main button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setNav('clipboard', { writeText })
    const { onClose, onSent } = show()
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Dinner is at 21:00 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writeText).toHaveBeenCalledWith('Dinner is at 21:00')
    expect(onSent).toHaveBeenCalledWith('copied')
  })

  it('closing the share sheet leaves the message there and copies nothing', async () => {
    const writeText = vi.fn()
    setNav('clipboard', { writeText })
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'))
    setNav('share', share)
    const { onClose, onSent } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: 'Dinner is at 20:00', title: 'Tell the group' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(onSent).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('offers the daily email only when it is possible', async () => {
    show()
    expect(screen.queryByRole('button', { name: /daily email/ })).toBeNull()
    cleanup()
    const send = vi.fn().mockResolvedValue(undefined)
    const { onSent } = show({ emailGroup: { send } })
    fireEvent.click(screen.getByRole('button', { name: 'Put it in the next daily email' }))
    await waitFor(() => expect(onSent).toHaveBeenCalledWith('emailed'))
    expect(send).toHaveBeenCalledWith('Dinner is at 20:00')
  })
})
