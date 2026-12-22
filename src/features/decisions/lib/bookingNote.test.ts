import { describe, expect, it } from 'vitest'
import { bookingNoteText } from './bookingNote'

const people = [
  { user_id: 'u1', user: { full_name: 'Ada Lovelace', first_name: null } },
  { user_id: 'u2', user: { full_name: 'Ana Ruiz', first_name: 'Ana' } },
]
const meta = { followup_action_id: 'a1' }

describe('bookingNoteText', () => {
  it('names the person doing the booking', () => {
    expect(bookingNoteText({ sectionMetadata: meta, actions: [{ id: 'a1', assigned_to: 'u1' }], participants: people, viewerId: 'u2' })).toBe('Ada is booking this')
    expect(bookingNoteText({ sectionMetadata: meta, actions: [{ id: 'a1', assigned_to: 'u2' }], participants: people, viewerId: 'u1' })).toBe('Ana is booking this')
  })
  it('speaks to the person doing it', () => {
    expect(bookingNoteText({ sectionMetadata: meta, actions: [{ id: 'a1', assigned_to: 'u1' }], participants: people, viewerId: 'u1' })).toBe("You're booking this")
  })
  it('says nothing when there is no named person', () => {
    expect(bookingNoteText({ sectionMetadata: {}, actions: [], participants: people, viewerId: 'u1' })).toBeNull()
    expect(bookingNoteText({ sectionMetadata: meta, actions: [{ id: 'a1', assigned_to: null }], participants: people, viewerId: 'u1' })).toBeNull()
    expect(bookingNoteText({ sectionMetadata: meta, actions: [{ id: 'a1', assigned_to: 'gone' }], participants: people, viewerId: 'u1' })).toBeNull()
    expect(bookingNoteText({ sectionMetadata: meta, actions: undefined, participants: people, viewerId: 'u1' })).toBeNull()
  })
})
