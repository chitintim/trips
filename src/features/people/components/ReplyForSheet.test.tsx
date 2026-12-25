// @vitest-environment happy-dom
// An organiser writes down somebody's reply (drawn only where the database can take it: the browser suite covers "nothing is drawn").
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { ReplyForSheet } from './ReplyForSheet'

const setReply = vi.fn()
// as an organiser left it: a reply of the person's own cannot be written over (lib/ownAnswer)
const priya = (status: string) => ({ user_id: 'u2', reply_set_by: 'u1', confirmation_status: status, confirmation_note: null, user: { full_name: 'Priya Raman' } }) as never
const view = (status: string) => (
  <ToastProvider>
    <ReplyForSheet tripId="t1" person={priya(status)} setReply={setReply} onClose={() => {}} />
  </ToastProvider>
)

beforeEach(() => {
  setReply.mockReset()
})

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

  it.each([
    ['they_said_no', 'They said they are not going themselves. Ask them to change it.', 'Priya answered "Not going", so only they can change it.'],
    ['they_said_yes', 'They said they are going themselves. Only they can change that.'],
    ['trip_over', 'This trip is over'],
    ['they_answered', 'They have answered this themselves before. Ask them to answer again.', 'They have answered for themselves, so only they can change it.'],
    ['replies_off', 'Replies are not switched on for this trip'],
    ['archived', "This trip is archived, so it can't be changed. An organiser can unarchive it from the trip menu."],
  ])('%s is said in the sheet and the choice is taken back', async (hint, message, shown = message) => {
    setReply.mockImplementation(async () => {
      throw Object.assign(new Error(message), { hint })
    })
    renderWithProviders(view('declined'))
    fireEvent.click(screen.getByRole('radio', { name: /^Going/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save reply' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(shown.replace(/\.?$/, '.')))
    expect(screen.getByRole('radio', { name: /^Going/ }).getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText("Couldn't save their reply")).toBeNull()
  })

  it('says that writing it down is not joining, only for somebody who has not joined', () => {
    const line = "This doesn't count as joining. Send them the trip link as well."
    renderWithProviders(
      <ToastProvider>
        <ReplyForSheet tripId="t1" person={priya('pending')} notJoined setReply={setReply} onClose={() => {}} />
      </ToastProvider>
    )
    expect(screen.getByText(line)).toBeTruthy()
  })
})
