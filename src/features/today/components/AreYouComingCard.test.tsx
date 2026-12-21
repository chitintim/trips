// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AreYouComingCard } from './AreYouComingCard'

describe('AreYouComingCard', () => {
  it('asks "Are you coming?" with the three answers, and hands the chosen one to the sheet', () => {
    const onAnswer = vi.fn()
    render(<AreYouComingCard tripName="Sicily" deadline={null} late={false} onAnswer={onAnswer} />)
    expect(screen.getByText('Are you coming?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "I'm in" }))
    fireEvent.click(screen.getByRole('button', { name: 'Not sure yet' }))
    fireEvent.click(screen.getByRole('button', { name: "Can't make it" }))
    expect(onAnswer.mock.calls.map((c) => c[0])).toEqual(['in', 'cant-say-yet', 'out'])
  })
  it('says the reply-by day has passed when it has', () => {
    render(<AreYouComingCard tripName="Sicily" deadline="2027-02-20T00:00:00Z" late onAnswer={() => {}} />)
    expect(screen.getByText(/reply-by day for Sicily has passed/)).toBeTruthy()
  })
})
