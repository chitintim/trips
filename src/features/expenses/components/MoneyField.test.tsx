// @vitest-environment happy-dom
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MoneyField } from './MoneyField'

function Harness({ initial = '', currency = 'EUR', stored }: { initial?: string; currency?: string; stored?: { text: string; currency: string } }) {
  const [v, setV] = useState(initial)
  return (
    <>
      <MoneyField label="Price" value={v} onValueChange={setV} currency={currency} stored={stored} />
      <output data-testid="out">{v}</output>
    </>
  )
}
const box = () => screen.getByLabelText('Price') as HTMLInputElement

describe('MoneyField', () => {
  it('keeps and hands up exactly what was typed', () => {
    render(<Harness />)
    fireEvent.change(box(), { target: { value: '12,50' } })
    expect(screen.getByTestId('out').textContent).toBe('12,50')
    expect(box().value).toBe('12,50')
  })

  it('says why after the field is left', () => {
    render(<Harness />)
    fireEvent.change(box(), { target: { value: '12abc' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.blur(box())
    expect(screen.getByRole('alert').textContent).toBe('Use numbers only.')
  })

  it('asks which amount was meant, and the tapped one goes in the box', () => {
    render(<Harness currency="GBP" />)
    fireEvent.change(box(), { target: { value: '1,250' } })
    expect(screen.getByRole('group', { name: 'Which amount did you mean?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /£1,250/ }))
    expect(box().value).toBe('1250.00')
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('leaves a saved amount alone until it is changed', () => {
    render(<Harness initial="12.5" currency="JPY" stored={{ text: '12.5', currency: 'JPY' }} />)
    fireEvent.blur(box())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('uses the decimal keypad', () => {
    render(<Harness />)
    expect(box().getAttribute('inputmode')).toBe('decimal')
    expect(box().type).toBe('text')
  })
})
