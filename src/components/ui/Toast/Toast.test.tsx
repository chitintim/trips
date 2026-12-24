// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider, useToast, type ToastOptions } from './ToastProvider'
import { ERROR_TOAST_DURATION_MS, TOAST_DURATION_MS, toastDuration, toastWords } from './toastWords'

let show!: (o: ToastOptions) => void
function Grab() {
  show = useToast().showToast
  return null
}
function mount() {
  return render(<ToastProvider><Grab /></ToastProvider>)
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => vi.useRealTimers())

describe('toastWords: technical text never reaches the screen', () => {
  it.each([
    ['Failed to save expense', 'Failed to fetch', /couldn't reach the server/i],
    ['Failed to save expense', 'new row violates row-level security policy for table "expenses"', /permission/i],
    ['Failed to add', 'duplicate key value violates unique constraint "x_pkey"', /already exists/i],
    ['Could not load', 'JWT expired', /sign-in has run out/i],
    ['Could not load', 'TypeError: Cannot read properties of undefined', /couldn't do that/i],
  ])('%s + %s', (message, description, words) => {
    const w = toastWords({ type: 'error', message, description })
    expect(w.message).toBe(message)
    expect(w.description).toMatch(words)
  })
  it('replaces a technical message when there is no description', () => {
    const w = toastWords({ type: 'error', message: 'Failed to fetch' })
    expect(w.message).toMatch(/couldn't reach the server/i)
    expect(w.description).toMatch(/try again/i)
  })
  it('leaves plain words, and every other kind of toast, exactly as written', () => {
    expect(toastWords({ type: 'error', message: 'Could not save', description: 'Enter an amount first.' })).toEqual({ message: 'Could not save', description: 'Enter an amount first.' })
    expect(toastWords({ type: 'success', message: 'Saved', description: 'Failed to fetch' })).toEqual({ message: 'Saved', description: 'Failed to fetch' })
  })
  it('errors last longer than the rest, unless a screen says otherwise', () => {
    expect(toastDuration({ type: 'error', message: 'x' })).toBe(ERROR_TOAST_DURATION_MS)
    expect(toastDuration({ type: 'success', message: 'x' })).toBe(TOAST_DURATION_MS)
    expect(toastDuration({ type: 'error', message: 'x', duration: 1234 })).toBe(1234)
    expect(ERROR_TOAST_DURATION_MS).toBe(10_000)
  })
})

describe('ToastProvider', () => {
  it('shows plain words for an error whose description was raw', () => {
    mount()
    act(() => show({ type: 'error', message: 'Failed to save', description: 'Failed to fetch' }))
    expect(screen.getByRole('alert').textContent).toMatch(/couldn't reach the server/i)
    expect(screen.getByRole('alert').textContent).not.toMatch(/Failed to fetch/)
  })

  it('uses role=alert for errors, and one polite region for the rest', () => {
    mount()
    act(() => show({ type: 'error', message: 'Bad' }))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    const region = document.querySelector('[aria-live="polite"]')!
    expect(region.textContent).not.toContain('Bad')
    act(() => show({ type: 'success', message: 'Saved' }))
    expect(region.textContent).toContain('Saved')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows one at a time: a new one replaces the old, and the same words again restart its time without stacking', () => {
    mount()
    act(() => show({ type: 'success', message: 'Saved' }))
    act(() => { vi.advanceTimersByTime(4_000) })
    act(() => show({ type: 'success', message: 'Saved' }))
    expect(screen.getAllByText('Saved')).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(4_000) })
    expect(screen.getAllByText('Saved')).toHaveLength(1)
    act(() => show({ type: 'error', message: 'Bad' }))
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('an error stays 10 s, a success 5 s', () => {
    mount()
    act(() => show({ type: 'success', message: 'Saved' }))
    act(() => { vi.advanceTimersByTime(5_001) })
    expect(screen.queryByText('Saved')).toBeNull()
    act(() => show({ type: 'error', message: 'Bad' }))
    act(() => { vi.advanceTimersByTime(5_001) })
    expect(screen.getByText('Bad')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(screen.queryByText('Bad')).toBeNull()
  })

  it('a message that stays until read is not swept away by a passing one, which shows once it is closed', () => {
    mount()
    act(() => show({ type: 'warning', message: 'Check what people owe', duration: 0 }))
    act(() => show({ type: 'success', message: 'Expense updated' }))
    expect(screen.getByText('Check what people owe')).toBeTruthy()
    expect(screen.queryByText('Expense updated')).toBeNull()
    fireEvent.click(screen.getByLabelText('Dismiss notification'))
    expect(screen.queryByText('Check what people owe')).toBeNull()
    expect(screen.getByText('Expense updated')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(5_001) })
    expect(screen.queryByText('Expense updated')).toBeNull()
  })

  it('one that offers something to do is not swept away by a passing one; a failure takes its place at once', () => {
    mount()
    act(() => show({ type: 'success', message: 'Deleted', action: { label: 'Tell the group', onClick: () => {} } }))
    act(() => show({ type: 'info', message: 'That item was removed' }))
    expect(screen.getByRole('button', { name: 'Tell the group' })).toBeTruthy()
    expect(screen.queryByText('That item was removed')).toBeNull()
    act(() => { vi.advanceTimersByTime(5_001) })
    expect(screen.queryByText('Deleted')).toBeNull()
    expect(screen.getByText('That item was removed')).toBeTruthy()
    act(() => show({ type: 'success', message: 'Added', action: { label: 'View', onClick: () => {} } }))
    act(() => show({ type: 'error', message: 'Bad' }))
    expect(screen.queryByText('Added')).toBeNull()
  })

  it("an old toast's timer is not restarted when newer toasts arrive (UX-16)", () => {
    mount()
    act(() => show({ type: 'success', message: 'First' }))
    // A newer toast every 2 s: with the old behaviour each one re-rendered the host and restarted First's 5 s timer, so it never left.
    for (let i = 0; i < 4; i++) {
      act(() => { vi.advanceTimersByTime(2_000) })
      act(() => show({ type: 'info', message: `Later ${i}` }))
    }
    expect(screen.queryByText('First')).toBeNull()
  })

  it('has a close button of at least 44 px (h-11 / w-11) that dismisses at once', () => {
    mount()
    act(() => show({ type: 'error', message: 'Bad' }))
    const close = screen.getByLabelText('Dismiss notification')
    expect(close.className).toMatch(/\bh-11\b/)
    expect(close.className).toMatch(/\bw-11\b/)
    fireEvent.click(close)
    expect(screen.queryByText('Bad')).toBeNull()
  })
})
