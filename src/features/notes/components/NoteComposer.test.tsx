// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const note = vi.hoisted(() => ({ pending: false }))
vi.mock('../../../lib/queries/useNotes', () => ({ useCreateNote: () => ({ mutateAsync: () => new Promise(() => {}), isPending: note.pending }) }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: undefined }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false }) }))

import { NoteComposer } from './NoteComposer'
import { ToastProvider } from '../../../components/ui'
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
