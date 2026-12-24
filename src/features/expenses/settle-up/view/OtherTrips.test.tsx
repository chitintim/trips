// @vitest-environment happy-dom
// Why a balance from another trip cannot be added is said once for that trip, and no button is offered for it (carryRefusal decides).
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CarriedOver, OtherTripsDisclosure } from './OtherTrips'

afterEach(cleanup)
const row = (otherUserId: string, refused: 'source_frozen' | 'not_organiser' | null) => ({
  sourceTripId: 'old', sourceTripName: 'Sicily', otherUserId, otherUserName: otherUserId, netAmount: 10, currency: 'GBP', refused,
})

describe('a balance the database would refuse', () => {
  it('has no button, and the reason is said once for the trip', () => {
    render(<OtherTripsDisclosure candidates={[row('Sam', 'source_frozen'), row('Kim', 'source_frozen'), row('Jo', null)]} canFold folding={false} onFold={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Not settled on other trips/ }))
    expect(screen.getAllByText('Balances on Sicily are frozen, so only somebody who organises both trips can bring this over.')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Add to this trip' })).toHaveLength(1)
  })
})

const line = (id: string, over: Record<string, unknown> = {}) => ({ id, from_user_id: 'sam', to_user_id: 'kim', amount: 10, currency: 'GBP', ...over }) as never
const carried = (lines: never[], out: never[]) => {
  const { container } = render(<CarriedOver carryovers={lines} excluded={{ usable: [], excludedCurrency: out, excludedParticipant: [] }} viewerId="sam" nameOf={(id) => id} />)
  return container.textContent!
}

describe('what is said under the carried lines', () => {
  const moved = line('m', { movedTo: 'x' })
  const foreign = line('f', { movedTo: 'x', currency: 'EUR' })
  it('says a moved line is taken off only where it is in the amounts', () => {
    expect(carried([moved], [])).toContain('These are already taken off the amounts above.')
    const said = carried([foreign], [foreign])
    expect(said).not.toContain('already taken off')
    expect(said).toContain("1 of these isn't in the amounts above (different currency).")
  })
  it('counts each section by its own lines', () => {
    const said = carried([line('h'), foreign], [foreign])
    expect(said).toContain('These are already in the amounts above.')
    expect(said).toContain("1 of these isn't in the amounts above (different currency).")
  })
  it('tells a held reader what they owed there, not that they owe', () => {
    const { container } = render(<CarriedOver carryovers={[line('h')]} excluded={{ usable: [], excludedCurrency: [], excludedParticipant: [] }} viewerId="sam" nameOf={(id) => id} held />)
    expect(container.textContent).toContain('You owed kim')
    expect(container.textContent).not.toContain('You owe kim')
  })
})
