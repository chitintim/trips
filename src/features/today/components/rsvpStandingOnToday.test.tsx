// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { computeRsvpStandings } from '../../people/lib/useRsvpStanding'
import { RsvpStandingNotice } from '../../people/components/RsvpStandingNotice'

vi.useFakeTimers({ now: new Date('2027-01-10T12:00:00Z'), toFake: ['Date'] })

const trip = {
  confirmation_enabled: true,
  confirmation_deadline: null,
  capacity_limit: 1,
  time_zone: 'Europe/London',
  status: 'booking_details' as const,
  start_date: '2027-03-01',
  end_date: '2027-03-08',
}

const notice = (status: string) => {
  cleanup()
  const standing = computeRsvpStandings(trip, [
    { user_id: 'other', confirmation_status: 'confirmed' },
    { user_id: 'me', confirmation_status: status },
  ]).get('me')!
  render(<RsvpStandingNotice standing={standing} tripName="Japow" onAnswer={() => {}} />)
  return document.body.textContent ?? ''
}

describe('a full trip during Planning, for someone without a place', () => {
  it('not replied: says it is full and that the waitlist is open', () => {
    const text = notice('pending')
    expect(text).toContain('Japow is full')
    expect(text).toContain("You haven't replied. To queue for one, tap \"I'd still like to come\" and join the waitlist.")
    expect(screen.getByRole('button', { name: "I'd still like to come" })).toBeTruthy()
  })
  it('not sure: says what that does not do', () => {
    expect(notice('interested')).toContain("Being not sure doesn't hold a place.")
  })
})
