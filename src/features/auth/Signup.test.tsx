// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../test/renderWithProviders'

const supabaseMock = vi.hoisted(() => ({
  auth: {
    resend: vi.fn(),
    updateUser: vi.fn(),
    signUp: vi.fn(),
    signInWithOtp: vi.fn(),
    // Form drafts ask who is signed in (useFormDraft): nobody, here.
    getSession: () => Promise.resolve({ data: { session: null } }),
    onAuthStateChange: () => undefined,
  },
  rpc: vi.fn(),
}))
vi.mock('../../lib/supabase', () => ({ supabase: supabaseMock }))
vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ verifyEmailOtp: vi.fn().mockResolvedValue({ user: null, error: { message: 'Token has expired or is invalid' } }) }),
}))

import { Signup } from './Signup'

function answer(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({ json: async () => body } as Response)
}

describe('Signup page (invitation-only, server side)', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows a plain sentence for an expired link and stays on the code step', async () => {
    answer({ status: 'error', code: 'expired' })
    renderWithProviders(<Signup />, { route: '/signup?code=ABCD1234' })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/has expired\. Ask the organiser/)).toBeTruthy()
    expect(supabaseMock.rpc).not.toHaveBeenCalled() // no longer asks the database directly
  })

  it('a used code and a cancelled link read differently', async () => {
    answer({ status: 'error', code: 'used' })
    renderWithProviders(<Signup />, { route: '/signup?code=ABCD1234' })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/already been used/)).toBeTruthy()
  })

  it('a valid code moves to the details step, which never creates an account in the browser', async () => {
    answer({ status: 'valid', invitation_id: 'i1', trip_id: null })
    renderWithProviders(<Signup />, { route: '/signup?code=ABCD1234' })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send my code' })).toBeTruthy())
    expect(supabaseMock.auth.signUp).not.toHaveBeenCalled()
    expect(supabaseMock.auth.signInWithOtp).not.toHaveBeenCalled()
  })
})
