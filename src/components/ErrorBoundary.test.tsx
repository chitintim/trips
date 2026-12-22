// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/reportError', () => ({ reportError: vi.fn() }))
import { reportError } from '../lib/reportError'
import { ErrorBoundary } from './ErrorBoundary'

function Boom({ message }: { message: string }): never {
  throw new Error(message)
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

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

  const CHUNK = 'Failed to fetch dynamically imported module: /assets/Plan-abc.js'
  const server = (up: boolean) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    if (!up) throw new TypeError('Failed to fetch')
    return new Response('')
  })

  it('a deploy that retired a file says to reload', async () => {
    const probe = server(true)
    render(<ErrorBoundary><Boom message={CHUNK} /></ErrorBoundary>)
    await waitFor(() => expect(probe).toHaveBeenCalled())
    expect(screen.getByText(/new version/i)).toBeTruthy()
  })

  it('with no connection it says so, does not reload on "Try again", and reloads once the server answers', async () => {
    const reload = vi.fn()
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    const probe = server(false)
    render(<ErrorBoundary><Boom message={CHUNK} /></ErrorBoundary>)
    expect(await screen.findByText("You're offline")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(probe).toHaveBeenCalledTimes(2))
    expect(reload).not.toHaveBeenCalled()
    probe.mockImplementation(async () => new Response(''))
    fireEvent(window, new Event('online'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  it('leaving the address clears the fallback', () => {
    const { rerender } = render(<ErrorBoundary resetKey="/a"><Boom message="x" /></ErrorBoundary>)
    rerender(<ErrorBoundary resetKey="/b"><p>next screen</p></ErrorBoundary>)
    expect(screen.getByText('next screen')).toBeTruthy()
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
