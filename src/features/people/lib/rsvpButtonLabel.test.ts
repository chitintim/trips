import { describe, expect, it } from 'vitest'
import { rsvpButtonLabel } from './rsvpButtonLabel'

describe('rsvpButtonLabel', () => {
  it('asks for a reply when none yet', () => {
    expect(rsvpButtonLabel('pending')).toBe('Reply')
    expect(rsvpButtonLabel(null)).toBe('Reply')
  })
  it('changes a confirmed reply', () => expect(rsvpButtonLabel('confirmed')).toBe('Change my reply'))
  it('updates other answers', () => {
    expect(rsvpButtonLabel('interested')).toBe('Change my reply')
    expect(rsvpButtonLabel('declined')).toBe('Change my reply')
  })
})
