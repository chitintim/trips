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

describe('Button: busy', () => {
  it('keeps the focus, and a tap on it neither runs nor submits its form a second time', () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    const onClick = vi.fn()
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" isLoading onClick={onClick}>
          Save
        </Button>
      </form>,
    )
    const button = screen.getByRole('button')
    button.focus()
    fireEvent.click(button)
    fireEvent.click(button)
    expect([onSubmit.mock.calls.length, onClick.mock.calls.length]).toEqual([0, 0])
    expect([button.hasAttribute('disabled'), button.getAttribute('aria-disabled'), document.activeElement === button]).toEqual([false, 'true', true])
  })
})

describe('Button: size', () => {
  it('small buttons are 44 px high', () => {
    render(<Button size="sm">Small</Button>)
    const cls = screen.getByRole('button', { name: 'Small' }).className
    expect(cls).toContain('min-h-11')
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

describe('Button: a disabled or offline button is not drawn like one that is only waiting to be filled in', () => {
  const missing = { text: 'Add a title.', field: 'title' }

  it('incomplete: filled, with the line', () => {
    render(<Button missing={missing}>Save</Button>)
    expect(screen.getByRole('button').hasAttribute('data-incomplete')).toBe(true)
    expect(screen.getByText('Add a title.')).toBeTruthy()
  })

  it('disabled: grey and unfaded, no line', () => {
    render(
      <Button missing={missing} disabled>
        Save
      </Button>
    )
    const button = screen.getByRole('button')
    expect(button.hasAttribute('data-incomplete')).toBe(false)
    expect(button.className).toContain('bg-[var(--surface-sunken)]')
    expect(button.className).not.toContain('opacity-50')
    expect(button.className).not.toContain('bg-[var(--action)]')
    expect(screen.queryByText('Add a title.')).toBeNull()
  })

  it('offline: a button that saves is blocked, says so and does nothing', () => {
    const onClick = vi.fn()
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(
      <Button write onClick={onClick}>
        Save
      </Button>
    )
    const button = screen.getByRole('button')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    online.mockRestore()
  })
})
