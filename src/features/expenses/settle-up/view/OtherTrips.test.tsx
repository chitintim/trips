// @vitest-environment happy-dom
// Why a balance from another trip cannot be added is said once for that trip, and no button is offered for it (carryRefusal decides).
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OtherTripsDisclosure } from './OtherTrips'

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
