import { describe, expect, it } from 'vitest'
import { deleteOptionWarning, optionPickerIds } from './optionDelete'

const people = [
  { user_id: 'a', active: true, confirmation_status: 'confirmed' },
  { user_id: 'b', active: true, confirmation_status: 'declined' },
  { user_id: 'c', active: false, confirmation_status: 'confirmed' },
  { user_id: 'd', active: true, confirmation_status: 'pending' },
]
const votes = [
  { option_id: 'o1', user_id: 'a' },
  { option_id: 'o1', user_id: 'b' },
  { option_id: 'o1', user_id: 'c' },
  { option_id: 'o1', user_id: 'gone' },
  { option_id: 'o2', user_id: 'd' },
]

describe('optionPickerIds', () => {
  it('counts only people who still count', () => {
    expect(optionPickerIds({ optionId: 'o1', votes, participants: people })).toEqual(['a'])
    expect(optionPickerIds({ optionId: 'o2', votes, participants: people })).toEqual(['d'])
  })
  it('adds own-choice selections once', () => {
    expect(optionPickerIds({ optionId: 'o2', votes, selectionUserIds: ['d', 'a'], participants: people }).sort()).toEqual(['a', 'd'])
  })
  it('counts everyone while the roster is still loading', () => {
    expect(optionPickerIds({ optionId: 'o1', votes, participants: undefined }).sort()).toEqual(['a', 'b', 'c', 'gone'])
  })
})

describe('deleteOptionWarning', () => {
  it('says what goes with the option', () => {
    expect(deleteOptionWarning(0)).toBe("Nobody has picked it yet. This can't be undone.")
    expect(deleteOptionWarning(1)).toBe("1 person has picked it. Deleting it removes their answer for it. This can't be undone.")
    expect(deleteOptionWarning(4)).toBe("4 people have picked it. Deleting it removes their answers for it. This can't be undone.")
  })
})
