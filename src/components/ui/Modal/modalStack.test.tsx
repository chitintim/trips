// @vitest-environment happy-dom
import { useEffect, useState } from 'react'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Modal } from './Modal'
import { resetModalStackForTests } from './modalStack'

const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const back = async () => {
  act(() => window.history.back())
  await settle(150)
}

beforeEach(() => {
  window.history.replaceState(null, '', '/dash')
  window.history.pushState(null, '', '/trip1')
})
afterEach(() => resetModalStackForTests())

describe('modalStack: closing and navigating', () => {
  it('a link that closes the sheet and navigates from an effect keeps the new address, and Back skips the dead entry', async () => {
    function LinkCard() {
      const [open, setOpen] = useState(true)
      const [target, setTarget] = useState<string | null>(null)
      useEffect(() => {
        if (target) window.history.pushState(null, '', target)
      }, [target])
      return (
        <Modal isOpen={open} onClose={() => setOpen(false)} title="Chat">
          <button onClick={() => { setOpen(false); setTarget('/trip1/money') }}>go</button>
        </Modal>
      )
    }
    render(<LinkCard />)
    await settle()
    // A real browser would let this back() undo the navigation (happy-dom does not), so it must not be asked for at all.
    const backSpy = vi.spyOn(window.history, 'back')
    fireEvent.click(screen.getByText('go'))
    await settle(100)
    expect(backSpy).not.toHaveBeenCalled()
    backSpy.mockRestore()
    expect(window.location.pathname).toBe('/trip1/money')
    await back()
    expect(window.location.pathname).toBe('/trip1')
    expect(window.history.state?.__sheet).toBeUndefined()
  })

  it('two sheets closed at once leave no dead Back press', async () => {
    function Both() {
      const [open, setOpen] = useState(true)
      const [confirm, setConfirm] = useState(false)
      return (
        <>
          <Modal isOpen={open} onClose={() => setConfirm(true)} title="Form">
            <button onClick={() => setConfirm(true)}>cancel</button>
          </Modal>
          <Modal isOpen={confirm} onClose={() => setConfirm(false)} title="Discard?">
            <button onClick={() => { setConfirm(false); setOpen(false) }}>discard</button>
          </Modal>
        </>
      )
    }
    render(<Both />)
    await settle()
    fireEvent.click(screen.getByText('cancel'))
    await settle()
    fireEvent.click(screen.getByText('discard'))
    await settle(150)
    expect(window.location.pathname).toBe('/trip1')
    expect(window.history.state?.__sheet).toBeUndefined()
    await back()
    expect(window.location.pathname).toBe('/dash')
  })

  it('Back on a form that asks "discard?" keeps the entries in order: keep editing, then close, leaves one press to leave', async () => {
    function Guarded() {
      const [open, setOpen] = useState(true)
      const [confirm, setConfirm] = useState(false)
      return (
        <>
          <Modal isOpen={open} onClose={() => setConfirm(true)} title="Form">
            <button onClick={() => setOpen(false)}>saved</button>
          </Modal>
          <Modal isOpen={confirm} onClose={() => setConfirm(false)} title="Discard?">
            <button onClick={() => setConfirm(false)}>keep</button>
          </Modal>
        </>
      )
    }
    render(<Guarded />)
    await settle()
    await back()
    fireEvent.click(screen.getByText('keep'))
    await settle(150)
    fireEvent.click(screen.getByText('saved'))
    await settle(150)
    expect(window.history.state?.__sheet).toBeUndefined()
    await back()
    expect(window.location.pathname).toBe('/dash')
  })
})

describe('modalStack: a skeleton sheet replaced by the real one', () => {
  it('the sheet takes over the entry, so the history does not move and one Back closes it', async () => {
    function Later() {
      const [ready, setReady] = useState(false)
      const [open, setOpen] = useState(true)
      return (
        <>
          {!ready && open && (
            <Modal isOpen placeholder onClose={() => setOpen(false)} title="Search">
              <button onClick={() => setReady(true)}>arrive</button>
            </Modal>
          )}
          {ready && (
            <Modal isOpen={open} onClose={() => setOpen(false)} title="Search">results</Modal>
          )}
        </>
      )
    }
    render(<Later />)
    await settle()
    const backSpy = vi.spyOn(window.history, 'back')
    fireEvent.click(screen.getByText('arrive'))
    await settle(100)
    expect(backSpy).not.toHaveBeenCalled()
    backSpy.mockRestore()
    expect(window.history.state?.__sheet).toBeDefined()
    await back()
    expect(screen.queryByText('results')).toBeNull()
    expect(window.location.pathname).toBe('/trip1')
    await back()
    expect(window.location.pathname).toBe('/dash')
  })
})
