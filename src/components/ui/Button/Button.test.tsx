// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Button } from './Button'

describe('Button: double-submit guard', () => {
  it('ignores a second click in the same tick while the first click is still saving', async () => {
    let release: () => void = () => {}
    const onClick = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    render(<Button onClick={onClick}>Save</Button>)
    const btn = screen.getByRole('button', { name: 'Save' })
    fireEvent.click(btn)
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(btn.getAttribute('aria-busy')).toBe('true')
    await act(async () => release())
    expect(btn.getAttribute('aria-busy')).toBeNull()
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(2)
    await act(async () => release())
  })

  it('lets the next click through after the promise settles with a handled failure', async () => {
    const onClick = vi.fn(() => Promise.reject(new Error('nope')).catch(() => undefined))
    render(<Button onClick={onClick}>Go</Button>)
    const btn = screen.getByRole('button', { name: 'Go' })
    await act(async () => {
      fireEvent.click(btn)
    })
    await act(async () => {
      fireEvent.click(btn)
    })
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('does not lock a plain handler that returns nothing', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Tap</Button>)
    const btn = screen.getByRole('button', { name: 'Tap' })
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(onClick).toHaveBeenCalledTimes(2)
  })
})

describe('Button: size', () => {
  it('small buttons are 40 px high with a 44 px hit area', () => {
    render(<Button size="sm">Small</Button>)
    const cls = screen.getByRole('button', { name: 'Small' }).className
    expect(cls).toContain('h-10')
    expect(cls).toContain('before:-inset-0.5')
  })
})

describe('Button type', () => {
  it('does not submit a form unless it says type="submit"', () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Button>Plain</Button>
        <Button type="submit">Send</Button>
      </form>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Plain' }))
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
