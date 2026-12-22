// @vitest-environment happy-dom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Modal } from './ui/Modal'
import { resetModalStackForTests } from './ui/Modal/modalStack'
import { NewVersionBanner } from './NewVersionBanner'

vi.mock('../lib/appVersion', () => ({
  APP_BUILD: 'old',
  fetchDeployedBuild: async () => 'new',
  createVersionWatcher: (d: { onNewer: (b: string) => void }) => ({ checkNow: async () => d.onNewer('new'), onFocus: () => {}, start: () => {}, stop: () => {} }),
}))
vi.mock('../lib/appUpdate', () => ({ applyUpdateAndReload: vi.fn(), checkForServiceWorkerUpdate: vi.fn() }))

afterEach(() => resetModalStackForTests())

describe('NewVersionBanner', () => {
  it('steps aside while a sheet is open and comes back after', async () => {
    function Page() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <NewVersionBanner />
          <button onClick={() => setOpen(true)}>open</button>
          <Modal isOpen={open} onClose={() => setOpen(false)} title="Form">x</Modal>
        </>
      )
    }
    render(<Page />)
    expect(await screen.findByText('A new version is available.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    expect(screen.queryByText('A new version is available.')).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close' })) })
    expect(screen.getByText('A new version is available.')).toBeTruthy()
  })
})
