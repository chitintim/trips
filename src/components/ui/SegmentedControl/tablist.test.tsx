// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SegmentedControl } from './SegmentedControl'
import { Tabs } from '../Tabs'
import { Chip } from '../Chip'

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', disabled: true },
  { value: 'c', label: 'Gamma' },
]

describe('SegmentedControl keyboard', () => {
  it('arrow keys move between enabled segments and wrap', () => {
    const onChange = vi.fn()
    render(<SegmentedControl options={options} value="a" onChange={onChange} />)
    const alpha = screen.getByRole('tab', { name: 'Alpha' })
    alpha.focus()
    fireEvent.keyDown(alpha, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('c')
    const gamma = screen.getByRole('tab', { name: 'Gamma' })
    gamma.focus()
    fireEvent.keyDown(gamma, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith('a')
    fireEvent.keyDown(gamma, { key: 'Home' })
    expect(onChange).toHaveBeenLastCalledWith('a')
  })

  it('only the selected segment is in the tab order and a word is never broken: the control wraps instead', () => {
    render(<SegmentedControl options={options} value="c" onChange={() => {}} />)
    expect(screen.getByRole('tab', { name: 'Gamma' }).tabIndex).toBe(0)
    expect(screen.getByRole('tab', { name: 'Alpha' }).tabIndex).toBe(-1)
    expect(screen.getByRole('tablist').className).toContain('flex-wrap')
    expect(screen.getByRole('tab', { name: 'Gamma' }).innerHTML).toContain('whitespace-nowrap')
    expect(screen.getByRole('tablist').className).toContain('max-w-full')
  })
})

describe('Tabs', () => {
  it('links the selected tab to its panel', () => {
    render(
      <Tabs value="one" onChange={() => {}}>
        <Tabs.List>
          <Tabs.Tab value="one">One</Tabs.Tab>
          <Tabs.Tab value="two">Two</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="one">Panel one</Tabs.Panel>
      </Tabs>
    )
    const tab = screen.getByRole('tab', { name: 'One' })
    const panel = screen.getByRole('tabpanel')
    expect(tab.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id)
  })
})

describe('Chip', () => {
  it('keeps the remove control out of the chip button', () => {
    const onDismiss = vi.fn()
    const onClick = vi.fn()
    render(
      <Chip onDismiss={onDismiss} onClick={onClick}>
        Beach
      </Chip>
    )
    const remove = screen.getByRole('button', { name: 'Remove' })
    const chip = screen.getByRole('button', { name: 'Beach' })
    expect(chip.contains(remove)).toBe(false)
    expect(chip.querySelector('[role="button"], button')).toBeNull()
    fireEvent.click(remove)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onClick).not.toHaveBeenCalled()
  })
})
