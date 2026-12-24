// @vitest-environment happy-dom
/** Review 128 S2, S3, S4, S7, S8: what is read out, once; and what stays readable and operable. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OfflineBanner } from '../layout/OfflineBanner'
import { EmptyState } from './EmptyState'
import { OptionCard } from './OptionCard'
import { Row } from './Row'
import { Skeleton } from './Skeleton'
import { ToastProvider, useToast, type ToastOptions } from './Toast/ToastProvider'

const online = (on: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on })
afterEach(() => {
  cleanup()
  online(true)
})

describe('status regions', () => {
  it('elsewhere the banner draws nothing until it has something to say', () => {
    expect(render(<OfflineBanner />).container.childElementCount).toBe(0)
  })

  it('the offline banner’s region is there before it has anything to say', () => {
    const { container } = render(<OfflineBanner keepRegion />)
    const region = container.firstElementChild!
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(region.textContent).toBe('')
    online(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    expect(screen.getByRole('status')).toBe(region)
    expect(region.textContent).toMatch(/no signal/i)
  })

  it('a message is in one live region, not two', () => {
    let show: (o: ToastOptions) => void = () => {}
    const Grab = () => {
      show = useToast().showToast
      return null
    }
    render(<ToastProvider><Grab /></ToastProvider>)
    const regionsOf = (words: string) => {
      let regions = 0
      for (let n: HTMLElement | null = screen.getByText(words); n; n = n.parentElement) if (n.matches('[aria-live], [role="status"], [role="alert"]')) regions++
      return regions
    }
    // One message at a time: each is looked at as it comes.
    act(() => show({ type: 'error', message: 'Bad' }))
    expect(regionsOf('Bad'), 'Bad').toBe(1)
    expect(screen.getByRole('alert').textContent).toContain('Bad')
    act(() => show({ type: 'success', message: 'Saved' }))
    expect(regionsOf('Saved'), 'Saved').toBe(1)
  })

  it('a loading placeholder has words to be read', () => {
    for (const variant of ['text', 'card', 'list', 'avatar'] as const) {
      const { container, unmount } = render(<Skeleton variant={variant} />)
      expect(container.textContent, variant).toBe('Loading')
      unmount()
    }
  })
})

describe('without signal', () => {
  it('a row that needs it is grey, nothing of it faded', () => {
    online(false)
    render(<Row write title="Record a payment" meta="Needs signal" onClick={() => {}} />)
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    for (let n: HTMLElement | null = screen.getByText('Needs signal'); n; n = n.parentElement) expect(n.className).not.toMatch(/(^| |aria-disabled:)opacity-50/)
    expect(screen.getByText('Record a payment').className).toContain('--text-secondary')
  })
})

describe('a radio group of cards', () => {
  function Group({ arrows }: { arrows?: 'focus' }) {
    const [picked, setPicked] = useState<number | null>(1)
    return (
      <div role="radiogroup" aria-label="How" data-arrows={arrows}>
        {[0, 1, 2].map((i) => (
          <OptionCard key={i} kind="one" title={`Choice ${i}`} selected={picked === i} onClick={() => setPicked(i)} />
        ))}
      </div>
    )
  }
  const radios = () => screen.getAllByRole('radio') as HTMLButtonElement[]

  it('is one Tab stop, and the arrows move and choose', () => {
    render(<Group />)
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1])
    radios()[1].focus()
    fireEvent.keyDown(radios()[1], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(radios()[2])
    expect(radios()[2].getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(radios()[2], { key: 'ArrowRight' })
    expect(document.activeElement).toBe(radios()[0])
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1])
  })

  it('where choosing saves at once, the arrows only move', () => {
    render(<Group arrows="focus" />)
    radios()[1].focus()
    fireEvent.keyDown(radios()[1], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(radios()[0])
    expect(radios()[1].getAttribute('aria-checked')).toBe('true')
  })
})

it('an empty state can be the second level of heading', () => {
  render(<MemoryRouter><EmptyState title="Nothing planned yet." headingLevel={2} /></MemoryRouter>)
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Nothing planned yet.')
  vi.restoreAllMocks()
})
