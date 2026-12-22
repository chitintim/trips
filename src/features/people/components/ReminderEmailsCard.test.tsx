// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReminderEmailsCard } from './ReminderEmailsCard'

const calls: unknown[] = []
const toast = vi.fn()
let emailsOn = true
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      update: (row: unknown) => ({
        eq: (_a: string, trip: string) => ({
          eq: (_b: string, user: string) => ({ select: async () => (calls.push([row, trip, user]), { data: [{ user_id: user }], error: null }) }),
        }),
      }),
    }),
  },
}))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', email_notifications_enabled: emailsOn } }) }))
vi.mock('../../../components/ui', async (original) => ({ ...(await original<object>()), useToast: () => ({ showToast: toast }) }))

beforeEach(() => {
  calls.length = 0
  emailsOn = true
})
afterEach(cleanup)

const draw = (me: { user_id: string; reminders_muted?: boolean }) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReminderEmailsCard tripId="t" me={me} />
    </QueryClientProvider>
  )

describe('ReminderEmailsCard', () => {
  it("turns this trip's reminders off on the person's own row", async () => {
    draw({ user_id: 'me', reminders_muted: false })
    fireEvent.click(screen.getByRole('button', { name: 'Turn off for this trip' }))
    await waitFor(() => expect(calls).toEqual([[{ reminders_muted: true }, 't', 'me']]))
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ type: 'success', message: 'Reminder emails for this trip are off.' }))
  })
  it('offers to turn them back on', () => {
    draw({ user_id: 'me', reminders_muted: true })
    expect(screen.getByRole('button', { name: 'Turn on for this trip' })).toBeTruthy()
  })
  it('says when everything is off in the profile, and shows nothing where the setting does not exist', () => {
    emailsOn = false
    const { container } = draw({ user_id: 'me', reminders_muted: false })
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.textContent).toContain('in your profile')
    cleanup()
    expect(draw({ user_id: 'me' }).container.textContent).toBe('')
  })
})
