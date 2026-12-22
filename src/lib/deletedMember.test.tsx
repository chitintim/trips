// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { isDeletedMember, offerable } from './deletedMember'
import { ParticipantChipRow } from '../features/expenses/components/ParticipantChipRow'
import { defaultTaggedParticipantIds } from '../features/expenses/lib/participantDefaults'
import { peopleOnReceipt } from '../features/expenses/claims/claimPeople'
import type { ParticipantWithUser } from './queries/useTrip'

const person = (id: string, name: string, email: string) => ({ user_id: id, active: true, confirmation_status: 'confirmed', user: { id, full_name: name, email } }) as unknown as ParticipantWithUser
const ann = person('a', 'Ann', 'ann@example.invalid')
const gone = person('g', 'Deleted member', 'deleted-g@deleted.invalid')
const both = [ann, gone]

afterEach(cleanup)

describe('a deleted member', () => {
  it('is not offered for anything new, and stays where a record already has them', () => {
    expect([isDeletedMember(ann), isDeletedMember(gone)]).toEqual([false, true])
    expect(offerable(both).map((p) => p.user_id)).toEqual(['a'])
    expect(offerable(both, ['g']).map((p) => p.user_id)).toEqual(['a', 'g'])
    expect(defaultTaggedParticipantIds(both, true)).toEqual(['a'])
  })

  it('has no chip on a new expense, and keeps it on an expense that includes them', () => {
    const { rerender } = render(<ParticipantChipRow participants={both} selectedUserIds={['a']} onToggle={() => {}} />)
    expect(screen.queryByText(/Deleted/)).toBeNull()
    rerender(<ParticipantChipRow participants={both} selectedUserIds={['a', 'g']} onToggle={() => {}} />)
    expect(screen.getByText(/Deleted/)).toBeTruthy()
  })

  it('takes no new share of a receipt, but stays where they paid or already claimed', () => {
    const on = (paid_by: string, claims: Array<{ user_id: string; line_item_id: string; quantity_claimed: number; leftover_quantity: number }> = []) =>
      peopleOnReceipt({ paid_by, participant_ids: null }, both, claims as never).map((p) => p.id)
    expect(on('a')).toEqual(['a'])
    expect(on('g')).toContain('g')
    expect(on('a', [{ user_id: 'g', line_item_id: 'l', quantity_claimed: 1, leftover_quantity: 0 }])).toContain('g')
  })
})
