// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AreYouComingCard } from './AreYouComingCard'

describe('AreYouComingCard', () => {
  afterEach(cleanup)
  it('asks "Are you coming?" with the three answers, and hands the chosen one to the sheet', () => {
    const onAnswer = vi.fn()
    render(<AreYouComingCard free={null} tripName="Sicily" deadline={null} late={false} onAnswer={onAnswer} />)
    expect(screen.getByText('Are you coming?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "I'm in" }))
    fireEvent.click(screen.getByRole('button', { name: 'Not sure yet' }))
    fireEvent.click(screen.getByRole('button', { name: "Can't make it" }))
    expect(onAnswer.mock.calls.map((c) => c[0])).toEqual(['in', 'cant-say-yet', 'out'])
  })
  it('says the reply-by day has passed when it has', () => {
    render(<AreYouComingCard free={null} tripName="Sicily" deadline="2027-02-20T00:00:00Z" late onAnswer={() => {}} />)
    expect(screen.getByText(/even though the reply-by day has gone/)).toBeTruthy()
  })

  // The suite's clock is pinned to 16 November 2026 (vitest.setup.ts).
  const trip = { time_zone: 'Europe/London' }
  it.each<[string, string | null, string | undefined, boolean, string[]]>([
    ['no date, no limit', null, undefined, false, ['Your reply helps the organiser plan.']],
    ['a date', '2026-11-21T00:00:00Z', undefined, false, ['Your reply helps the organiser plan.', 'Reply by Sat 21 Nov · 5 days left']],
    ['a date and a limit', '2026-11-21T00:00:00Z', '3 of 8 places taken', false, ['Your reply helps the organiser plan.', 'Reply by Sat 21 Nov · 5 days left', '3 of 8 places taken', "You can still reply after that, but we can't hold a place for you."]],
    ['the day has passed: nothing says replies are closed', '2026-11-14T00:00:00Z', undefined, true, ['You can still reply, even though the reply-by day has gone.', 'Your reply helps the organiser plan.']],
  ])('lines under the question: %s', (_name, deadline, places, late, lines) => {
    const { container } = render(<AreYouComingCard free={places ? 5 : null} tripName="Sicily" trip={trip} deadline={deadline} places={places} late={late} onAnswer={() => {}} />)
    expect([...container.querySelectorAll('p')].map((p) => p.textContent!.replace(/\u00a0/g, ' '))).toEqual(lines)
  })
})

