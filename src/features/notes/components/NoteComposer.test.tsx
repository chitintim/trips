// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'

const note = vi.hoisted(() => ({ pending: false, organiser: false, secrets: [] as string[], post: null as null | (() => Promise<unknown>) }))
vi.mock('../../../lib/queries/useNotes', () => ({ useCreateNote: () => ({ mutateAsync: () => (note.post ? note.post() : new Promise(() => {})), isPending: note.pending }) }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { name: 'Niseko 2027' } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: note.organiser }) }))

vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => note.secrets }))

import { NoteComposer } from './NoteComposer'
import { ToastProvider } from '../../../components/ui'
import { useGroupMessage, setGroupMessage } from '../lib/tellGroup'
import { MemoryRouter } from 'react-router-dom'

const open = (onCancel: () => void) => {
  render(
    <MemoryRouter>
      <ToastProvider>
        <NoteComposer tripId="t1" defaultType="announcement" onCancel={onCancel} />
      </ToastProvider>
    </MemoryRouter>
  )
  fireEvent.change(screen.getByRole('textbox', { name: /Message/ }), { target: { value: 'Boots are booked' } })
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

afterEach(() => {
  cleanup()
  note.pending = false
  note.organiser = false
  note.secrets = []
  note.post = null
  setGroupMessage(null)
  window.localStorage?.clear?.()
  window.sessionStorage?.clear?.()
})

describe('note composer', () => {
  it('is one message and "Keep at the top": no types to choose', () => {
    open(() => {})
    expect(screen.getByRole('dialog', { name: 'New note' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reminder|Discussion|Info/ })).toBeNull()
    expect((screen.getByRole('checkbox', { name: 'Keep at the top' }) as HTMLInputElement).checked).toBe(true)
  })

  it('cannot be closed or discarded while the post is in flight', () => {
    note.pending = true
    const onCancel = vi.fn()
    open(onCancel)
    expect(button('Close').disabled).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.queryByText('Discard changes?')).toBeNull()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('asks before discarding once nothing is in flight', () => {
    open(() => {})
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Discard changes?')).toBeTruthy()
  })
})

describe('a note that cannot be posted', () => {
  it.each([
    [{ message: 'internal error', code: 'XX000' }],
    [new Error('internal error')],
    [new Error('new row violates row-level security policy for table "announcements"')],
  ])('says it in the app’s words and never the server’s (%o)', async (failure) => {
    note.post = () => Promise.reject(failure)
    open(() => {})
    fireEvent.click(button('Post'))
    await screen.findByText("Couldn't post note")
    expect(document.body.textContent).not.toMatch(/internal error|row-level|policy/)
  })
})

describe('a note that holds a code', () => {
  const WARNING = /This looks like a code or a password\. Everyone on the trip can read a note, whether or not they're coming\./
  const type = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: /Message/ }), { target: { value: text } })

  it('warns while typing, for a saved code or a guess, and never stops the post', () => {
    note.secrets = ['ZX81QQ']
    open(() => {})
    expect(screen.queryByText(WARNING)).toBeNull()
    type('Show zx-81 qq at the desk')
    expect(screen.getByText(WARNING).textContent).not.toContain('Good to have')
    type('The door code is 4471#')
    expect(screen.getByText(WARNING)).toBeTruthy()
    expect(button('Post').getAttribute('aria-disabled')).toBeNull()
  })

  it('tells an organiser where codes belong', () => {
    note.organiser = true
    open(() => {})
    type('Wi-Fi: sakura2027')
    expect(screen.getByText(WARNING).textContent).toContain('Codes are safer under Good to have.')
  })

  // "Tell the group": what is put in the message once the note is posted.
  const post = async (text: string) => {
    note.organiser = true
    note.post = () => Promise.resolve()
    open(() => {})
    type(text)
    fireEvent.click(button('Post'))
    fireEvent.click(await screen.findByRole('button', { name: 'Tell the group' }))
    return renderHook(() => useGroupMessage('t1')).result.current!
  }

  it('the message to the group points to the note and does not carry a saved code', async () => {
    note.secrets = ['4471#']
    const message = await post('Front door is 4471#')
    expect(message).toMatch(/^I've put a new note on Niseko 2027\. It's in the app:\n\S*\/t1$/)
    expect(message).not.toContain('4471')
  })

  it('any other note goes word for word', async () => {
    note.secrets = ['4471#']
    expect(await post('Coach is now 10:30')).toMatch(/^Coach is now 10:30\n\n\S*\/t1$/)
  })

  it('a code saved by somebody else while the note is being written is caught', async () => {
    note.organiser = true
    note.post = () => Promise.resolve()
    open(() => {})
    type('Gate 9931')
    note.secrets = ['9931']
    type('Gate 9931 ')
    expect(screen.getByText(WARNING)).toBeTruthy()
    fireEvent.click(button('Post'))
    fireEvent.click(await screen.findByRole('button', { name: 'Tell the group' }))
    expect(renderHook(() => useGroupMessage('t1')).result.current).toMatch(/^I've put a new note/)
  })
})
