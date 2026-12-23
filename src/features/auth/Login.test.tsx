// @vitest-environment happy-dom
// Sign-in failures for an account whose email was never confirmed (open sign-up is off in Supabase Auth) say what to do in plain words.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

const auth = vi.hoisted(() => ({ signIn: vi.fn(), requestEmailOtp: vi.fn(), verifyEmailOtp: vi.fn() }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }))

import { renderWithProviders } from '../../test/renderWithProviders'
import { Login } from './Login'
import { markJustSignedOut, readJustSignedOut } from './lib/justSignedOut'

const submitPassword = () => {
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'sam@example.com' } })
  fireEvent.change(screen.getByLabelText(/^Password/, { selector: 'input' }), { target: { value: 'pw-123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}
const requestCode = () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Email me a code' }))
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'sam@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
}

describe('Login: unconfirmed and unknown accounts', () => {
  beforeEach(() => vi.resetAllMocks())

  it('password sign-in on an unconfirmed email points to Forgot password', async () => {
    auth.signIn.mockResolvedValue({ error: { message: 'Email not confirmed', code: 'email_not_confirmed' } })
    renderWithProviders(<Login />, { route: '/login' })
    submitPassword()
    expect(await screen.findByText(/hasn't been confirmed yet. Use "Forgot password\?"/)).toBeTruthy()
  })

  it('a code request refused for an unconfirmed account says the same', async () => {
    auth.requestEmailOtp.mockResolvedValue({ error: { message: 'Signups not allowed for this instance', code: 'signup_disabled' } })
    renderWithProviders(<Login />, { route: '/login' })
    requestCode()
    expect(await screen.findByText(/hasn't been confirmed yet/)).toBeTruthy()
  })

  it('a code request for an address with no account says so', async () => {
    auth.requestEmailOtp.mockResolvedValue({ error: { message: 'Signups not allowed for otp', code: 'otp_disabled' } })
    renderWithProviders(<Login />, { route: '/login' })
    requestCode()
    expect(await screen.findByText(/couldn't find an account/)).toBeTruthy()
  })

  it('other errors are shown as they are', async () => {
    auth.signIn.mockResolvedValue({ error: { message: 'Invalid login credentials' } })
    renderWithProviders(<Login />, { route: '/login' })
    submitPassword()
    expect(await screen.findByText('Invalid login credentials')).toBeTruthy()
  })
})

describe('Login: just after signing out', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    sessionStorage.clear()
  })

  it('says "Sign in", not "Welcome back", until the person has signed in again', async () => {
    markJustSignedOut()
    auth.signIn.mockResolvedValue({ error: null })
    renderWithProviders(<Login />, { route: '/login' })
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.queryByText('Welcome back')).toBeNull()
    submitPassword()
    await waitFor(() => expect(readJustSignedOut()).toBe(false))
  })

  it('greets somebody who did not', () => {
    renderWithProviders(<Login />, { route: '/login' })
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeTruthy()
  })
})
