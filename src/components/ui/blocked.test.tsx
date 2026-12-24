// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Button, Chip, IconButton, OptionCard, Row, SegmentedControl, SheetForm, TickCircle } from '.'
import { networkStatus } from '../../lib/errors/networkStatus'

const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
const described = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join('')

afterEach(() => {
  vi.restoreAllMocks()
  networkStatus.reset()
})

const isBlockedLook = (el: Element) => {
  expect(el.className).toContain('bg-[var(--surface-sunken)]')
  expect(el.className).toContain('text-[var(--text-secondary)]')
  expect(el.className).not.toMatch(/opacity-(40|50)|bg-\[var\(--(action|danger)|text-\[var\(--text-(action|danger)/)
}

describe('a blocked button (142, 2)', () => {
  it('is grey, unfaded, focusable, described by its reason, and does nothing but repeat it', () => {
    const onClick = vi.fn()
    const open = vi.fn()
    render(
      <Button variant="danger-quiet" missing={{ text: 'Pick one.', field: 'pick' }} blocked={{ text: 'They still owe £40.00.', action: { label: 'Open Settle up', onClick: open } }} onClick={onClick}>
        Remove from trip
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Remove from trip' })
    isBlockedLook(button)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(button.getAttribute('data-blocked')).toBe('')
    expect(button.hasAttribute('data-incomplete')).toBe(false)
    expect(button.querySelector('svg')).not.toBeNull()
    expect(described(button)).toBe('They still owe £40.00.')
    expect(screen.queryByText('Pick one.')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('They still owe £40.00.')
    expect(screen.getByRole('alert').closest('.font-semibold')).not.toBeNull()
    expect(screen.getByRole('alert').closest('[class*="danger"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Settle up' }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('a button that saves is blocked by itself with no signal, then works again, keeping the focus', () => {
    const onClick = vi.fn()
    render(<Button write onClick={onClick}>Save</Button>)
    screen.getByRole('button').focus()
    const online = offline()
    act(() => void window.dispatchEvent(new Event('offline')))
    let button = screen.getByRole('button', { name: 'Save' })
    isBlockedLook(button)
    expect(described(button)).toBe('Needs signal')
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
    online.mockRestore()
    act(() => void window.dispatchEvent(new Event('online')))
    button = screen.getByRole('button', { name: 'Save' })
    expect(button.hasAttribute('data-blocked')).toBe(false)
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('is blocked when the sign-in has ended', () => {
    render(<Button write>Save</Button>)
    act(() => networkStatus.setSessionEnded(true))
    expect(described(screen.getByRole('button'))).toBe('Sign in again first.')
    expect(screen.getByRole('button').getAttribute('aria-disabled')).toBe('true')
  })

  it('several in one place: the reason is written once, under the main button, and names the others too', () => {
    offline()
    render(
      <div>
        <Button write variant="secondary">Record a payment</Button>
        <Button write>Settle up</Button>
        <Button write variant="quiet">Add</Button>
      </div>,
    )
    expect(screen.getAllByText('Needs signal')).toHaveLength(1)
    for (const button of screen.getAllByRole('button')) {
      expect(described(button)).toBe('Needs signal')
      expect(button.querySelector('svg')).not.toBeNull()
    }
  })

  it('busy is not blocked: it keeps its own colour at full strength', () => {
    render(<Button isLoading disabled>Save</Button>)
    const button = screen.getByRole('button')
    expect(button.className).toContain('bg-[var(--action)]')
    expect(button.className).not.toContain('opacity-50')
    expect(button.className).not.toContain('disabled:bg-')
  })

  it('a sheet says why under its button and Enter saves nothing', () => {
    const save = vi.fn()
    const { container } = render(<SheetForm submitLabel="Save" onSubmit={save} blocked={{ text: 'The amounts are frozen.' }}>x</SheetForm>)
    fireEvent.submit(container.querySelector('form')!)
    expect(save).not.toHaveBeenCalled()
    expect(described(screen.getByRole('button'))).toBe('The amounts are frozen.')
  })

  it('a sheet saves nothing once the sign-in has ended', () => {
    const save = vi.fn()
    networkStatus.setSessionEnded(true)
    const { container } = render(<SheetForm submitLabel="Save" onSubmit={save}>x</SheetForm>)
    fireEvent.submit(container.querySelector('form')!)
    expect(save).not.toHaveBeenCalled()
  })
})

describe('the other shared controls', () => {
  it('a blocked row says why on its second line, has no chevron and does nothing', () => {
    const onClick = vi.fn()
    render(<Row title="Record a payment" meta="Cash or bank" blocked={{ text: 'The amounts are frozen.' }} onClick={onClick} />)
    const row = screen.getByRole('button')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(row.textContent).toContain('The amounts are frozen.')
    expect(row.textContent).not.toContain('Cash or bank')
    expect(row.querySelectorAll('svg')).toHaveLength(1)
    expect(row.innerHTML).not.toMatch(/opacity-/)
    fireEvent.click(row)
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('The amounts are frozen.')
  })

  it('a row that saves is blocked with no signal', () => {
    offline()
    render(<Row write title="Record a payment" onClick={() => {}} />)
    expect(screen.getByRole('button').textContent).toContain('Needs signal')
  })

  it('a tick circle is grey with an icon and a reason, not faded', () => {
    offline()
    const onChange = vi.fn()
    render(<TickCircle checked={false} label="Mark done: Skis" onChange={onChange} />)
    const tick = screen.getByRole('checkbox')
    expect(tick.getAttribute('aria-disabled')).toBe('true')
    expect(tick.querySelector('svg')).not.toBeNull()
    expect(tick.innerHTML).toContain('--surface-sunken')
    expect(tick.className).not.toContain('opacity')
    expect(described(tick)).toBe('Needs signal')
    fireEvent.click(tick)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('disabled chips, option cards, icon buttons and segments are grey, never faded', () => {
    render(
      <>
        <Chip disabled>Ski</Chip>
        <IconButton disabled icon="close" label="Remove" />
        <OptionCard kind="one" disabled title="Yes" onClick={() => {}} />
        <SegmentedControl options={[{ value: 'a', label: 'Days', disabled: true }]} value="b" onChange={() => {}} />
      </>,
    )
    for (const el of [screen.getByRole('button', { name: 'Ski' }), screen.getByRole('button', { name: 'Remove' }), screen.getByRole('radio').parentElement!, screen.getByRole('tab')]) {
      expect(el.outerHTML).toContain('--surface-sunken')
      expect(el.outerHTML).not.toMatch(/opacity-(40|50)/)
    }
  })
})
