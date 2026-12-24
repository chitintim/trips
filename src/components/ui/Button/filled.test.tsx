// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Button } from './Button'

describe('a main button while something is missing (143 item 1)', () => {
  it('is filled exactly as when complete, and says so only to tests', () => {
    const { rerender } = render(<Button missing={{ text: 'Add an amount.', field: 'amount' }}>Add expense</Button>)
    const button = screen.getByRole('button')
    const before = button.className
    expect(button.getAttribute('data-incomplete')).toBe('')
    expect(button.hasAttribute('data-tonal')).toBe(false)
    expect(before).toContain('bg-[var(--action)]')
    expect(before).not.toContain('action-soft')
    rerender(<Button missing={null}>Add expense</Button>)
    expect(screen.getByRole('button')).toBe(button)
    expect(button.hasAttribute('data-incomplete')).toBe(false)
    expect(button.className).toBe(before)
  })

  it('the line is secondary at rest; a tap turns it red with an icon', () => {
    render(<Button missing={{ text: 'Add an amount.', field: 'amount' }}>Add expense</Button>)
    const line = screen.getByText('Add an amount.')
    expect(line.className).toContain('text-[var(--text-secondary)]')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button'))
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('Add an amount.')
    expect(alert.parentElement!.querySelector('svg')).not.toBeNull()
    expect(alert.closest('[class*="text-danger"]')).not.toBeNull()
  })

  it('a tap goes into a group: its chosen control, else its first enabled one; the group is marked', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const form = (chosen: boolean, missing: boolean) => (
      <>
        <div id="answers" role="radiogroup">
          <button type="button" role="radio" disabled aria-checked={false}>Off</button>
          <button type="button" role="radio" aria-checked={false}>One</button>
          <button type="button" role="radio" aria-checked={chosen}>Two</button>
        </div>
        <Button missing={missing ? { text: 'Choose an answer.', field: 'answers' } : null}>Send</Button>
      </>
    )
    const { rerender } = render(form(false, true))
    const group = document.getElementById('answers')!
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'One' }))
    expect(group.getAttribute('data-missing')).toBe('')
    expect(group.getAttribute('aria-describedby')).toBeTruthy()
    expect(group.hasAttribute('aria-invalid')).toBe(false)
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    rerender(form(true, true))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Two' }))
    rerender(form(true, false))
    expect(group.hasAttribute('data-missing')).toBe(false)
    expect(group.hasAttribute('aria-describedby')).toBe(false)
  })

  it('does not scroll smoothly when motion is reduced', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const match = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
    render(
      <>
        <input id="title" aria-label="Title" />
        <Button missing={{ text: 'Add a title.', field: 'title' }}>Save</Button>
      </>,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
    match.mockRestore()
  })
})
