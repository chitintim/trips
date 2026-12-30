// @vitest-environment happy-dom
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MoneyField } from './MoneyField'

function Harness({ initial = '', currency = 'EUR' }: { initial?: string; currency?: string }) {
  const [v, setV] = useState(initial)
  return (
    <>
      <MoneyField label="Price" value={v} onValueChange={setV} currency={currency} />
      <output data-testid="out">{v}</output>
    </>
  )
}

describe('MoneyField', () => {
  it('hands up a plain decimal for a comma amount while keeping what was typed on screen', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Price') as HTMLInputElement
    fireEvent.change(input, { target: { value: '12,50' } })
    expect(screen.getByTestId('out').textContent).toBe('12.5')
    expect(input.value).toBe('12,50')
  })

  it('reads a thousands mark', () => {
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Price'), { target: { value: '1,234.50' } })
    expect(screen.getByTestId('out').textContent).toBe('1234.5')
  })

  it('passes unreadable text up unchanged so the sheet can refuse it, and says so after the field is left', () => {
    render(<Harness />)
    const input = screen.getByLabelText('Price')
    fireEvent.change(input, { target: { value: '12abc' } })
    expect(screen.getByTestId('out').textContent).toBe('12abc')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.blur(input)
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('uses the decimal keypad', () => {
    render(<Harness />)
    expect(screen.getByLabelText('Price').getAttribute('inputmode')).toBe('decimal')
  })

  it('shows a value the parent set itself', () => {
    const { rerender } = render(<MoneyField label="Price" value="" onValueChange={() => {}} currency="EUR" />)
    rerender(<MoneyField label="Price" value="40" onValueChange={() => {}} currency="EUR" />)
    expect((screen.getByLabelText('Price') as HTMLInputElement).value).toBe('40')
  })
})
