// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../../components/ui'
import { SignOutRow } from './SignOutRow'

const kept = vi.hoisted(() => ({ n: 0 }))
vi.mock('../../expenses/lib/keptExpenses', () => ({ useKeptExpenseCount: () => kept.n }))
vi.mock('../../../lib/signOut', () => ({ signOutAndLeave: vi.fn(async () => ({ error: null })) }))

const open = () => {
  render(
    <ToastProvider>
      <SignOutRow />
    </ToastProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
}
afterEach(cleanup)

describe('signing out', () => {
  it('asks as before when nothing is kept on the phone', () => {
    kept.n = 0
    open()
    expect(screen.getByText("You'll need to sign in again to get back to your trips.")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy()
  })

  it.each([
    [2, "2 expenses on this phone haven't been added. Signing out deletes them."],
    [1, "1 expense on this phone hasn't been added. Signing out deletes it."],
  ])('with %i kept, says what goes', (n, words) => {
    kept.n = n
    open()
    expect(screen.getByText(words)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stay signed in' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign out anyway' })).toBeTruthy()
  })
})
