// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OfflineBanner } from './OfflineBanner'
import { bannerMessage } from './bannerMessage'
import { networkStatus } from '../../lib/errors/networkStatus'

beforeEach(() => networkStatus.reset())
afterEach(() => networkStatus.reset())

describe('bannerMessage', () => {
  it('is honest: nothing is queued, so it does not promise a sync', () => {
    const t = bannerMessage({ offline: true, sessionEnded: false, slow: 0 })!
    expect(t).toBe("You're offline, so saving will fail until you're back.")
    expect(t).not.toMatch(/sync/i)
  })
  it('puts offline first, then the ended sign-in, then slow, else nothing', () => {
    expect(bannerMessage({ offline: true, sessionEnded: true, slow: 2 })).toMatch(/offline/)
    expect(bannerMessage({ offline: false, sessionEnded: true, slow: 2 })).toMatch(/sign-in has ended/i)
    expect(bannerMessage({ offline: false, sessionEnded: false, slow: 1 })).toMatch(/still trying/i)
    expect(bannerMessage({ offline: false, sessionEnded: false, slow: 0 })).toBeNull()
  })
})

describe('OfflineBanner', () => {
  it('renders nothing when all is well, and shows "still trying" then clears', () => {
    render(<OfflineBanner />)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => networkStatus.slowStarted())
    expect(screen.getByRole('status').textContent).toMatch(/still trying/i)
    act(() => networkStatus.slowEnded())
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('when the sign-in has ended, keeps the screen and offers a way back in a new tab', () => {
    render(<OfflineBanner />)
    act(() => networkStatus.setSessionEnded(true))
    expect(screen.getByRole('status').textContent).toMatch(/still here/i)
    const link = screen.getByRole('link', { name: 'Sign in again' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('href')).toMatch(/login$/)
  })
  it('goes offline and online with the browser', () => {
    render(<OfflineBanner />)
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(screen.getByRole('status').textContent).toMatch(/offline/i)
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(screen.queryByRole('status')).toBeNull()
  })
})
