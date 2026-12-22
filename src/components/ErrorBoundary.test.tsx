// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/reportError', () => ({ reportError: vi.fn() }))
import { reportError } from '../lib/reportError'
import { ErrorBoundary } from './ErrorBoundary'

function Boom({ message }: { message: string }): never {
  throw new Error(message)
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

describe('ErrorBoundary', () => {
  it('shows plain words, never the raw error, and reports the raw error with its context', () => {
    render(<ErrorBoundary label="Expenses"><Boom message="Cannot read properties of undefined (reading 'map')" /></ErrorBoundary>)
    expect(screen.getByText(/something went wrong showing expenses/i)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Cannot read properties|undefined/)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Cannot read properties') }), 'error-boundary')
  })

  it('words a data failure that reached it (offline) as that failure', () => {
    render(<ErrorBoundary><Boom message="Failed to fetch" /></ErrorBoundary>)
    expect(document.body.textContent).toMatch(/couldn't reach the server/i)
    expect(document.body.textContent).not.toMatch(/Failed to fetch/)
  })

  it('a deploy that retired a file says to reload', () => {
    render(<ErrorBoundary><Boom message="Failed to fetch dynamically imported module: /assets/Plan-abc.js" /></ErrorBoundary>)
    expect(screen.getByText(/new version/i)).toBeTruthy()
  })

  it('Try again remounts the children', () => {
    let fail = true
    function Maybe() {
      if (fail) throw new Error('x y z')
      return <p>fine now</p>
    }
    render(<ErrorBoundary><Maybe /></ErrorBoundary>)
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('fine now')).toBeTruthy()
  })
})
