// @vitest-environment happy-dom
// An organiser writes down somebody's reply (drawn only where the database can take it: the browser suite covers "nothing is drawn").
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ReplyForSheet } from './ReplyForSheet'

const setReply = vi.fn()
const priya = (status: string) => ({ user_id: 'u2', confirmation_status: status, confirmation_note: null, user: { full_name: 'Priya Raman' } }) as never
const view = (status: string) => (
  <ToastProvider>
    <ReplyForSheet tripId="t1" person={priya(status)} setReply={setReply} onClose={() => {}} />
  </ToastProvider>
)

beforeEach(() => setReply.mockReset())

describe('ReplyForSheet', () => {
  it('says they will see it, and a full trip says they are on the waitlist', async () => {
    setReply.mockResolvedValue('waitlist')
    renderWithProviders(view('pending'))
    expect(screen.getByText("They'll see that you put this in, and can change it.")).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /^Going/ }))
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: 'Told me at dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save reply' }))
    await waitFor(() => expect(screen.getByText('The trip is full, so Priya is on the waitlist.')).toBeTruthy())
    expect(setReply).toHaveBeenCalledWith('u2', 'confirmed', 'Told me at dinner')
  })

  it('tells the organiser when the reply changes while the sheet is open, and writes nothing by itself', () => {
    const { rerender } = renderWithProviders(view('pending'))
    fireEvent.click(screen.getByRole('radio', { name: /^Going/ }))
    rerender(view('declined'))
    expect(screen.getByRole('status').textContent).toContain("Priya's reply changed while you had this open. It now says Not going.")
    fireEvent.click(screen.getByRole('button', { name: 'Save reply' }))
    expect(setReply).not.toHaveBeenCalled()
  })
})
