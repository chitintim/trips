// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { SumRow } from '../../../lib/money/positionWords'
import { SumRows } from './SumRows'

const rows: SumRow[] = [
  { key: 'share', label: 'Your share of everything', sign: '', spoken: '', amount: '£100.00', minor: 10000, note: '£42.00 of that is items nobody has picked yet.', strong: false },
  { key: 'owed', label: 'You owed', sign: '=', spoken: 'comes to', amount: '£100.00', minor: 10000, strong: false },
  { key: 'sent', label: 'You sent Olivia, not confirmed yet', sign: '−', spoken: 'less', amount: '£40.00', minor: 4000, strong: false },
  { key: 'total', label: 'You owe', sign: '=', spoken: 'comes to', amount: '£60.00', minor: 6000, strong: true },
]

describe('SumRows (142, 6.2)', () => {
  const lines = () => screen.getAllByRole('listitem')

  it('prints every row in order, with words, sign and figure, and says the sign aloud', () => {
    render(<SumRows rows={rows} />)
    expect(lines()).toHaveLength(4)
    const sent = lines()[2]
    expect(within(sent).getByText('−').getAttribute('aria-hidden')).toBe('true')
    expect(within(sent).getByText('less').className).toContain('sr-only')
    const figure = within(sent).getByText('£40.00')
    expect(figure.className).toMatch(/tabular-nums/)
    expect(figure.className).toContain('whitespace-nowrap')
    // The sign sits directly left of its figure, not in front of the words.
    expect(figure.previousElementSibling!.previousElementSibling!.textContent).toBe('−')
  })

  it('puts a note under its own words and never in the figure column', () => {
    render(<SumRows rows={rows} />)
    const note = screen.getByText(/nobody has picked/)
    expect(note.parentElement!.textContent).toContain('Your share of everything')
    expect(note.parentElement!.textContent).not.toContain('£100.00')
    expect(note.className).toContain('text-meta')
  })

  it('a subtotal has a light line and normal weight; only the total is bold, under a firmer line', () => {
    render(<SumRows rows={rows} />)
    const [, owed, , total] = lines()
    expect(owed.className).toContain('--border-subtle')
    expect(owed.className).not.toContain('font-semibold')
    expect(total.className).toContain('--border-control')
    expect(total.className).toContain('font-semibold')
    expect(lines().filter((l) => l.className.includes('font-semibold'))).toHaveLength(1)
  })

  it('puts the figure under the words when the room is narrow for the text size', () => {
    render(<SumRows rows={rows} />)
    expect(screen.getByRole('list').className).toContain('@container')
    expect(screen.getByText('You owed').className).toContain('@max-[14em]:col-span-3')
  })
})
