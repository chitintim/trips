// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { Trip } from '../../../types'

vi.mock('../../people/lib/useRsvpStanding', () => ({ useMyRsvpStanding: () => null }))

import { CapacityCard } from './CapacityCard'

// Turning reply tracking off keeps the capacity and reply-by date on the trip; they must not be shown.
const trip = (confirmation_enabled: boolean) =>
  ({ name: 'Sicily', confirmation_enabled, capacity_limit: 8, confirmation_deadline: '2027-02-20T23:59:59Z' }) as unknown as Trip

describe('CapacityCard with reply tracking', () => {
  it('shows the reply-by date while tracking is on', () => {
    render(<CapacityCard trip={trip(true)} participants={[]} myParticipant={null} confirmedCount={0} onOpenStatusModal={() => {}} />)
    expect(screen.getByText(/^Repl(y by|ies closed on) /)).toBeTruthy()
  })
  it('shows nothing once tracking is off', () => {
    const { container } = render(<CapacityCard trip={trip(false)} participants={[]} myParticipant={null} confirmedCount={0} onOpenStatusModal={() => {}} />)
    expect(container.textContent).toBe('')
  })
})
