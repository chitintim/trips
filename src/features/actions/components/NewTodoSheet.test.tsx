// @vitest-environment happy-dom
// "New to-do" from the Add sheet: the shared form, then "To-do added" with View, which opens the To-dos sheet at the new row.
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useLocation } from 'react-router-dom'

const { create, quiet } = vi.hoisted(() => ({ create: vi.fn(async () => ({ id: 'new-1' })), quiet: () => ({ mutateAsync: async () => undefined, isPending: false }) }))

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useActions', () => ({ useActions: () => ({ data: [] }), useTodoWhoSupport: () => true, useCreateAction: () => ({ mutateAsync: create, isPending: false }), useUpdateAction: quiet }))
vi.mock('../../../lib/queries/useChecklists', () => ({ useCreateChecklistItem: quiet, useUpdateChecklistItem: quiet }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { NewTodoSheet } from './NewTodoSheet'

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

describe('NewTodoSheet', () => {
  it('saves once, says so, and View goes to the new to-do', async () => {
    const onClose = vi.fn()
    renderWithProviders(
      <ToastProvider>
        <NewTodoSheet tripId="t1" isOpen onClose={onClose} />
        <Address />
      </ToastProvider>
    )
    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: 'Pack the boots' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add to-do' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Pack the boots', assigned_to: null, created_by: 'u1' }))
    expect(screen.getByText('To-do added')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    expect(screen.getByTestId('address').textContent).toBe('/t1?open=todo:new-1')
  })

  it('renders nothing while closed', () => {
    renderWithProviders(
      <ToastProvider>
        <NewTodoSheet tripId="t1" isOpen={false} onClose={vi.fn()} />
      </ToastProvider>
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
