// @vitest-environment happy-dom
// Nothing asks anyone to install the app: not on the dashboard, not on a trip, on any platform. The real app shell
// is mounted; the screens and the signed-in parts are stubbed.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

vi.mock('./components/ProtectedRoute', () => ({ ProtectedRoute: ({ children }: { children: ReactNode }) => children }))
vi.mock('./components/AuthCallback', () => ({ AuthCallback: () => null }))
vi.mock('./components/NewVersionBanner', () => ({ NewVersionBanner: () => null }))
vi.mock('./features/announcements', () => ({ AnnouncementGate: () => null }))
vi.mock('./features/auth/routes', () => ({ authRoutes: null }))
vi.mock('./pages/Dashboard', () => ({ Dashboard: () => <div>Dashboard screen</div> }))
vi.mock('./pages/TripDetail', () => ({ TripDetail: () => <div>Trip screen</div> }))

import App from './App'
import { HomeScreenHelp } from './components/HomeScreenHelp'
import { blockInstallBanner } from './lib/blockInstallBanner'

const AGENTS = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
}

afterEach(() => vi.restoreAllMocks())

describe('no install prompt', () => {
  blockInstallBanner()

  for (const [device, agent] of Object.entries(AGENTS)) {
    for (const [path, shown] of [['/', 'Dashboard screen'], ['/00000000-0000-4000-8000-000000000001', 'Trip screen']]) {
      it(`${device}, ${path}: nothing asks to install, even after beforeinstallprompt`, async () => {
        vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(agent)
        window.history.replaceState(null, '', path)
        render(<App />)
        await screen.findByText(shown)
        const event = new Event('beforeinstallprompt', { cancelable: true })
        act(() => void window.dispatchEvent(event))
        // Cancelled, so the browser does not show its own bar either.
        expect(event.defaultPrevented).toBe(true)
        expect(document.body.textContent).not.toMatch(/install|home screen/i)
      })
    }
  }

  it('the how-to opens only when asked', () => {
    render(<HomeScreenHelp />)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add Trips to your Home Screen' }))
    expect(screen.getByRole('dialog', { name: 'Add Trips to your Home Screen' })).toBeTruthy()
  })
})
