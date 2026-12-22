// @vitest-environment happy-dom
import { useState } from 'react'
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Modal } from './Modal'
import { noteStaleSheetEntry, resetModalStackForTests, sheetHistoryDepth } from './modalStack'

const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const back = async () => {
  act(() => window.history.back())
  await settle(150)
}

beforeEach(() => {
  window.history.replaceState({ idx: 0 }, '', '/dash')
  window.history.pushState({ idx: 1 }, '', '/trip1')
})
afterEach(() => resetModalStackForTests())

/** What the history looks like after a refresh with a sheet open. */
function refreshedWithSheet() {
  window.history.pushState({ idx: 1, __sheet: 'old:r1' }, '', '/trip1?sheet=recap')
  window.history.replaceState(window.history.state, '', '/trip1')
  noteStaleSheetEntry()
}

describe('modalStack after a refresh', () => {
  it('one Back leaves the page: the left-over sheet entry is not a dead press', async () => {
    refreshedWithSheet()
    expect(sheetHistoryDepth(1)).toBe(1)
    await back()
    expect(window.location.pathname).toBe('/dash')
  })

  it('a sheet reopened after the refresh takes the entry over', async () => {
    refreshedWithSheet()
    function Reopened() {
      const [open, setOpen] = useState(true)
      return <Modal isOpen={open} onClose={() => setOpen(false)} title="Recap" historyKey="recap">x</Modal>
    }
    render(<Reopened />)
    await settle()
    expect(sheetHistoryDepth(1)).toBe(1)
    await back()
    expect(screen.queryByText('Recap')).toBeNull()
    expect(window.location.pathname).toBe('/trip1')
    await back()
    expect(window.location.pathname).toBe('/dash')
  })
})

describe('modalStack: header Back after navigating from a sheet', () => {
  it('counts the entry the navigation buried', async () => {
    function Sheet() {
      const [open, setOpen] = useState(true)
      return (
        <Modal isOpen={open} onClose={() => setOpen(false)} title="Chat">
          <button onClick={() => { window.history.pushState({ idx: 2 }, '', '/trip1/money'); setOpen(false) }}>go</button>
        </Modal>
      )
    }
    render(<Sheet />)
    await settle()
    fireEvent.click(screen.getByText('go'))
    await settle(100)
    // arrival 1, now 2, one buried sheet entry: 3 steps back reach the dashboard.
    expect(sheetHistoryDepth(1)).toBe(1)
    act(() => window.history.go(-3))
    await settle(150)
    expect(window.location.pathname).toBe('/dash')
    expect(sheetHistoryDepth(0)).toBe(0)
  })
})
