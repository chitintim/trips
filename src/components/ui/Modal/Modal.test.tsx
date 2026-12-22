// @vitest-environment happy-dom
import { useState } from 'react'
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Modal } from './Modal'
import { networkStatus } from '../../../lib/errors/networkStatus'
import { SheetKeyScope } from './SheetKeyScope'
import { resetModalStackForTests, openModalCount } from './modalStack'

/** Lets the history settle (a `history.back()` reports its pop a moment later). */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)) })

function Stack() {
  const [outer, setOuter] = useState(false)
  const [inner, setInner] = useState(false)
  return (
    <div id="root">
      <main>
        <button onClick={() => setOuter(true)}>open outer</button>
      </main>
      <Modal isOpen={outer} onClose={() => setOuter(false)} title="Outer sheet">
        <button onClick={() => setInner(true)}>open inner</button>
        <input aria-label="outer field" />
      </Modal>
      <Modal isOpen={inner} onClose={() => setInner(false)} title="Inner sheet">
        <input aria-label="inner field" />
      </Modal>
    </div>
  )
}

beforeEach(() => {
  window.history.replaceState(null, '', '/trip1/money')
})

afterEach(() => {
  resetModalStackForTests()
  document.body.style.overflow = ''
})

describe('Modal: history (Back closes the sheet, not the page)', () => {
  it('opening a sheet adds one history entry, Back closes it and stays on the page', async () => {
    render(<Stack />)
    const before = window.history.length
    fireEvent.click(screen.getByText('open outer'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(window.history.length).toBe(before + 1)
    expect(window.location.pathname).toBe('/trip1/money')

    act(() => {
      window.history.back()
    })
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.pathname).toBe('/trip1/money')
  })

  it('closing from the UI removes its history entry again (no stray entry to Back through)', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    await settle()
    const depth = window.history.length
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    // history.length never shrinks, but the position moved back to the page's own entry
    expect(window.history.length).toBe(depth)
    expect(window.history.state?.__sheet).toBeUndefined()
  })

  it('two stacked sheets: Back closes the inner one first, then the outer one', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    await settle()
    fireEvent.click(screen.getByText('open inner'))
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(2)

    act(() => window.history.back())
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByText('Outer sheet')).toBeTruthy()

    act(() => window.history.back())
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a named sheet writes ?sheet=<key> and keeps the rest of the address', async () => {
    window.history.replaceState(null, '', '/trip1?x=1')
    render(
      <SheetKeyScope sheetKey="todos">
        <Modal isOpen onClose={() => {}} title="To-dos">
          hi
        </Modal>
      </SheetKeyScope>
    )
    await settle()
    expect(window.location.search).toContain('sheet=todos')
    expect(window.location.search).toContain('x=1')
  })

  it('a sheet that stays open on Back (for example "discard changes?") gets its history entry back', async () => {
    function Guarded() {
      return (
        <Modal isOpen onClose={() => {}} title="Guarded">
          form
        </Modal>
      )
    }
    render(<Guarded />)
    await settle()
    const at = window.history.state?.__sheet
    expect(at).toBeTruthy()
    act(() => window.history.back())
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150))
    })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(window.history.state?.__sheet).toBeTruthy()
  })

  it('a sheet closed and another opened in the same moment keeps exactly one entry', async () => {
    function Swap() {
      const [which, setWhich] = useState<'a' | 'b' | null>('a')
      return (
        <>
          <Modal isOpen={which === 'a'} onClose={() => setWhich(null)} title="A">
            <button onClick={() => setWhich('b')}>to b</button>
          </Modal>
          <Modal isOpen={which === 'b'} onClose={() => setWhich(null)} title="B">
            b
          </Modal>
        </>
      )
    }
    render(<Swap />)
    await settle()
    fireEvent.click(screen.getByText('to b'))
    await settle()
    expect(screen.getByText('B')).toBeTruthy()
    act(() => window.history.back())
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.pathname).toBe('/trip1/money')
  })
})

describe('Modal: stacking', () => {
  it('gives every open sheet its own title id', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    fireEvent.click(screen.getByText('open inner'))
    const dialogs = screen.getAllByRole('dialog')
    const ids = dialogs.map((d) => d.getAttribute('aria-labelledby'))
    expect(new Set(ids).size).toBe(2)
    for (const d of dialogs) {
      const id = d.getAttribute('aria-labelledby') as string
      expect(document.getElementById(id)?.textContent).toBeTruthy()
    }
  })

  it('Escape closes only the top sheet', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    fireEvent.click(screen.getByText('open inner'))
    await settle()
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByText('Outer sheet')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the page locked until the last sheet closes', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    fireEvent.click(screen.getByText('open inner'))
    expect(document.body.style.overflow).toBe('hidden')
    expect(openModalCount()).toBe(2)
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(openModalCount()).toBe(1)
    expect(document.body.style.overflow).toBe('hidden')
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(document.body.style.overflow).toBe('')
  })

  it('makes the page and the sheets underneath inert, and only the top sheet live', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    fireEvent.click(screen.getByText('open inner'))
    const [outerRoot, innerRoot] = screen.getAllByRole('dialog')
    expect(document.getElementById('root')?.hasAttribute('inert')).toBe(true)
    expect(outerRoot.hasAttribute('inert')).toBe(true)
    expect(innerRoot.hasAttribute('inert')).toBe(false)
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(screen.getByRole('dialog').hasAttribute('inert')).toBe(false)
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(document.getElementById('root')?.hasAttribute('inert')).toBe(false)
  })

  it('a sheet that ignores Escape (closeOnEscape off) is not bypassed: nothing underneath closes', async () => {
    render(
      <>
        <Modal isOpen onClose={() => {}} title="Under">
          x
        </Modal>
        <Modal isOpen onClose={() => {}} title="Top" closeOnEscape={false}>
          y
        </Modal>
      </>
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
  })
})

describe('Modal: focus', () => {
  it('moves focus to the title on open and back to the opener on close', async () => {
    render(<Stack />)
    const opener = screen.getByText('open outer')
    opener.focus()
    fireEvent.click(opener)
    await settle()
    expect(document.activeElement?.textContent).toBe('Outer sheet')
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(document.activeElement).toBe(opener)
  })

  it('does not steal focus from a field that already took it', async () => {
    function AutoFocused() {
      return (
        <Modal isOpen onClose={() => {}} title="Form">
          <input aria-label="name" autoFocus />
        </Modal>
      )
    }
    render(<AutoFocused />)
    await settle()
    expect(document.activeElement).toBe(screen.getByLabelText('name'))
  })

  it('returns focus to the trip main area when the opener is gone', async () => {
    function Gone() {
      const [open, setOpen] = useState(false)
      const [showOpener, setShowOpener] = useState(true)
      return (
        <main>
          {showOpener && (
            <button
              onClick={() => {
                setOpen(true)
              }}
            >
              opener
            </button>
          )}
          <Modal isOpen={open} onClose={() => setOpen(false)} title="T">
            <button
              onClick={() => {
                setShowOpener(false)
                setOpen(false)
              }}
            >
              remove and close
            </button>
          </Modal>
        </main>
      )
    }
    render(<Gone />)
    const opener = screen.getByText('opener')
    opener.focus()
    fireEvent.click(opener)
    await settle()
    fireEvent.click(screen.getByText('remove and close'))
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('main')))
  })

  it('keeps Tab inside the top sheet', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    await settle()
    const field = screen.getByLabelText('outer field')
    const close = screen.getByRole('button', { name: 'Close' })
    field.focus()
    // last focusable is the "outer field"; Tab wraps to the first (Close)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(field)
  })
})

describe('Modal: shape', () => {
  it('has a 44 px Close button labelled "Close" and renders the footer outside the scrolling area', () => {
    render(
      <Modal isOpen onClose={() => {}} title="With footer" footer={<button>Save</button>}>
        body
      </Modal>
    )
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close.className).toContain('h-11')
    expect(close.className).toContain('w-11')
    const save = screen.getByText('Save')
    const body = screen.getByText('body')
    expect(body.contains(save)).toBe(false)
  })

  it('swipe down on the handle by 80 px or more closes it', () => {
    let closed = 0
    render(
      <Modal isOpen onClose={() => closed++} title="Swipe">
        x
      </Modal>
    )
    const handle = document.querySelector('.touch-none') as HTMLElement
    fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientY: 140, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientY: 150, pointerId: 1 })
    expect(closed).toBe(0)
    fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientY: 200, pointerId: 1 })
    expect(closed).toBe(1)
  })
})

describe('Modal: the connection banner is usable inside the sheet', () => {
  afterEach(() => act(() => networkStatus.reset()))

  it('"Sign in again" is in the open sheet, not behind it', async () => {
    render(<Stack />)
    fireEvent.click(screen.getByText('open outer'))
    await settle()
    act(() => networkStatus.setSessionEnded(true))
    const link = screen.getByRole('link', { name: 'Sign in again' })
    expect(screen.getByRole('dialog').contains(link)).toBe(true)
    expect(link.closest('[inert]')).toBeNull()
  })
})
