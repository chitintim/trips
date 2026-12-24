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

describe('a code in a message', () => {
  const WARNING = 'This looks like a code or a password. Everyone who gets this message can read it.'
  const type = (value: string) => fireEvent.change(screen.getByLabelText('Message'), { target: { value } })

  it('warns for a saved code or a guess, and still lets it be sent', () => {
    show({ secrets: ['ZX81QQ'] })
    expect(screen.queryByText(WARNING)).toBeNull()
    type('Desk wants zx81 qq')
    expect(screen.getByText(WARNING)).toBeTruthy()
    type('Door code is 4471')
    expect(screen.getByText(WARNING)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy message' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('a link is not a code: an invite link, or a trip address with the digits of a door code', () => {
    show({ secrets: ['4471'], message: 'Join us: https://trips.example.test/join/t?code=AB12CD34 and https://trips.example.test/0000-4471' })
    expect(screen.queryByText(WARNING)).toBeNull()
  })

  it('a refusal from the daily email is said beside the button, and the text stays', async () => {
    const refusal = 'That message has a saved code or number in it. Take it out: people who are going can see it on Today.'
    // somebody else saved the code while this was open: only the server knows
    const send = vi.fn().mockRejectedValueOnce(new Error(refusal)).mockResolvedValue(undefined)
    const { onClose, onSent } = show({ emailGroup: { send } })
    type('Gate is 9931')
    fireEvent.click(screen.getByRole('button', { name: 'Put it in the next daily email' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(refusal))
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Gate is 9931')
    expect(onClose).not.toHaveBeenCalled()
    expect(onSent).not.toHaveBeenCalled()
    type('See Today for the gate')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('the app’s own words for a saved code stand alone, with nothing printed before them', async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error('refused'), { hint: 'holds_code' }))
    show({ emailGroup: { send } })
    fireEvent.click(screen.getByRole('button', { name: 'Put it in the next daily email' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe("This has a door code or booking number in it, so it can't go in an email. Take it out and try again. People who are going can see it in the app.")
  })
})
