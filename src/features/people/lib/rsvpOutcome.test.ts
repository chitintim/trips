import { describe, it, expect } from 'vitest'
import { rsvpOutcomeToast } from './rsvpOutcome'

describe('rsvpOutcomeToast', () => {
  it("says you're in only when the database says so", () => {
    expect(rsvpOutcomeToast('confirmed', 'confirmed', false).message).toBe("You're in")
  })
  it('says waitlist when "I\'m in" was turned into the waitlist', () => {
    const t = rsvpOutcomeToast('confirmed', 'waitlist', false)
    expect(t.type).toBe('info')
    expect(t.message).toBe("You're on the waitlist")
  })
  it('says still on the waitlist for someone who was already queued', () => {
    expect(rsvpOutcomeToast('confirmed', 'waitlist', true).message).toBe("You're still on the waitlist")
  })
  it('does not guess when the read-back failed', () => {
    expect(rsvpOutcomeToast('confirmed', null, false)).toEqual({ type: 'success', message: 'Answer saved' })
  })
  it('plain answers just say saved', () => {
    expect(rsvpOutcomeToast('declined', 'declined', false).message).toBe('Answer saved')
    expect(rsvpOutcomeToast('interested', 'interested', false).message).toBe('Answer saved')
  })
  it('names the stored reply when it is not what was asked', () => {
    expect(rsvpOutcomeToast('interested', 'pending', false).message).toBe('Saved as: No reply yet')
  })
})
